package order_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/testsupport"
)

// The orders and attendees list summaries (spec 027 FR-234, FR-235).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE ASYMMETRY IS THE SUBJECT. The counts must narrow with the search and the
// event filter — so the cards agree with the rows beneath them — and must NOT
// narrow with the status filter, which is how an operator switches between
// statuses.
//
// BOTH HALVES ARE ASSERTED, because each alone is satisfied by a wrong
// implementation: one that ignored every filter passes the status half, and one
// that honoured every filter passes the search half.
// ─────────────────────────────────────────────────────────────────────────────

type summaryBody struct {
	Statuses []struct {
		Status string `json:"status"`
		Total  int64  `json:"total"`
	} `json:"statuses"`
	TicketHolders int64  `json:"ticket_holders"`
	GrossRevenue  string `json:"gross_revenue"`
	NetRevenue    string `json:"net_revenue"`
	SettledOrders int64  `json:"settled_orders"`
}

func readSummary(t *testing.T, e *echo.Echo, path string) summaryBody {
	t.Helper()
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var body summaryBody
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &body))
	return body
}

// countFor returns -1 when a status is ABSENT, which is itself a failure: the
// service zero-fills from the master list precisely so a status holding nothing
// still reports 0 (FR-234).
func countFor(body summaryBody, status string) int64 {
	for _, s := range body.Statuses {
		if s.Status == status {
			return s.Total
		}
	}
	return -1
}

func TestTheOrderSummaryZeroFillsEveryStatus(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	body := readSummary(t, e, "/api/v1/super-admin/orders/summary")

	for _, status := range []string{"PENDING", "PAID", "CANCELLED", "EXPIRED"} {
		assert.Equal(t, int64(0), countFor(body, status),
			"%s must report 0 rather than being absent from the card row", status)
	}
}

// THE HALF THAT CATCHES AN IMPLEMENTATION HONOURING EVERY FILTER.
//
// Selecting a status must leave all four counts standing, or the cards stop
// being usable for switching between statuses and three zeroes read as missing
// data.
func TestTheOrderSummaryIgnoresTheStatusFilter(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	testsupport.SeedOrder(t, f.pool, "ORD-SUM-P1", "PENDING")
	testsupport.SeedOrder(t, f.pool, "ORD-SUM-A1", "PAID")
	testsupport.SeedOrder(t, f.pool, "ORD-SUM-A2", "PAID")

	unfiltered := readSummary(t, e, "/api/v1/super-admin/orders/summary")
	filtered := readSummary(t, e, "/api/v1/super-admin/orders/summary?status=PAID")

	assert.Equal(t, unfiltered.Statuses, filtered.Statuses)
	assert.Equal(t, int64(1), countFor(filtered, "PENDING"),
		"the other statuses stay visible so an operator can see what they would switch to")
}

// THE HALF THAT CATCHES AN IMPLEMENTATION IGNORING EVERY FILTER.
func TestTheOrderSummaryFollowsTheSearch(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	testsupport.SeedOrder(t, f.pool, "ORD-SUM-P1", "PENDING")

	unfiltered := readSummary(t, e, "/api/v1/super-admin/orders/summary")
	narrowed := readSummary(t, e,
		"/api/v1/super-admin/orders/summary?search=zzz-matches-nothing")

	require.Equal(t, int64(1), countFor(unfiltered, "PENDING"))
	assert.Equal(t, int64(0), countFor(narrowed, "PENDING"),
		"a search matching nothing must empty the cards, not leave them reporting the whole set")
}

