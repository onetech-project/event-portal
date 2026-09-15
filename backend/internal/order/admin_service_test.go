package order_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

// eventLookupAdapter mirrors what cmd/api wires: the order domain labels and
// filters its rows through the event domain's contract instead of JOINing across
// the boundary.
type eventLookupAdapter struct{ svc *event.Service }

func (a eventLookupAdapter) TicketTypeNames(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error) {
	return a.svc.TicketTypeNames(ctx, ids)
}

func (a eventLookupAdapter) TicketTypeIDsForEvent(ctx context.Context, eventID uuid.UUID) ([]uuid.UUID, error) {
	return a.svc.TicketTypeIDsForEvent(ctx, eventID)
}

func (a eventLookupAdapter) TicketTypeDisplays(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]order.TicketTypeDisplay, error) {
	records, err := a.svc.TicketTypeDisplays(ctx, ids)
	if err != nil {
		return nil, err
	}

	displays := make(map[uuid.UUID]order.TicketTypeDisplay, len(records))
	for id, record := range records {
		// A faithful copy of every field, matching cmd/api/adapters.go. A double
		// that silently drops fields agrees with an implementation that never
		// populated them.
		displays[id] = order.TicketTypeDisplay{
			TicketTypeName:  record.TicketTypeName,
			EventName:       record.EventName,
			EventSlug:       record.EventSlug,
			EventVenue:      record.EventVenue,
			EventAddress:    record.EventAddress,
			EventStartDate:  record.EventStartDate,
			EventEndDate:    record.EventEndDate,
			AdmissionStarts: record.AdmissionStarts,
		}
	}
	return displays, nil
}

func (a eventLookupAdapter) PackageDisplays(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]order.PackageDisplay, error) {
	records, err := a.svc.PackageDisplays(ctx, ids)
	if err != nil {
		return nil, err
	}
	displays := make(map[uuid.UUID]order.PackageDisplay, len(records))
	for id, record := range records {
		displays[id] = order.PackageDisplay{
			PackageName:     record.PackageName,
			EventName:       record.EventName,
			EventSlug:       record.EventSlug,
			EventVenue:      record.EventVenue,
			EventAddress:    record.EventAddress,
			EventStartDate:  record.EventStartDate,
			EventEndDate:    record.EventEndDate,
			AdmissionStarts: record.AdmissionStarts,
		}
	}
	return displays, nil
}

type adminOrderFixture struct {
	svc   *order.AdminService
	pool  *testsupport.Pool
	event testsupport.Event
	other testsupport.Event
	vip   testsupport.TicketType
	reg   testsupport.TicketType
}

func newAdminOrderFixture(t *testing.T) adminOrderFixture {
	t.Helper()
	pool := testsupport.RequirePool(t)

	events := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool), testsupport.DiscardLogger())
	svc := order.NewAdminService(order.NewRepository(pool), eventLookupAdapter{svc: events})

	main := testsupport.SeedEvent(t, pool, "main-event", "PUBLISHED")
	other := testsupport.SeedEvent(t, pool, "other-event", "PUBLISHED")

	return adminOrderFixture{
		svc:   svc,
		pool:  pool,
		event: main,
		other: other,
		reg:   testsupport.SeedTicketType(t, pool, main.ID, "Regular", "150000.00", 10),
		vip:   testsupport.SeedTicketType(t, pool, main.ID, "VIP", "500000.00", 5),
	}
}

// --- Orders ---------------------------------------------------------------

func TestAdminListOrdersReturnsTheContractFields(t *testing.T) {
	f := newAdminOrderFixture(t)
	ord := testsupport.SeedOrder(t, f.pool, "ORD-ADM1", "PAID")
	testsupport.SeedOrderItem(t, f.pool, ord.ID, f.reg.ID, 2)

	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "ORD-ADM1", page.Items[0].OrderNumber)
	assert.Equal(t, "PAID", page.Items[0].Status)
	assert.Equal(t, "Test Buyer", page.Items[0].BuyerName)
	assert.Equal(t, "buyer@example.com", page.Items[0].BuyerEmail)
	assert.Equal(t, "250000.00", page.Items[0].TotalAmount.String())
	assert.NotNil(t, page.Items[0].CreatedAt)
}

