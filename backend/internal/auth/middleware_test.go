package auth_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// stubResolver stands in for the database so the cases that matter most — a
// resolver that is BROKEN, and a session revoked between two requests — can be
// produced exactly rather than approximated.
type stubResolver struct {
	actor auth.Actor
	err   error
	calls int
}

func (s *stubResolver) Resolve(context.Context, uuid.UUID) (auth.Actor, error) {
	s.calls++
	if s.err != nil {
		return auth.Actor{}, s.err
	}
	return s.actor, nil
}

const routePattern = "/api/v1/tenant/scan/:ticket_code"

// newAPI mounts one route behind the real middleware pair. The handler records
// whether it ran at all: every refusal below asserts on the status AND on the
// handler never being reached, because a 500 raised inside a handler that
// should never have executed would otherwise look like a passing refusal.
func newAPI(t *testing.T, resolver auth.Resolver) (*echo.Echo, *bool) {
	t.Helper()
	reached := false

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	g := e.Group("", auth.Authenticate(resolver, nil, testsupport.DiscardLogger()), auth.Authorize(testsupport.DiscardLogger()))
	g.GET(routePattern, func(c echo.Context) error {
		reached = true
		return c.NoContent(http.StatusOK)
	})
	return e, &reached
}

func call(e *echo.Echo, sessionID string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/tenant/scan/TIX-0001", nil)
	if sessionID != "" {
		req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: sessionID})
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

// actorHolding builds an actor whose role grants exactly the given routes.
// It goes through the exported constructor rather than a struct literal because
// Actor.granted is unexported on purpose — a test that could set it directly
// would be testing a shape no caller can produce.
func actorHolding(t *testing.T, routes ...string) auth.Actor {
	t.Helper()
	return auth.NewActorForTest(uuid.New(), auth.ScopeTenant, routes...)
}

func TestARequestWithNoCredentialIsRefused(t *testing.T) {
	e, reached := newAPI(t, &stubResolver{actor: actorHolding(t, "GET "+routePattern)})

	rec := call(e, "")

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached, "the handler ran for an unauthenticated request")
}

func TestARevokedSessionIsRefusedOnTheVeryNextRequest(t *testing.T) {
	// The guarantee FR-031 and SC-010 make: no window, no propagation delay.
	// The first request succeeds, the session is revoked, the second fails —
	// with nothing in between but the revocation itself.
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	e, reached := newAPI(t, resolver)
	id := uuid.NewString()

	require.Equal(t, http.StatusOK, call(e, id).Code)
	require.True(t, *reached)

	*reached = false
	resolver.err = auth.ErrNoSession

	rec := call(e, id)
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached, "a revoked session reached the handler")
}

func TestTheActorIsResolvedOnEveryRequestAndNeverReused(t *testing.T) {
	// The structural reason revocation is immediate: nothing is cached. If a
	// future change memoised the actor, this is the test that would notice —
	// the refusal test above would still pass on a cache with a short TTL.
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	e, _ := newAPI(t, resolver)

	id := uuid.NewString()
	for range 3 {
		require.Equal(t, http.StatusOK, call(e, id).Code)
	}

	assert.Equal(t, 3, resolver.calls, "the actor was resolved fewer times than there were requests")
}

func TestAnInactiveUserIsRefused(t *testing.T) {
	e, reached := newAPI(t, &stubResolver{err: auth.ErrUserInactive})

	rec := call(e, uuid.NewString())

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached)
}

func TestAnInactiveOrganisationIsRefused(t *testing.T) {
	// FR-054: deactivating a tenant or booth refuses its users while keeping
	// its history. The account itself is untouched and still active.
	e, reached := newAPI(t, &stubResolver{err: auth.ErrOrgInactive})

	rec := call(e, uuid.NewString())

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached)
}

