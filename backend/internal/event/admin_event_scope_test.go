package event_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// The event Admin's own event surface (spec 027 FR-230, FR-232).
//
// Every route reuses the Super Admin's handler; only the SCOPE differs, and it
// is forced from the session before the handler runs. These tests exist because
// that forcing is the whole security property: if it silently fails, the
// handlers read an empty or attacker-supplied event and nothing else notices.

// newAdminScopedAPI mounts the Admin surface and hands back the pool plus a
// pointer to the acting event. No auth middleware — that is composition-root
// wiring with its own coverage; what matters here is what the scoping does to
// the request.
//
// THE ACTING EVENT IS A POINTER, SET BY THE CALLER AFTER SEEDING, and that is
// not style. `testsupport.RequirePool` TRUNCATES every table, so a test that
// seeds first and builds the API second loses everything it seeded — and the
// failure reads as "Event not found" or an empty list rather than as a fixture
// problem. Build first, seed second, point the actor at it.
func newAdminScopedAPI(t *testing.T) (*echo.Echo, *pgxpool.Pool, *uuid.UUID) {
	t.Helper()
	pool := testsupport.RequirePool(t)

	acting := new(uuid.UUID)
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	// A REAL order checker, not nil. `DeleteTicketType` refuses outright without
	// one ("no order checker configured", a 500), so a delete test on a nil
	// service fails before it reaches anything this file is about.
	// The ORDER repository twice, and both are load-bearing: it is the order
	// checker `DeleteTicketType` needs, and — since spec 029 FR-037 — the
	// handle reissuer a prefix change calls. A service without the second
	// writes a prefix that no handle follows, which is the behaviour the
	// prefix test exists to refuse.
	orders := order.NewRepository(pool)
	h := event.NewHandler(event.NewService(pool, event.NewRepository(pool),
		orders, testsupport.DiscardLogger()).WithHandleReissuer(orders))
	h.RegisterAdminEventRoutes(e.Group("/api/v1"), func(echo.Context) (uuid.UUID, uuid.UUID, bool) {
		if *acting == uuid.Nil {
			return uuid.Nil, uuid.Nil, false
		}
		return *acting, uuid.New(), true
	})
	return e, pool, acting
}

// scopedTicketTypeBody is `ticketTypeBody` with the event id OMITTED — the
// shape a client sends to a surface whose scope comes from the session.
//
// The sales and event windows are required (FR-001a), so a body without them is
// refused before any scoping is exercised and the test would pass for the wrong
// reason.
func scopedTicketTypeBody(name string) string {
	start := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	end := time.Now().Add(29 * 24 * time.Hour).UTC().Format(time.RFC3339)
	return fmt.Sprintf(`{
		"name":"%s","price":"1000.00","quota":5,
		"sales_start":"%s","sales_end":"%s",
		"event_start":"%s","event_end":"%s"
	}`, name, start, end, eventWindowStart(), eventWindowEnd())
}

func adminReq(t *testing.T, e *echo.Echo, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, bytes.NewReader([]byte(body)))
		req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

// --- The path-parameter injection --------------------------------------------

// A route that binds NO parameter of its own. The event id has to be injected
// from nothing.
func TestTheAdminReadsTheirOwnEventWithNoIDInThePath(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	ev := testsupport.SeedEvent(t, pool, "admin-own-event", "PUBLISHED")
	*acting = ev.ID

	rec := adminReq(t, e, http.MethodGet, "/api/v1/admin/event", "")

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var body map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &body))
	assert.Equal(t, ev.ID.String(), body["id"])
}