// A free registration is an order that SETTLED, so it is counted here — while
// FR-233's revenue figures exclude it because those measure money. The
// divergence is deliberate; this pins the half that lives on this surface.
func TestTheOrderSummaryCountsAFreeRegistrationAsPaid(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "sum-registration", "PUBLISHED")
	// `is_visible = FALSE` is what makes an order carrying it a REGISTRATION;
	// containment guarantees such a type can never be bought or bundled.
	invite := testsupport.SeedRegistrationTicketType(t, f.pool, ev.ID, "Invitation", 5)

	order := testsupport.SeedOrder(t, f.pool, "ORD-SUM-REG", "PAID")
	testsupport.SeedOrderItem(t, f.pool, order.ID, invite.ID, 1)

	body := readSummary(t, e, "/api/v1/super-admin/orders/summary")

	assert.Equal(t, int64(1), countFor(body, "PAID"),
		"the cards count transactions; a registration is an order that settled")
}

// --- Revenue (spec 027 FR-242, SC-028, SC-029) --------------------------------

// seedPricedOrder seeds an order with BOTH money columns set.
//
// `testsupport.SeedOrder` leaves `orders.subtotal` NULL — legitimate, because
// the column is nullable for orders predating fees (migration 0010) — and SUM
// skips NULLs, so an order seeded that way reports a gross with no net. Every
// revenue assertion below needs the shape a real booking has.
func seedPricedOrder(t *testing.T, f adminOrderFixture, number, status, total, subtotal string) testsupport.Order {
	t.Helper()
	order := testsupport.SeedOrder(t, f.pool, number, status)
	_, err := f.pool.Exec(context.Background(),
		`UPDATE orders SET total_amount = $2, subtotal = $3 WHERE id = $1`,
		order.ID, total, subtotal)
	require.NoError(t, err)
	return order
}

// ═════════════════════════════════════════════════════════════════════════════
// THE COUNTS AND THE REVENUE TAKE DIFFERENT FILTER SETS, AND BOTH HALVES ARE
// ASSERTED IN ONE TEST OVER ONE FIXTURE.
//
// Split across two tests this proves much less: each half alone is satisfied by
// an implementation that passes the status filter to both reads, or to neither.
// Together they pin the asymmetry itself, which is the requirement (FR-242).
// ═════════════════════════════════════════════════════════════════════════════
func TestTheRevenueRespectsTheStatusFilterWhileTheCountsIgnoreIt(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	seedPricedOrder(t, f, "ORD-REV-PAID", "PAID", "250000.00", "225000.00")
	seedPricedOrder(t, f, "ORD-REV-PEND", "PENDING", "400000.00", "360000.00")

	unfiltered := readSummary(t, e, "/api/v1/super-admin/orders/summary")
	pending := readSummary(t, e, "/api/v1/super-admin/orders/summary?status=PENDING")

	// The COUNTS do not move. Selecting PENDING must leave PAID reporting 1, or
	// the cards stop being usable for switching between statuses.
	assert.Equal(t, unfiltered.Statuses, pending.Statuses,
		"the counts must not narrow with the status filter")
	assert.Equal(t, int64(1), countFor(pending, "PAID"))

	// The REVENUE does move, and to zero — those rows exist and none has paid.
	assert.Equal(t, "250000.00", unfiltered.GrossRevenue)
	assert.Equal(t, "225000.00", unfiltered.NetRevenue)
	assert.Equal(t, int64(1), unfiltered.SettledOrders)

	assert.Equal(t, "0.00", pending.GrossRevenue,
		"filtering to PENDING must report no money taken, not the pending totals")
	assert.Equal(t, "0.00", pending.NetRevenue)
	assert.Equal(t, int64(0), pending.SettledOrders)
}

