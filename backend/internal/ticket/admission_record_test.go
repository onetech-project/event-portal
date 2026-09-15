package ticket_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/internal/ticket"
	"github.com/manjo/ticketing/backend/pkg/cache"
)

// newTicketServiceWithCache builds the service with a cache double attached.
func newTicketServiceWithCache(t *testing.T, f ticketFixture, c cache.Lists) *ticket.Service {
	t.Helper()
	return ticket.NewService(f.pool, f.repo, nil, testsupport.DiscardLogger()).WithCache(c)
}

/*
The admission record: WHO admitted a ticket holder, and WHEN.

Spec 027 FR-263 (`tickets.validated_at`) and FR-268 (`tickets.validated_by`),
migration 000051.

─────────────────────────────────────────────────────────────────────────────────
WHAT THESE TESTS EXIST TO CATCH, IN ORDER OF HOW EXPENSIVE THE MISTAKE IS.

 1. A SCANNER RECORDED ON ONE PATH AND NOT THE OTHER. Two routes admit tickets —
    the gate keeper's event-scoped one and the Super Admin's cross-event one —
    and until FR-268 NEITHER carried an actor. Wiring one and forgetting the
    other produces rows whose Scanner column is empty, which on screen is
    indistinguishable from a ticket admitted before the column existed. No test
    that drives only the gate would notice, which is why both are asserted here.

 2. A RESTAMPED ADMISSION. Both columns are write-once, and NOTHING in the schema
    says so — the guard is the `status_id = ACTIVE` predicate on the UPDATE, so a
    second scan matches no row. If a later change reaches USED by any other
    statement, the admission silently re-dates and no constraint refuses it.

 3. `UsedAt` READING THE WRONG COLUMN. It derived from `updated_at` for as long
    as admission was the only write touching an attendee's ticket. It is not any
    more, and the difference only appears once something else writes the row.
─────────────────────────────────────────────────────────────────────────────────
*/

// admissionRecordOf reads the two columns straight from the row.
//
// Deliberately NOT through the repository: these tests are about what was
// PERSISTED, and reading back through the same mapping that wrote it would let a
// mapping bug pass by agreeing with itself.
func admissionRecordOf(t *testing.T, f ticketFixture, code string) (validatedAt *time.Time, validatedBy *uuid.UUID) {
	t.Helper()
	var at *time.Time
	var by *uuid.UUID
	err := f.pool.QueryRow(context.Background(),
		`SELECT validated_at, validated_by FROM tickets WHERE ticket_code = $1`, code).
		Scan(&at, &by)
	require.NoError(t, err)
	return at, by
}

// aGateKeeper seeds a staff account that can stand at a gate on this event.
func aGateKeeper(t *testing.T, f ticketFixture) uuid.UUID {
	t.Helper()
	eventID := f.event.ID
	return testsupport.SeedStaffUser(t, f.pool,
		"keeper-"+uuid.NewString()[:8], "$2a$10$notarealhash", 4, "EVENT", &eventID)
}

func TestAdmittingAtTheGateRecordsWhenAndWhoAdmitted(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)
	keeper := aGateKeeper(t, f)

	before := time.Now()
	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, keeper)
	require.NoError(t, err)

	at, by := admissionRecordOf(t, f, code)

	require.NotNil(t, at, "validated_at must be stamped at admission")
	require.NotNil(t, by, "validated_by must name the gate keeper who admitted")
	assert.Equal(t, keeper, *by)
	assert.WithinDuration(t, before, *at, 10*time.Second)
}

func TestAdmittingFromTheSuperAdminConsoleRecordsItsScannerToo(t *testing.T) {
	// FR-268, and the reason this test is not redundant with the one above:
	// `MarkUsed` is a SEPARATE function on a separate route that had no actor of
	// any kind. A change that wires only the gate leaves this one recording NULL.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	superAdmin := testsupport.SeedStaffUser(t, f.pool,
		"sa-"+uuid.NewString()[:8], "$2a$10$notarealhash", 5, "GLOBAL", nil)

	_, err := svc.MarkUsed(context.Background(), code,
		uuid.NullUUID{UUID: superAdmin, Valid: true})
	require.NoError(t, err)

	at, by := admissionRecordOf(t, f, code)

	require.NotNil(t, at)
	require.NotNil(t, by, "the Super Admin's path must record a scanner, not NULL")
	assert.Equal(t, superAdmin, *by)
}