// A route that ALREADY binds a parameter (`:blockId`), so the injected `id` is
// the SECOND one on the request rather than the only one.
//
// Worth its own test because the two cases go through different code: a
// 0-parameter route appends to empty lists, this one appends to populated ones.
// A regression that mishandled the second — an older Echo truncated the value
// list to the router's `maxParam` and silently dropped it — would leave the
// handler reading an EMPTY event id and operating on the zero UUID, and no
// 0-parameter test could see it.
func TestScopeInjectionSurvivesARouteThatAlreadyBindsAParameter(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	ev := testsupport.SeedEvent(t, pool, "admin-block-param", "PUBLISHED")
	*acting = ev.ID

	created := adminReq(t, e, http.MethodPost, "/api/v1/admin/event/activities",
		`{"title":"Opening","description":"The first act","icon_key":"star"}`)
	require.Equal(t, http.StatusCreated, created.Code, created.Body.String())

	var block map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, created.Body.Bytes()), &block))
	blockID, _ := block["id"].(string)
	require.NotEmpty(t, blockID)

	// The two-parameter route. `id` is injected; `blockId` came from the path.
	updated := adminReq(t, e, http.MethodPut,
		"/api/v1/admin/event/activities/"+blockID,
		`{"title":"Opening, revised","description":"The first act","icon_key":"star"}`)
	assert.Equal(t, http.StatusOK, updated.Code, updated.Body.String())

	// And it really wrote, rather than answering 200 on the zero UUID.
	list := adminReq(t, e, http.MethodGet, "/api/v1/admin/event/activities", "")
	assert.Contains(t, list.Body.String(), "Opening, revised")
}

// --- The query parameter ------------------------------------------------------

// A flat list route. `event_id` travels in the query (PRD.md §1.5, LOCKED), and
// an Admin naming ANOTHER event is answered with their OWN — the same result
// the unparameterised route gives, rather than a refusal for a read they were
// never going to be shown.
func TestAnAdminsListIsForcedToTheirOwnEvent(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	mine := testsupport.SeedEvent(t, pool, "scope-mine", "PUBLISHED")
	theirs := testsupport.SeedEvent(t, pool, "scope-theirs", "PUBLISHED")
	testsupport.SeedTicketType(t, pool, mine.ID, "Mine", "10000.00", 5)
	testsupport.SeedTicketType(t, pool, theirs.ID, "Theirs", "10000.00", 5)
	*acting = mine.ID

	rec := adminReq(t, e, http.MethodGet,
		"/api/v1/admin/ticket-types?event_id="+theirs.ID.String(), "")

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "Mine")
	assert.NotContains(t, rec.Body.String(), "Theirs")
}

// --- The body -----------------------------------------------------------------

// A body naming ANOTHER event is REFUSED rather than silently rewritten
// (Principle XIII). Overwriting would answer 201 to a request the API did not
// honour, and the client would have no way to learn its event id was ignored.
func TestABodyNamingAnotherEventIsRefused(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	mine := testsupport.SeedEvent(t, pool, "body-mine", "PUBLISHED")
	theirs := testsupport.SeedEvent(t, pool, "body-theirs", "PUBLISHED")
	*acting = mine.ID

	rec := adminReq(t, e, http.MethodPost, "/api/v1/admin/ticket-types",
		ticketTypeBody(theirs.ID, 5))

	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

// A body with NO event is filled in from the session — the flat convention is
// kept without the client choosing the scope.
func TestABodyWithNoEventIsScopedFromTheSession(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	ev := testsupport.SeedEvent(t, pool, "body-scoped", "PUBLISHED")
	*acting = ev.ID

	rec := adminReq(t, e, http.MethodPost, "/api/v1/admin/ticket-types",
		scopedTicketTypeBody("Regular"))

	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var body map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &body))
	assert.Equal(t, ev.ID.String(), body["event_id"])
}

// The caller's OWN event in the body is accepted — the rule refuses a mismatch,
// not the field's presence, because the flat convention puts it there.
func TestABodyNamingTheCallersOwnEventIsAccepted(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	ev := testsupport.SeedEvent(t, pool, "body-own", "PUBLISHED")
	*acting = ev.ID

	rec := adminReq(t, e, http.MethodPost, "/api/v1/admin/ticket-types",
		ticketTypeBody(ev.ID, 5))

	assert.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
}

// --- What is absent -----------------------------------------------------------

// FR-229 and FR-042: creating an event and deleting one are the Super Admin's.
// The refusal is the ABSENCE OF A ROUTE, which is what lets
// cmd/api/permissions_test.go see it — a check inside a handler would be
// invisible to that guard.
func TestTheAdminHasNoEventCreateOrDeleteRoute(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	ev := testsupport.SeedEvent(t, pool, "no-delete", "PUBLISHED")
	*acting = ev.ID

	assert.Equal(t, http.StatusMethodNotAllowed,
		adminReq(t, e, http.MethodDelete, "/api/v1/admin/event", "").Code,
		"an Admin must not be able to delete the event they run")

	assert.Equal(t, http.StatusNotFound,
		adminReq(t, e, http.MethodPost, "/api/v1/admin/events", `{"name":"New"}`).Code)
}

