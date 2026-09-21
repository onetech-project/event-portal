package auth_test

import (
	"context"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

/*
The stateless carrier's claims (spec 030 US4, constitution 10.0.0).

WHAT THESE CASES ARE REALLY GUARDING is everything that would make a token
accepted when it should not be. A token here is the one credential this system
cannot take back: there is no denylist, no session lookup and no revocation, so
verification is the whole of the defence and every hole in it is permanent for
the length of a lifetime.
*/

func staffTokens(ttl time.Duration) *auth.StaffTokens {
	return auth.NewStaffTokens(testSecret, ttl)
}

// signClaims mints a token from a raw claim map with the REAL secret.
//
// It exists so a case can be wrong in exactly one way: everything about these
// tokens verifies — signature, algorithm, expiry — except the claim under test.
// Minting through `Mint` could not produce them, which is the point: they are
// what a client or a future version of this system might send, not what this
// one writes.
func signClaims(t *testing.T, claims map[string]any) string {
	t.Helper()
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims(claims)).
		SignedString([]byte(testSecret))
	require.NoError(t, err)
	return signed
}

// scopedActor is an actor of every shape the claims can carry: a booth
// operator, who is scoped to an event AND a booth.
func scopedActor(t *testing.T) auth.Actor {
	t.Helper()
	actor := auth.NewActorForTest(uuid.New(), auth.ScopeBooth)
	actor.RoleID = auth.RoleGameMaster
	event, booth := uuid.New(), uuid.New()
	actor.EventID, actor.BoothID = &event, &booth
	return actor
}

func TestClaimsRoundTrip(t *testing.T) {
	t.Parallel()
	tokens := staffTokens(time.Hour)
	actor := scopedActor(t)

	signed, expiresAt, err := tokens.Mint(actor)
	require.NoError(t, err)

	claims, err := tokens.Verify(signed)
	require.NoError(t, err)

	assert.Equal(t, actor.UserID, claims.UserID)
	assert.Equal(t, actor.RoleID, claims.RoleID)
	assert.Equal(t, actor.ScopeKind, claims.ScopeKind)
	require.NotNil(t, claims.EventID)
	assert.Equal(t, *actor.EventID, *claims.EventID)
	require.NotNil(t, claims.BoothID)
	assert.Equal(t, *actor.BoothID, *claims.BoothID)
	// Absent rather than zero: this actor is scoped to no tenant, and a zero
	// UUID here would be an organisation nobody owns.
	assert.Nil(t, claims.TenantID)

	assert.WithinDuration(t, expiresAt, claims.ExpiresAt, time.Second)
}

// A Super Admin is scoped to nothing, and every id claim is simply absent.
func TestAnUnscopedActorRoundTripsWithNoIDs(t *testing.T) {
	t.Parallel()
	tokens := staffTokens(time.Hour)

	actor := auth.NewActorForTest(uuid.New(), auth.ScopeGlobal)
	actor.RoleID = auth.RoleSuperAdmin

	signed, _, err := tokens.Mint(actor)
	require.NoError(t, err)

	claims, err := tokens.Verify(signed)
	require.NoError(t, err)
	assert.Nil(t, claims.EventID)
	assert.Nil(t, claims.TenantID)
	assert.Nil(t, claims.BoothID)
	assert.Equal(t, auth.ScopeGlobal, claims.ScopeKind)
}

/*
THE EXPIRY IS iat + ttl AND NOTHING ELSE BOUNDS IT.

The token this one replaced clamped its expiry to the session's, so it could end
sooner but never outlive it. That clamp is GONE on purpose: a token outliving
its session is exactly what amendment 10.0.0 admits, and reinstating the clamp
would quietly withdraw the feature while every other test stayed green.
*/
func TestTheLifetimeIsTheIssuersAndIsNotClampedToAnything(t *testing.T) {
	t.Parallel()
	tokens := staffTokens(15 * time.Minute)

	_, expiresAt, err := tokens.Mint(scopedActor(t))
	require.NoError(t, err)

	assert.WithinDuration(t, time.Now().Add(15*time.Minute), expiresAt, 5*time.Second)
	assert.Equal(t, 15*time.Minute, tokens.TTL())
}