func TestAnAdmissionWithNoResolvedActorStillAdmits(t *testing.T) {
	// A caller with no actor resolver records no scanner and admits anyway.
	//
	// THIS IS THE RECORDED TRADE, not an accident: refusing would turn a wiring
	// gap into an outage on the only admission path a Super Admin has. The cost
	// is that a mis-wiring looks exactly like a pre-migration ticket, which is
	// what the test above exists to catch.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsed(context.Background(), code, uuid.NullUUID{})
	require.NoError(t, err)

	at, by := admissionRecordOf(t, f, code)

	require.NotNil(t, at, "the time is known even when the actor is not")
	assert.Nil(t, by)
}

func TestASecondScanDoesNotRestampTheAdmission(t *testing.T) {
	// The columns are write-once, and the ONLY thing making them so is the
	// `status_id = ACTIVE` guard on the UPDATE. If a future change reaches USED
	// by another statement, this is the test that fails.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)
	first := aGateKeeper(t, f)
	second := aGateKeeper(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, first)
	require.NoError(t, err)
	wasAt, wasBy := admissionRecordOf(t, f, code)
	require.NotNil(t, wasAt)
	require.NotNil(t, wasBy)

	// A different keeper scans the same ticket a moment later and is refused.
	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID, second)
	require.Error(t, err)

	nowAt, nowBy := admissionRecordOf(t, f, code)
	require.NotNil(t, nowAt)
	require.NotNil(t, nowBy)
	assert.Equal(t, wasAt.UTC(), nowAt.UTC(), "the admission must keep its original moment")
	assert.Equal(t, *wasBy, *nowBy, "the admission must keep its original scanner")
	assert.Equal(t, first, *nowBy, "the SECOND scanner must not take credit")
}

func TestAWriteThatIsNotAnAdmissionDoesNotMoveTheAdmissionRecord(t *testing.T) {
	// `updated_at` and `validated_at` were interchangeable only while admission
	// was the sole write touching an attendee's ticket. This is that assumption
	// expiring: any other write moves one and must not move the other.
	//
	// The product has no revocation path today, so the second write is made
	// directly. That is legitimate HERE — the subject is the column's behaviour
	// under an arbitrary write, not a product flow.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)
	keeper := aGateKeeper(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, keeper)
	require.NoError(t, err)
	admittedAt, admittedBy := admissionRecordOf(t, f, code)
	require.NotNil(t, admittedAt)

	_, err = f.pool.Exec(context.Background(),
		`UPDATE tickets SET updated_at = now() + interval '1 hour' WHERE ticket_code = $1`, code)
	require.NoError(t, err)

	afterAt, afterBy := admissionRecordOf(t, f, code)
	require.NotNil(t, afterAt)
	assert.Equal(t, admittedAt.UTC(), afterAt.UTC(),
		"a later write moved updated_at and must not have moved validated_at")
	assert.Equal(t, *admittedBy, *afterBy)
}

func TestUsedAtReadsTheAdmissionTimeRatherThanTheLastWrite(t *testing.T) {
	// The DTO's UsedAt is not display-only: it is interpolated into the gate's
	// already-used refusal, which is what a person on the door acts on.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)
	keeper := aGateKeeper(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, keeper)
	require.NoError(t, err)

	// Move `updated_at` well away from the admission.
	_, err = f.pool.Exec(context.Background(),
		`UPDATE tickets SET updated_at = now() + interval '5 hours' WHERE ticket_code = $1`, code)
	require.NoError(t, err)

	detail, err := f.repo.GetDetailByCode(context.Background(), code)
	require.NoError(t, err)

	require.NotNil(t, detail.UsedAt)
	stamped, _ := admissionRecordOf(t, f, code)
	require.NotNil(t, stamped)
	assert.Equal(t, stamped.UTC(), detail.UsedAt.UTC(),
		"UsedAt must be the admission moment, not the most recent write")
}

