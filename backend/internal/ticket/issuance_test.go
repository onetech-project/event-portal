package ticket_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/internal/ticket"
)

// IssueTicketsForOrder is what the payment webhook's post-payment goroutine
// calls. It differs from GenerateForOrder in one respect that matters: it does
// not take the attendee list, it goes and gets it. That indirection is the whole
// point of the entry point, and it is where a wrong or missing collaborator
// turns "the guest paid" into "the guest has no tickets".

// stubAttendees is the order domain's side of the AttendeeProvider contract,
// stubbed here so the failure modes — an error, an empty order — are reachable
// without arranging them in the database.
type stubAttendees struct {
	ids []uuid.UUID
	err error
	// calls counts lookups, so an idempotent re-issue can be told apart from one
	// that never consulted the provider at all.
	calls int
}

func (s *stubAttendees) AttendeeIDsForOrder(context.Context, uuid.UUID) ([]uuid.UUID, error) {
	s.calls++
	if s.err != nil {
		return nil, s.err
	}
	return s.ids, nil
}

func TestIssueTicketsForOrderIssuesOnePerAttendee(t *testing.T) {
	f := newTicketFixture(t)
	ctx := context.Background()

	second := testsupport.SeedAttendee(t, f.pool, f.orderID, f.ttype.ID, "Sari", "sari@example.com")
	provider := &stubAttendees{ids: []uuid.UUID{f.attendee, second}}
	svc := ticket.NewService(f.pool, f.repo, provider, testsupport.DiscardLogger())

	require.NoError(t, svc.IssueTicketsForOrder(ctx, f.orderID))

	issued, err := f.repo.ListByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	assert.Len(t, issued, 2)
	assert.Equal(t, 1, provider.calls)
}

// The webhook is delivered more than once. A second call must leave the first
// call's tickets exactly as they are — a guest holding a code that was silently
// replaced cannot get through the door.
func TestIssueTicketsForOrderIsIdempotent(t *testing.T) {
	f := newTicketFixture(t)
	ctx := context.Background()

	provider := &stubAttendees{ids: []uuid.UUID{f.attendee}}
	svc := ticket.NewService(f.pool, f.repo, provider, testsupport.DiscardLogger())

	require.NoError(t, svc.IssueTicketsForOrder(ctx, f.orderID))
	first, err := f.repo.ListByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	require.Len(t, first, 1)

	require.NoError(t, svc.IssueTicketsForOrder(ctx, f.orderID))

	second, err := f.repo.ListByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	require.Len(t, second, 1, "a redelivered webhook must not mint a second set")
	assert.Equal(t, first[0].TicketCode, second[0].TicketCode,
		"the code the guest already holds survives the second call")
}

// Without a provider the entry point cannot know who to issue to. It refuses
// loudly rather than issuing zero tickets and reporting success, which would
// leave a paid order silently ticketless.
func TestIssueTicketsForOrderRefusesWithoutAnAttendeeProvider(t *testing.T) {
	f := newTicketFixture(t)

	svc := ticket.NewService(f.pool, f.repo, nil, testsupport.DiscardLogger())

	err := svc.IssueTicketsForOrder(context.Background(), f.orderID)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "attendee provider")

	issued, listErr := f.repo.ListByOrderID(context.Background(), f.orderID)
	require.NoError(t, listErr)
	assert.Empty(t, issued)
}

// A failing lookup propagates. Swallowing it would report success for an order
// whose tickets were never written.
func TestIssueTicketsForOrderPropagatesALookupFailure(t *testing.T) {
	f := newTicketFixture(t)

	boom := errors.New("attendee lookup unavailable")
	svc := ticket.NewService(f.pool, f.repo, &stubAttendees{err: boom}, testsupport.DiscardLogger())

	err := svc.IssueTicketsForOrder(context.Background(), f.orderID)

	require.ErrorIs(t, err, boom)

	issued, listErr := f.repo.ListByOrderID(context.Background(), f.orderID)
	require.NoError(t, listErr)
	assert.Empty(t, issued)
}

