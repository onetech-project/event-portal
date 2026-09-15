package order_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// Fee SCOPE (spec 027 FR-228). A fee is GLOBAL (event_id NULL — every booking
// on every event) or EVENT-scoped, and a booking applies the UNION of both.
//
// The property every test here defends is that the union is not an override.
// An event cannot opt out of a global fee, which is precisely what makes it
// safe to hand an event Admin the Fee tab: PPN is not theirs to delete.

// scopedFeeAPI mounts BOTH fee surfaces — the Super Admin's global one and
// the event Admin's — with the Admin's scope pinned to `actingEvent`.
//
// The actor is a stub rather than real middleware for the reason
// newAdminOrderAPI gives: authentication has its own coverage, and mounting it
// here would only add noise. What matters to these tests is that the event
// arrives from the SESSION and not from the request.
// It takes an ALREADY-BUILT fixture rather than making one, because
// `newAdminOrderFixture` truncates the schema: calling it a second time wipes
// the events a test seeded from the first, and the failure surfaces as a
// foreign-key violation on `fees.event_id` rather than as anything resembling a
// fixture problem.
func scopedFeeAPI(t *testing.T, f adminOrderFixture, actingEvent uuid.UUID) *echo.Echo {
	t.Helper()

	events := event.NewService(f.pool, event.NewRepository(f.pool), order.NewRepository(f.pool),
		testsupport.DiscardLogger())
	svc := order.NewAdminService(order.NewRepository(f.pool), eventLookupAdapter{svc: events})

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	h := order.NewAdminHandler(svc).WithActor(func(echo.Context) (order.Acting, bool) {
		if actingEvent == uuid.Nil {
			return order.Acting{}, false
		}
		return order.Acting{EventID: actingEvent}, true
	})
	h.RegisterAdminRoutes(e.Group("/api/v1/super-admin"))
	h.RegisterEventScopedFeeRoutes(e.Group("/api/v1"))
	return e
}

// eventFeeJSON renders a create/update body that names an event — the shape
// /admin/fees must REFUSE.
func eventFeeJSON(name, feeType, value string, position int, active bool, eventID uuid.UUID) string {
	body, _ := json.Marshal(map[string]any{
		"name": name, "fee_type": feeType, "value": value,
		"position": position, "is_active": active, "event_id": eventID,
	})
	return string(body)
}

// --- The union, at the source -----------------------------------------------

// A GLOBAL fee reaches an event that did not exist when it was created. This is
// the whole case for the two-scope model over the per-event-copy model it
// superseded, under which this event would have charged its subtotal alone.
func TestAGlobalFeeReachesAnEventCreatedAfterwards(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()

	testsupport.SeedFee(t, pool, "PPN", "PERCENT", "11.00", 1)

	// The event is created AFTER the fee, deliberately.
	ev := testsupport.SeedEvent(t, pool, "late-event", "PUBLISHED")

	fees, err := repo.ListActiveFees(ctx, ev.ID)

	require.NoError(t, err)
	require.Len(t, fees, 1, "a global fee applies to every event, including later ones")
	assert.Equal(t, "PPN", fees[0].Name)
}

// Two events with different fees of their own price differently, and neither
// sees the other's row. The globals reach both.
func TestEventFeesDoNotLeakBetweenEvents(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()

	a := testsupport.SeedEvent(t, pool, "scope-a", "PUBLISHED")
	b := testsupport.SeedEvent(t, pool, "scope-b", "PUBLISHED")

	testsupport.SeedFee(t, pool, "PPN", "PERCENT", "11.00", 1)
	testsupport.SeedEventFee(t, pool, a.ID, "Service", "PERCENT", "5.00", 2)
	testsupport.SeedEventFee(t, pool, b.ID, "Corkage", "FIXED", "25000.00", 2)

	feesA, err := repo.ListActiveFees(ctx, a.ID)
	require.NoError(t, err)
	feesB, err := repo.ListActiveFees(ctx, b.ID)
	require.NoError(t, err)

	assert.Equal(t, []string{"PPN", "Service"}, names(feesA))
	assert.Equal(t, []string{"PPN", "Corkage"}, names(feesB))
}

