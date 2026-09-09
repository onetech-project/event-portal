package auth_test

import (
	"bytes"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// FR-118: every authorization decision emits a structured record carrying the
// route, the outcome and correlation identifiers — and carrying NO names, email
// addresses, usernames or credentials.
//
// The prohibition is the half worth a test. The positive half fails loudly the
// first time someone reads a log; the negative half fails silently, forever,
// and is discovered by whoever is handed the logs afterwards.

// These are the values a leak would surface. Deliberately distinctive, so a
// substring search cannot pass by coincidence.
const (
	leakName     = "Adalovelace Bytheway"
	leakUsername = "ada-the-cashier-42"
	leakSecret   = "hunter2-swordfish"
)

func captured(t *testing.T, run func(e *echo.Echo, log *logger.Logger)) string {
	t.Helper()
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelDebug)

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	run(e, log)
	return buf.String()
}

// driveRequest drives one request through the middleware pair, presenting the leaky
// username and secret in every place a request can carry them.
func driveRequest(e *echo.Echo, sessionID string) {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/tenant/transaction",
		strings.NewReader(`{"username":"`+leakUsername+`","password":"`+leakSecret+`"}`))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	if sessionID != "" {
		req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: sessionID})
	}
	e.ServeHTTP(httptest.NewRecorder(), req)
}

func mount(e *echo.Echo, log *logger.Logger, resolver auth.Resolver) {
	g := e.Group("", auth.Authenticate(resolver, nil, log), auth.Authorize(log))
	g.POST("/api/v1/tenant/transaction", func(c echo.Context) error {
		return c.NoContent(http.StatusOK)
	})
}

func TestAnAllowedRequestIsRecordedWithItsRouteAndOutcome(t *testing.T) {
	actor := auth.NewActorForTest(uuid.New(), auth.ScopeTenant,
		"POST /api/v1/tenant/transaction")

	out := captured(t, func(e *echo.Echo, log *logger.Logger) {
		mount(e, log, &stubResolver{actor: actor})
		driveRequest(e, uuid.NewString())
	})

	assert.Contains(t, out, `"outcome":"allowed"`)
	assert.Contains(t, out, `"route":"/api/v1/tenant/transaction"`)
	assert.Contains(t, out, `"method":"POST"`)
}

func TestEveryRefusalIsRecordedWithWhichOneItWas(t *testing.T) {
	// The caller is told one indistinguishable thing; the log is told which.
	// That is the point of separating them, and it is what makes a deactivated
	// operator a different support call from an expired session.
	for _, tc := range []struct {
		cause error
		want  string
	}{
		{auth.ErrNoSession, "no_live_session"},
		{auth.ErrUserInactive, "user_inactive"},
		{auth.ErrOrgInactive, "organisation_inactive"},
	} {
		out := captured(t, func(e *echo.Echo, log *logger.Logger) {
			mount(e, log, &stubResolver{err: tc.cause})
			driveRequest(e, uuid.NewString())
		})
		assert.Contains(t, out, `"outcome":"`+tc.want+`"`, "cause %v", tc.cause)
	}
}

func TestARouteTheRoleDoesNotHoldIsRecorded(t *testing.T) {
	actor := auth.NewActorForTest(uuid.New(), auth.ScopeTenant, "GET /something/else")

	out := captured(t, func(e *echo.Echo, log *logger.Logger) {
		mount(e, log, &stubResolver{actor: actor})
		driveRequest(e, uuid.NewString())
	})

	assert.Contains(t, out, `"outcome":"route_not_granted"`)
	assert.Contains(t, out, `"role"`)
}

func TestABrokenResolverIsRecordedAsUnverifiableNotAsRefused(t *testing.T) {
	// "I could not check" and "I checked and said no" are different operational
	// facts, and conflating them sends someone hunting for a permissions bug
	// during a database outage.
	out := captured(t, func(e *echo.Echo, log *logger.Logger) {
		mount(e, log, &stubResolver{err: errors.New("connection refused")})
		driveRequest(e, uuid.NewString())
	})

	assert.Contains(t, out, `"outcome":"resolver_error"`)
}

func TestNoDecisionRecordCarriesANameUsernameOrSecret(t *testing.T) {
	// The prohibition, across EVERY path a decision can take. A refusal is the
	// tempting place to log the identifier that was tried, and it is exactly
	// where it must not appear: refused requests are the ones an attacker
	// generates, and a log is not a place to accumulate the usernames they
	// guessed.
	actor := auth.NewActorForTest(uuid.New(), auth.ScopeTenant,
		"POST /api/v1/tenant/transaction")

	paths := map[string]auth.Resolver{
		"allowed":          &stubResolver{actor: actor},
		"not granted":      &stubResolver{actor: auth.NewActorForTest(uuid.New(), auth.ScopeTenant)},
		"no session":       &stubResolver{err: auth.ErrNoSession},
		"user inactive":    &stubResolver{err: auth.ErrUserInactive},
		"org inactive":     &stubResolver{err: auth.ErrOrgInactive},
		"resolver blew up": &stubResolver{err: errors.New("connection refused")},
	}

	for name, resolver := range paths {
		out := captured(t, func(e *echo.Echo, log *logger.Logger) {
			mount(e, log, resolver)
			driveRequest(e, uuid.NewString())
		})
		require.NotEmpty(t, out, "%s produced no record at all", name)

		assert.NotContains(t, out, leakUsername, "%s leaked the submitted username", name)
		assert.NotContains(t, out, leakSecret, "%s leaked the submitted secret", name)
		assert.NotContains(t, out, leakName, "%s leaked a display name", name)
		assert.NotContains(t, out, "display_name", "%s logged a display_name field", name)
	}
}

func TestAnUnauthenticatedRequestIsRecordedWithoutInventingAnActor(t *testing.T) {
	out := captured(t, func(e *echo.Echo, log *logger.Logger) {
		mount(e, log, &stubResolver{actor: auth.Actor{}})
		driveRequest(e, "") // no cookie at all
	})

	assert.Contains(t, out, `"outcome":"no_credential"`)
	assert.NotContains(t, out, `"user_id"`,
		"a request with no credential named a user")
}