func TestAnExpiredTokenIsRefused(t *testing.T) {
	t.Parallel()
	past := staffTokens(-time.Minute)

	signed, _, err := past.Mint(scopedActor(t))
	require.NoError(t, err)

	_, err = staffTokens(time.Hour).Verify(signed)
	assert.ErrorIs(t, err, auth.ErrInvalidToken)
}

func TestATokenSignedWithAnotherSecretIsRefused(t *testing.T) {
	t.Parallel()
	other := auth.NewStaffTokens("a-different-secret-at-least-32-bytes-ok", time.Hour)

	signed, _, err := other.Mint(scopedActor(t))
	require.NoError(t, err)

	_, err = staffTokens(time.Hour).Verify(signed)
	assert.ErrorIs(t, err, auth.ErrInvalidToken)
}

/*
`typ` IS REQUIRED, and this is the case it exists for.

This process signs more than one kind of token with the same secret. Without the
claim, a token minted for another purpose would verify here and be read as a
staff actor — the only thing standing between them would be which claims each
side happened to read, which is not a boundary.
*/
func TestATokenOfTheWrongKindIsRefused(t *testing.T) {
	t.Parallel()
	tokens := staffTokens(time.Hour)

	// Hand-built with the RIGHT secret and a valid expiry, and the wrong `typ`.
	// Everything about it verifies except the one claim under test.
	signed := signClaims(t, map[string]any{
		"sub":   uuid.New().String(),
		"typ":   "visitor_identity",
		"rid":   auth.RoleAdmin,
		"scope": auth.ScopeEvent,
		"iat":   time.Now().Unix(),
		"exp":   time.Now().Add(time.Hour).Unix(),
	})

	_, err := tokens.Verify(signed)
	assert.ErrorIs(t, err, auth.ErrInvalidToken)
}

// A token with NO expiry never stops being presentable, and with nothing else
// bounding this carrier that would be a permanent credential.
func TestATokenWithNoExpiryIsRefused(t *testing.T) {
	t.Parallel()

	signed := signClaims(t, map[string]any{
		"sub":   uuid.New().String(),
		"typ":   "staff_access",
		"rid":   auth.RoleAdmin,
		"scope": auth.ScopeEvent,
		"iat":   time.Now().Unix(),
	})

	_, err := staffTokens(time.Hour).Verify(signed)
	assert.ErrorIs(t, err, auth.ErrInvalidToken)
}

// A claim that cannot be read is a refusal rather than a silent drop: an
// unreadable `bid` would otherwise turn a booth operator into an unscoped one.
func TestAnUnreadableClaimIsRefusedRatherThanDropped(t *testing.T) {
	t.Parallel()

	for name, claims := range map[string]map[string]any{
		"sub is not a UUID": {"sub": "not-a-uuid", "typ": "staff_access", "rid": auth.RoleAdmin, "scope": auth.ScopeEvent},
		"bid is not a UUID": {"sub": uuid.New().String(), "typ": "staff_access", "rid": auth.RoleGameMaster, "scope": auth.ScopeBooth, "bid": "nonsense"},
		"rid is missing":    {"sub": uuid.New().String(), "typ": "staff_access", "scope": auth.ScopeEvent},
		"scope is missing":  {"sub": uuid.New().String(), "typ": "staff_access", "rid": auth.RoleAdmin},
	} {
		claims["exp"] = time.Now().Add(time.Hour).Unix()
		_, err := staffTokens(time.Hour).Verify(signClaims(t, claims))
		assert.ErrorIs(t, err, auth.ErrInvalidToken, name)
	}
}

// Nothing about a bad token says WHICH thing was bad. A caller told the
// difference between "expired" and "forged" learns what this server accepts.
func TestEveryRefusalIsTheSameError(t *testing.T) {
	t.Parallel()
	tokens := staffTokens(time.Hour)

	for _, presented := range []string{"", "not-a-token", "a.b.c"} {
		_, err := tokens.Verify(presented)
		assert.ErrorIs(t, err, auth.ErrInvalidToken, "presented %q", presented)
	}
}

