package points

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// visitorIdentity in isolation: the token must name the event in the path, and
// every other case is a refusal that never reaches the handler.

func runVisitorIdentity(t *testing.T, tokens *VisitorTokens, eventParam, header string) (reached Visitor, called bool, err error) {
	t.Helper()
	h := &Handler{svc: &Service{visitorTokens: tokens}}
	e := echo.New()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	if header != "" {
		req.Header.Set(visitorTokenHeader, header)
	}
	c := e.NewContext(req, httptest.NewRecorder())
	c.SetParamNames("event_id")
	c.SetParamValues(eventParam)

	err = h.visitorIdentity(func(c echo.Context) error {
		called = true
		reached, _ = visitorFrom(c)
		return nil
	})(c)
	return reached, called, err
}

func requireAppCode(t *testing.T, err error, code string) {
	t.Helper()
	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "expected an apperr, got %v", err)
	assert.Equal(t, code, appErr.Code)
}

func TestAVerifiedVisitorReachesTheHandlerWithTheirEmail(t *testing.T) {
	tokens := NewVisitorTokens("0123456789abcdef0123456789abcdef")
	eventID := uuid.New()
	raw, _, err := tokens.Mint(eventID, "ada@example.com", time.Now())
	require.NoError(t, err)

	visitor, called, err := runVisitorIdentity(t, tokens, eventID.String(), raw)

	require.NoError(t, err)
	assert.True(t, called)
	assert.Equal(t, Visitor{EventID: eventID, Email: "ada@example.com"}, visitor)
}

func TestAMissingOrForeignVisitorTokenNeverReachesTheHandler(t *testing.T) {
	tokens := NewVisitorTokens("0123456789abcdef0123456789abcdef")
	raw, _, err := tokens.Mint(uuid.New(), "ada@example.com", time.Now())
	require.NoError(t, err)

	_, called, err := runVisitorIdentity(t, tokens, uuid.New().String(), "")
	assert.False(t, called)
	requireAppCode(t, err, apperr.CodeVisitorTokenInvalid)

	_, called, err = runVisitorIdentity(t, tokens, uuid.New().String(), raw)
	assert.False(t, called, "a token for another event must not be accepted")
	requireAppCode(t, err, apperr.CodeVisitorTokenInvalid)
}

func TestWithoutASecretVisitorRoutesAnswerUnavailable(t *testing.T) {
	_, called, err := runVisitorIdentity(t, NewVisitorTokens(""), uuid.New().String(), "anything")

	assert.False(t, called)
	requireAppCode(t, err, apperr.CodeVisitorSurfaceUnavailable)
}
