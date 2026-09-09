package auth_test

import (
	"context"
	"net/netip"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// These replace the sign-in tests that lived in internal/admin before spec 027
// retired that domain. Same ground — an unknown identifier, a wrong password,
// an empty field, a refusal that leaks nothing — plus what is new here: two
// kinds of identifier, and a session that has to resolve to an actor before the
// sign-in is allowed to succeed.

const testSecret = "test-secret-value-at-least-32-bytes-long"
const password = "correct-horse-battery-staple"

func newAuthService(t *testing.T) (*auth.Service, *testsupport.Pool) {
	t.Helper()
	pool := testsupport.RequirePool(t)

	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour)
	tokens := auth.NewTokenIssuer(testSecret, time.Hour)
	return auth.NewService(pool, repo, sessions, tokens, testsupport.DiscardLogger()), pool
}

func hashed(t *testing.T) string {
	t.Helper()
	h, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	require.NoError(t, err)
	return string(h)
}

func signInAs(t *testing.T, svc *auth.Service, req auth.SignInRequest) (auth.SignInResponse, error) {
	t.Helper()
	return svc.SignIn(context.Background(), req, netip.MustParseAddr("203.0.113.9"), "test-agent")
}

func TestASuperAdminSignsInWithAUsernameLikeEveryOtherRole(t *testing.T) {
	// Spec 027 FR-007, rewritten 2026-09-08. This asserted an EMAIL sign-in
	// until the two-kinds rule was withdrawn; the Super Admin now signs in the
	// same way as everyone else, and their address authenticates nothing.
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "boss@example.com", hashed(t))

	resp, err := signInAs(t, svc, auth.SignInRequest{
		Username: testsupport.UsernameFor("boss@example.com"), Password: password})

	require.NoError(t, err)
	assert.NotEmpty(t, resp.Token)
	assert.True(t, resp.ExpiresAt.After(time.Now()))
	assert.Equal(t, "Super Admin", resp.Actor.Role)
	assert.Equal(t, auth.ScopeGlobal, resp.Actor.ScopeKind)
	assert.Nil(t, resp.Actor.EventID, "a Super Admin is bound to no event")
}

func TestStaffSignInWithAUsername(t *testing.T) {
	svc, pool := newAuthService(t)
	event := testsupport.SeedEvent(t, pool, "staff-signin", "PUBLISHED")
	testsupport.SeedStaffUser(t, pool, "admin-01", hashed(t), 3, auth.ScopeEvent, &event.ID)

	resp, err := signInAs(t, svc, auth.SignInRequest{Username: "admin-01", Password: password})

	require.NoError(t, err)
	assert.Equal(t, "Admin", resp.Actor.Role)
	require.NotNil(t, resp.Actor.EventID)
	assert.Equal(t, event.ID, *resp.Actor.EventID)
}

func TestAnEmailPresentedToSignInIsRefused(t *testing.T) {
	// FR-018, narrowed 2026-09-08. There is one refusal direction left: an
	// address is never an identifier anywhere, for any role.
	//
	// A 401 rather than a 400, deliberately — a validation error naming the
	// field would confirm addresses are understood, and the refusal must
	// disclose nothing about whether any account exists.
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "boss2@example.com", hashed(t))

	_, err := signInAs(t, svc, auth.SignInRequest{Email: "boss2@example.com", Password: password})

	requireUnauthorized(t, err)
}

func TestAnEmailIsRefusedEvenAlongsideAValidUsername(t *testing.T) {
	// The username here is correct and the password is correct. The address
	// alone is what refuses it, so a client that keeps sending both cannot
	// half-work its way through the change.
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "boss3@example.com", hashed(t))

	_, err := signInAs(t, svc, auth.SignInRequest{
		Username: testsupport.UsernameFor("boss3@example.com"),
		Email:    "boss3@example.com",
		Password: password,
	})

	requireUnauthorized(t, err)
}

func TestAnUnknownIdentifierAndAWrongPasswordAreIndistinguishable(t *testing.T) {
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "real@example.com", hashed(t))

	_, unknownErr := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("ghost@example.com"), Password: password})
	_, wrongErr := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("real@example.com"), Password: "not-it"})

	requireUnauthorized(t, unknownErr)
	requireUnauthorized(t, wrongErr)
	assert.Equal(t, unknownErr.Error(), wrongErr.Error(),
		"the two refusals differ, which makes sign-in an account-enumeration oracle")
}

func TestAnEmptyPasswordIsRefusedWithoutALookup(t *testing.T) {
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "empty@example.com", hashed(t))

	_, err := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("empty@example.com"), Password: ""})

	requireUnauthorized(t, err)
}

func TestADeactivatedAccountCannotSignIn(t *testing.T) {
	svc, pool := newAuthService(t)
	id := testsupport.SeedAdmin(t, pool, "gone@example.com", hashed(t))
	testsupport.DeactivateUser(t, pool, id)

	_, err := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("gone@example.com"), Password: password})

	requireUnauthorized(t, err)
}

