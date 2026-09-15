package order_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// The cross-domain lookups and the two guest routes that are mounted on their
// own groups. Everything here is read-only or a status move; none of it is
// reachable from the booking tests, because the composition root is what wires
// these callers together.

// --- UpdateOrderStatusFrom --------------------------------------------------

// The general from→to move. Its whole reason for existing is that the payment
// adapter binds both ends at the call site, so this one has to be exercised
// directly to prove the guard is on the FROM status and not on PENDING.
func TestUpdateOrderStatusFromMovesOnlyFromTheNamedStatus(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()
	seeded := testsupport.SeedOrder(t, pool, "ORD-FROM-EXPIRED", "EXPIRED")

	var moved bool
	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		moved, err = repo.UpdateOrderStatusFrom(ctx, tx, seeded.ID, "EXPIRED", "PAID")
		return err
	}))

	require.True(t, moved, "an EXPIRED order is exactly what this move is for (FR-019d)")
	assert.Equal(t, "PAID", testsupport.OrderStatusOf(t, pool, seeded.ID))
}

// The second delivery of the same notification finds nothing in the FROM
// status, so it reports no move rather than rewriting a settled order.
func TestUpdateOrderStatusFromIsANoOpWhenTheOrderIsNotInTheFromStatus(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()
	seeded := testsupport.SeedOrder(t, pool, "ORD-FROM-PENDING", "PENDING")

	var moved bool
	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		moved, err = repo.UpdateOrderStatusFrom(ctx, tx, seeded.ID, "EXPIRED", "PAID")
		return err
	}))

	assert.False(t, moved)
	assert.Equal(t, "PENDING", testsupport.OrderStatusOf(t, pool, seeded.ID),
		"a PENDING order is not swept up by the EXPIRED→PAID revival")
}

func TestUpdateOrderStatusFromReportsNoMoveForAnUnknownOrder(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()

	var moved bool
	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		moved, err = repo.UpdateOrderStatusFrom(ctx, tx, uuid.New(), "EXPIRED", "PAID")
		return err
	}))

	assert.False(t, moved)
}

// --- ListTicketTypeIDsByOrderID ---------------------------------------------

// The post-commit cache-scope lookup. `orders` carries no event_id, so the only
// route from an order to the listings it invalidates runs through its lines —
// including the bundle lines, which reach their ticket types through the
// junction rather than through a column on the line itself.
func TestListTicketTypeIDsByOrderIDExpandsPackageLines(t *testing.T) {
	f := newCheckoutFixture(t)
	repo := f.repo
	ctx := context.Background()

	ev, day1, day2, pkg := f.seedBundleEvent(t, 10, 10)
	standalone := testsupport.SeedTicketType(t, f.pool, ev.ID, "Workshop", "10000.00", 5)

	ord := testsupport.SeedOrder(t, f.pool, "ORD-SCOPES", "PENDING")
	testsupport.SeedOrderItem(t, f.pool, ord.ID, standalone.ID, 1)
	testsupport.SeedOrderItemPackage(t, f.pool, ord.ID, pkg.ID, 1, decimal.RequireFromString("50000.00"))

	ids, err := repo.ListTicketTypeIDsByOrderID(ctx, ord.ID)

	require.NoError(t, err)
	assert.ElementsMatch(t, []uuid.UUID{standalone.ID, day1.ID, day2.ID}, ids,
		"the bundle's constituents are scopes too — settlement moves their sold counts")
}

// Distinct, not one row per line: a ticket type bought both on its own and
// inside a bundle is one cache scope, not two.
func TestListTicketTypeIDsByOrderIDReturnsEachTicketTypeOnce(t *testing.T) {
	f := newCheckoutFixture(t)
	ctx := context.Background()

	ev, day1, day2, pkg := f.seedBundleEvent(t, 10, 10)
	_ = ev

	ord := testsupport.SeedOrder(t, f.pool, "ORD-SCOPES-DUP", "PENDING")
	testsupport.SeedOrderItem(t, f.pool, ord.ID, day1.ID, 1)
	testsupport.SeedOrderItemPackage(t, f.pool, ord.ID, pkg.ID, 1, decimal.RequireFromString("50000.00"))

	ids, err := f.repo.ListTicketTypeIDsByOrderID(ctx, ord.ID)

	require.NoError(t, err)
	assert.ElementsMatch(t, []uuid.UUID{day1.ID, day2.ID}, ids)
}

