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
	// presented is the credential the middleware handed over, so a test can
	// assert the cookie's value reaches the resolver UNCHANGED — hashing is the
	// resolver's job, and a middleware that pre-processed it would break every
	// session while every other assertion here still passed.
	presented string
}

func (s *stubResolver) Resolve(_ context.Context, credential string) (auth.Actor, error) {
	s.calls++
	s.presented = credential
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
	g := e.Group("",
		auth.Authenticate(resolver, testIssuer(), testRoutes(), testsupport.DiscardLogger()),
		auth.Authorize(testsupport.DiscardLogger()))
	g.GET(routePattern, func(c echo.Context) error {
		reached = true
		return c.NoContent(http.StatusOK)
	})
	return e, &reached
}

// testIssuer mints the stateless bearer tokens US4 introduces. Kept here
// because `logging_test.go` presents one to prove no carrier's credential is
// ever recorded.
func testIssuer() *auth.StaffTokens {
	return auth.NewStaffTokens(testSecret, time.Hour)
}

// call presents a credential the way a staff request does since spec 030: in
// the `staff_session` cookie, opaque, with nothing in it to decode.
//
// It takes the value VERBATIM rather than minting anything, because the
// resolver here is a stub — what is under test is whether the middleware reads
// the cookie and hands its value on, not whether a real credential matches a
// real row. Empty means no cookie at all.
func call(e *echo.Echo, credential string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/tenant/scan/TIX-0001", nil)
	if credential != "" {
		req.AddCookie(&http.Cookie{Name: auth.SessionCookie, Value: credential})
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

// liveCredential is a value shaped like the real thing: 43 base64url
// characters. Nothing here validates the shape, which is itself the point —
// see the garbage case below.
func liveCredential() string {
	raw, _, err := auth.NewSessionCredential()
	if err != nil {
		panic(err)
	}
	return raw
}

// testRoutes is the startup route map these tests authorize against: role 1
// holds the one route under test, and every other role holds nothing.
//
// Built through the exported constructor rather than a literal, because the
// grant set is unexported ON PURPOSE — a test that could assemble one by hand
// would be exercising a shape no caller can produce.
func testRoutes() *auth.RouteMap {
	return auth.NewRouteMapForTest(map[int16][]string{
		1: {"GET " + routePattern},
	})
}

// mintFor issues a bearer token for an actor, with the role the map grants.
func mintFor(t *testing.T, actor auth.Actor) string {
	t.Helper()
	actor.RoleID = 1
	signed, _, err := testIssuer().Mint(actor)
	require.NoError(t, err)
	return signed
}

func presentBearer(e *echo.Echo, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/tenant/scan/TIX-0001", nil)
	if token != "" {
		req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func bearerCall(t *testing.T, e *echo.Echo, actor auth.Actor) *httptest.ResponseRecorder {
	t.Helper()
	return presentBearer(e, mintFor(t, actor))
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
	credential := liveCredential()

	require.Equal(t, http.StatusOK, call(e, credential).Code)
	require.True(t, *reached)

	*reached = false
	resolver.err = auth.ErrNoSession

	rec := call(e, credential)
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached, "a revoked session reached the handler")
}

func TestTheActorIsResolvedOnEveryRequestAndNeverReused(t *testing.T) {
	// The structural reason revocation is immediate: nothing is cached. If a
	// future change memoised the actor, this is the test that would notice —
	// the refusal test above would still pass on a cache with a short TTL.
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	e, _ := newAPI(t, resolver)

	credential := liveCredential()
	for range 3 {
		require.Equal(t, http.StatusOK, call(e, credential).Code)
	}

	assert.Equal(t, 3, resolver.calls, "the actor was resolved fewer times than there were requests")
}

func TestAnInactiveUserIsRefused(t *testing.T) {
	e, reached := newAPI(t, &stubResolver{err: auth.ErrUserInactive})

	rec := call(e, liveCredential())

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached)
}

func TestAnInactiveOrganisationIsRefused(t *testing.T) {
	// FR-054: deactivating a tenant or booth refuses its users while keeping
	// its history. The account itself is untouched and still active.
	e, reached := newAPI(t, &stubResolver{err: auth.ErrOrgInactive})

	rec := call(e, liveCredential())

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
		rec := call(e, liveCredential())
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

	rec := call(e, liveCredential())

	assert.Equal(t, http.StatusServiceUnavailable, rec.Code)
	assert.False(t, *reached, "a request was served while authorization was unverifiable")
}

func TestAnActorWithoutTheRouteIsForbidden(t *testing.T) {
	e, reached := newAPI(t, &stubResolver{actor: actorHolding(t, "POST /api/v1/tenant/transaction")})

	rec := call(e, liveCredential())

	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.False(t, *reached)
}

func TestAGrantIsPerMethodNotPerPath(t *testing.T) {
	// The granularity the route-shaped permission buys: holding POST on a path
	// must not confer GET on it. A named permission like "tenant.manage" could
	// not express the difference; this can, so it must.
	e, _ := newAPI(t, &stubResolver{actor: actorHolding(t, "POST "+routePattern)})

	assert.Equal(t, http.StatusForbidden, call(e, liveCredential()).Code)
}

func TestAuthorizationMatchesThePatternNotTheURL(t *testing.T) {
	// The single easiest thing to get wrong here. Permissions store the route
	// PATTERN; the request carries a concrete URL. An actor granted the pattern
	// must pass, and one "granted" the literal URL must not — because no seed
	// could ever contain that literal.
	granted, _ := newAPI(t, &stubResolver{actor: actorHolding(t, "GET "+routePattern)})
	assert.Equal(t, http.StatusOK, call(granted, liveCredential()).Code)

	literal, _ := newAPI(t, &stubResolver{actor: actorHolding(t, "GET /api/v1/tenant/scan/TIX-0001")})
	assert.Equal(t, http.StatusForbidden, call(literal, liveCredential()).Code,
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

// Spec 030. The cookie carries a SECRET now, and the difference from the
// carrier that was removed is the whole of why this one is safe.
//
// A session ROW ID is not a credential and never was: it sits in the payload of
// every token naming the session, so anyone who has ever held one can read it,
// and resolving by it ignored the token's own expiry. It is refused here by
// construction rather than by a check — the resolver is asked about the value
// as presented, and no row has the hash of a UUID.
func TestASessionRowIDInTheCookieIsNotACredential(t *testing.T) {
	// Refused BY THE DATABASE, not by a shape check: there is nothing about a
	// UUID that makes it recognisably not-a-credential, and adding a rule that
	// said so would let a caller tell "malformed" from "unknown" by timing.
	resolver := &stubResolver{err: auth.ErrNoSession}
	e, reached := newAPI(t, resolver)

	rowID := uuid.New().String()
	rec := call(e, rowID)

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached)
	assert.Equal(t, rowID, resolver.presented,
		"the id was taken as something other than a credential on its way through")
}

// Garbage in the cookie is refused as "no live session", identically to every
// other refusal, and it reaches the resolver unchanged on the way.
func TestGarbageInTheCookieIsRefused(t *testing.T) {
	resolver := &stubResolver{err: auth.ErrNoSession}
	e, reached := newAPI(t, resolver)

	rec := call(e, "not-a-credential")

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.False(t, *reached)
	assert.Equal(t, "not-a-credential", resolver.presented,
		"the middleware altered the presented credential before resolving it")
}

// An EMPTY cookie is "no credential" rather than a failed lookup: a request
// carrying nothing is not an authentication attempt, and asking the database
// about an empty string would be a round trip to learn what is already known.
func TestAnEmptyCookieIsNotResolvedAtAll(t *testing.T) {
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	e, reached := newAPI(t, resolver)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/tenant/scan/TIX-0001", nil)
	req.AddCookie(&http.Cookie{Name: auth.SessionCookie, Value: ""})
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Zero(t, resolver.calls, "an empty cookie was taken to the database")
	assert.False(t, *reached)
}

/*
THE STATELESS CARRIER (US4, constitution 10.0.0).

A bearer token is accepted on its SIGNATURE AND EXPIRY ALONE. The resolver is
not called at all, which is asserted rather than assumed: a middleware that
quietly resolved as well would make this the slow path while leaving the
revocation window exactly where it is.
*/
func TestABearerAuthenticatesWithoutReadingAnyRow(t *testing.T) {
	// The resolver would REFUSE if it were asked. So a passing request proves
	// it was not.
	resolver := &stubResolver{err: auth.ErrNoSession}
	e, reached := newAPI(t, resolver)

	rec := bearerCall(t, e, actorHolding(t, "GET "+routePattern))

	assert.Equal(t, http.StatusOK, rec.Code)
	assert.True(t, *reached)
	assert.Zero(t, resolver.calls, "the stateless path read a row")
}

// THE COOKIE WINS, and the JWT is not examined. A request carrying a cookie is
// a browser, and the amendment says the stateless carrier is "never the
// browser's credential" — so a stale bearer in a console's headers can never
// downgrade a session that would otherwise have been refused.
func TestTheCookieWinsWhenBothArePresented(t *testing.T) {
	resolver := &stubResolver{err: auth.ErrNoSession}
	e, reached := newAPI(t, resolver)

	signed := mintFor(t, actorHolding(t, "GET "+routePattern))
	req := httptest.NewRequest(http.MethodGet, "/api/v1/tenant/scan/TIX-0001", nil)
	req.AddCookie(&http.Cookie{Name: auth.SessionCookie, Value: liveCredential()})
	req.Header.Set(echo.HeaderAuthorization, "Bearer "+signed)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	// Refused, because the COOKIE was resolved and refused — the token that
	// would have been accepted was never looked at.
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, 1, resolver.calls, "the cookie was not the carrier that decided")
	assert.False(t, *reached)
}

func TestAnExpiredBearerIsRefused(t *testing.T) {
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	e, reached := newAPI(t, resolver)

	// Minted by an issuer whose lifetime has already run out.
	past := auth.NewStaffTokens(testSecret, -time.Minute)
	signed, _, err := past.Mint(actorHolding(t, "GET "+routePattern))
	require.NoError(t, err)

	assert.Equal(t, http.StatusUnauthorized, presentBearer(e, signed).Code)
	assert.False(t, *reached)
	assert.Zero(t, resolver.calls)
}

func TestABearerSignedWithAnotherSecretIsRefused(t *testing.T) {
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	e, reached := newAPI(t, resolver)

	other := auth.NewStaffTokens("a-different-secret-at-least-32-bytes-ok", time.Hour)
	signed, _, err := other.Mint(actorHolding(t, "GET "+routePattern))
	require.NoError(t, err)

	assert.Equal(t, http.StatusUnauthorized, presentBearer(e, signed).Code)
	assert.False(t, *reached)
}

// Garbage, and a token of the wrong kind, are the same answer as no token at
// all — and none of them reaches the database.
func TestAMalformedBearerIsRefusedWithoutALookup(t *testing.T) {
	resolver := &stubResolver{actor: actorHolding(t, "GET "+routePattern)}
	e, reached := newAPI(t, resolver)

	for _, presented := range []string{"not-a-token", "a.b.c", ""} {
		rec := presentBearer(e, presented)
		assert.Equal(t, http.StatusUnauthorized, rec.Code, "presented %q", presented)
	}
	assert.False(t, *reached)
	assert.Zero(t, resolver.calls)
}

// A bearer authorizes against the ROUTE MAP, so a role that does not hold the
// route is forbidden exactly as it would be on the cookie path.
func TestABearerIsAuthorizedAgainstTheRouteMap(t *testing.T) {
	e, reached := newAPI(t, &stubResolver{err: auth.ErrNoSession})

	// The map below grants the route to role 1 and nothing to role 2.
	held := auth.NewActorForTest(uuid.New(), auth.ScopeTenant)
	held.RoleID = 2

	signed, _, err := testIssuer().Mint(held)
	require.NoError(t, err)

	assert.Equal(t, http.StatusForbidden, presentBearer(e, signed).Code)
	assert.False(t, *reached)
}

// A bearer NAMES NO SESSION, so the operations that address one are unreachable
// with it. That is deliberate: signing out a session the token cannot name
// would have to guess which, and guessing is how one device signs out another.
func TestABearerCarriesNoSessionID(t *testing.T) {
	var seen bool
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	e.Group("",
		auth.Authenticate(&stubResolver{err: auth.ErrNoSession}, testIssuer(), testRoutes(),
			testsupport.DiscardLogger()),
		auth.Authorize(testsupport.DiscardLogger()),
	).GET(routePattern, func(c echo.Context) error {
		_, seen = auth.SessionIDFrom(c)
		return c.NoContent(http.StatusOK)
	})

	require.Equal(t, http.StatusOK,
		presentBearer(e, mintFor(t, actorHolding(t, "GET "+routePattern))).Code)
	assert.False(t, seen, "a bearer-authenticated request named a session")
}