// SC-029. THE PAID CARD AND THE REVENUE CARD DISAGREE, AND BOTH ARE RIGHT.
//
// A free registration is an order that settled, so it is counted; it moved no
// money, so it is excluded from both revenue figures. A change that made the
// two agree would have to break one of them — which is why the gap is asserted
// here rather than left as a comment somewhere.
func TestAFreeRegistrationIsCountedAsPaidAndExcludedFromRevenue(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "rev-registration", "PUBLISHED")
	sold := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "250000.00", 10)
	// `is_visible = FALSE` is what makes an order carrying it a REGISTRATION.
	invite := testsupport.SeedRegistrationTicketType(t, f.pool, ev.ID, "Invitation", 5)

	purchase := seedPricedOrder(t, f, "ORD-REV-BUY", "PAID", "250000.00", "225000.00")
	testsupport.SeedOrderItem(t, f.pool, purchase.ID, sold.ID, 1)

	// A registration settles to PAID with a zero total, like the real path.
	giveaway := seedPricedOrder(t, f, "ORD-REV-FREE", "PAID", "0.00", "0.00")
	testsupport.SeedOrderItem(t, f.pool, giveaway.ID, invite.ID, 1)

	body := readSummary(t, e, "/api/v1/super-admin/orders/summary")

	assert.Equal(t, int64(2), countFor(body, "PAID"),
		"the cards count transactions; a registration is an order that settled")
	assert.Equal(t, int64(1), body.SettledOrders,
		"the revenue count excludes it; the gap between the two IS the registrations")
	assert.Equal(t, "250000.00", body.GrossRevenue)
	assert.Equal(t, "225000.00", body.NetRevenue)
}

// The exclusion is a DERIVATION, not a zero-total check. An order carrying an
// invisible ticket type is excluded even when it somehow carries a total — if
// it were a total check, a mispriced giveaway would be booked as income.
func TestTheRevenueExcludesARegistrationEvenWhenItCarriesATotal(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "rev-derivation", "PUBLISHED")
	invite := testsupport.SeedRegistrationTicketType(t, f.pool, ev.ID, "Invitation", 5)

	order := seedPricedOrder(t, f, "ORD-REV-ODD", "PAID", "99000.00", "90000.00")
	testsupport.SeedOrderItem(t, f.pool, order.ID, invite.ID, 1)

	body := readSummary(t, e, "/api/v1/super-admin/orders/summary")

	assert.Equal(t, "0.00", body.GrossRevenue,
		"the exclusion follows the ticket type's visibility, never the amount")
	assert.Equal(t, int64(0), body.SettledOrders)
	assert.Equal(t, int64(1), countFor(body, "PAID"))
}

// THE LIST HOLDS ISSUED TICKETS AND NOTHING ELSE (FR-266).
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS TEST ASSERTED THE EXACT OPPOSITE UNTIL 2026-09-14, AND WAS RIGHT TO.
//
// It was called `...KeepsSlotsWithNoTicketAndReportsANilStatus`, it had been
// confirmed RED against an INNER JOIN, and its comment called that join "a
// data-loss bug that reads as a filtering preference". All of that was correct
// for a list of ATTENDEES.
//
// FR-266 makes this a list of TICKETS. Every column the surface renders — the
// code, the admission time, the scanner, the status — belongs to a ticket, and
// the status vocabulary has no word for a row holding none. A booking that never
// settled is on the ORDERS page, which is the surface that can act on it.
//
// The test is inverted rather than deleted, so the reversal is visible to anyone
// who comes looking for the behaviour the old name promised.
// ─────────────────────────────────────────────────────────────────────────────
func TestTheAttendeeListHoldsOnlyIssuedTickets(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "attendee-status", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "1000.00", 10)

	paid := testsupport.SeedOrder(t, f.pool, "ORD-ATT-PAID", "PAID")
	testsupport.SeedOrderItem(t, f.pool, paid.ID, tt.ID, 1)
	held := testsupport.SeedAttendee(t, f.pool, paid.ID, tt.ID, "Holder", "holder@example.test")
	testsupport.SeedTicket(t, f.pool, "TIX-ATT-1", paid.ID, held, "ACTIVE")

	dead := testsupport.SeedOrder(t, f.pool, "ORD-ATT-DEAD", "EXPIRED")
	testsupport.SeedOrderItem(t, f.pool, dead.ID, tt.ID, 1)
	testsupport.SeedAttendee(t, f.pool, dead.ID, tt.ID, "Lapsed", "lapsed@example.test")

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/super-admin/attendees", nil))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var page struct {
		Items []struct {
			Name         string `json:"name"`
			TicketCode   string `json:"ticket_code"`
			TicketStatus string `json:"ticket_status"`
		} `json:"items"`
	}
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &page))

	require.Len(t, page.Items, 1, "the lapsed booking holds no ticket and is not a row")
	assert.Equal(t, "Holder", page.Items[0].Name)
	assert.Equal(t, "TIX-ATT-1", page.Items[0].TicketCode)
	assert.Equal(t, "ACTIVE", page.Items[0].TicketStatus,
		"every row has a status now; the nil case is gone with the rows that carried it")
}

