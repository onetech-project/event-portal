package event_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// The admin package surface over HTTP. The service rules themselves are covered
// in package_service_test.go; what these exercise is the layer above it —
// route wiring, id parsing, body reading and the status code each outcome maps
// to. A rule proven at the service is not proven at the edge: the two disagree
// exactly when the handler drops an error or reads the wrong parameter.

func newPackageAPI(t *testing.T) (*echo.Echo, *testsupport.Pool) {
	t.Helper()
	pool := testsupport.RequirePool(t)

	svc := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool), testsupport.DiscardLogger())

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	// No JWT middleware: authentication belongs to the admin domain's tests, and
	// mounting it here would only add a token to every request below.
	event.NewHandler(svc).RegisterPackageRoutes(e.Group("/api/v1/super-admin"))
	return e, pool
}

// decodeArray unwraps the envelope for the list endpoints, which return a JSON
// array rather than the object decodeObject expects.
func decodeArray(t *testing.T, rec *httptest.ResponseRecorder) []map[string]any {
	t.Helper()
	var body []map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &body))
	return body
}

// packageJSON renders a create/update body for the given components.
func packageJSON(t *testing.T, eventID uuid.UUID, components ...map[string]any) string {
	t.Helper()
	return string(marshalBody(t, validPackageBody(eventID, components...)))
}

// TestPackageHandlerRoundTripsAPackage walks the whole surface in one pass —
// create, read, list, update, delete — because each route's response feeds the
// next, and a break anywhere in the chain is what a partial test would miss.
func TestPackageHandlerRoundTripsAPackage(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-roundtrip", "PUBLISHED")
	day1 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "30000.00", 10)
	day2 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 2", "30000.00", 6)

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages",
		packageJSON(t, ev.ID, componentOf(day1.ID, 1), componentOf(day2.ID, 2)))
	require.Equal(t, http.StatusCreated, rec.Code)
	created := decodeObject(t, rec)
	id := created["id"].(string)
	assert.Equal(t, "Day 1 and 2", created["name"])
	// floor(10/1)=10 against floor(6/2)=3: the scarcer constituent binds.
	assert.EqualValues(t, 3, created["available_units"])

	rec = do(t, e, http.MethodGet, "/api/v1/super-admin/packages/"+id, "")
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, id, decodeObject(t, rec)["id"])

	rec = do(t, e, http.MethodGet, "/api/v1/super-admin/packages?event_id="+ev.ID.String(), "")
	require.Equal(t, http.StatusOK, rec.Code)
	list := decodeArray(t, rec)
	require.Len(t, list, 1)
	assert.Equal(t, id, list[0]["id"])

	renamed := validPackageBody(ev.ID, componentOf(day1.ID, 1), componentOf(day2.ID, 2))
	renamed["name"] = "Weekend pass"
	renamed["price"] = "75000.00"
	rec = do(t, e, http.MethodPut, "/api/v1/super-admin/packages/"+id, string(marshalBody(t, renamed)))
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, "Weekend pass", decodeObject(t, rec)["name"])

	rec = do(t, e, http.MethodDelete, "/api/v1/super-admin/packages/"+id, "")
	require.Equal(t, http.StatusNoContent, rec.Code)

	rec = do(t, e, http.MethodGet, "/api/v1/super-admin/packages/"+id, "")
	assert.Equal(t, http.StatusNotFound, rec.Code, "the package is gone after the delete")
}

// The availability route is the diagnostic an administrator reads when a bundle
// stops selling: it must name the constituent that ran out, not merely report
// that the total is zero.
func TestPackageAvailabilityRouteNamesTheLimitingTicketType(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-availability", "PUBLISHED")
	plenty := testsupport.SeedTicketType(t, pool, ev.ID, "Plenty", "30000.00", 50)
	scarce := testsupport.SeedTicketType(t, pool, ev.ID, "Scarce", "30000.00", 4)

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages",
		packageJSON(t, ev.ID, componentOf(plenty.ID, 1), componentOf(scarce.ID, 2)))
	require.Equal(t, http.StatusCreated, rec.Code)
	id := decodeObject(t, rec)["id"].(string)

	rec = do(t, e, http.MethodGet, "/api/v1/super-admin/packages/"+id+"/availability", "")
	require.Equal(t, http.StatusOK, rec.Code)

	view := decodeObject(t, rec)
	assert.EqualValues(t, 2, view["available_units"], "floor(4/2) binds below floor(50/1)")
	assert.Equal(t, true, view["purchasable"])

	limiting, ok := view["limiting_ticket_type"].(map[string]any)
	require.True(t, ok, "the diagnostic must name a limiting type, got %v", view["limiting_ticket_type"])
	assert.Equal(t, "Scarce", limiting["name"])
	assert.EqualValues(t, 4, limiting["quota_remaining"])

	components, ok := view["components"].([]any)
	require.True(t, ok)
	assert.Len(t, components, 2, "every constituent's contribution is reported, not only the binding one")
}

