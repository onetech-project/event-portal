package points_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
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

// Spec 029 FR-004–FR-007, SC-002, SC-003: the public board through its HTTP
// route, against a real ledger.

// stubEvents is the event domain answering for exactly one published event.
type stubEvents struct{ ref points.EventRef }

func (s stubEvents) PublishedEvent(_ context.Context, id uuid.UUID) (points.EventRef, error) {
	if id != s.ref.ID {
		return points.EventRef{}, points.ErrNotFound
	}
	return s.ref, nil
}

func (f fixture) withPublishedEvent() fixture {
	f.svc.WithEvents(stubEvents{ref: points.EventRef{
		ID: f.eventID, Name: "MANJO 2026", Slug: "manjo-2026",
		EndDate: time.Date(2026, 9, 21, 15, 0, 0, 0, time.UTC),
	}})
	f.svc.WithVisitorTokens(points.NewVisitorTokens(testVisitorSecret))
	return f
}

func (f fixture) serveBoard(t *testing.T, eventID uuid.UUID) *httptest.ResponseRecorder {
	t.Helper()
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	points.NewHandler(f.svc, nil, nil).RegisterPublicBoardRoutes(e.Group("/api/v1"))

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/leaderboard/"+eventID.String(), nil))
	return rec
}

// keysOf collects every JSON object key anywhere in a document, as dotted paths
// with array indices collapsed, so the whole shape can be compared at once.
func keysOf(prefix string, v any, into map[string]struct{}) {
	switch typed := v.(type) {
	case map[string]any:
		for k, child := range typed {
			path := k
			if prefix != "" {
				path = prefix + "." + k
			}
			into[path] = struct{}{}
			keysOf(path, child, into)
		}
	case []any:
		for _, child := range typed {
			keysOf(prefix+"[]", child, into)
		}
	}
}

func TestThePublicBoardCarriesTwentyAndNamesNobody(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	for i := range 25 {
		f.creditAt(t, fmt.Sprintf("player%02d@example.com", i), fmt.Sprintf("%d", (25-i)*10), at(1))
	}

	rec := f.serveBoard(t, f.eventID)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var envelope map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &envelope))
	data := envelope["data"].(map[string]any)

	got := map[string]struct{}{}
	keysOf("", data, got)
	paths := make([]string, 0, len(got))
	for k := range got {
		paths = append(paths, k)
	}
	sort.Strings(paths)
	// The ALLOWLIST. A field added to the public board fails here and has to be
	// justified against FR-005, rather than slipping out on the wire.
	assert.Equal(t, []string{
		"ends_at",
		"entries",
		"entries[].entry_id",
		"entries[].points",
		"entries[].rank",
		"entries[].username",
		"event",
		"event.id",
		"event.logo_url",
		"event.name",
		"event.slug",
		"mission",
		"mission.enabled",
		"mission.points_per_upload",
	}, paths)

	entries := data["entries"].([]any)
	require.Len(t, entries, points.PublicBoardSize, "the public board carries twenty and no more")
	for i, raw := range entries {
		assert.EqualValues(t, i+1, raw.(map[string]any)["rank"])
	}
	assert.NotContains(t, rec.Body.String(), "@example.com", "an email reached the public board")
	assert.NotContains(t, rec.Body.String(), "player20", "a participant below twentieth was named")
}

func TestAnUnpublishedEventHasNoPublicBoard(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	rec := f.serveBoard(t, uuid.New())

	assert.Equal(t, http.StatusNotFound, rec.Code)
}

func TestAnEventWithNoPointsYetHasAnEmptyBoardNotANull(t *testing.T) {
	// Nobody scored and nobody admitted: an admitted holder is on the board at
	// zero since spec 029 FR-008, which would make this board not empty.
	f := newFixture(t, &noRanking{}).notAdmitted(t).withPublishedEvent()

	rec := f.serveBoard(t, f.eventID)
	require.Equal(t, http.StatusOK, rec.Code)

	var envelope struct {
		Data struct {
			Entries []any `json:"entries"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &envelope))
	assert.NotNil(t, envelope.Data.Entries)
	assert.Empty(t, envelope.Data.Entries)
	assert.Contains(t, rec.Body.String(), `"entries":[]`)
}
