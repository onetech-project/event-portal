package points_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// "COME JOIN US!" and the recognised standing, through their HTTP routes
// (spec 029 FR-014–FR-021, FR-026).
//
// WHAT THE TICKET DOMAIN ANSWERS IS TESTED WHERE IT LIVES. Whether a REVOKED
// ticket or one at another event counts as "holds a live ticket" is
// `internal/ticket`'s query, exercised in its own visitor_identity_test.go. The
// stub here answers for the seeded holder and nobody else, which is what lets
// the REFUSAL be driven: one answer for every address this event does not know.

func (f fixture) visitorRouter(t *testing.T) *echo.Echo {
	t.Helper()
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	h := points.NewHandler(f.svc, nil, nil)
	api := e.Group("/api/v1")
	h.RegisterVisitorIdentifyRoute(api)
	h.RegisterVisitorStandingRoute(api)
	return e
}

func (f fixture) identify(t *testing.T, eventID uuid.UUID, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost,
		"/api/v1/leaderboard/"+eventID.String()+"/visitor/identify", strings.NewReader(body))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	rec := httptest.NewRecorder()
	f.visitorRouter(t).ServeHTTP(rec, req)
	return rec
}

func (f fixture) me(t *testing.T, token string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/leaderboard/"+f.eventID.String()+"/me", nil)
	if token != "" {
		req.Header.Set("X-Visitor-Token", token)
	}
	rec := httptest.NewRecorder()
	f.visitorRouter(t).ServeHTTP(rec, req)
	return rec
}

func dataOf(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var envelope map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &envelope), rec.Body.String())
	data, _ := envelope["data"].(map[string]any)
	return data
}

func codeOf(t *testing.T, rec *httptest.ResponseRecorder) float64 {
	t.Helper()
	var envelope map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &envelope), rec.Body.String())
	code, _ := envelope["code"].(float64)
	return code
}