// An account with no event is refused, rather than falling through unscoped to
// whatever the handler would do with a zero UUID. It fails CLOSED.
func TestAnUnscopedCallerIsRefusedTheAdminEventSurface(t *testing.T) {
	e, _, _ := newAdminScopedAPI(t)

	assert.Equal(t, http.StatusForbidden,
		adminReq(t, e, http.MethodGet, "/api/v1/admin/event", "").Code)
	assert.Equal(t, http.StatusForbidden,
		adminReq(t, e, http.MethodGet, "/api/v1/admin/ticket-types", "").Code)
}

// ═════════════════════════════════════════════════════════════════════════════
// CHANGING THE PREFIX RE-ISSUES EVERY DEFAULT HANDLE — AND NOTHING ELSE.
//
// THE ANSWER REVERSED ON 2026-09-15 (spec 029 FR-037, D-02). This test asserted
// the opposite until then, and the comment above it argued the case: a handle
// is a literal stamped at slot creation, so "a display name already shown to a
// visitor must not change under them".
//
// What that reasoning missed is the SCREEN it produces. An event that renames
// its prefix mid-event then shows two shapes on one leaderboard —
// `JAVER_04817263` beside `MANJOR_00918822` — and nobody reading it can tell
// whether that is a rename in progress or a bug. The organiser asked for one
// name for their event, and half of it silently opted out.
//
// So the rule is now: every DEFAULT handle follows the prefix, keeping its own
// eight digits; a name the visitor CHOSE is theirs and is never touched
// (FR-037). Spec 028 FR-169's "applies forward" sentence is superseded.
// ═════════════════════════════════════════════════════════════════════════════
func TestChangingThePrefixReissuesDefaultHandlesOnly(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	ev := testsupport.SeedEvent(t, pool, "prefix-restamp", "PUBLISHED")
	*acting = ev.ID

	ctx := context.Background()
	_, err := pool.Exec(ctx, `UPDATE events SET username_prefix = 'first' WHERE id = $1`, ev.ID)
	require.NoError(t, err)

	// An attendee row stamped while the prefix was 'first'.
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "1000.00", 5)
	var orderID uuid.UUID
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO orders (order_number, total_amount, status_id)
		VALUES ('ORD-PREFIX-TEST', 1000, 1) RETURNING id`).Scan(&orderID))
	var stamped string
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO attendees (order_id, ticket_type_id, username)
		VALUES ($1, $2, (SELECT e.username_prefix FROM events e
		                  JOIN ticket_types t ON t.event_id = e.id WHERE t.id = $2) || '_00000001')
		RETURNING username`, orderID, tt.ID).Scan(&stamped))
	require.Equal(t, "first_00000001", stamped)

	// A second visitor at the same event who CHOSE their name (spec 029 FR-034).
	_, err = pool.Exec(ctx,
		`INSERT INTO visitor_usernames (event_id, email, username) VALUES ($1, $2, $3)`,
		ev.ID, "arjuna@example.com", "Arjuna")
	require.NoError(t, err)

	// Now change the prefix through the surface under test.
	rec := adminReq(t, e, http.MethodPut, "/api/v1/admin/event/prefix",
		`{"username_prefix":"second"}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	// The event carries the new one...
	var current string
	require.NoError(t, pool.QueryRow(ctx,
		`SELECT username_prefix FROM events WHERE id = $1`, ev.ID).Scan(&current))
	assert.Equal(t, "second", current)

	// ...and so does the handle stamped BEFORE it, keeping its own digits.
	var after string
	require.NoError(t, pool.QueryRow(ctx,
		`SELECT username FROM attendees WHERE order_id = $1`, orderID).Scan(&after))
	assert.Equal(t, "second_00000001", after,
		"a default handle must follow the event's prefix (FR-037)")

	// A name the visitor CHOSE is theirs, and the re-issue does not touch it.
	var chosen string
	require.NoError(t, pool.QueryRow(ctx,
		`SELECT username FROM visitor_usernames WHERE event_id = $1 AND email = $2`,
		ev.ID, "arjuna@example.com").Scan(&chosen))
	assert.Equal(t, "Arjuna", chosen,
		"a chosen name is the visitor's, whatever the organiser renames")

	// The response says HOW MANY names moved, so the editor can report it.
	var body struct {
		Data struct {
			Reissued int `json:"reissued"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, 1, body.Data.Reissued)
}