func TestAdminListOrdersReturnsAnEmptySliceNotNil(t *testing.T) {
	f := newAdminOrderFixture(t)

	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{})

	require.NoError(t, err)
	assert.NotNil(t, page.Items, "an empty list must serialize as [] not null")
	assert.Empty(t, page.Items)
}

func TestAdminListOrdersFiltersByStatus(t *testing.T) {
	f := newAdminOrderFixture(t)
	testsupport.SeedOrder(t, f.pool, "ORD-PAID", "PAID")
	testsupport.SeedOrder(t, f.pool, "ORD-PEND", "PENDING")
	testsupport.SeedOrder(t, f.pool, "ORD-CANC", "CANCELLED")

	paid := "PAID"
	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{Status: &paid})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "ORD-PAID", page.Items[0].OrderNumber)
}

func TestAdminListOrdersFiltersByEvent(t *testing.T) {
	f := newAdminOrderFixture(t)
	otherType := testsupport.SeedTicketType(t, f.pool, f.other.ID, "Other", "100000.00", 10)

	mine := testsupport.SeedOrder(t, f.pool, "ORD-MINE", "PAID")
	testsupport.SeedOrderItem(t, f.pool, mine.ID, f.reg.ID, 1)

	theirs := testsupport.SeedOrder(t, f.pool, "ORD-THEIRS", "PAID")
	testsupport.SeedOrderItem(t, f.pool, theirs.ID, otherType.ID, 1)

	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{EventID: &f.event.ID})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "ORD-MINE", page.Items[0].OrderNumber)
}

func TestAdminListOrdersCombinesFilters(t *testing.T) {
	f := newAdminOrderFixture(t)

	paidOrder := testsupport.SeedOrder(t, f.pool, "ORD-CP", "PAID")
	testsupport.SeedOrderItem(t, f.pool, paidOrder.ID, f.reg.ID, 1)

	pendingOrder := testsupport.SeedOrder(t, f.pool, "ORD-CQ", "PENDING")
	testsupport.SeedOrderItem(t, f.pool, pendingOrder.ID, f.reg.ID, 1)

	paid := "PAID"
	page, err := f.svc.ListOrders(context.Background(),
		order.OrderFilter{Status: &paid, EventID: &f.event.ID})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "ORD-CP", page.Items[0].OrderNumber)
}

func TestAdminListOrdersForAnEventWithNoTicketTypesReturnsNothing(t *testing.T) {
	f := newAdminOrderFixture(t)
	empty := testsupport.SeedEvent(t, f.pool, "no-types", "PUBLISHED")
	ord := testsupport.SeedOrder(t, f.pool, "ORD-X", "PAID")
	testsupport.SeedOrderItem(t, f.pool, ord.ID, f.reg.ID, 1)

	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{EventID: &empty.ID})

	require.NoError(t, err)
	assert.Empty(t, page.Items)
}

// --- Attendees ------------------------------------------------------------

