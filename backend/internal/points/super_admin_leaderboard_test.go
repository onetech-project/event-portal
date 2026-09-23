package points_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

/*
The Super Admin's leaderboard: the Admin's four routes, with the event named in
the PATH rather than read off the credential.

WHY THESE EXIST. A Super Admin is bound to no event, so the Admin's routes —
which the role already holds — resolve `uuid.Nil` for them: the board read
answers 500, the stream opens and closes at once (so `EventSource` reconnects in
a loop), and an adjustment reports that the visitor "holds no ticket".

WHAT THEY MUST NOT DO is let the path reach an event that is not there. An
unknown id is 404 EVENT_NOT_FOUND on every route, and the stream is the one that
can get it wrong quietly: once its 200 is on the wire no refusal can follow, so
the question has to be asked BEFORE the headers go out.

Any status is accepted. A duration is set on a draft before it is published, and
a finished event's board is still the record of who won.
*/

// superAdminOf resolves every request to a Super Admin: a REAL user, because
// the writes name their author in a column that references `users`, and NO
// event, which is exactly what a GLOBAL role's credential carries.
func superAdminOf(f fixture) points.ActorResolver {
	return func(echo.Context) (points.Acting, bool) {
		return points.Acting{UserID: f.cashier}, true
	}
}

// superAdminAPI mounts the routes where main.go does: on the console group,
// whose prefix the registration does not repeat.
func (f fixture) superAdminAPI(actor points.ActorResolver) *echo.Echo {
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	points.NewHandler(f.svc, nil, actor).
		RegisterSuperAdminLeaderboardRoutes(e.Group("/api/v1/super-admin"))
	return e
}

// adminAPI mounts the event Admin's same capabilities, on the fixture's event.
// The actor is a real user for the reason superAdminOf gives.
func (f fixture) adminAPI() *echo.Echo {
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	h := points.NewHandler(f.svc, nil, func(echo.Context) (points.Acting, bool) {
		return points.Acting{EventID: f.eventID, UserID: f.cashier}, true
	})
	h.RegisterLeaderboardRoutes(e.Group("/api/v1"))
	h.RegisterLedgerRoutes(e.Group("/api/v1"))
	return e
}

// secondEvent seeds another event beside the fixture's, with the settings row
// the event-creation transaction writes for every real one.
func (f fixture) secondEvent(t *testing.T, status string) uuid.UUID {
	t.Helper()
	other := testsupport.SeedEvent(t, f.pool, "other-"+uuid.NewString()[:8], status)
	_, err := f.pool.Exec(context.Background(),
		`INSERT INTO event_point_settings (event_id) VALUES ($1)`, other.ID)
	require.NoError(t, err)
	return other.ID
}

// onEvent is the same fixture pointed at another event, so its helpers write
// there instead.
func (f fixture) onEvent(eventID uuid.UUID) fixture {
	f.eventID = eventID
	return f
}

