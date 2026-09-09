package points_test

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// Spec 027, FR-170. The evening has an ORDER: a gate keeper admits the holder,
// and only then may a tenant sell to them or a booth award them.
//
// Before migration 000026 the till and the booth resolved a ticket and never
// looked at its status. A code that had never been presented at the entrance —
// screenshotted from a confirmation email, forwarded to a friend, or simply
// belonging to someone still queueing outside — earned points at full value,
// and the leaderboard is the prize. These tests are that hole.

// notAdmitted rebuilds the fixture's service over a holder who has NOT been
// through the gate, and re-seeds the underlying ticket to match.
//
// The row is updated as well as the stub because the stub is the HOP, not the
// data (see stubTickets): a test whose database disagrees with its stub is
// asserting on the stub alone, and would keep passing after the real query
// stopped returning a status at all.
func (f fixture) notAdmitted(t *testing.T) fixture {
	t.Helper()

	_, err := f.pool.Exec(context.Background(),
		`UPDATE tickets
		    SET status_id = (SELECT id FROM master_ticket_status WHERE name = 'ACTIVE')
		  WHERE ticket_code = $1`, f.code)
	require.NoError(t, err)

	var status string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT ms.name FROM tickets t
		   JOIN master_ticket_status ms ON ms.id = t.status_id
		  WHERE t.ticket_code = $1`, f.code).Scan(&status))
	require.Equal(t, "ACTIVE", status, "the fixture must actually be un-admitted")

	out := f
	out.svc = points.NewService(f.pool, f.repo, stubTickets{holder: points.TicketHolder{
		TicketID: f.ticketID(t), TicketCode: f.code, EventID: f.eventID,
		Email: f.email, Name: "Ada", Admitted: false,
	}}, &noRanking{}, testsupport.DiscardLogger())
	return out
}

func requireNotAdmitted(t *testing.T, err error) {
	t.Helper()
	require.Error(t, err)

	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "got %T: %v", err, err)
	assert.Equal(t, apperr.CodeTicketNotAdmitted, appErr.Code)
	// A CONFLICT, not a 404. The ticket is real and the cashier must be told
	// something they can act on — "not recognised" would send a paying customer
	// away instead of to the entrance.
	assert.Equal(t, http.StatusConflict, appErr.HTTPStatus)
	// The sentence itself, because it is the whole value of the refusal: the
	// operator's next action is in it.
	assert.Contains(t, appErr.Message, "entrance")
}

func TestATillRefusesATicketThatHasNotBeenThroughTheGate(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t)

	_, err := f.sale(t, "25000")

	requireNotAdmitted(t, err)
}

func TestARefusedSaleWritesNothingAtAll(t *testing.T) {
	// The refusal is worth nothing if it lands after the ledger entry. Asserted
	// on the TABLES rather than on the returned error, because a sale that
	// wrote a transaction and then failed would still return an error.
	f := newFixture(t, &noRanking{}).notAdmitted(t)

	_, err := f.sale(t, "25000")
	require.Error(t, err)

	assert.Equal(t, 0, f.count(t, "tenant_transactions"))
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))
	assert.True(t, f.balance(t).IsZero(), "balance moved: %s", f.balance(t))
}

func TestALookupRefusesBeforeACashierCanEnterAnAmount(t *testing.T) {
	// The till resolves the ticket first and shows the holder's name. Refusing
	// only at submit would let a cashier serve the customer, ring the sale up,
	// and be told at the end — so the refusal belongs to the lookup too.
	f := newFixture(t, &noRanking{}).notAdmitted(t)

	_, err := f.svc.ResolveTicket(context.Background(), f.eventID, f.code)

	requireNotAdmitted(t, err)
}

func TestABoothRefusesATicketThatHasNotBeenThroughTheGate(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t)

	var booth uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Ring Toss', $2) RETURNING id`,
		f.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	_, err := f.award(t, booth)

	requireNotAdmitted(t, err)
}

func TestARefusedAwardDoesNotSpendTheVisitorsOneGo(t *testing.T) {
	// FR-100's claim row IS the allowance, and a refused award must leave none
	// behind.
	//
	// Stated as an OUTCOME rather than as a claim about ordering, because it
	// cannot tell the two apart: the guard currently runs before the
	// transaction opens, so nothing is taken at all, but a guard moved inside
	// the transaction would roll the claim back and this would still pass. What
	// it does pin is the thing that matters to the visitor — being turned away
	// at a booth does not cost them their one go at it.
	f := newFixture(t, &noRanking{}).notAdmitted(t)

	var booth uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Ring Toss', $2) RETURNING id`,
		f.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	_, err := f.award(t, booth)
	require.Error(t, err)

	var claims int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM booth_ticket_awards WHERE booth_id = $1`, booth).Scan(&claims))
	assert.Equal(t, 0, claims, "a refused award consumed the visitor's allowance")
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))
}

func TestAdmissionIsCheckedOnTheTicketAndNotOnTheAddress(t *testing.T) {
	// The same visitor, admitted, earns normally — so the refusals above are
	// the gate and not some other breakage in the fixture. Without this, a
	// service that refused EVERY sale would pass all five tests above.
	f := newFixture(t, &noRanking{})

	_, err := f.sale(t, "25000")

	require.NoError(t, err)
	assert.Equal(t, 1, f.count(t, "tenant_transactions"))
}
