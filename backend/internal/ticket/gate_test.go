package ticket_test

import (
	"context"
	"testing"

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

	resp, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err)
	assert.Equal(t, code, resp.TicketCode)
	assert.Equal(t, ticket.StatusUsed, resp.Status)
}

func TestATicketFromAnotherEventIsNotFoundAtThisGate(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)
	code := issuedTicket(t, f)

	other := testsupport.SeedEvent(t, f.pool, "other-gate-"+uuid.NewString()[:8], "PUBLISHED")

	_, err := svc.MarkUsedAtGate(context.Background(), code, other.ID)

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

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID)
	require.NoError(t, err)

	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID)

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

	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID)

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, 409, appErr.HTTPStatus)
	assert.Contains(t, appErr.Message, "revoked")
}

func TestAnUnknownCodeIsRefusedAtTheGate(t *testing.T) {
	f := newTicketFixture(t)
	svc := newTicketService(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), "GHOST234AB", f.event.ID)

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

	resp, err := svc.MarkUsed(context.Background(), code)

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

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID)
	require.NoError(t, err)

	found, err := svc.LookupAtGate(context.Background(), code, f.event.ID)

	require.NoError(t, err)
	assert.Equal(t, ticket.StatusUsed, found.Status)
	assert.False(t, found.Admissible, "an admitted ticket must not offer the button")
	require.NotNil(t, found.UsedAt, "the screen has nothing to show without this")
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
}