// hit serves one request and waits for it. A request that opened a stream by
// mistake is cut off by the deadline rather than hanging the suite.
func hit(t *testing.T, e *echo.Echo, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	req := httptest.NewRequest(method, path, strings.NewReader(body)).WithContext(ctx)
	if body != "" {
		req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

// messageOf reads a refusal's sentence. The NUMERIC code cannot tell an unknown
// event from an unmounted route — both are 404001 — so the sentence is what
// proves the handler, and not the router, gave the answer.
func messageOf(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var envelope struct {
		Message string `json:"message"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &envelope), rec.Body.String())
	return envelope.Message
}

// podiumEmails reads the podium out of a board response.
func podiumEmails(t *testing.T, raw []byte) []string {
	t.Helper()
	var envelope struct {
		Data points.LeaderboardResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(raw, &envelope), string(raw))
	out := make([]string, 0, len(envelope.Data.Podium))
	for _, row := range envelope.Data.Podium {
		out = append(out, row.Email)
	}
	return out
}

// firstFrame connects to a stream over a REAL socket and reads its first
// message. A recorder serves a refusal fine, but reading an OPEN stream's
// frames from one races the handler that is still writing them.
func firstFrame(t *testing.T, e *echo.Echo, path string) (int, points.LeaderboardEvent) {
	t.Helper()
	srv := httptest.NewServer(e)
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+path, nil)
	require.NoError(t, err)
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	// Closed before the server: the handler ends when its browser goes away,
	// and srv.Close waits for it to.
	defer res.Body.Close()

	var frame points.LeaderboardEvent
	if res.StatusCode != http.StatusOK {
		return res.StatusCode, frame
	}
	line, err := bufio.NewReader(res.Body).ReadString('\n')
	require.NoError(t, err, "the stream opened and closed without a frame")
	require.True(t, strings.HasPrefix(line, "data: "), "not a data frame: %q", line)
	require.NoError(t, json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &frame))
	return res.StatusCode, frame
}

// superAdminRoutes are the four routes, each with a body its handler would
// accept, so a refusal can only be about the event.
var superAdminRoutes = []struct {
	name, method, suffix, body string
}{
	{"board", http.MethodGet, "/leaderboard", ""},
	{"duration", http.MethodPut, "/leaderboard", `{"from":null,"to":null}`},
	{"stream", http.MethodGet, "/leaderboard/stream", ""},
	{"adjustment", http.MethodPost, "/points/adjust",
		`{"email":"ada@example.com","delta":"5","reason":"Stamp card honoured"}`},
}

func TestASuperAdminNamingAMalformedEventIsTold404(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := f.superAdminAPI(superAdminOf(f))

	for _, route := range superAdminRoutes {
		t.Run(route.name, func(t *testing.T) {
			rec := hit(t, e, route.method,
				"/api/v1/super-admin/events/not-a-uuid"+route.suffix, route.body)

			require.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
			assert.Equal(t, "Event not found.", messageOf(t, rec))
		})
	}
}

// The case the Admin's routes get wrong for a Super Admin today, one way per
// route: a 500, a 500, a stream that opens empty, and "holds no ticket".
func TestASuperAdminNamingAnEventThatDoesNotExistIsTold404(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := f.superAdminAPI(superAdminOf(f))
	unknown := uuid.NewString()

	for _, route := range superAdminRoutes {
		t.Run(route.name, func(t *testing.T) {
			rec := hit(t, e, route.method,
				"/api/v1/super-admin/events/"+unknown+route.suffix, route.body)

			require.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
			assert.Equal(t, "Event not found.", messageOf(t, rec))
			// The stream above all: a 200 here is headers already sent, and an
			// EventSource that reconnects to nothing, forever.
			assert.NotEqual(t, "text/event-stream", rec.Header().Get(echo.HeaderContentType))
		})
	}

	// Nothing was written anywhere on the way to the refusal.
	var entries int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM visitor_point_ledger`).Scan(&entries))
	assert.Zero(t, entries)
}

func TestASuperAdminWithoutASignInIsRefused(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := f.superAdminAPI(func(echo.Context) (points.Acting, bool) {
		return points.Acting{}, false
	})

	for _, route := range superAdminRoutes {
		t.Run(route.name, func(t *testing.T) {
			rec := hit(t, e, route.method,
				"/api/v1/super-admin/events/"+f.eventID.String()+route.suffix, route.body)

			assert.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
		})
	}
}

func TestASuperAdminReadsTheBoardOfTheEventItNames(t *testing.T) {
	// Not admitted: the fixture's holder would otherwise stand on zero (spec 029
	// FR-008) in a ranking this test is not about.
	f := newFixture(t, &noRanking{}).notAdmitted(t)
	players := f.competitors(t, 5)
	other := f.secondEvent(t, "PUBLISHED")
	f.onEvent(other).creditAt(t, "zed@example.com", "900", at(1))

	e := f.superAdminAPI(superAdminOf(f))
	rec := hit(t, e, http.MethodGet,
		"/api/v1/super-admin/events/"+f.eventID.String()+"/leaderboard", "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	assert.Equal(t, players[:3], podiumEmails(t, rec.Body.Bytes()))
	assert.NotContains(t, rec.Body.String(), "zed@example.com", "another event's scorer reached this board")

	// And it is the SAME answer the event's own Admin gets, paging and search
	// included: one screen draws both, so one shape has to serve both.
	admin := f.adminAPI()
	for _, query := range []string{"", "?page=2&limit=1", "?query=player04"} {
		mine := hit(t, e, http.MethodGet,
			"/api/v1/super-admin/events/"+f.eventID.String()+"/leaderboard"+query, "")
		theirs := hit(t, admin, http.MethodGet, "/api/v1/admin/leaderboard"+query, "")

		require.Equal(t, http.StatusOK, theirs.Code, theirs.Body.String())
		assert.JSONEq(t, theirs.Body.String(), mine.Body.String(), "query %q", query)
	}
}

func TestASuperAdminWatchesTheBoardOfTheEventItNames(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t)
	f.creditAt(t, "ada@example.com", "30", at(1))
	other := f.secondEvent(t, "PUBLISHED")
	f.onEvent(other).creditAt(t, "zed@example.com", "900", at(1))

	status, frame := firstFrame(t, f.superAdminAPI(superAdminOf(f)),
		"/api/v1/super-admin/events/"+f.eventID.String()+"/leaderboard/stream")

	require.Equal(t, http.StatusOK, status)
	require.Len(t, frame.Podium, 1)
	assert.Equal(t, "ada@example.com", frame.Podium[0].Email)
}

func TestASuperAdminRunsTheBoardOfAnEventThatIsNotPublished(t *testing.T) {
	// The event provider answers for PUBLISHED events only, which is the public
	// board's question. It is not this one: a draft's duration is set before it
	// goes on sale, and a finished event's board is the record of who won.
	f := newFixture(t, &noRanking{})
	e := f.superAdminAPI(superAdminOf(f))

	for _, status := range []string{"DRAFT", "COMPLETED"} {
		t.Run(status, func(t *testing.T) {
			event := f.secondEvent(t, status)
			f.onEvent(event).creditAt(t, "cy@example.com", "15", at(1))
			base := "/api/v1/super-admin/events/" + event.String()

			rec := hit(t, e, http.MethodGet, base+"/leaderboard", "")
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			assert.Equal(t, []string{"cy@example.com"}, podiumEmails(t, rec.Body.Bytes()))

			code, frame := firstFrame(t, e, base+"/leaderboard/stream")
			require.Equal(t, http.StatusOK, code)
			require.Len(t, frame.Podium, 1)
			assert.Equal(t, "cy@example.com", frame.Podium[0].Email)

			opens, closes := datesOf(t, f, event)
			rec = hit(t, e, http.MethodPut, base+"/leaderboard", windowBody(t, opens, closes))
			assert.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		})
	}
}

func TestASuperAdminsDurationLandsOnTheEventItNames(t *testing.T) {
	f := newFixture(t, &noRanking{})
	named := f.secondEvent(t, "PUBLISHED")
	opens, closes := datesOf(t, f, named)

	rec := hit(t, f.superAdminAPI(superAdminOf(f)), http.MethodPut,
		"/api/v1/super-admin/events/"+named.String()+"/leaderboard", windowBody(t, opens, closes))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	from, to, author := windowOf(t, f, named)
	require.True(t, from.Valid && to.Valid, "the named event's duration was not stored")
	assert.True(t, from.Time.Equal(opens), "from: got %s, want %s", from.Time, opens)
	assert.True(t, to.Time.Equal(closes), "to: got %s, want %s", to.Time, closes)
	require.NotNil(t, author, "the duration names no author")
	assert.Equal(t, f.cashier, *author, "the author is the Super Admin who set it")

	// The fixture's own event — the one an Admin credential would have named —
	// is exactly as it was.
	from, to, author = windowOf(t, f, f.eventID)
	assert.False(t, from.Valid || to.Valid, "the duration landed on another event too")
	assert.Nil(t, author)
}

func TestASuperAdminsAdjustmentLandsOnTheEventItNames(t *testing.T) {
	f := newFixture(t, &noRanking{})
	other := f.secondEvent(t, "PUBLISHED")
	e := f.superAdminAPI(superAdminOf(f))
	body := `{"email":"ada@example.com","delta":"7","reason":"Stamp card honoured"}`

	rec := hit(t, e, http.MethodPost,
		"/api/v1/super-admin/events/"+f.eventID.String()+"/points/adjust", body)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	assert.Equal(t, "7", dataOf(t, rec)["delta"])

	var source string
	var author uuid.UUID
	var delta decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT source, created_by, delta FROM visitor_point_ledger WHERE event_id = $1`,
		f.eventID).Scan(&source, &author, &delta))
	assert.Equal(t, points.SourceAdminAdjustment, source)
	assert.Equal(t, f.cashier, author, "the entry names the Super Admin as its author")
	assert.True(t, delta.Equal(decimal.NewFromInt(7)))
	assert.Zero(t, f.onEvent(other).count(t, "visitor_point_ledger"), "the adjustment reached another event")

	// The path IS the scope, not a label beside it: the same visitor named at an
	// event where they hold no ticket is turned away there.
	rec = hit(t, e, http.MethodPost,
		"/api/v1/super-admin/events/"+other.String()+"/points/adjust", body)
	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	assert.Zero(t, f.onEvent(other).count(t, "visitor_point_ledger"))
}

// The refactor that gave the two roles one body per capability must leave the
// Admin's routes answering exactly as before: the event from the credential,
// and nothing read from a path that has no event in it.
func TestTheAdminsLeaderboardStillTakesItsEventFromTheCredential(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t)
	players := f.competitors(t, 3)
	other := f.secondEvent(t, "PUBLISHED")
	e := f.adminAPI()

	rec := hit(t, e, http.MethodGet, "/api/v1/admin/leaderboard", "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, players, podiumEmails(t, rec.Body.Bytes()))

	status, frame := firstFrame(t, e, "/api/v1/admin/leaderboard/stream")
	require.Equal(t, http.StatusOK, status)
	assert.Len(t, frame.Podium, 3)

	opens, closes := datesOf(t, f, f.eventID)
	rec = hit(t, e, http.MethodPut, "/api/v1/admin/leaderboard", windowBody(t, opens, closes))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	from, _, author := windowOf(t, f, f.eventID)
	assert.True(t, from.Valid)
	require.NotNil(t, author)
	assert.Equal(t, f.cashier, *author)
	from, _, _ = windowOf(t, f, other)
	assert.False(t, from.Valid)

	before := f.count(t, "visitor_point_ledger")
	rec = hit(t, e, http.MethodPost, "/api/v1/admin/points/adjust",
		`{"email":"ada@example.com","delta":"4","reason":"Stamp card honoured"}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	assert.Equal(t, before+1, f.count(t, "visitor_point_ledger"))
	assert.Zero(t, f.onEvent(other).count(t, "visitor_point_ledger"))
}

// datesOf is an event's own span, which a duration has to fall inside.
func datesOf(t *testing.T, f fixture, eventID uuid.UUID) (time.Time, time.Time) {
	t.Helper()
	var opens, closes time.Time
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT start_date, end_date FROM events WHERE id = $1`, eventID).Scan(&opens, &closes))
	return opens, closes
}

func windowBody(t *testing.T, from, to time.Time) string {
	t.Helper()
	raw, err := json.Marshal(points.LeaderboardWindowRequest{From: &from, To: &to})
	require.NoError(t, err)
	return string(raw)
}

// windowOf reads an event's stored duration and who last set it.
func windowOf(t *testing.T, f fixture, eventID uuid.UUID) (pgtype.Timestamptz, pgtype.Timestamptz, *uuid.UUID) {
	t.Helper()
	var from, to pgtype.Timestamptz
	var author *uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT leaderboard_from, leaderboard_to, updated_by FROM event_point_settings WHERE event_id = $1`,
		eventID).Scan(&from, &to, &author))
	return from, to, author
}