func TestEveryRefusalReasonGivesTheSameAnswer(t *testing.T) {
	// FR-029: a caller must not be able to tell a revoked session from a
	// deactivated account from a deactivated organisation. Same status, same
	// body — otherwise the refusal is an oracle.
	var bodies []string
	for _, cause := range []error{auth.ErrNoSession, auth.ErrUserInactive, auth.ErrOrgInactive} {
		e, _ := newAPI(t, &stubResolver{err: cause})
		rec := call(e, uuid.NewString())
		require.Equal(t, http.StatusUnauthorized, rec.Code, "cause %v", cause)
		bodies = append(bodies, rec.Body.String())
	}

	assert.Equal(t, bodies[0], bodies[1])
	assert.Equal(t, bodies[1], bodies[2])
}

func TestABrokenResolverRefusesRatherThanAllows(t *testing.T) {
	// The rule this file exists to hold. Principle VII says fail OPEN when the
	// CACHE is unreachable; that must never be borrowed here. A resolver that
	// errors has not said the request is fine — it has said nothing.
	e, reached := newAPI(t, &stubResolver{err: errors.New("connection refused")})

	rec := call(e, uuid.NewString())

	assert.Equal(t, http.StatusServiceUnavailable, rec.Code)
	assert.False(t, *reached, "a request was served while authorization was unverifiable")
}

func TestAnActorWithoutTheRouteIsForbidden(t *testing.T) {
	e, reached := newAPI(t, &stubResolver{actor: actorHolding(t, "POST /api/v1/tenant/transaction")})

	rec := call(e, uuid.NewString())

	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.False(t, *reached)
}

func TestAGrantIsPerMethodNotPerPath(t *testing.T) {
	// The granularity the route-shaped permission buys: holding POST on a path
	// must not confer GET on it. A named permission like "tenant.manage" could
	// not express the difference; this can, so it must.
	e, _ := newAPI(t, &stubResolver{actor: actorHolding(t, "POST "+routePattern)})

	assert.Equal(t, http.StatusForbidden, call(e, uuid.NewString()).Code)
}

func TestAuthorizationMatchesThePatternNotTheURL(t *testing.T) {
	// The single easiest thing to get wrong here. Permissions store the route
	// PATTERN; the request carries a concrete URL. An actor granted the pattern
	// must pass, and one "granted" the literal URL must not — because no seed
	// could ever contain that literal.
	granted, _ := newAPI(t, &stubResolver{actor: actorHolding(t, "GET "+routePattern)})
	assert.Equal(t, http.StatusOK, call(granted, uuid.NewString()).Code)

	literal, _ := newAPI(t, &stubResolver{actor: actorHolding(t, "GET /api/v1/tenant/scan/TIX-0001")})
	assert.Equal(t, http.StatusForbidden, call(literal, uuid.NewString()).Code,
		"authorization matched the request URL instead of the registered route pattern")
}

func TestAuthorizeAloneRefusesWhenAuthenticateDidNotRun(t *testing.T) {
	// Mounting Authorize without Authenticate is a wiring mistake. It must fail
	// closed rather than wave everything through on a missing actor.
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	reached := false
	e.Group("", auth.Authorize(testsupport.DiscardLogger())).GET(routePattern, func(c echo.Context) error {
		reached = true
		return c.NoContent(http.StatusOK)
	})

	req := httptest.NewRequest(http.MethodGet, "/api/v1/tenant/scan/TIX-0001", nil)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.False(t, reached)
}

func TestAMalformedCookieDoesNotFallThroughToABearerToken(t *testing.T) {
	// A browser presenting a broken cookie is refused as itself, rather than
	// being retried as some other caller. The cookie is the credential script
	// cannot read; a header is one script could have planted.
	tokens := auth.NewTokenIssuer("test-secret-value", time.Hour)
	signed, _, err := tokens.Issue(uuid.New(), time.Now().Add(time.Hour))
	require.NoError(t, err)

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	g := e.Group("", auth.Authenticate(resolver, tokens, testsupport.DiscardLogger()), auth.Authorize(testsupport.DiscardLogger()))
	g.GET(routePattern, func(c echo.Context) error { return c.NoContent(http.StatusOK) })

	req := httptest.NewRequest(http.MethodGet, "/api/v1/tenant/scan/TIX-0001", nil)
	req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "not-a-uuid"})
	req.Header.Set(echo.HeaderAuthorization, "Bearer "+signed)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Zero(t, resolver.calls, "the bearer token was tried after a malformed cookie")
}