// event_id drives the list: without it the handler cannot know which event's
// packages to return, and a malformed one must not reach the service.
func TestPackageListRejectsAMissingOrMalformedEventID(t *testing.T) {
	e, _ := newPackageAPI(t)

	for _, tc := range []struct{ name, query string }{
		{"absent", ""},
		{"empty", "?event_id="},
		{"not a uuid", "?event_id=not-a-uuid"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := do(t, e, http.MethodGet, "/api/v1/super-admin/packages"+tc.query, "")

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
		})
	}
}

// Every :id route parses the same way, so they must all refuse the same garbage
// identically. Checked as a set rather than one route, because a route that
// forgot pathUUID would still look fine on its own.
func TestPackageIDRoutesRejectANonUUID(t *testing.T) {
	e, _ := newPackageAPI(t)

	for _, tc := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/super-admin/packages/not-a-uuid", ""},
		{http.MethodPut, "/api/v1/super-admin/packages/not-a-uuid", `{"name":"x"}`},
		{http.MethodDelete, "/api/v1/super-admin/packages/not-a-uuid", ""},
		{http.MethodGet, "/api/v1/super-admin/packages/not-a-uuid/availability", ""},
	} {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			rec := do(t, e, tc.method, tc.path, tc.body)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
		})
	}
}

// An unknown id is a 404 with the package-specific code, on every route that
// takes one — a generic 404 would leave the client unable to distinguish a
// missing package from a missing route.
func TestPackageRoutesAnswer404ForAnUnknownID(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-404", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "30000.00", 10)
	missing := uuid.New().String()

	for _, tc := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/super-admin/packages/" + missing, ""},
		{http.MethodPut, "/api/v1/super-admin/packages/" + missing, packageJSON(t, ev.ID, componentOf(tt.ID, 1))},
		{http.MethodDelete, "/api/v1/super-admin/packages/" + missing, ""},
		{http.MethodGet, "/api/v1/super-admin/packages/" + missing + "/availability", ""},
	} {
		t.Run(tc.method, func(t *testing.T) {
			rec := do(t, e, tc.method, tc.path, tc.body)

			require.Equal(t, http.StatusNotFound, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodePackageNotFound), codeFromBody(t, rec))
		})
	}
}

// The handler hands the service raw bytes precisely so FR-036 can reject a
// quota-like field instead of the typed decode silently dropping it. That only
// holds if the refusal survives the trip out through HTTP.
func TestPackageCreateSurfacesTheQuotaRefusalAsA400(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-quota", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "30000.00", 10)

	body := validPackageBody(ev.ID, componentOf(tt.ID, 1))
	body["quota"] = 100

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages", string(marshalBody(t, body)))

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
	assert.Contains(t, rec.Body.String(), "quota",
		"the refusal names the offending field so the admin can remove it")
}

// Unparseable JSON reaches the service as bytes and comes back as a 400 rather
// than a 500: the read succeeded, the content did not.
func TestPackageWritesRejectMalformedJSON(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-badjson", "PUBLISHED")
	pkg := testsupport.SeedPackage(t, pool, ev.ID, "Existing", "50000.00", true)

	for _, tc := range []struct{ method, path string }{
		{http.MethodPost, "/api/v1/super-admin/packages"},
		{http.MethodPut, "/api/v1/super-admin/packages/" + pkg.ID.String()},
	} {
		t.Run(tc.method, func(t *testing.T) {
			rec := do(t, e, tc.method, tc.path, `{"name":`)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
		})
	}
}

// maxPackageBody exists so one request cannot occupy memory proportional to
// whatever the client chose to send. The limit is enforced on the read, before
// any parse — a body over it is refused on size, not on content.
func TestPackageWriteRefusesAnOversizedBody(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-toolarge", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "30000.00", 10)

	// Valid JSON throughout: the refusal must come from the size guard, not from
	// the parser choking on truncated input.
	body := validPackageBody(ev.ID, componentOf(tt.ID, 1))
	body["description"] = strings.Repeat("a", 1<<20+16)

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages", string(marshalBody(t, body)))

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
	assert.Contains(t, rec.Body.String(), "too large")
}

