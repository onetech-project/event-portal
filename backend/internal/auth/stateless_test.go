package auth_test

import (
	"context"
	"encoding/json"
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

/*
The stateless carrier, against a real database (spec 030 US4).

THE CASE THAT MATTERS MOST IS THE ONE THAT LOOKS LIKE A BUG: a token keeps
working after its session has been DELETED. That is not an oversight to be
tightened later — it is the exposure constitution 10.0.0 admits, and the test
exists so that anyone who "fixes" it has to decide to change the constitution
first.

Its companion is the bound. The window is JWT_TTL and nothing else, so
this file also proves the token stops at its expiry, that the cookie for the
same session is refused immediately, and that a dead session mints no successor.
*/

// statelessRig is the whole authenticated surface: the real middleware pair,
// the real service, and one route to be admitted to.
type statelessRig struct {
	e        *echo.Echo
	sessions *auth.Sessions
	svc      *auth.Service
	tokens   *auth.StaffTokens
	routes   *auth.RouteMap
	reached  *bool
}

func newStatelessRig(t *testing.T, jwtTTL time.Duration) (statelessRig, staffAccount, string) {
	t.Helper()
	r := newRevocation(t)

	tokens := auth.NewStaffTokens(testSecret, jwtTTL)
	svc := auth.NewService(r.pool, auth.NewRepository(r.pool), r.sessions, tokens,
		testsupport.DiscardLogger())

	// The REAL route map, read from `role_permissions` as startup does — so
	// this exercises the seed rather than a fixture that agrees with itself.
	routes, err := auth.LoadRouteMap(context.Background(), auth.NewRepository(r.pool))
	require.NoError(t, err)

	reached := false
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	g := e.Group("/api/v1",
		auth.Authenticate(r.sessions, tokens, routes, testsupport.DiscardLogger()),
		auth.Authorize(testsupport.DiscardLogger()))
	auth.NewHandler(svc).RegisterAuthenticatedRoutes(g)
	g.GET("/auth/me", func(c echo.Context) error {
		reached = true
		return c.NoContent(http.StatusOK)
	})

	account, credential := r.cashier(t)
	return statelessRig{
		e: e, sessions: r.sessions, svc: svc, tokens: tokens, routes: routes,
		reached: &reached,
	}, account, credential
}

// mintThroughTheEndpoint asks POST /auth/token with the session cookie, exactly
// as an API consumer would, and returns the status and the token.
func (r statelessRig) mintThroughTheEndpoint(credential string) (int, string) {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/token", nil)
	if credential != "" {
		req.AddCookie(&http.Cookie{Name: auth.SessionCookie, Value: credential})
	}
	rec := httptest.NewRecorder()
	r.e.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		return rec.Code, ""
	}
	var body struct {
		Data auth.TokenResponse `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		return rec.Code, ""
	}
	return rec.Code, body.Data.Token
}

func (r statelessRig) callWithBearer(token string) int {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
	rec := httptest.NewRecorder()
	r.e.ServeHTTP(rec, req)
	return rec.Code
}

func (r statelessRig) callWithCookie(credential string) int {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: auth.SessionCookie, Value: credential})
	rec := httptest.NewRecorder()
	r.e.ServeHTTP(rec, req)
	return rec.Code
}

/*
THE WHOLE POINT, AND THE THING THE CONSTITUTION HAD TO BE AMENDED FOR.

The session row is DELETED and the token keeps working. Principle XIII said a
credential whose session was revoked MUST be refused; amendment 10.0.0 admits
this one carrier, bounded by its lifetime. Anyone tightening this has to amend
the constitution back first — which is exactly the friction it should have.
*/
func TestAJWTAuthenticatesWithNoSessionRowAtAll(t *testing.T) {
	rig, _, credential := newStatelessRig(t, time.Hour)

	status, token := rig.mintThroughTheEndpoint(credential)
	require.Equal(t, http.StatusOK, status)
	require.NotEmpty(t, token)

	// The session is ended the way a sign-out ends one.
	actor, err := rig.sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)
	require.NoError(t, rig.svc.SignOut(context.Background(), actor.SessionID))

	// The row is gone...
	_, err = rig.sessions.Resolve(context.Background(), credential)
	require.ErrorIs(t, err, auth.ErrNoSession)

	// ...and the token still works.
	assert.Equal(t, http.StatusOK, rig.callWithBearer(token),
		"the stateless token was refused after its session was revoked; "+
			"constitution 10.0.0 admits that window, so this is a change to the amendment")
}

// THE OTHER HALF OF THE SAME MOMENT. The browser's cookie stops working at
// once, which is what "never the browser's credential" buys.
func TestTheCookieIsRefusedImmediatelyWhileTheJWTStillWorks(t *testing.T) {
	rig, _, credential := newStatelessRig(t, time.Hour)

	status, token := rig.mintThroughTheEndpoint(credential)
	require.Equal(t, http.StatusOK, status)

	actor, err := rig.sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)
	require.NoError(t, rig.svc.SignOut(context.Background(), actor.SessionID))

	assert.Equal(t, http.StatusUnauthorized, rig.callWithCookie(credential),
		"a revoked session's cookie was still accepted")
	assert.Equal(t, http.StatusOK, rig.callWithBearer(token))
}

// THE BOUND. `JWT_TTL` is the only thing that ends a token, so this is the
// test that says the window closes at all.
func TestTheJWTStopsWorkingAtItsExpiry(t *testing.T) {
	// Short enough to elapse inside a test, which is why this is here and not
	// in the browser suite: no test may move PostgreSQL's clock, but a lifetime
	// this short is an ordinary configuration.
	//
	// NOT SUB-SECOND, and that is the whole reason for the odd number. `exp` is
	// written as `expiresAt.Unix()` — WHOLE SECONDS, per RFC 7519 — so a 900ms
	// lifetime minted at, say, 10:00:00.05 expires at 10:00:00.95, which
	// truncates to 10:00:00: the token is born already expired and the call two
	// lines below gets a 401. That happens whenever the mint lands in the first
	// tenth of a second, so it failed about one run in ten (measured
	// 2026-09-22: 1 in 12 alone, and it is what broke the full-suite run).
	//
	// At 1.5s the truncated `exp` is always a full second or more ahead of the
	// mint, whatever the fraction; the sleep then has to clear the worst case of
	// two seconds.
	rig, _, credential := newStatelessRig(t, 1500*time.Millisecond)

	status, token := rig.mintThroughTheEndpoint(credential)
	require.Equal(t, http.StatusOK, status)
	require.Equal(t, http.StatusOK, rig.callWithBearer(token))

	// The session is left entirely alone. What ends here is the token.
	time.Sleep(2500 * time.Millisecond)

	assert.Equal(t, http.StatusUnauthorized, rig.callWithBearer(token),
		"the token outlived JWT_TTL; nothing else bounds it")
	assert.Equal(t, http.StatusOK, rig.callWithCookie(credential),
		"the SESSION should be untouched — only the token expired")
}

// THE COOKIE WINS. A request carrying both is a browser, and a browser keeps
// next-request revocation.
func TestARequestCarryingBothIsDecidedByTheCookie(t *testing.T) {
	rig, _, credential := newStatelessRig(t, time.Hour)

	status, token := rig.mintThroughTheEndpoint(credential)
	require.Equal(t, http.StatusOK, status)

	actor, err := rig.sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)
	require.NoError(t, rig.svc.SignOut(context.Background(), actor.SessionID))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: auth.SessionCookie, Value: credential})
	req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
	rec := httptest.NewRecorder()
	rig.e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusUnauthorized, rec.Code,
		"the bearer overrode the cookie; a browser would keep working past a revocation")
}

/*
A TOKEN CANNOT MINT ITS SUCCESSOR, and that is structural rather than checked.

`POST /auth/token` sits on the authenticated group, which only the cookie
carrier reaches — so a JWT-only caller is refused before the handler runs. It is
what makes the amendment's "MUST NOT refresh itself" impossible to delete by
accident.
*/
func TestAJWTOnlyCallerCannotMintAToken(t *testing.T) {
	rig, _, credential := newStatelessRig(t, time.Hour)

	status, token := rig.mintThroughTheEndpoint(credential)
	require.Equal(t, http.StatusOK, status)

	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/token", nil)
	req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
	rec := httptest.NewRecorder()
	rig.e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusUnauthorized, rec.Code,
		"a stateless token minted another one; the window would never close")
}

// The session is re-resolved AT MINT (FR-009b), so a revocation that lands
// between authentication and minting refuses rather than handing out a fresh
// credential with a full lifetime ahead of it.
func TestADeadSessionMintsNothing(t *testing.T) {
	rig, _, credential := newStatelessRig(t, time.Hour)

	actor, err := rig.sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)
	require.NoError(t, rig.svc.SignOut(context.Background(), actor.SessionID))

	status, token := rig.mintThroughTheEndpoint(credential)
	assert.Equal(t, http.StatusUnauthorized, status)
	assert.Empty(t, token)
}

// A deactivated account cannot mint either, and for the same reason: the mint
// re-resolves, and an inactive user resolves to nothing.
func TestADeactivatedAccountMintsNothing(t *testing.T) {
	r := newRevocation(t)
	tokens := auth.NewStaffTokens(testSecret, time.Hour)
	svc := auth.NewService(r.pool, auth.NewRepository(r.pool), r.sessions, tokens,
		testsupport.DiscardLogger())

	account, credential := r.cashier(t)
	require.NoError(t, r.svc.SetUserActive(context.Background(), r.author, account.ID, false))

	_, err := svc.IssueToken(context.Background(), credential)
	assert.Error(t, err)
}

// The minted token carries the actor as it stood AT MINT — the role and scope a
// consumer will be authorized against until it expires.
func TestTheMintedTokenCarriesTheActorAsItStood(t *testing.T) {
	rig, account, credential := newStatelessRig(t, time.Hour)

	status, token := rig.mintThroughTheEndpoint(credential)
	require.Equal(t, http.StatusOK, status)

	claims, err := rig.tokens.Verify(token)
	require.NoError(t, err)

	assert.Equal(t, account.ID, claims.UserID)
	assert.Equal(t, auth.RoleTenant, claims.RoleID)
	assert.Equal(t, auth.ScopeTenant, claims.ScopeKind)

	// The SCOPE is the half a consumer is authorized by, so it is checked
	// against the assignment rather than against itself: a token naming the
	// wrong tenant would let a cashier act on another organisation for a whole
	// lifetime, with nothing able to stop it.
	actor, err := rig.sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)
	require.NotNil(t, claims.TenantID)
	require.NotNil(t, actor.TenantID)
	assert.Equal(t, *actor.TenantID, *claims.TenantID)
	assert.Nil(t, claims.BoothID, "a cashier is scoped to no booth")
}

// Nothing about the issued token reaches the row. A record of it would be the
// denylist Principle XIII forbids by name.
func TestNothingAboutTheTokenIsStored(t *testing.T) {
	rig, _, credential := newStatelessRig(t, time.Hour)

	status, token := rig.mintThroughTheEndpoint(credential)
	require.Equal(t, http.StatusOK, status)

	r := newRevocation(t)
	var n int
	require.NoError(t, r.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE token_hash = $1`,
		auth.HashSessionCredential(token)).Scan(&n))
	assert.Zero(t, n, "the stateless token was written to the sessions table")
}

// Minting does not open a session, which would make the stateless path stateful
// by the back door.
func TestMintingOpensNoSession(t *testing.T) {
	r := newRevocation(t)
	tokens := auth.NewStaffTokens(testSecret, time.Hour)
	svc := auth.NewService(r.pool, auth.NewRepository(r.pool), r.sessions, tokens,
		testsupport.DiscardLogger())

	account, credential := r.cashier(t)

	before := sessionCount(t, r, account.ID)
	_, err := svc.IssueToken(context.Background(), credential)
	require.NoError(t, err)

	assert.Equal(t, before, sessionCount(t, r, account.ID),
		"minting a token opened a session row")
}

func sessionCount(t *testing.T, r revocation, userID uuid.UUID) int {
	t.Helper()
	var n int
	require.NoError(t, r.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE user_id = $1`, userID).Scan(&n))
	return n
}