func TestAnUnadmittedTicketHasNoAdmissionRecord(t *testing.T) {
	f := newTicketFixture(t)
	code := issuedTicket(t, f)

	at, by := admissionRecordOf(t, f, code)

	assert.Nil(t, at, "a ticket nobody admitted has no admission time")
	assert.Nil(t, by, "a ticket nobody admitted has no scanner")

	detail, err := f.repo.GetDetailByCode(context.Background(), code)
	require.NoError(t, err)
	assert.Nil(t, detail.UsedAt)
}

func TestAPreMigrationAdmissionReadsAsAdmittedWithNoTime(t *testing.T) {
	// Migration 000051 backfills nothing, so a ticket admitted before it exists
	// is USED with a NULL `validated_at` — permanently, not transitionally. The
	// gate must still refuse it, and the refusal must still read.
	f := newTicketFixture(t)
	code := issuedTicket(t, f)

	// Exactly the state the migration leaves behind: admitted, unrecorded.
	_, err := f.pool.Exec(context.Background(), `
		UPDATE tickets
		SET status_id = (SELECT id FROM master_ticket_status WHERE name = 'USED'),
		    validated_at = NULL, validated_by = NULL
		WHERE ticket_code = $1`, code)
	require.NoError(t, err)

	detail, err := f.repo.GetDetailByCode(context.Background(), code)
	require.NoError(t, err)
	require.Equal(t, "USED", detail.Status)
	assert.Nil(t, detail.UsedAt, "no time was ever recorded for this admission")

	svc := newTicketService(t, f)
	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID, aGateKeeper(t, f))
	require.Error(t, err, "an already-used ticket is still refused")
	assert.NotEmpty(t, err.Error(), "and the refusal still reads without a time")
}

// --- The cached attendee list must learn about an admission -----------------

// recordingCache is a Lists that remembers which scopes were invalidated.
//
// It caches nothing: this domain only ever invalidates, and a double that also
// stored would invite a future reader to make the gate read through it.
type recordingCache struct{ scopes []cache.Scope }

func (c *recordingCache) Get(context.Context, cache.Key) ([]byte, bool, error) {
	return nil, false, nil
}
func (c *recordingCache) Set(context.Context, cache.Key, []byte) error { return nil }
func (c *recordingCache) Invalidate(_ context.Context, scopes ...cache.Scope) error {
	c.scopes = append(c.scopes, scopes...)
	return nil
}
func (c *recordingCache) FlushAll(context.Context) (int64, error) { return 0, nil }
func (c *recordingCache) Ping(context.Context) error              { return nil }
func (c *recordingCache) Enabled() bool                           { return true }
func (c *recordingCache) Trusted() bool                           { return true }

func TestAdmittingInvalidatesTheCachedAttendeeList(t *testing.T) {
	/*
		THE DEFECT THIS PINS DOWN PREDATES FR-263 AND WAS INVISIBLE.

		The admin attendee list renders a ticket's status and is cached under the
		Orders scope. This domain held no cache reference at all until 2026-09-14,
		so an admission wrote `tickets` and invalidated nothing: the cached list
		kept serving the previous status until an unrelated order write or the TTL
		backstop happened to clear it.

		It was survivable while the only stale field was a badge nobody watched
		closely. FR-263 sorts the list on `validated_at`, so a stale entry now
		shows an admitted ticket in the wrong place entirely.
	*/
	f := newTicketFixture(t)
	spy := &recordingCache{}
	svc := newTicketServiceWithCache(t, f, spy)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, aGateKeeper(t, f))
	require.NoError(t, err)

	require.NotEmpty(t, spy.scopes, "an admission must invalidate the lists that render it")
	assert.Contains(t, spy.scopes, cache.Orders(),
		"the attendee list lives in the Orders scope")
}

func TestARefusedAdmissionInvalidatesNothing(t *testing.T) {
	// A scan that changed no row changed nothing to invalidate. Bumping the
	// generation anyway would discard every cached list on every duplicate scan
	// at a busy gate — which is exactly when the cache is earning its keep.
	f := newTicketFixture(t)
	spy := &recordingCache{}
	svc := newTicketServiceWithCache(t, f, spy)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, aGateKeeper(t, f))
	require.NoError(t, err)
	admitted := len(spy.scopes)

	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID, aGateKeeper(t, f))
	require.Error(t, err)

	assert.Len(t, spy.scopes, admitted, "the refused second scan must invalidate nothing")
}