// A 409 from the composition lock must not be flattened into a 400 on the way
// out: the client distinguishes "your request is wrong" from "try again once
// the open orders resolve", and only the status carries that.
func TestPackageUpdateSurfacesTheCompositionLockAsA409(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-lock", "PUBLISHED")
	day1 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "30000.00", 10)
	day2 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 2", "30000.00", 10)
	day3 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 3", "30000.00", 10)

	pkg := testsupport.SeedPackage(t, pool, ev.ID, "Day 1+2", "50000.00", true)
	testsupport.SeedPackageTicket(t, pool, pkg.ID, day1.ID, ev.ID, 1)
	testsupport.SeedPackageTicket(t, pool, pkg.ID, day2.ID, ev.ID, 1)

	ord := testsupport.SeedOrder(t, pool, "ORD-HTTP-LOCK", "PENDING")
	testsupport.SeedOrderItemPackage(t, pool, ord.ID, pkg.ID, 1, decimal.RequireFromString("50000.00"))

	rec := do(t, e, http.MethodPut, "/api/v1/super-admin/packages/"+pkg.ID.String(),
		packageJSON(t, ev.ID, componentOf(day1.ID, 1), componentOf(day3.ID, 1)))

	require.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodePackageCompositionLocked), codeFromBody(t, rec))
}

// A package that has been ordered cannot be deleted, and the refusal arrives as
// a clean 400 naming the reason rather than a raw constraint violation
// (Constitution Principle VI).
func TestPackageDeleteSurfacesTheOrderGuardAsA400(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-ordered", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "30000.00", 10)
	pkg := testsupport.SeedPackage(t, pool, ev.ID, "Sold bundle", "50000.00", true)
	testsupport.SeedPackageTicket(t, pool, pkg.ID, tt.ID, ev.ID, 1)

	ord := testsupport.SeedOrder(t, pool, "ORD-HTTP-DELPKG", "PENDING")
	testsupport.SeedOrderItemPackage(t, pool, ord.ID, pkg.ID, 1, decimal.RequireFromString("50000.00"))

	rec := do(t, e, http.MethodDelete, "/api/v1/super-admin/packages/"+pkg.ID.String(), "")

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodePackageHasOrders), codeFromBody(t, rec))

	rec = do(t, e, http.MethodGet, "/api/v1/super-admin/packages/"+pkg.ID.String(), "")
	assert.Equal(t, http.StatusOK, rec.Code, "the package survives the rejected delete")
}

// A create naming an event that does not exist is the admin's mistake, not a
// server fault: 400 with the event-specific code, never a raw foreign-key error.
func TestPackageCreateRejectsAnUnknownEvent(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-unknown-event", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "30000.00", 10)

	body := validPackageBody(uuid.New(), componentOf(tt.ID, 1))

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages", string(marshalBody(t, body)))

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeEventNotFound), codeFromBody(t, rec))
}

// The list is scoped to its event. An event_id naming a different event must
// return that event's packages, not everything in the table.
func TestPackageListIsScopedToItsEvent(t *testing.T) {
	e, pool := newPackageAPI(t)
	first := testsupport.SeedEvent(t, pool, "pkg-http-scope-a", "PUBLISHED")
	second := testsupport.SeedEvent(t, pool, "pkg-http-scope-b", "PUBLISHED")
	testsupport.SeedPackage(t, pool, first.ID, "Bundle A", "10000.00", true)
	testsupport.SeedPackage(t, pool, second.ID, "Bundle B1", "10000.00", true)
	testsupport.SeedPackage(t, pool, second.ID, "Bundle B2", "10000.00", true)

	rec := do(t, e, http.MethodGet, "/api/v1/super-admin/packages?event_id="+second.ID.String(), "")

	require.Equal(t, http.StatusOK, rec.Code)
	names := []string{}
	for _, row := range decodeArray(t, rec) {
		names = append(names, row["name"].(string))
	}
	assert.ElementsMatch(t, []string{"Bundle B1", "Bundle B2"}, names)
}

// An event with no packages answers with an empty array, never null: the admin
// list renders it directly and `null.map` is a crash.
func TestPackageListReturnsAnEmptyArrayNotNull(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-empty", "PUBLISHED")

	rec := do(t, e, http.MethodGet, "/api/v1/super-admin/packages?event_id="+ev.ID.String(), "")

	require.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `[]`, string(testsupport.UnwrapData(t, rec.Body.Bytes())))
}

// A component naming a ticket type from another event is refused with a 400
// that names the offender, rather than surfacing the composite FK's violation.
func TestPackageCreateRejectsAComponentFromAnotherEvent(t *testing.T) {
	e, pool := newPackageAPI(t)
	mine := testsupport.SeedEvent(t, pool, "pkg-http-mine", "PUBLISHED")
	theirs := testsupport.SeedEvent(t, pool, "pkg-http-theirs", "PUBLISHED")
	foreign := testsupport.SeedTicketType(t, pool, theirs.ID, "Their Day 1", "30000.00", 10)

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages",
		packageJSON(t, mine.ID, componentOf(foreign.ID, 1)))

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
	assert.Contains(t, rec.Body.String(), foreign.ID.String(),
		"the refusal names the component the admin must remove")
}

