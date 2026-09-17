package ticket_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/testsupport"
)

// Spec 029 research R5: the two reads the visitor surface asks of the ticket
// domain. Database-backed, because the answers ARE the status predicates.

func TestALiveTicketMakesAnAddressAVisitor(t *testing.T) {
	f := newTicketFixture(t)
	testsupport.SeedTicket(t, f.pool, "TIX-LIVE-1", f.orderID, f.attendee, "ACTIVE")

	holds, err := f.repo.EmailHoldsLiveTicketAt(context.Background(), f.event.ID, "budi@example.com")
	require.NoError(t, err)
	assert.True(t, holds, "an ACTIVE ticket holder is a visitor")

	admitted, err := f.repo.EmailAdmittedAt(context.Background(), f.event.ID, "budi@example.com")
	require.NoError(t, err)
	assert.False(t, admitted, "an ACTIVE ticket has not been through the gate")
}

func TestAnAdmittedTicketCountsAsBothLiveAndAdmitted(t *testing.T) {
	f := newTicketFixture(t)
	testsupport.SeedTicket(t, f.pool, "TIX-USED-1", f.orderID, f.attendee, "USED")

	holds, err := f.repo.EmailHoldsLiveTicketAt(context.Background(), f.event.ID, "budi@example.com")
	require.NoError(t, err)
	assert.True(t, holds)

	admitted, err := f.repo.EmailAdmittedAt(context.Background(), f.event.ID, "budi@example.com")
	require.NoError(t, err)
	assert.True(t, admitted)
}

func TestARevokedTicketAloneDoesNotMakeAVisitor(t *testing.T) {
	f := newTicketFixture(t)
	testsupport.SeedTicket(t, f.pool, "TIX-REVOKED-1", f.orderID, f.attendee, "REVOKED")

	holds, err := f.repo.EmailHoldsLiveTicketAt(context.Background(), f.event.ID, "budi@example.com")
	require.NoError(t, err)
	assert.False(t, holds, "a withdrawn ticket must not admit a visitor")

	// FR-114's own question is unchanged: an admin may still correct this person.
	anyTicket, err := f.repo.EmailHoldsTicketAtEvent(context.Background(), f.event.ID, "budi@example.com")
	require.NoError(t, err)
	assert.True(t, anyTicket)
}

func TestATicketAtAnotherEventDoesNotCount(t *testing.T) {
	f := newTicketFixture(t)
	testsupport.SeedTicket(t, f.pool, "TIX-OTHER-1", f.orderID, f.attendee, "USED")
	other := testsupport.SeedEvent(t, f.pool, "another-night", "PUBLISHED")

	holds, err := f.repo.EmailHoldsLiveTicketAt(context.Background(), other.ID, "budi@example.com")
	require.NoError(t, err)
	assert.False(t, holds)

	admitted, err := f.repo.EmailAdmittedAt(context.Background(), other.ID, "budi@example.com")
	require.NoError(t, err)
	assert.False(t, admitted)
}