// GLOBALS FIRST, then position. Presentation only — no fee is computed on
// another fee — but the frozen lines are read in this order on every receipt.
func TestGlobalFeesArePositionedBeforeEventFees(t *testing.T) {
	repo, pool := newRepo(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "order-check", "PUBLISHED")

	// The event fee takes position 1 and the global position 9, so insertion
	// order and position BOTH disagree with the expected answer. Without the
	// scope term in the ORDER BY this test fails.
	testsupport.SeedEventFee(t, pool, ev.ID, "Service", "PERCENT", "5.00", 1)
	testsupport.SeedFee(t, pool, "PPN", "PERCENT", "11.00", 9)

	fees, err := repo.ListActiveFees(ctx, ev.ID)

	require.NoError(t, err)
	assert.Equal(t, []string{"PPN", "Service"}, names(fees))
}

func names(fees []order.FeeRecord) []string {
	out := make([]string, 0, len(fees))
	for _, f := range fees {
		out = append(out, f.Name)
	}
	return out
}

// --- The union, through a real booking ---------------------------------------

// An event with NO fees of its own is priced `subtotal + globals`, not at its
// subtotal. This is the assertion that would have failed under the superseded
// model, and the one a reader is most likely to assume is already covered.
func TestAnEventWithNoFeesOfItsOwnStillChargesTheGlobals(t *testing.T) {
	e, f := newCheckoutAPI(t)

	testsupport.SeedFee(t, f.pool, "PPN", "PERCENT", "10.00", 1)

	ev := testsupport.SeedEvent(t, f.pool, "globals-only", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "100000.00", 10)
	testsupport.SeedEventTerms(t, f.pool, ev.ID, "<p>terms</p>")

	rec := postJSON(t, e, "/api/v1/ticket/book", fmt.Sprintf(
		`{"event_id":"%s","items":[{"ticket_type_id":"%s","quantity":1}]}`, ev.ID, tt.ID))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var data map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &data))
	assert.Equal(t, "110000.00", data["total_amount"],
		"subtotal + the global fee, not the subtotal alone")
}

// An event fee is added to the globals rather than replacing them.
func TestAnEventFeeAddsToTheGlobalsRatherThanReplacingThem(t *testing.T) {
	e, f := newCheckoutAPI(t)

	testsupport.SeedFee(t, f.pool, "PPN", "PERCENT", "10.00", 1)

	ev := testsupport.SeedEvent(t, f.pool, "both-scopes", "PUBLISHED")
	testsupport.SeedEventFee(t, f.pool, ev.ID, "Service", "FIXED", "5000.00", 2)
	tt := testsupport.SeedTicketType(t, f.pool, ev.ID, "Regular", "100000.00", 10)
	testsupport.SeedEventTerms(t, f.pool, ev.ID, "<p>terms</p>")

	rec := postJSON(t, e, "/api/v1/ticket/book", fmt.Sprintf(
		`{"event_id":"%s","items":[{"ticket_type_id":"%s","quantity":1}]}`, ev.ID, tt.ID))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var data map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &data))
	assert.Equal(t, "115000.00", data["total_amount"], "100000 + 10% global + 5000 event")
}

// --- The two name collisions -------------------------------------------------

// THE MOST CONSEQUENTIAL ASSERTION IN THIS FILE.
//
// A second GLOBAL fee of one name must be refused. Against a composite
// `UNIQUE (event_id, name)` this INSERT SUCCEEDS — PostgreSQL treats NULL as
// distinct from NULL — and from that moment every event in the product applies
// PPN twice. Only the partial index `UNIQUE (name) WHERE event_id IS NULL`
// refuses it, and nothing else in the suite would notice its absence.
func TestASecondGlobalFeeOfOneNameIsRefused(t *testing.T) {
	e := scopedFeeAPI(t, newAdminOrderFixture(t), uuid.Nil)

	rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("PPN", "PERCENT", "11.00", 1, true))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	rec = doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("PPN", "PERCENT", "5.00", 2, true))

	assert.Equal(t, http.StatusConflict, rec.Code,
		"a duplicate global name double-charges every event in the product")
}

// A collision NO INDEX CAN REFUSE: an event fee named for an active global fee.
// The two rows differ in event_id and are legitimately distinct, so both are
// applied and the order carries two "PPN" lines. It must be refused at write
// time — `order_fees` freezes the double charge permanently.
func TestAnEventFeeMayNotTakeAnActiveGlobalFeeName(t *testing.T) {
	f := newAdminOrderFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "clash", "PUBLISHED")
	e := scopedFeeAPI(t, f, ev.ID)

	testsupport.SeedFee(t, f.pool, "PPN", "PERCENT", "11.00", 1)

	rec := doFee(t, e, http.MethodPost, "/api/v1/admin/fees",
		feeJSON("PPN", "FIXED", "1000.00", 2, true))

	assert.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
}