// Spec 022 FR-007: a registration-only type is not purchasable, so a package
// cannot sell it — and the refusal names it, because an admin who cannot see it
// in the picker needs to be told which component is the problem.
func TestPackageCreateRejectsARegistrationOnlyComponent(t *testing.T) {
	e, pool := newPackageAPI(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-http-regonly", "PUBLISHED")
	regOnly := testsupport.SeedRegistrationTicketType(t, pool, ev.ID, "Free entry", 10)

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages",
		packageJSON(t, ev.ID, componentOf(regOnly.ID, 1)))

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
	assert.Contains(t, rec.Body.String(), "Free entry")
}

// CONTAINMENT IS CHECKED BEFORE PURCHASABILITY, and the order is the contract.
//
// A body carrying both faults — a registration-only type of this event FIRST,
// a foreign type after it — must be refused for the FOREIGN one. Containment is
// the coarser failure and the one the composite FK would raise anyway; telling
// an admin their own free ticket is the problem, while a component from someone
// else's event sits in the same request, sends them to fix the wrong row.
//
// The two checks used to be separate passes over the components, so the order
// was a property of the code's shape rather than a decision anybody wrote down.
// Collapsing them into one pass — the obvious move when the per-component query
// behind the second one is batched away — silently reverses it. Hence this.
func TestPackageCreateRefusesForeignComponentsBeforeUnpurchasableOnes(t *testing.T) {
	e, pool := newPackageAPI(t)
	mine := testsupport.SeedEvent(t, pool, "pkg-http-order-mine", "PUBLISHED")
	theirs := testsupport.SeedEvent(t, pool, "pkg-http-order-theirs", "PUBLISHED")
	regOnly := testsupport.SeedRegistrationTicketType(t, pool, mine.ID, "Free entry", 10)
	foreign := testsupport.SeedTicketType(t, pool, theirs.ID, "Their Day 1", "30000.00", 10)

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages",
		packageJSON(t, mine.ID,
			componentOf(regOnly.ID, 1), componentOf(foreign.ID, 1)))

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Contains(t, rec.Body.String(), foreign.ID.String(),
		"the foreign component is named, not the registration-only one listed before it")
	assert.NotContains(t, rec.Body.String(), "Free entry",
		"purchasability must not pre-empt containment")
}

// event_id in an update body is ignored: a package never moves between events.
// Sending another event's id must leave the package where it is rather than
// reparenting it.
func TestPackageUpdateIgnoresEventIDInTheBody(t *testing.T) {
	e, pool := newPackageAPI(t)
	home := testsupport.SeedEvent(t, pool, "pkg-http-home", "PUBLISHED")
	other := testsupport.SeedEvent(t, pool, "pkg-http-other", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, home.ID, "Day 1", "30000.00", 10)

	rec := do(t, e, http.MethodPost, "/api/v1/super-admin/packages",
		packageJSON(t, home.ID, componentOf(tt.ID, 1)))
	require.Equal(t, http.StatusCreated, rec.Code)
	id := decodeObject(t, rec)["id"].(string)

	// The body claims the other event; the composition still names the home
	// event's ticket type, which is what the update must keep validating against.
	moved := validPackageBody(other.ID, componentOf(tt.ID, 1))
	moved["name"] = "Renamed"
	rec = do(t, e, http.MethodPut, "/api/v1/super-admin/packages/"+id, string(marshalBody(t, moved)))

	require.Equal(t, http.StatusOK, rec.Code)
	updated := decodeObject(t, rec)
	assert.Equal(t, "Renamed", updated["name"])
	assert.Equal(t, home.ID.String(), updated["event_id"], "the package stays with its own event")
}

// The routes are mounted where PRD.md §1.5 says they are. A route silently
// renamed still passes every test that builds its path from a constant, so the
// paths are asserted against literals here.
func TestPackageRoutesAreMountedOnTheDocumentedPaths(t *testing.T) {
	e, _ := newPackageAPI(t)

	want := map[string]any{
		http.MethodGet + " /api/v1/super-admin/packages":                  "",
		http.MethodPost + " /api/v1/super-admin/packages":                 "",
		http.MethodGet + " /api/v1/super-admin/packages/:id":              "",
		http.MethodPut + " /api/v1/super-admin/packages/:id":              "",
		http.MethodDelete + " /api/v1/super-admin/packages/:id":           "",
		http.MethodGet + " /api/v1/super-admin/packages/:id/availability": "",
	}

	for _, r := range e.Routes() {
		delete(want, r.Method+" "+r.Path)
	}

	assert.Empty(t, want, "these documented package routes are not mounted: %v", keysOf(want))
}