// --- Attendees ---------------------------------------------------------------

// TICKET HOLDERS, NOT ATTENDEE ROWS. A slot exists from BOOKING, so the list
// legitimately holds people whose order never settled — and counting them would
// report people who are not coming as expected guests.
func TestTheAttendeeSummaryCountsOnlyTicketHolders(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "sum-holders", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "1000.00", 10)

	// Settled: a slot WITH a ticket.
	paid := testsupport.SeedOrder(t, f.pool, "ORD-SUM-HOLD", "PAID")
	testsupport.SeedOrderItem(t, f.pool, paid.ID, tt.ID, 1)
	held := testsupport.SeedAttendee(t, f.pool, paid.ID, tt.ID, "Holder", "holder@example.test")
	testsupport.SeedTicket(t, f.pool, "TIX-SUM-1", paid.ID, held, "ACTIVE")

	// Expired: a slot with NO ticket. It is in the list and not in the cards.
	dead := testsupport.SeedOrder(t, f.pool, "ORD-SUM-DEAD", "EXPIRED")
	testsupport.SeedOrderItem(t, f.pool, dead.ID, tt.ID, 1)
	testsupport.SeedAttendee(t, f.pool, dead.ID, tt.ID, "Lapsed", "lapsed@example.test")

	body := readSummary(t, e, "/api/v1/super-admin/attendees/summary")

	assert.Equal(t, int64(1), body.TicketHolders,
		"the lapsed booking holds no ticket and nobody is coming on it")
	assert.Equal(t, int64(1), countFor(body, "ACTIVE"))

	// ...AND THE LIST NOW AGREES WITH THE CARD.
	//
	// This assertion read `Len(page.Items, 2)` until 2026-09-14, and the comment
	// beside it called the gap between the card and the rows "the point". FR-266
	// closes that gap: the list holds issued tickets, so its row total IS the
	// ticket-holder count for any given filter.
	_, page := getPage(t, e, "/api/v1/super-admin/attendees")
	assert.Len(t, page.Items, 1)
}

func TestTheAttendeeSummarySplitsAdmissionAndZeroFills(t *testing.T) {
	e, f := newAdminOrderAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "sum-admission", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "1000.00", 10)
	order := testsupport.SeedOrder(t, f.pool, "ORD-SUM-ADM", "PAID")
	testsupport.SeedOrderItem(t, f.pool, order.ID, tt.ID, 1)

	for i, status := range []string{"ACTIVE", "USED", "USED"} {
		a := testsupport.SeedAttendee(t, f.pool, order.ID, tt.ID,
			"Guest", "guest@example.test")
		testsupport.SeedTicket(t, f.pool, "TIX-SUM-ADM-"+string(rune('a'+i)), order.ID, a, status)
	}

	body := readSummary(t, e, "/api/v1/super-admin/attendees/summary")

	assert.Equal(t, int64(3), body.TicketHolders, "the total is the sum of the buckets")
	assert.Equal(t, int64(1), countFor(body, "ACTIVE"))
	assert.Equal(t, int64(2), countFor(body, "USED"))
	assert.Equal(t, int64(0), countFor(body, "REVOKED"),
		"a state with nobody in it reports 0 rather than vanishing")
}