// An order with no lines yields an empty slice rather than nil: the caller
// ranges over it to build the invalidation set.
func TestListTicketTypeIDsByOrderIDIsEmptyForAnOrderWithNoLines(t *testing.T) {
	repo, pool := newRepo(t)

	ord := testsupport.SeedOrder(t, pool, "ORD-NO-LINES", "PENDING")
	ids, err := repo.ListTicketTypeIDsByOrderID(context.Background(), ord.ID)

	require.NoError(t, err)
	assert.NotNil(t, ids)
	assert.Empty(t, ids)
}

// --- The package guards -----------------------------------------------------

// HasOrdersForPackage is the delete guard. Both FKs onto `packages` are ON
// DELETE RESTRICT, so it exists to turn what would be a raw constraint
// violation into a 400 the admin console can render.
func TestHasOrdersForPackageSeesBothAnOrderLineAndAnAttendee(t *testing.T) {
	f := newCheckoutFixture(t)

	ev, day1, _, pkg := f.seedBundleEvent(t, 10, 10)
	_ = ev

	assert.False(t, hasOrdersForPackage(t, f, pkg.ID), "an untouched package deletes freely")

	// Reached through a line...
	ord := testsupport.SeedOrder(t, f.pool, "ORD-PKG-LINE", "PENDING")
	testsupport.SeedOrderItemPackage(t, f.pool, ord.ID, pkg.ID, 1, decimal.RequireFromString("50000.00"))
	assert.True(t, hasOrdersForPackage(t, f, pkg.ID))

	// ...and independently through an attendee, which is the arm a guard
	// inspecting only order_items would miss.
	other := testsupport.SeedPackage(t, f.pool, ev.ID, "Second Bundle", "40000.00", true)
	testsupport.SeedPackageTicket(t, f.pool, other.ID, day1.ID, ev.ID, 1)
	assert.False(t, hasOrdersForPackage(t, f, other.ID))

	attendeeOrder := testsupport.SeedOrder(t, f.pool, "ORD-PKG-ATTENDEE", "PAID")
	testsupport.SeedAttendeeWithPackage(t, f.pool, attendeeOrder.ID, day1.ID,
		uuid.NullUUID{UUID: other.ID, Valid: true}, "Budi", "budi@example.com")
	assert.True(t, hasOrdersForPackage(t, f, other.ID),
		"an attendee alone still pins the package: its FK is RESTRICT too")
}

// HasPendingOrdersForPackage backs the composition lock (R-004). Only an OPEN
// hold constrains the composition — a PAID order's deduction is permanent, so
// no restore will ever consult the composition again.
func TestHasPendingOrdersForPackageCountsOnlyOpenHolds(t *testing.T) {
	f := newCheckoutFixture(t)

	ev, _, _, pkg := f.seedBundleEvent(t, 10, 10)
	_ = ev

	assert.False(t, hasPendingOrdersForPackage(t, f, pkg.ID))

	paid := testsupport.SeedOrder(t, f.pool, "ORD-PKG-PAID", "PAID")
	testsupport.SeedOrderItemPackage(t, f.pool, paid.ID, pkg.ID, 1, decimal.RequireFromString("50000.00"))
	assert.False(t, hasPendingOrdersForPackage(t, f, pkg.ID),
		"a settled order's hold is permanent — it locks nothing")

	pending := testsupport.SeedOrder(t, f.pool, "ORD-PKG-PENDING", "PENDING")
	testsupport.SeedOrderItemPackage(t, f.pool, pending.ID, pkg.ID, 1, decimal.RequireFromString("50000.00"))
	assert.True(t, hasPendingOrdersForPackage(t, f, pkg.ID),
		"an open hold locks the composition until it resolves")

	// And the delete guard sees both, which is the difference between the two:
	// deleting is refused by any reference, editing only by an open one.
	assert.True(t, hasOrdersForPackage(t, f, pkg.ID))
}

// The guards answer about the package they were asked about, not about any
// package.
func TestThePackageGuardsAreScopedToTheirPackage(t *testing.T) {
	f := newCheckoutFixture(t)

	ev, day1, _, held := f.seedBundleEvent(t, 10, 10)
	free := testsupport.SeedPackage(t, f.pool, ev.ID, "Untouched Bundle", "40000.00", true)
	testsupport.SeedPackageTicket(t, f.pool, free.ID, day1.ID, ev.ID, 1)

	ord := testsupport.SeedOrder(t, f.pool, "ORD-PKG-SCOPED", "PENDING")
	testsupport.SeedOrderItemPackage(t, f.pool, ord.ID, held.ID, 1, decimal.RequireFromString("50000.00"))

	assert.True(t, hasPendingOrdersForPackage(t, f, held.ID))
	assert.False(t, hasPendingOrdersForPackage(t, f, free.ID))
	assert.False(t, hasOrdersForPackage(t, f, free.ID))
}