// The same refusal on the Super Admin's surface, where the event is named in
// the body rather than taken from a session. One rule, both doors.
func TestTheGlobalNameClashIsRefusedOnTheSuperAdminSurfaceToo(t *testing.T) {
	f := newAdminOrderFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "clash-sa", "PUBLISHED")
	e := scopedFeeAPI(t, f, uuid.Nil)

	testsupport.SeedFee(t, f.pool, "PPN", "PERCENT", "11.00", 1)

	rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		eventFeeJSON("PPN", "FIXED", "1000.00", 2, true, ev.ID))

	assert.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
}

// An INACTIVE global fee does not block the name: it is applied to nothing, so
// there is no double charge to prevent.
func TestAnInactiveGlobalFeeDoesNotBlockAnEventFeeName(t *testing.T) {
	f := newAdminOrderFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "inactive-clash", "PUBLISHED")
	e := scopedFeeAPI(t, f, ev.ID)

	testsupport.SeedFee(t, f.pool, "Retired", "FIXED", "1000.00", 1)
	_, err := f.pool.Exec(context.Background(),
		`UPDATE fees SET is_active = false WHERE name = 'Retired'`)
	require.NoError(t, err)

	rec := doFee(t, e, http.MethodPost, "/api/v1/admin/fees",
		feeJSON("Retired", "FIXED", "500.00", 2, true))

	assert.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
}

// --- What an event Admin may not reach ---------------------------------------

// An Admin sees the global rows and CANNOT edit them. Both halves matter: the
// visibility is what lets an organiser explain a buyer's total, and the
// refusal is what keeps the platform's tax line out of their hands.
func TestAnAdminSeesGlobalFeesAsReadOnly(t *testing.T) {
	f := newAdminOrderFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "readonly", "PUBLISHED")
	e := scopedFeeAPI(t, f, ev.ID)

	testsupport.SeedFee(t, f.pool, "PPN", "PERCENT", "11.00", 1)
	testsupport.SeedEventFee(t, f.pool, ev.ID, "Service", "PERCENT", "5.00", 2)

	_, page := getPage(t, e, "/api/v1/admin/fees")
	require.Len(t, page.Items, 2)

	byName := map[string]map[string]any{}
	for _, item := range page.Items {
		byName[item["name"].(string)] = item
	}
	assert.Equal(t, "GLOBAL", byName["PPN"]["scope"])
	assert.Equal(t, false, byName["PPN"]["editable"], "a global row is never editable from an event surface")
	assert.Nil(t, byName["PPN"]["event_id"])

	assert.Equal(t, "EVENT", byName["Service"]["scope"])
	assert.Equal(t, true, byName["Service"]["editable"])
}

// The screen half above proves nothing about access. This is the API half.
func TestAnAdminMayNotWriteAGlobalFee(t *testing.T) {
	f := newAdminOrderFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "no-global-write", "PUBLISHED")
	e := scopedFeeAPI(t, f, ev.ID)

	testsupport.SeedFee(t, f.pool, "PPN", "PERCENT", "11.00", 1)

	var globalID string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT id FROM fees WHERE name = 'PPN'`).Scan(&globalID))

	rec := doFee(t, e, http.MethodPut, "/api/v1/admin/fees/"+globalID,
		feeJSON("PPN", "PERCENT", "0.00", 1, true))
	assert.Equal(t, http.StatusNotFound, rec.Code, "zeroing PPN must not be reachable from an event surface")

	rec = doFee(t, e, http.MethodDelete, "/api/v1/admin/fees/"+globalID, "")
	assert.Equal(t, http.StatusNotFound, rec.Code)

	// And it is still there, at its original value.
	var value string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT value::text FROM fees WHERE name = 'PPN'`).Scan(&value))
	assert.Equal(t, "11.00", value)
}