func TestAnEmailHoldingATicketIsRecognisedWhateverItsCasing(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	rec := f.identify(t, f.eventID, `{"email":"  ADA@Example.com  "}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	data := dataOf(t, rec)
	token, _ := data["token"].(string)
	require.NotEmpty(t, token)
	assert.NotEmpty(t, data["expires_at"])

	visitor := data["visitor"].(map[string]any)
	tokens := points.NewVisitorTokens(testVisitorSecret)
	assert.Equal(t, tokens.EntryID(f.eventID, f.email), visitor["entry_id"],
		"the entry id must be the one the board keys the visitor's row on")
	assert.Equal(t, true, visitor["username_is_default"])

	// The token names the CANONICAL address, so the casing typed cannot split
	// one visitor's points across two keys.
	email, err := tokens.Verify(token, f.eventID)
	require.NoError(t, err)
	assert.Equal(t, f.email, email)
}

func TestAnAddressThisEventDoesNotKnowIsRefusedWithOneAnswer(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	rec := f.identify(t, f.eventID, `{"email":"stranger@example.com"}`)

	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.EqualValues(t, 404003, codeOf(t, rec))
	// FR-017: the sentence is the same whether or not the address exists
	// anywhere else, so the endpoint cannot be used to enumerate addresses.
	assert.Contains(t, rec.Body.String(), "Email address not registered")
}

func TestAMalformedOrEmptyEmailIsRefusedBeforeAnyLookup(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	empty := f.identify(t, f.eventID, `{"email":"   "}`)
	assert.Equal(t, http.StatusBadRequest, empty.Code)
	assert.Contains(t, empty.Body.String(), "Email address is required")

	malformed := f.identify(t, f.eventID, `{"email":"not-an-address"}`)
	assert.Equal(t, http.StatusBadRequest, malformed.Code)
	assert.Contains(t, malformed.Body.String(), "Enter a valid email address")
}

func TestAnUnknownEventHasNoIdentification(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	rec := f.identify(t, uuid.New(), `{"email":"ada@example.com"}`)

	assert.Equal(t, http.StatusNotFound, rec.Code)
}

func TestWithoutASecretIdentificationIsUnavailableRatherThanUnsigned(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.svc.WithVisitorTokens(points.NewVisitorTokens(""))

	rec := f.identify(t, f.eventID, `{"email":"ada@example.com"}`)

	require.Equal(t, http.StatusServiceUnavailable, rec.Code)
	assert.EqualValues(t, 503002, codeOf(t, rec))
}

func TestTheStandingOfSomebodyOutsideTheTopTwentyHasNoRankKeyAtAll(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	for i := range 25 {
		f.creditAt(t, string(rune('a'+i%26))+"-player@example.com", "1000", at(2))
	}
	f.creditAt(t, f.email, "1", at(2))

	token, _, err := points.NewVisitorTokens(testVisitorSecret).Mint(f.eventID, f.email, time.Now())
	require.NoError(t, err)

	rec := f.me(t, token)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	data := dataOf(t, rec)
	_, present := data["rank"]
	// ABSENT, not null: a null still says "there is a rank, and it is withheld".
	assert.False(t, present, "the rank key reached a visitor outside the Top 20")
	assert.NotContains(t, rec.Body.String(), `"rank"`)
	gap := data["gap"].(map[string]any)
	assert.Equal(t, "top20", gap["kind"])
	assert.NotContains(t, rec.Body.String(), "@example.com", "an email reached the standing")
}

func TestAStandingInsideTheTopTwentyCarriesItsRank(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, f.email, "100", at(2))

	token, _, err := points.NewVisitorTokens(testVisitorSecret).Mint(f.eventID, f.email, time.Now())
	require.NoError(t, err)

	data := dataOf(t, f.me(t, token))

	assert.EqualValues(t, 1, data["rank"])
	assert.Equal(t, "defend", data["gap"].(map[string]any)["kind"])
	// "defend" carries no distance, so the key is absent there too.
	_, hasPoints := data["gap"].(map[string]any)["points"]
	assert.False(t, hasPoints)
	assert.Equal(t, "100", data["points"])
}

func TestTheStandingRefusesAMissingOrForeignToken(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	assert.Equal(t, http.StatusUnauthorized, f.me(t, "").Code)

	elsewhere, _, err := points.NewVisitorTokens(testVisitorSecret).Mint(uuid.New(), f.email, time.Now())
	require.NoError(t, err)
	assert.Equal(t, http.StatusUnauthorized, f.me(t, elsewhere).Code)
}

// FR-016, clarified 2026-09-16. ADMISSION GATES EARNING, NOT RECOGNITION.
//
// The till, the booth and the story mission all refuse a ticket the gate has
// not scanned (spec 027 FR-170, FR-047) — and the board does not. Someone who
// bought a ticket and is still in the queue outside may enter their address,
// see their handle and watch the Top 20 on zero points. Nor does the
// leaderboard WINDOW gate it: the window says when points can be earned, not
// who the board recognises, so this identifies an hour before it opens.
//
// Without this, narrowing the visitor surface to `AdmittedAt` — which reads
// like a tightening rather than a change of behaviour — would turn every
// early arrival away with "Email address not registered", which is the one
// sentence that tells them their ticket is not real.
func TestATicketTheGateHasNotScannedIsStillRecognised(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t).withPublishedEvent()
	f.setWindow(t, hoursFromNow(1), hoursFromNow(6))

	rec := f.identify(t, f.eventID, `{"email":"ada@example.com"}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	token, _ := dataOf(t, rec)["token"].(string)
	require.NotEmpty(t, token)

	standing := dataOf(t, f.me(t, token))
	assert.Equal(t, "0", standing["points"], "a visitor who has earned nothing is on zero")
	// FR-026: no rank number for someone who is not on the board, and a holder
	// the gate has not admitted is not on it. The key is ABSENT, not null.
	_, ranked := standing["rank"]
	assert.False(t, ranked, "a visitor with no points was given a rank number")
	// FR-027, changed 2026-09-17: an empty board has room, so the race is for
	// first — one point away.
	gap := standing["gap"].(map[string]any)
	assert.Equal(t, "first", gap["kind"])
	assert.Equal(t, "1", gap["points"])
}