func hasOrdersForPackage(t *testing.T, f checkoutFixture, packageID uuid.UUID) bool {
	t.Helper()
	var has bool
	require.NoError(t, db.InTx(context.Background(), f.pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		has, err = f.repo.HasOrdersForPackage(ctx, tx, packageID)
		return err
	}))
	return has
}

func hasPendingOrdersForPackage(t *testing.T, f checkoutFixture, packageID uuid.UUID) bool {
	t.Helper()
	var has bool
	require.NoError(t, db.InTx(context.Background(), f.pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		has, err = f.repo.HasPendingOrdersForPackage(ctx, tx, packageID)
		return err
	}))
	return has
}

// --- ListActiveFees ---------------------------------------------------------

// The pool-reading form, used by callers that are not inside TX-B. It must
// agree with the transactional form booking uses, because a disagreement would
// mean the fee an admin previews is not the fee a guest is charged.
//
// Both forms are EVENT-SCOPED since spec 027 FR-228. The fees seeded here are
// GLOBAL (SeedFee leaves event_id NULL), so they apply to whichever event is
// asked for — which is the property the next test down pins deliberately.
func TestListActiveFeesMatchesTheTransactionalForm(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()

	eventID := testsupport.SeedEvent(t, pool, "fee-scope-parity", "PUBLISHED").ID

	testsupport.SeedFee(t, pool, "Admin Fee", "FIXED", "1200.00", 2)
	testsupport.SeedFee(t, pool, "PPN", "PERCENT", "11.00", 1)

	viaPool, err := repo.ListActiveFees(ctx, eventID)
	require.NoError(t, err)

	var viaTx []order.FeeRecord
	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		viaTx, err = repo.ListActiveFeesTx(ctx, tx, eventID)
		return err
	}))

	require.Len(t, viaPool, 2)
	assert.Equal(t, viaTx, viaPool)
	assert.Equal(t, []string{"PPN", "Admin Fee"}, []string{viaPool[0].Name, viaPool[1].Name},
		"display order, not insertion order")
	assert.Equal(t, "PERCENT", viaPool[0].FeeType)
	assert.Equal(t, "11.00", viaPool[0].Value.StringFixed(2))
}

// Retired fees stop applying to new bookings. They are deactivated rather than
// deleted, so existing orders keep resolving their frozen snapshot.
func TestListActiveFeesSkipsAnInactiveFee(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()

	eventID := testsupport.SeedEvent(t, pool, "fee-inactive", "PUBLISHED").ID

	testsupport.SeedFee(t, pool, "PPN", "PERCENT", "11.00", 1)
	testsupport.SeedFee(t, pool, "Retired Levy", "FIXED", "5000.00", 2)
	_, err := pool.Exec(ctx, `UPDATE fees SET is_active = false WHERE name = 'Retired Levy'`)
	require.NoError(t, err)

	fees, err := repo.ListActiveFees(ctx, eventID)

	require.NoError(t, err)
	require.Len(t, fees, 1)
	assert.Equal(t, "PPN", fees[0].Name)
}

// Empty, not nil: booking ranges over the result to build its lines.
func TestListActiveFeesIsEmptyWhenNoFeesAreConfigured(t *testing.T) {
	repo, pool := newRepo(t)

	eventID := testsupport.SeedEvent(t, pool, "fee-none", "PUBLISHED").ID

	fees, err := repo.ListActiveFees(context.Background(), eventID)

	require.NoError(t, err)
	assert.NotNil(t, fees)
	assert.Empty(t, fees)
}

// --- WithTimers -------------------------------------------------------------

// The booking hold is configuration, not a constant. WithTimers is what the
// composition root uses to say so, and the deadline it installs is the one the
// guest is actually given.
func TestWithTimersOverridesTheBookingHold(t *testing.T) {
	f := newCheckoutFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "short-hold", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "150000.00", 10)
	testsupport.SeedEventTerms(t, f.pool, ev.ID, "<p>terms</p>")

	svc := f.svc.WithTimers(order.Timers{BookingHold: 90 * time.Second, PaymentWindow: time.Minute})

	before := time.Now()
	resp, err := svc.Book(context.Background(), bookFor(ev.ID, tt.ID, 1))
	require.NoError(t, err)

	assert.WithinDuration(t, before.Add(90*time.Second), resp.ExpiresAt, 10*time.Second,
		"the configured hold, not the one-hour default")
}

// It returns the service so the composition root can chain, which is the only
// reason it has a return value at all.
func TestWithTimersReturnsTheSameServiceForChaining(t *testing.T) {
	f := newCheckoutFixture(t)

	assert.Same(t, f.svc, f.svc.WithTimers(order.Timers{BookingHold: time.Minute, PaymentWindow: time.Minute}))
}

