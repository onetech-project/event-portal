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
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

/*
The gate keeper's admission path (spec 027 FR-141 to FR-143).

What is actually at stake here is not the happy path — one guarded UPDATE, long
since covered. It is the three refusals, each of which fails differently:

  * A ticket from ANOTHER event must be refused as NOT FOUND. A 403 would confirm
    the code exists somewhere, which is exactly what someone presenting a ticket
    they should not have must not learn.
  * A ticket already used must be refused WITH THE TIME. A ticket handed back
    over a fence is the case the gate exists to catch, and "already used" without
    a moment gives the person on the door nothing to act on.
  * The Super Admin's cross-event path must keep working, unscoped. FR-142 says
    the console loses nothing, and a shared implementation would have made the
    scoping depend on which caller arrived.
*/

func issuedTicket(t *testing.T, f ticketFixture) string {
	t.Helper()
	svc := newTicketService(t, f)
	issued, err := svc.GenerateForOrder(context.Background(), f.orderID, []uuid.UUID{f.attendee})
	require.NoError(t, err)
	require.Len(t, issued, 1)
	return issued[0].TicketCode
}

func TestAGateKeeperAdmitsATicketForTheirOwnEvent(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	resp, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)

	require.NoError(t, err)
	assert.Equal(t, code, resp.TicketCode)
	assert.Equal(t, ticket.StatusUsed, resp.Status)
}

func TestATicketFromAnotherEventIsNotFoundAtThisGate(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	other := testsupport.SeedEvent(t, f.pool, "other-gate-"+uuid.NewString()[:8], "PUBLISHED")

	_, err := svc.MarkUsedAtGate(context.Background(), code, other.ID, uuid.Nil)

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, 404, appErr.HTTPStatus,
		"a 403 would confirm the code exists on some other event")

	// And it did NOT admit: a refusal that still consumed the ticket would deny
	// the real gate keeper their own scan.
	var status string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT ms.name FROM tickets t
		   JOIN master_ticket_status ms ON ms.id = t.status_id
		  WHERE t.ticket_code = $1`, code).Scan(&status))
	assert.Equal(t, "ACTIVE", status)
}

func TestASecondScanIsRefusedAndSaysWhenTheFirstWas(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)
	require.NoError(t, err)

	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, 409, appErr.HTTPStatus)
	assert.Contains(t, appErr.Message, "already been used")
	assert.Regexp(t, `\d{4}-\d{2}-\d{2}T`, appErr.Message,
		"the refusal must name WHEN it was used; %q gives the gate nothing to act on", appErr.Message)
}

func TestARevokedTicketIsRefusedAtTheGate(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	_, err := f.pool.Exec(context.Background(),
		`UPDATE tickets SET status_id = (SELECT id FROM master_ticket_status WHERE name = 'REVOKED')
		  WHERE ticket_code = $1`, code)
	require.NoError(t, err)

	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, 409, appErr.HTTPStatus)
	assert.Contains(t, appErr.Message, "revoked")
}

func TestAnUnknownCodeIsRefusedAtTheGate(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), "GHOST234AB", f.event.ID, uuid.Nil)

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, 404, appErr.HTTPStatus)
}

func TestTheSuperAdminPathStaysCrossEvent(t *testing.T) {
	// FR-142: the existing console loses nothing. This is the test that would
	// fail if MarkUsed had been "simplified" into the scoped version.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	resp, err := svc.MarkUsed(context.Background(), code, uuid.NullUUID{})

	require.NoError(t, err, "the Super Admin admits without naming an event")
	assert.Equal(t, ticket.StatusUsed, resp.Status)
}

/*
The gate keeper's STATUS screen (FR-151).

A read, and the split from the write is the whole point: scan → see → press.
A page that admitted on load would let a refresh, a prefetch or a restored tab
admit a holder nobody scanned.
*/

func TestTheGateReadsATicketWithoutAdmittingIt(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	found, err := svc.LookupAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err)
	assert.Equal(t, ticket.StatusActive, found.Status)
	assert.True(t, found.Admissible)
	assert.Nil(t, found.UsedAt, "an unadmitted ticket has no admission time")
	// Spec 028 FR-151: nothing to refuse, and the window is carried anyway.
	assert.Nil(t, found.Refusal)
	assert.False(t, found.AdmitsFrom.IsZero(), "the admission window is always present")
	assert.False(t, found.AdmitsUntil.IsZero(), "the admission window is always present")

	// The read changed nothing. This is the assertion the whole split exists for.
	var status string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT ms.name FROM tickets t
		   JOIN master_ticket_status ms ON ms.id = t.status_id
		  WHERE t.ticket_code = $1`, code).Scan(&status))
	assert.Equal(t, "ACTIVE", status)
}

