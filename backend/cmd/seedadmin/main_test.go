package main

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	"github.com/manjo/ticketing/backend/internal/testsupport"
)

/*
The one command a fresh database cannot do without.

────────────────────────────────────────────────────────────────────────────────
WHY THIS EXISTS NOW AND DID NOT BEFORE.

This command wrote to `admins` until spec 027 replaced that table with `users`
plus a role assignment and dropped it. It then failed outright —
`relation "admins" does not exist` — and nothing caught it: there was no test,
and the acceptance suite seeds its own admin straight into `users`, so 195
passing scenarios said nothing about this path.

A wrong table name is only catchable by writing to a real database, which is why
every assertion below reads rows back rather than checking a return value.
────────────────────────────────────────────────────────────────────────────────
*/

func emailFor(t *testing.T) string {
	t.Helper()
	return "seed-" + uuid.NewString()[:8] + "@example.com"
}

type seeded struct {
	displayName string
	username    *string
	isActive    bool
	hash        string
	roleID      int16
	scopeKind   string
	eventID     *uuid.UUID
	grants      int
}

func readBack(t *testing.T, pool *testsupport.Pool, email string) seeded {
	t.Helper()
	var got seeded
	require.NoError(t, pool.QueryRow(context.Background(), `
		SELECT u.display_name, u.username, u.is_active, u.password_hash,
		       r.role_id, r.scope_kind, r.event_id,
		       (SELECT count(*) FROM user_roles x WHERE x.user_id = u.id)
		  FROM users u
		  JOIN user_roles r ON r.user_id = u.id AND r.revoked_at IS NULL
		 WHERE u.email = $1`, email).Scan(
		&got.displayName, &got.username, &got.isActive, &got.hash,
		&got.roleID, &got.scopeKind, &got.eventID, &got.grants))
	return got
}

func TestSeedCreatesASuperAdminThatCanBeAuthorised(t *testing.T) {
	pool := testsupport.RequirePool(t)
	email := emailFor(t)

	require.NoError(t, Seed(context.Background(), pool, UsernameFor(email), email, "a-strong-password"))

	got := readBack(t, pool, email)

	// The ROLE is the half that was easiest to leave out, and the half whose
	// absence is worst: an account with no active assignment signs in and is
	// then refused every request, which reads as a broken deployment.
	assert.EqualValues(t, roleSuperAdmin, got.roleID)
	assert.Equal(t, "GLOBAL", got.scopeKind)
	assert.Nil(t, got.eventID, "a Super Admin is bound to no event")

	assert.True(t, got.isActive)
	// Spec 027 FR-007 (2026-09-08): the Super Admin signs in by USERNAME like
	// every other role. This asserted `Nil` while the old two-kinds rule stood;
	// `username` is NOT NULL for everyone since migration 000033.
	require.NotNil(t, got.username, "every account signs in by username (FR-007)")
	assert.Equal(t, UsernameFor(email), *got.username)
	assert.Equal(t, "seed", got.displayName[:4])
}

func TestTheStoredHashVerifiesTheGivenPassword(t *testing.T) {
	// Not merely "a hash is present": a bcrypt hash of the wrong thing looks
	// identical in the column and fails only at sign-in.
	pool := testsupport.RequirePool(t)
	email := emailFor(t)

	require.NoError(t, Seed(context.Background(), pool, UsernameFor(email), email, "a-strong-password"))

	got := readBack(t, pool, email)
	assert.NoError(t,
		bcrypt.CompareHashAndPassword([]byte(got.hash), []byte("a-strong-password")))
	assert.Error(t,
		bcrypt.CompareHashAndPassword([]byte(got.hash), []byte("not-the-password")))
}

func TestRunningItAgainRotatesThePasswordAndGrantsNothingTwice(t *testing.T) {
	// The command is documented as re-runnable. A second grant would violate
	// `user_roles_one_active_per_user` and fail the whole thing — and because
	// that index is PARTIAL there is no constraint for ON CONFLICT to name, so
	// the guard is a WHERE NOT EXISTS and is worth pinning.
	pool := testsupport.RequirePool(t)
	email := emailFor(t)
	ctx := context.Background()

	require.NoError(t, Seed(ctx, pool, UsernameFor(email), email, "the-first-password"))
	require.NoError(t, Seed(ctx, pool, UsernameFor(email), email, "the-second-password"))

	got := readBack(t, pool, email)
	assert.Equal(t, 1, got.grants, "the role was granted twice")
	assert.NoError(t,
		bcrypt.CompareHashAndPassword([]byte(got.hash), []byte("the-second-password")),
		"re-running must rotate the password")
	assert.Error(t,
		bcrypt.CompareHashAndPassword([]byte(got.hash), []byte("the-first-password")),
		"the previous password still works")
}

func TestUsernameIsDerivedFromTheEmailLocalPart(t *testing.T) {
	// Must agree with migration 000033's backfill: an operator seeding an
	// account with the address a migrated one had should land on the same name.
	assert.Equal(t, "ada", UsernameFor("ada@example.com"))
	assert.Equal(t, "ops.team", UsernameFor("Ops.Team@Example.COM"))
	// `+` is not in the permitted set, so a tagged address strips it.
	assert.Equal(t, "opsteammanjo", UsernameFor("ops+team+manjo@example.com"))
	// An all-punctuation local part strips to nothing. `username` is NOT NULL,
	// and "" would satisfy the column while being unusable.
	assert.Equal(t, "admin", UsernameFor("!!!@example.com"))
	assert.Len(t, UsernameFor(strings.Repeat("a", 200)+"@example.com"), 90,
		"VARCHAR(100), with room for a disambiguating suffix")
}

func TestDisplayNameIsTheEmailLocalPart(t *testing.T) {
	assert.Equal(t, "ada", displayNameFor("ada@example.com"))
	// No `@` at all: not a valid address, and still must not panic or produce an
	// empty display_name, which is NOT NULL.
	assert.Equal(t, "ada", displayNameFor("ada"))
	assert.Equal(t, "@nobody", displayNameFor("@nobody"))
}