// --- The routes on their own groups -----------------------------------------

// newAvailabilityAPI mounts the availability route alongside the guest surface.
// It is deliberately NOT on booking's group: it creates nothing, and a guest
// who is refused and adjusts their selection must not be throttled out of the
// recovery path the gate exists to offer.
func newAvailabilityAPI(t *testing.T) (*echo.Echo, checkoutFixture) {
	t.Helper()
	f := newCheckoutFixture(t)

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	h := order.NewHandler(f.svc, f.public, testsupport.DiscardLogger())
	h.RegisterPublicRoutes(e.Group("/api/v1"))
	h.RegisterAvailabilityRoute(e.Group("/api/v1"))
	return e, f
}

// A refusal is a 200. The question was well formed and correctly answered, and
// the decision body carries every reason at once — which an error envelope,
// holding a single code, could not.
func TestAvailabilityEndpointAnswersARefusalWith200(t *testing.T) {
	e, f := newAvailabilityAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "http-availability", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "150000.00", 1)
	testsupport.SeedEventTerms(t, f.pool, ev.ID, "<p>terms</p>")

	body, err := json.Marshal(availabilityFor(ev.ID, ticketItem(tt.ID, 5)))
	require.NoError(t, err)
	rec := postJSON(t, e, "/api/v1/ticket/availability", string(body))

	require.Equal(t, http.StatusOK, rec.Code)

	var decision order.AvailabilityDecision
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &decision))
	assert.False(t, decision.Available)
	require.NotEmpty(t, decision.Reasons)
	assert.Equal(t, "INSUFFICIENT_QUOTA", decision.Reasons[0].Code)

	assert.Equal(t, int32(1), quotaOf(t, f, tt.ID), "asking reserves nothing")
}

func TestAvailabilityEndpointAnswersAPurchasableSelectionWith200(t *testing.T) {
	e, f := newAvailabilityAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "http-available", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "150000.00", 10)
	testsupport.SeedEventTerms(t, f.pool, ev.ID, "<p>terms</p>")

	body, err := json.Marshal(availabilityFor(ev.ID, ticketItem(tt.ID, 2)))
	require.NoError(t, err)
	rec := postJSON(t, e, "/api/v1/ticket/availability", string(body))

	require.Equal(t, http.StatusOK, rec.Code)

	var envelope httpx.Envelope
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &envelope))
	assert.Equal(t, httpx.SuccessCode, envelope.Code)

	var decision order.AvailabilityDecision
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &decision))
	assert.True(t, decision.Available)
	assert.Empty(t, decision.Reasons)
}

// A body that cannot be parsed has no availability answer, so it is the one
// case that leaves the 200 band.
func TestAvailabilityEndpointRejectsMalformedJSON(t *testing.T) {
	e, _ := newAvailabilityAPI(t)

	rec := postJSON(t, e, "/api/v1/ticket/availability", `{"event_id":`)

	assert.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, 400001, feeCode(t, rec))
}

// A well-formed request about a selection that cannot be validated at all — no
// event — is a 400 from the request validation, not a decision.
func TestAvailabilityEndpointRejectsARequestWithNoEvent(t *testing.T) {
	e, f := newAvailabilityAPI(t)
	ev := testsupport.SeedEvent(t, f.pool, "http-no-event", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "150000.00", 10)

	body, err := json.Marshal(availabilityFor(uuid.Nil, ticketItem(tt.ID, 1)))
	require.NoError(t, err)
	rec := postJSON(t, e, "/api/v1/ticket/availability", string(body))

	assert.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, 400001, feeCode(t, rec))
}

// --- GET /ticket/genders ----------------------------------------------------

// The master list the registration forms build their options from. The form
// submits the ID, so both fields have to arrive.
func TestGendersEndpointServesTheMasterList(t *testing.T) {
	e, _ := newAvailabilityAPI(t)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/ticket/genders", nil)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)

	var options []order.GenderOption
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &options))
	require.NotEmpty(t, options, "genders is migration-seeded master data")
	for _, opt := range options {
		assert.NotZero(t, opt.ID, "the form submits the id (spec 011 FR-034)")
		assert.NotEmpty(t, opt.Name)
	}
}

// It is a plain read: no authentication, and calling it twice gives the same
// answer, which is what lets it sit behind the list cache.
func TestGendersEndpointIsStableAcrossCalls(t *testing.T) {
	e, _ := newAvailabilityAPI(t)

	first := gendersVia(t, e)
	second := gendersVia(t, e)

	assert.Equal(t, first, second)
}

func gendersVia(t *testing.T, e *echo.Echo) []order.GenderOption {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/ticket/genders", nil)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)

	var options []order.GenderOption
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &options))
	return options
}