// The scope comes from the session. A body naming an event is REFUSED rather
// than ignored (Principle XIII): silently overwriting it would train a client
// to send one and leave the next reader unsure whether it was honoured.
func TestAnAdminFeeBodyCarryingAnEventIsRefused(t *testing.T) {
	f := newAdminOrderFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "body-scope", "PUBLISHED")
	other := testsupport.SeedEvent(t, f.pool, "body-scope-other", "PUBLISHED")
	e := scopedFeeAPI(t, f, ev.ID)

	rec := doFee(t, e, http.MethodPost, "/api/v1/admin/fees",
		eventFeeJSON("Service", "PERCENT", "5.00", 1, true, other.ID))

	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())

	// Its OWN event in the body is refused too. The rule is about where scope
	// comes from, not about which value was sent.
	rec = doFee(t, e, http.MethodPost, "/api/v1/admin/fees",
		eventFeeJSON("Service", "PERCENT", "5.00", 1, true, ev.ID))
	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

// Another event's fee is a 404, not a 403: an Admin must not learn from an
// error message that it exists.
func TestAnAdminMayNotReachAnotherEventsFee(t *testing.T) {
	f := newAdminOrderFixture(t)
	mine := testsupport.SeedEvent(t, f.pool, "mine", "PUBLISHED")
	theirs := testsupport.SeedEvent(t, f.pool, "theirs", "PUBLISHED")
	e := scopedFeeAPI(t, f, mine.ID)

	testsupport.SeedEventFee(t, f.pool, theirs.ID, "Service", "PERCENT", "5.00", 1)

	var otherID string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT id FROM fees WHERE name = 'Service'`).Scan(&otherID))

	rec := doFee(t, e, http.MethodPut, "/api/v1/admin/fees/"+otherID,
		feeJSON("Service", "PERCENT", "99.00", 1, true))
	assert.Equal(t, http.StatusNotFound, rec.Code)

	rec = doFee(t, e, http.MethodDelete, "/api/v1/admin/fees/"+otherID, "")
	assert.Equal(t, http.StatusNotFound, rec.Code)

	// The Admin's own list never showed it in the first place.
	_, page := getPage(t, e, "/api/v1/admin/fees")
	assert.Empty(t, page.Items)
}

// An account with no event cannot reach the surface at all — it fails CLOSED
// rather than falling through to the global writer's authority.
func TestAnUnscopedCallerIsRefusedTheEventFeeSurface(t *testing.T) {
	e := scopedFeeAPI(t, newAdminOrderFixture(t), uuid.Nil)

	rec := doFee(t, e, http.MethodGet, "/api/v1/admin/fees", "")

	assert.Equal(t, http.StatusForbidden, rec.Code)
}

// --- What the Super Admin's surface answers ----------------------------------

// The standalone page lists GLOBAL rows only; `?event_id=` widens it to that
// event's union. The two answers are different on purpose.
func TestTheSuperAdminFeeListSeparatesGlobalFromEventScope(t *testing.T) {
	f := newAdminOrderFixture(t)
	ev := testsupport.SeedEvent(t, f.pool, "sa-scope", "PUBLISHED")
	e := scopedFeeAPI(t, f, uuid.Nil)

	testsupport.SeedFee(t, f.pool, "PPN", "PERCENT", "11.00", 1)
	testsupport.SeedEventFee(t, f.pool, ev.ID, "Service", "PERCENT", "5.00", 2)

	_, global := getPage(t, e, "/api/v1/super-admin/fees")
	require.Len(t, global.Items, 1, "the standalone page is global-only")
	assert.Equal(t, "PPN", global.Items[0]["name"])

	_, union := getPage(t, e, "/api/v1/super-admin/fees?event_id="+ev.ID.String())
	require.Len(t, union.Items, 2)

	byName := map[string]map[string]any{}
	for _, item := range union.Items {
		byName[item["name"].(string)] = item
	}
	// EVEN FOR THE SUPER ADMIN. Editing PPN from inside one event's page
	// reprices every event, so the event surface never offers that control —
	// which is what keeps the Fee tab one component rather than a
	// role-conditional pair.
	assert.Equal(t, false, byName["PPN"]["editable"])
	assert.Equal(t, true, byName["Service"]["editable"])
}

func TestTheSuperAdminFeeListRefusesAMalformedEventID(t *testing.T) {
	e := scopedFeeAPI(t, newAdminOrderFixture(t), uuid.Nil)

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/super-admin/fees?event_id=not-a-uuid", nil))

	assert.Equal(t, http.StatusBadRequest, rec.Code)
}