// An order with no attendees issues nothing and succeeds. There is no ticket to
// mint, which is a completed no-op rather than a failure — the webhook must not
// be told to retry something that has nothing left to do.
func TestIssueTicketsForOrderIssuesNothingForAnOrderWithNoAttendees(t *testing.T) {
	f := newTicketFixture(t)
	ctx := context.Background()

	empty := testsupport.SeedOrder(t, f.pool, "ORD-NO-ATTENDEES", "PAID")
	svc := ticket.NewService(f.pool, f.repo, &stubAttendees{}, testsupport.DiscardLogger())

	require.NoError(t, svc.IssueTicketsForOrder(ctx, empty.ID))

	issued, err := f.repo.ListByOrderID(ctx, empty.ID)
	require.NoError(t, err)
	assert.Empty(t, issued)
}

// GenerateForOrder returns an empty slice, never nil, for an order with no
// attendees: the caller ranges over it.
func TestGenerateForOrderReturnsAnEmptySliceForNoAttendees(t *testing.T) {
	f := newTicketFixture(t)

	svc := newTicketService(t, f)
	issued, err := svc.GenerateForOrder(context.Background(), f.orderID, nil)

	require.NoError(t, err)
	assert.NotNil(t, issued)
	assert.Empty(t, issued)
}

// ListDetailsByOrderID is what the ticket PDF prints. It reads the STORED codes
// rather than generating any, which is why an admin resend reproduces the same
// document the guest already received rather than a new one.
func TestListDetailsByOrderIDReturnsWhatThePDFPrints(t *testing.T) {
	f := newTicketFixture(t)
	ctx := context.Background()

	svc := newTicketService(t, f)
	issued, err := svc.GenerateForOrder(ctx, f.orderID, []uuid.UUID{f.attendee})
	require.NoError(t, err)
	require.Len(t, issued, 1)

	details, err := f.repo.ListDetailsByOrderID(ctx, f.orderID)

	require.NoError(t, err)
	require.Len(t, details, 1)
	d := details[0]
	assert.Equal(t, issued[0].TicketCode, d.TicketCode, "the stored code, not a fresh one")
	assert.Equal(t, ticket.StatusActive, d.Status)
	assert.Equal(t, "Budi Santoso", d.AttendeeName)
	assert.Equal(t, "budi@example.com", d.AttendeeEmail)
	assert.Equal(t, "Regular", d.TicketTypeName)
	assert.NotEmpty(t, d.EventName, "the PDF prints the event, resolved in the same query")
	assert.NotEmpty(t, d.Venue)
	assert.False(t, d.EventStart.IsZero())
	assert.False(t, d.EventEnd.IsZero())

	// Called twice, it returns the same codes: the read is not a generator.
	again, err := f.repo.ListDetailsByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	assert.Equal(t, details, again)
}

// An order with no tickets yields an empty slice rather than nil, so the PDF
// path can range over it without a guard.
func TestListDetailsByOrderIDIsEmptyBeforeIssuance(t *testing.T) {
	f := newTicketFixture(t)

	details, err := f.repo.ListDetailsByOrderID(context.Background(), f.orderID)

	require.NoError(t, err)
	assert.NotNil(t, details)
	assert.Empty(t, details)
}

// CountByOrderID lets the post-payment path skip an order it already processed.
func TestCountByOrderIDTracksIssuance(t *testing.T) {
	f := newTicketFixture(t)
	ctx := context.Background()

	before, err := f.repo.CountByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	assert.Equal(t, 0, before)

	second := testsupport.SeedAttendee(t, f.pool, f.orderID, f.ttype.ID, "Sari", "sari@example.com")
	_, err = newTicketService(t, f).GenerateForOrder(ctx, f.orderID, []uuid.UUID{f.attendee, second})
	require.NoError(t, err)

	after, err := f.repo.CountByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	assert.Equal(t, 2, after)
}