// THIS TEST REPLACED `...ResolvesTheTicketTypeName`, WHOSE SUBJECT NO LONGER
// EXISTS (spec 027 FR-266, FR-267).
//
// That test seeded two attendees holding NO tickets and asserted the list
// resolved each one's ticket-type name and order number. All three of those
// things are gone: the rows (every row is an issued ticket now), the Ticket type
// NAME (the column carries a kind, so no name lookup happens at all) and the
// order number (nothing renders it).
//
// It is rewritten rather than deleted because the underlying question — does a
// row carry what the screen renders — is still worth asking.
func TestAdminListAttendeesCarriesWhatTheRowRenders(t *testing.T) {
	f := newAdminOrderFixture(t)
	ord := testsupport.SeedOrder(t, f.pool, "ORD-ATT", "PAID")
	andi := testsupport.SeedAttendee(t, f.pool, ord.ID, f.reg.ID, "Andi", "andi@example.com")
	testsupport.SeedTicket(t, f.pool, "ANDI234ABC", ord.ID, andi, "ACTIVE")

	page, err := f.svc.ListAttendees(context.Background(), order.AttendeeFilter{})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	row := page.Items[0]

	assert.Equal(t, "Andi", row.Name)
	assert.Equal(t, "andi@example.com", row.Email)
	assert.Equal(t, "ANDI234ABC", row.TicketCode)
	assert.Equal(t, "ACTIVE", row.TicketStatus)
	assert.False(t, row.IsPackage, "a plain ticket type is a Single, not a Bundle")
	assert.Nil(t, row.ValidatedAt, "nobody admitted this holder")
	assert.Empty(t, row.Scanner, "and so there is no scanner to name")
}

func TestAdminListAttendeesOmitsBookingsThatHoldNoTicket(t *testing.T) {
	// FR-266. An attendee slot is created at BOOKING, so this list used to return
	// people whose order never settled. Every column the surface renders is a
	// property of a ticket, and a booking that never settled belongs on Orders.
	f := newAdminOrderFixture(t)
	ord := testsupport.SeedOrder(t, f.pool, "ORD-MIXED", "PAID")
	withTicket := testsupport.SeedAttendee(t, f.pool, ord.ID, f.reg.ID, "Holder", "holder@example.com")
	testsupport.SeedTicket(t, f.pool, "HOLD234ABC", ord.ID, withTicket, "ACTIVE")

	pending := testsupport.SeedOrder(t, f.pool, "ORD-PENDING", "PENDING")
	testsupport.SeedAttendee(t, f.pool, pending.ID, f.reg.ID, "Nobody", "nobody@example.com")

	page, err := f.svc.ListAttendees(context.Background(), order.AttendeeFilter{})

	require.NoError(t, err)
	require.Len(t, page.Items, 1, "only the issued ticket is a row")
	assert.Equal(t, "Holder", page.Items[0].Name)

	// AND THE COUNT AGREES WITH THE ROWS. The pager reads `total`, so a count
	// still measuring slots would claim a second row the list cannot produce.
	assert.EqualValues(t, 1, page.Total)
}

func TestAdminListAttendeesFiltersByOrder(t *testing.T) {
	f := newAdminOrderFixture(t)
	first := testsupport.SeedOrder(t, f.pool, "ORD-A1", "PAID")
	second := testsupport.SeedOrder(t, f.pool, "ORD-A2", "PAID")
	// Each slot needs an ISSUED TICKET to be a row at all (FR-266).
	andi := testsupport.SeedAttendee(t, f.pool, first.ID, f.reg.ID, "Andi", "andi@example.com")
	sari := testsupport.SeedAttendee(t, f.pool, second.ID, f.reg.ID, "Sari", "sari@example.com")
	testsupport.SeedTicket(t, f.pool, "ANDI234ABC", first.ID, andi, "ACTIVE")
	testsupport.SeedTicket(t, f.pool, "SARI234ABC", second.ID, sari, "ACTIVE")

	page, err := f.svc.ListAttendees(context.Background(),
		order.AttendeeFilter{OrderID: &first.ID})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "Andi", page.Items[0].Name)
}