// --- The startup route map --------------------------------------------------

/*
The grants come from the DATABASE, once, and the test reads the real seed.

Asserting against a hand-written expectation would only prove the map copies
what the test put in it. What is worth knowing is that it agrees with
`role_permissions` as the migrations left it — because that agreement is the
whole reason the token can carry no grants of its own.
*/
func TestTheRouteMapMatchesTheSeedForEveryRole(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)

	routes, err := auth.LoadRouteMap(context.Background(), repo)
	require.NoError(t, err)
	require.Positive(t, routes.Size(), "the route map loaded nothing")

	for _, role := range []int16{
		auth.RoleTenant, auth.RoleGameMaster, auth.RoleAdmin,
		auth.RoleGateKeeper, auth.RoleSuperAdmin,
	} {
		granted := routes.Grants(role)
		assert.NotEmpty(t, granted, "role %d holds no routes at all", role)

		var seeded int
		require.NoError(t, pool.QueryRow(context.Background(), `
			SELECT count(*) FROM role_permissions rp
			  JOIN permissions p ON p.id = rp.permission_id
			 WHERE rp.role_id = $1 AND p.method IS NOT NULL`, role).Scan(&seeded))
		assert.Equal(t, seeded, len(granted),
			"role %d's map disagrees with role_permissions", role)
	}
}

// Every role holds the token route, and it is the case T045's migration exists
// for: folder 9's original grant was a one-time SELECT, so a permission added
// later is not retroactive and the route would 403 for everyone.
func TestEveryRoleHoldsTheTokenRoute(t *testing.T) {
	pool := testsupport.RequirePool(t)

	routes, err := auth.LoadRouteMap(context.Background(), auth.NewRepository(pool))
	require.NoError(t, err)

	for _, role := range []int16{
		auth.RoleTenant, auth.RoleGameMaster, auth.RoleAdmin,
		auth.RoleGateKeeper, auth.RoleSuperAdmin,
	} {
		_, held := routes.Grants(role)["POST /api/v1/auth/token"]
		assert.True(t, held, "role %d cannot mint a token", role)
	}
}

// An unknown role holds NOTHING rather than everything — a role added by a
// migration after this process started is refused on this path, which is the
// safe direction.
func TestAnUnknownRoleHoldsNothing(t *testing.T) {
	pool := testsupport.RequirePool(t)

	routes, err := auth.LoadRouteMap(context.Background(), auth.NewRepository(pool))
	require.NoError(t, err)

	assert.Empty(t, routes.Grants(999))

	// And an actor built on one can do nothing, rather than being unconstrained.
	actor := auth.ActorFromClaims(auth.StaffClaims{
		UserID: uuid.New(), RoleID: 999, ScopeKind: auth.ScopeEvent,
	}, routes)
	assert.False(t, actor.Can("GET", "/api/v1/auth/me"))
}

// The actor a token produces holds exactly what the map says and nothing the
// token asserted about itself.
func TestTheActorFromClaimsHoldsTheMapsRoutes(t *testing.T) {
	t.Parallel()

	routes := auth.NewRouteMapForTest(map[int16][]string{
		auth.RoleTenant: {"POST /api/v1/tenant/transaction"},
	})

	actor := auth.ActorFromClaims(auth.StaffClaims{
		UserID: uuid.New(), RoleID: auth.RoleTenant, ScopeKind: auth.ScopeTenant,
	}, routes)

	assert.True(t, actor.Can("POST", "/api/v1/tenant/transaction"))
	assert.False(t, actor.Can("GET", "/api/v1/tenant/transaction"),
		"a grant is per METHOD, not per path")

	// Active by construction: no row was read, and whether they were active was
	// settled when the token was minted.
	assert.True(t, actor.UserIsActive)
	assert.True(t, actor.OrgIsActive)
	// And it names no session, because there is none on this path.
	assert.Equal(t, uuid.Nil, actor.SessionID)
}