func TestTheGateReadsAnAdmittedTicketWithItsTime(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)
	require.NoError(t, err)

	found, err := svc.LookupAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err)
	assert.Equal(t, ticket.StatusUsed, found.Status)
	assert.False(t, found.Admissible, "an admitted ticket must not offer the button")
	require.NotNil(t, found.UsedAt, "the screen has nothing to show without this")
	require.NotNil(t, found.Refusal)
	assert.Equal(t, ticket.RefusalAlreadyUsed, *found.Refusal)
}

func TestTheGateCannotReadAnotherEventsTicket(t *testing.T) {
	// The read must not be a way around the write's scoping — otherwise a gate
	// keeper could confirm a stranger's ticket is real somewhere without ever
	// pressing admit.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)
	other := testsupport.SeedEvent(t, f.pool, "other-read-"+uuid.NewString()[:8], "PUBLISHED")

	_, err := svc.LookupAtGate(context.Background(), code, other.ID)

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, 404, appErr.HTTPStatus)
}

func TestARevokedTicketReadsAsNotAdmissible(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	_, err := f.pool.Exec(context.Background(),
		`UPDATE tickets SET status_id = (SELECT id FROM master_ticket_status WHERE name = 'REVOKED')
		  WHERE ticket_code = $1`, code)
	require.NoError(t, err)

	found, err := svc.LookupAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err, "a revoked ticket is readable; it is simply not admissible")
	assert.Equal(t, ticket.StatusRevoked, found.Status)
	assert.False(t, found.Admissible)
	// REVOKED, not INVALID: the Super Admin's door folds the two together, and
	// the gate screen must not — "revoked" and "not a ticket here" are different
	// things to tell a visitor (spec 028 research Decision 29).
	require.NotNil(t, found.Refusal)
	assert.Equal(t, ticket.RefusalRevoked, *found.Refusal)
}

/*
The gate read names WHY (spec 028 FR-151).

The screen used to render every ticket it could read, and a ticket on the wrong
day read back 200 with `admissible: false` — so the status panel appeared for a
visitor the gate could not let in, and every scan navigated whatever its answer.
The read now names the refusal and the page redirects on it. These pin the
reasons and their order; the redirect itself is the acceptance suite's.
*/

func TestTheGateReadsATicketBeforeItsWindowAsNotYetValid(t *testing.T) {
	f := newTicketFixture(t)
	code := issuedTicket(t, f)
	start, end := ticketWindow(t, f, time.Now().Add(24*time.Hour), time.Now().Add(30*time.Hour))

	found, err := serviceAt(t, f, start.Add(-time.Minute)).
		LookupAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err)
	assert.False(t, found.Admissible)
	require.NotNil(t, found.Refusal)
	assert.Equal(t, ticket.RefusalNotYetValid, *found.Refusal)
	// The window, so the notice can say when the ticket IS valid.
	assert.True(t, found.AdmitsFrom.Equal(start), "from %s, want %s", found.AdmitsFrom, start)
	assert.True(t, found.AdmitsUntil.Equal(end), "until %s, want %s", found.AdmitsUntil, end)
}

func TestTheGateReadsATicketAfterItsWindowAsExpired(t *testing.T) {
	f := newTicketFixture(t)
	code := issuedTicket(t, f)
	_, end := ticketWindow(t, f, time.Now().Add(-30*time.Hour), time.Now().Add(-24*time.Hour))

	found, err := serviceAt(t, f, end.Add(time.Minute)).
		LookupAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err)
	require.NotNil(t, found.Refusal)
	assert.Equal(t, ticket.RefusalExpired, *found.Refusal)
}

func TestTheGateAdmitsOnBothEdgesOfTheWindow(t *testing.T) {
	// Inclusive at both ends (spec 015 FR-014) — unlike the leaderboard window,
	// which is half-open. Both are right for what they measure.
	f := newTicketFixture(t)
	code := issuedTicket(t, f)
	start, end := ticketWindow(t, f, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))

	for name, at := range map[string]time.Time{"at the start": start, "at the end": end} {
		t.Run(name, func(t *testing.T) {
			found, err := serviceAt(t, f, at).LookupAtGate(context.Background(), code, f.event.ID)
			require.NoError(t, err)
			assert.Nil(t, found.Refusal)
			assert.True(t, found.Admissible)
		})
	}
}

func TestAnAlreadyUsedTicketSaysSoEvenOutsideItsWindow(t *testing.T) {
	// Spec 015 FR-018's precedence: "this ticket went through at 19:02" is the
	// fact the door acts on, and a ticket passed back over a fence the next
	// morning must not read as merely expired.
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)
	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)
	require.NoError(t, err)
	_, end := ticketWindow(t, f, time.Now().Add(-30*time.Hour), time.Now().Add(-24*time.Hour))

	found, err := serviceAt(t, f, end.Add(time.Hour)).
		LookupAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err)
	require.NotNil(t, found.Refusal)
	assert.Equal(t, ticket.RefusalAlreadyUsed, *found.Refusal)
}