func TestAdminListAttendeesFiltersByEvent(t *testing.T) {
	f := newAdminOrderFixture(t)
	otherType := testsupport.SeedTicketType(t, f.pool, f.other.ID, "Other", "100000.00", 10)

	ord := testsupport.SeedOrder(t, f.pool, "ORD-EV", "PAID")
	mine := testsupport.SeedAttendee(t, f.pool, ord.ID, f.reg.ID, "Mine", "mine@example.com")
	theirs := testsupport.SeedAttendee(t, f.pool, ord.ID, otherType.ID, "Theirs", "theirs@example.com")
	testsupport.SeedTicket(t, f.pool, "MINE234ABC", ord.ID, mine, "ACTIVE")
	testsupport.SeedTicket(t, f.pool, "THRS234ABC", ord.ID, theirs, "ACTIVE")

	page, err := f.svc.ListAttendees(context.Background(),
		order.AttendeeFilter{EventID: &f.event.ID})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "Mine", page.Items[0].Name)
}

func TestAdminListAttendeesReturnsAnEmptySliceNotNil(t *testing.T) {
	f := newAdminOrderFixture(t)

	page, err := f.svc.ListAttendees(context.Background(), order.AttendeeFilter{})

	require.NoError(t, err)
	assert.NotNil(t, page.Items)
	assert.Empty(t, page.Items)
}

// --- Spec 022 US4: registrations are ordinary records here -------------------

// A registration arranged through the REAL registration path, then read back
// through the admin lists. Arranged rather than seeded because a direct INSERT
// would not exercise the write path under test and, per AGENTS.md, would make
// the setup lie about what the system actually produces.
func newAdminRegistrationFixture(t *testing.T) (adminOrderFixture, registrationFixture) {
	t.Helper()
	rf := newRegistrationFixture(t, 5)
	require.NoError(t, rf.svc.RegisterFree(context.Background(), rf.ticket.ID, rf.request()))
	rf.svc.WaitForRegistrationFulfillment()

	events := event.NewService(rf.pool, event.NewRepository(rf.pool),
		order.NewRepository(rf.pool), testsupport.DiscardLogger())
	admin := order.NewAdminService(order.NewRepository(rf.pool), eventLookupAdapter{svc: events})

	return adminOrderFixture{svc: admin, pool: rf.pool, event: rf.event}, rf
}

// FR-033 / US4 scenario 1. Since spec 022, PAID no longer implies money moved: a
// registration is written directly at PAID with a zero total. An admin surface
// that reads the status alone will report a free registration as revenue, so the
// origin has to be legible on the row itself rather than inferred.
func TestAdminListOrdersMarksARegistrationAsSuchWithAZeroTotal(t *testing.T) {
	f, _ := newAdminRegistrationFixture(t)

	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	row := page.Items[0]

	assert.Equal(t, "PAID", row.Status)
	assert.True(t, row.IsRegistration,
		"a status of PAID is not enough to tell a registration from a sale")
	assert.Equal(t, "0.00", row.TotalAmount.String())
}

// The other half of the same rule: a PURCHASE must not be labelled a
// registration. Asserting only the positive would pass against a field hardcoded
// true.
func TestAdminListOrdersDoesNotMarkAPurchaseAsARegistration(t *testing.T) {
	f := newAdminOrderFixture(t)
	ord := testsupport.SeedOrder(t, f.pool, "ORD-BOUGHT", "PAID")
	testsupport.SeedOrderItem(t, f.pool, ord.ID, f.reg.ID, 1)

	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.False(t, page.Items[0].IsRegistration)
}