// The column's CHECK is what refuses a prefix that would put a space or a quote
// into every visitor's handle. The API answers with a field message rather than
// a constraint violation, but the guarantee is the constraint's.
func TestAMalformedPrefixIsRefused(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	ev := testsupport.SeedEvent(t, pool, "prefix-invalid", "PUBLISHED")
	*acting = ev.ID

	for _, bad := range []string{"has space", "quote'd", "", "waytoolongprefixvalue1"} {
		rec := adminReq(t, e, http.MethodPut, "/api/v1/admin/event/prefix",
			`{"username_prefix":"`+bad+`"}`)
		assert.Equal(t, http.StatusBadRequest, rec.Code, "prefix %q must be refused", bad)
	}
}

// --- By-id records: the scope must reach the RECORD, not just the request ----

// ═══════════════════════════════════════════════════════════════════════════════
// SIX ROUTES ADDRESS A RECORD BY ID, AND THE SCOPING HAD NOTHING TO SAY ABOUT IT.
//
// `/admin/ticket-types/:id` and `/admin/packages/:id` bind `:id` as the RECORD,
// not the event — but `forcePathEventID` overwrote any parameter called `id`
// with the caller's event. Two consequences, and they pull in opposite
// directions:
//
//   - The Admin's OWN record became unreachable: the handler looked up the event
//     id and the API answered "Ticket type not found." Reading, editing and
//     deleting a ticket type from the Admin workspace never worked.
//   - Nothing in the SERVICE ever checked ownership. The 404 was the only thing
//     standing between an Admin and another event's records, so simply removing
//     the overwrite would have opened a hole rather than fixed a bug.
//
// Both halves are asserted here, together, because fixing one without the other
// is worse than the defect: the first alone leaves the hole, the second alone
// leaves the feature broken.
// ═══════════════════════════════════════════════════════════════════════════════

func TestAnAdminDeletesTheirOwnTicketType(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	mine := testsupport.SeedEvent(t, pool, "byid-mine", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, mine.ID, "Mine", "10000.00", 5)
	*acting = mine.ID

	rec := adminReq(t, e, http.MethodDelete,
		"/api/v1/admin/ticket-types/"+tt.ID.String(), "")

	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
}

func TestAnAdminIsRefusedAnotherEventsTicketType(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	mine := testsupport.SeedEvent(t, pool, "byid-a", "PUBLISHED")
	theirs := testsupport.SeedEvent(t, pool, "byid-b", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, theirs.ID, "Theirs", "10000.00", 5)
	*acting = mine.ID

	rec := adminReq(t, e, http.MethodDelete,
		"/api/v1/admin/ticket-types/"+tt.ID.String(), "")

	assert.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())

	// AND IT IS STILL THERE. A 404 that deleted the row would satisfy the status
	// assertion above and be the worst possible outcome.
	var alive bool
	require.NoError(t, pool.QueryRow(context.Background(),
		`SELECT EXISTS (SELECT 1 FROM ticket_types WHERE id = $1)`, tt.ID).Scan(&alive))
	assert.True(t, alive, "the refusal must not have deleted it anyway")
}

func TestAnAdminReadsTheirOwnTicketTypeByID(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	mine := testsupport.SeedEvent(t, pool, "byid-read", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, mine.ID, "Readable", "10000.00", 5)
	*acting = mine.ID

	rec := adminReq(t, e, http.MethodGet,
		"/api/v1/admin/ticket-types/"+tt.ID.String(), "")

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "Readable")
}

func TestAnAdminIsRefusedAnotherEventsTicketTypeByID(t *testing.T) {
	e, pool, acting := newAdminScopedAPI(t)
	mine := testsupport.SeedEvent(t, pool, "byid-read-a", "PUBLISHED")
	theirs := testsupport.SeedEvent(t, pool, "byid-read-b", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, theirs.ID, "Theirs", "10000.00", 5)
	*acting = mine.ID

	rec := adminReq(t, e, http.MethodGet,
		"/api/v1/admin/ticket-types/"+tt.ID.String(), "")

	assert.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
	assert.NotContains(t, rec.Body.String(), "Theirs")
}
