package auth_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

/*
The profile page's read, and the column behind its one non-obvious row
(spec 027 FR-224, FR-226).

Database-backed like the rest of this package, and for the same reason: the
scope name comes from a LEFT JOIN whose nullability is the whole point, and a
mock would prove the mock was called.
*/

func TestAProfileCarriesTheUsernameAndTheScopeName(t *testing.T) {
	// FR-224. The username row is an ADDITION to design node 1603-3433, which
	// draws an email address in the identity position because it predates
	// 2026-09-08 — when the Super Admin's address was still a credential.
	// Since FR-007 the username is the only sign-in identifier any role has, so
	// a profile without it cannot tell a user the name they sign in with.
	svc, pool := newAuthService(t)
	event := testsupport.SeedEvent(t, pool, "profile-"+uuid.NewString()[:8], "PUBLISHED")
	id := testsupport.SeedStaffUser(t, pool, "admin-"+uuid.NewString()[:8], hashed(t),
		auth.RoleAdmin, auth.ScopeEvent, &event.ID)

	profile, err := svc.Profile(context.Background(), id)
	require.NoError(t, err)

	assert.NotEmpty(t, profile.Username, "the sign-in identifier is missing from the profile")
	assert.Equal(t, "Admin", profile.Role)
	assert.Equal(t, auth.ScopeEvent, profile.ScopeKind)
	require.NotNil(t, profile.EventName, "an event-scoped account has an event to name")
	assert.Equal(t, event.Name, *profile.EventName)
}

func TestASuperAdminsProfileNamesNoEvent(t *testing.T) {
	// FR-224, FR-134: a Super Admin acts on no single event, so the page renders
	// no scope sub-line. NULL rather than an empty string, so the console can
	// tell "no event" from "an event whose name is blank" without guessing.
	svc, pool := newAuthService(t)
	id := testsupport.SeedAdmin(t, pool, "unscoped-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	profile, err := svc.Profile(context.Background(), id)
	require.NoError(t, err)

	assert.Equal(t, auth.ScopeGlobal, profile.ScopeKind)
	assert.Nil(t, profile.EventName, "a Super Admin was given an event to act on")
}

func TestAnAccountThatHasNeverChangedItsPasswordSaysSo(t *testing.T) {
	// FR-226. NULL means NEVER CHANGED SINCE ISSUE, not unknown — the account
	// still holds the password its creator generated and handed over (FR-043).
	// The console renders it as "Never changed", which is why this must not be
	// filled in from `created_at`: that would erase the signal while looking
	// tidier.
	svc, pool := newAuthService(t)
	id := testsupport.SeedAdmin(t, pool, "fresh-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	profile, err := svc.Profile(context.Background(), id)
	require.NoError(t, err)

	assert.Nil(t, profile.PasswordChangedAt,
		"a freshly seeded account reported a password change that never happened")
}

func TestASelfServiceChangeStampsWhenThePasswordChanged(t *testing.T) {
	// FR-050 + FR-226.
	svc, pool := newAuthService(t)
	email := "stamped-" + uuid.NewString()[:8] + "@example.com"
	testsupport.SeedAdmin(t, pool, email, hashed(t))

	resp, err := signInAs(t, svc, auth.SignInRequest{
		Username: testsupport.UsernameFor(email), Password: password})
	require.NoError(t, err)
	sessionID, err := auth.NewTokenIssuer(testSecret, time.Hour).Verify(resp.Token)
	require.NoError(t, err)

	before := time.Now()
	require.NoError(t, svc.ChangePassword(context.Background(),
		resp.Actor.UserID, sessionID, password, "a-brand-new-password"))

	profile, err := svc.Profile(context.Background(), resp.Actor.UserID)
	require.NoError(t, err)
	require.NotNil(t, profile.PasswordChangedAt, "the change was not stamped")
	assert.False(t, profile.PasswordChangedAt.Before(before.Add(-time.Minute)),
		"the stamp predates the change that produced it")
}

func TestAnAdminResetAlsoStampsWhenThePasswordChanged(t *testing.T) {
	// FR-051 + FR-226, and this is the half most likely to be missed.
	//
	// It passes because ALL THREE password paths funnel through one query,
	// `SetUserPassword` — the self-service change, this reset, and the edit
	// dialog's proposed password (FR-196). The stamp lives in that query rather
	// than in three callers, so a fourth caller added later gets it for free.
	//
	// Without it, a profile would read "Never changed" about an account an admin
	// re-credentialled this morning, which is exactly the lie the column exists
	// to prevent.
	svc, pool := newAuthService(t)
	id := testsupport.SeedAdmin(t, pool, "reset-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	before := time.Now()
	_, err := svc.ResetPassword(context.Background(), id)
	require.NoError(t, err)

	profile, err := svc.Profile(context.Background(), id)
	require.NoError(t, err)
	require.NotNil(t, profile.PasswordChangedAt, "an admin reset left the column unstamped")
	assert.False(t, profile.PasswordChangedAt.Before(before.Add(-time.Minute)))
}

func TestASessionOlderThanThePasswordStampStillAuthenticates(t *testing.T) {
	/*
		Constitution Principle XIII, and the reason this test exists is worth
		reading before anyone deletes it as vacuous.

		IT PROVES NOTHING TODAY. No code consults `password_changed_at`, so it
		passes whatever the implementation does. It is a REGRESSION GUARD against
		one specific future change: refusing a session whose `created_at`
		predates the stamp.

		That change would look like a security improvement. It would pass every
		other test in this package. And it would give the system TWO revocation
		mechanisms, which Principle XIII forbids by name — "No second mechanism
		(an epoch counter, a denylist, a version column) may be introduced" —
		because two mechanisms for one guarantee is how the guarantee gets
		half-implemented.

		Sessions end by DELETION, in EndOthersFor, and by nothing else. FR-050's
		rule is that a self-service change ends every OTHER session and KEEPS the
		one doing the changing — so the surviving session is, by construction,
		older than the stamp the same operation wrote. That is the state this
		asserts.
	*/
	svc, pool := newAuthService(t)
	email := "survivor-" + uuid.NewString()[:8] + "@example.com"
	testsupport.SeedAdmin(t, pool, email, hashed(t))

	resp, err := signInAs(t, svc, auth.SignInRequest{
		Username: testsupport.UsernameFor(email), Password: password})
	require.NoError(t, err)
	sessionID, err := auth.NewTokenIssuer(testSecret, time.Hour).Verify(resp.Token)
	require.NoError(t, err)

	require.NoError(t, svc.ChangePassword(context.Background(),
		resp.Actor.UserID, sessionID, password, "a-brand-new-password"))

	profile, err := svc.Profile(context.Background(), resp.Actor.UserID)
	require.NoError(t, err)
	require.NotNil(t, profile.PasswordChangedAt)

	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour)
	_, err = sessions.Resolve(context.Background(), sessionID)
	assert.NoError(t, err,
		"a session older than password_changed_at was refused — Principle XIII admits "+
			"exactly one revocation mechanism, and this column is not one")
}