func TestAnAccountWithNoActiveRoleCannotSignIn(t *testing.T) {
	// An account that cannot resolve to an actor cannot DO anything, so letting
	// it sign in would hand someone a session refused by every route they try —
	// which reads as a broken product rather than as a revoked assignment.
	svc, pool := newAuthService(t)

	var id uuid.UUID
	require.NoError(t, pool.QueryRow(context.Background(), `
		INSERT INTO users (username, email, display_name, password_hash)
		VALUES ('orphan', 'orphan@example.com', 'orphan', $1) RETURNING id`, hashed(t)).Scan(&id))

	_, err := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("orphan@example.com"), Password: password})

	requireUnauthorized(t, err)

	// And the session opened along the way was closed again, rather than left
	// as a row nobody will ever present.
	var sessions int
	require.NoError(t, pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE user_id = $1`, id).Scan(&sessions))
	assert.Zero(t, sessions, "a session survived a refused sign-in")
}

func TestTheUsernameIsTrimmedBeforeLookup(t *testing.T) {
	// This tested EMAIL normalisation until spec 027's 2026-09-08 change removed
	// email sign-in. Whitespace is still stripped — an operator reading a
	// username off a card and pasting it should not be refused for a trailing
	// space — but CASE is not folded, because a username is stored as typed
	// (FR-194) and lowering it here would admit a name that is not the one in
	// the column.
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "mixed@example.com", hashed(t))

	resp, err := signInAs(t, svc, auth.SignInRequest{
		Username: "  " + testsupport.UsernameFor("mixed@example.com") + "  ", Password: password})

	require.NoError(t, err)
	assert.NotEmpty(t, resp.Token)
}

func TestTheTokenNamesALiveSessionAndNothingElse(t *testing.T) {
	// The whole design in one assertion: the token carries a session id, and
	// that session must resolve. Delete the row and the same token — signature
	// still valid, expiry still in the future — stops working.
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "session@example.com", hashed(t))

	resp, err := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("session@example.com"), Password: password})
	require.NoError(t, err)

	tokens := auth.NewTokenIssuer(testSecret, time.Hour)
	sessionID, err := tokens.Verify(resp.Token)
	require.NoError(t, err, "the token does not verify")

	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour)

	actor, err := sessions.Resolve(context.Background(), sessionID)
	require.NoError(t, err)
	assert.Equal(t, resp.Actor.UserID, actor.UserID)

	require.NoError(t, sessions.End(context.Background(), sessionID))

	_, err = sessions.Resolve(context.Background(), sessionID)
	require.ErrorIs(t, err, auth.ErrNoSession,
		"a revoked session still resolved; the token would grant access on its own")
}

func TestAPasswordChangeEndsEveryOtherSession(t *testing.T) {
	// FR-050. Every OTHER session: signing someone out of the browser they are
	// typing in would be a strange reward for good hygiene.
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "rotate@example.com", hashed(t))

	first, err := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("rotate@example.com"), Password: password})
	require.NoError(t, err)
	second, err := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("rotate@example.com"), Password: password})
	require.NoError(t, err)

	tokens := auth.NewTokenIssuer(testSecret, time.Hour)
	keep, err := tokens.Verify(second.Token)
	require.NoError(t, err)
	dropped, err := tokens.Verify(first.Token)
	require.NoError(t, err)

	require.NoError(t, svc.ChangePassword(context.Background(),
		second.Actor.UserID, keep, password, "a-brand-new-password"))

	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour)

	_, err = sessions.Resolve(context.Background(), keep)
	assert.NoError(t, err, "the session doing the changing was signed out")

	_, err = sessions.Resolve(context.Background(), dropped)
	assert.ErrorIs(t, err, auth.ErrNoSession, "another session survived the password change")

	// And the new password is the one that works now.
	_, err = signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("rotate@example.com"), Password: password})
	requireUnauthorized(t, err)
	_, err = signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("rotate@example.com"), Password: "a-brand-new-password"})
	assert.NoError(t, err)
}

func TestAPasswordChangeNeedsTheCurrentPassword(t *testing.T) {
	svc, pool := newAuthService(t)
	testsupport.SeedAdmin(t, pool, "guarded@example.com", hashed(t))

	resp, err := signInAs(t, svc, auth.SignInRequest{Username: testsupport.UsernameFor("guarded@example.com"), Password: password})
	require.NoError(t, err)
	sessionID, err := auth.NewTokenIssuer(testSecret, time.Hour).Verify(resp.Token)
	require.NoError(t, err)

	err = svc.ChangePassword(context.Background(), resp.Actor.UserID, sessionID, "wrong", "whatever-else")

	requireUnauthorized(t, err)
	_ = pool
}

func requireUnauthorized(t *testing.T, err error) {
	t.Helper()
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	require.Equal(t, 401, appErr.HTTPStatus)
}