// FR-053, and the reason it exists: the registrant is never shown the address
// their e-ticket went to (FR-039), so an operator helping someone who never
// received it has a NAME and at best a guess at the address. A lookup demanding
// the exact address is not a recovery route.
// THE SURFACE MOVED; THE REQUIREMENT DID NOT (spec 027 FR-270).
//
// This test used to search the ATTENDEE list by "example.com" and assert the
// registrant came back. FR-270 narrows that list to the holder's NAME and the
// TICKET CODE, so the email half of spec 022 FR-053's recovery route now runs
// through the ORDERS list — whose search already covers `buyer_email`, and whose
// registration orders carry the registrant as their buyer.
//
// Both halves are asserted here, together, because the requirement is only met
// if the route survives SOMEWHERE. A version of this test that only checked the
// attendee list had stopped matching would pass while FR-053 was broken.
func TestOperatorCanStillFindARegistrationByPartialNameOrEmail(t *testing.T) {
	f, _ := newAdminRegistrationFixture(t)

	// The registration fixture writes the attendee slot but issues no ticket —
	// fulfilment runs through a service this fixture does not wire. Since FR-266
	// only issued tickets are rows, the ticket is seeded here so the registrant
	// has one. The subject is the SEARCH, not how the ticket came to exist.
	var orderID, attendeeID uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT a.order_id, a.id FROM attendees a LIMIT 1`).Scan(&orderID, &attendeeID))
	testsupport.SeedTicket(t, f.pool, "REGT234ABC", orderID, attendeeID, "ACTIVE")

	// The name still finds them on the Attendance Overview.
	for _, term := range []string{"Halo", "halo", "REGISTRANT"} {
		t.Run("attendees/"+term, func(t *testing.T) {
			search := term
			page, err := f.svc.ListAttendees(context.Background(),
				order.AttendeeFilter{Search: &search})

			require.NoError(t, err)
			require.Len(t, page.Items, 1, "a partial, case-insensitive name must find the registrant")
			assert.Equal(t, "Halo Registrant", page.Items[0].Name)
		})
	}

	// The ADDRESS no longer does, and that is the intended answer rather than a
	// regression.
	t.Run("attendees/email is no longer matched", func(t *testing.T) {
		search := "example.com"
		page, err := f.svc.ListAttendees(context.Background(),
			order.AttendeeFilter{Search: &search})

		require.NoError(t, err)
		assert.Empty(t, page.Items, "FR-270 removed email matching from this list")
	})

	// And this is where FR-053 lives now.
	t.Run("orders/email still finds the registration", func(t *testing.T) {
		search := "example.com"
		page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{Search: &search})

		require.NoError(t, err)
		require.NotEmpty(t, page.Items,
			"spec 022 FR-053 requires an operator to find a registration by partial email")
		assert.True(t, page.Items[0].IsRegistration,
			"and to see it has no receipt to resend")
	})
}

func TestAttendeeSearchMatchesTheTicketCode(t *testing.T) {
	// FR-270's other half: the code an operator can read off a ticket or a
	// screenshot is the identifier this list is searched by.
	f := newAdminOrderFixture(t)
	ord := testsupport.SeedOrder(t, f.pool, "ORD-CODE", "PAID")
	holder := testsupport.SeedAttendee(t, f.pool, ord.ID, f.reg.ID, "Codey", "codey@example.com")
	testsupport.SeedTicket(t, f.pool, "FINDME234A", ord.ID, holder, "ACTIVE")

	partial := "FINDME"
	page, err := f.svc.ListAttendees(context.Background(), order.AttendeeFilter{Search: &partial})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "FINDME234A", page.Items[0].TicketCode)
}

func TestOperatorSearchExcludesNonMatchingRegistrants(t *testing.T) {
	f, _ := newAdminRegistrationFixture(t)

	absent := "nobody-by-that-name"
	page, err := f.svc.ListAttendees(context.Background(), order.AttendeeFilter{Search: &absent})

	require.NoError(t, err)
	assert.Empty(t, page.Items)
	assert.Equal(t, int64(0), page.Total, "and the count must agree with the rows, not with an unfiltered read")
}

// The count and the rows come from two queries whose WHERE clauses must stay
// identical (order.sql says so beside them). A search applied to one and not the
// other shows an operator "3 results" above a single row, or pages them into
// emptiness.
func TestOperatorSearchFiltersTheCountAndTheRowsTogether(t *testing.T) {
	f, _ := newAdminRegistrationFixture(t)

	search := "Halo"
	page, err := f.svc.ListOrders(context.Background(), order.OrderFilter{Search: &search})

	require.NoError(t, err)
	assert.Equal(t, int64(len(page.Items)), page.Total,
		"the paired count query must carry the same filter as the row query")
}
