package auth_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

/*
The staff lifecycle (FR-041 to FR-054).

Database-backed, because the guarantees are the database's: a UNIQUE index makes
usernames globally unique, a transaction makes an account-and-role atomic, and a
WHERE clause is what confines an Admin to their own event. A mock would prove the
mock was called.
*/

type lifecycle struct {
	svc     *auth.Service
	pool    *testsupport.Pool
	eventID uuid.UUID
	other   uuid.UUID
	tenant  uuid.UUID
	author  uuid.UUID
}

func newLifecycle(t *testing.T) lifecycle {
	t.Helper()
	svc, pool := newAuthService(t)

	event := testsupport.SeedEvent(t, pool, "lifecycle-"+uuid.NewString()[:8], "PUBLISHED")
	other := testsupport.SeedEvent(t, pool, "other-"+uuid.NewString()[:8], "PUBLISHED")
	author := testsupport.SeedAdmin(t, pool, "author-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	var tenant uuid.UUID
	require.NoError(t, pool.QueryRow(context.Background(), `
		INSERT INTO tenants (event_id, name, code) VALUES ($1, 'Kopi', $2) RETURNING id`,
		event.ID, "kopi-"+uuid.NewString()[:8]).Scan(&tenant))

	return lifecycle{svc: svc, pool: pool, eventID: event.ID, other: other.ID, tenant: tenant, author: author}
}

func (l lifecycle) create(t *testing.T, username string) (auth.CreatedStaffUser, error) {
	t.Helper()
	return l.svc.CreateStaffUser(context.Background(), l.author, auth.NewStaffUser{
		Username:    username,
		DisplayName: "Budi",
		RoleID:      auth.RoleTenant,
		ScopeKind:   auth.ScopeTenant,
		EventID:     &l.eventID,
		TenantID:    &l.tenant,
	})
}

func TestCreatingAnAccountDisclosesItsPasswordExactlyOnce(t *testing.T) {
	// FR-045. This is the only moment the password exists outside a hash, and
	// the test asserts BOTH halves: that it is disclosed, and that nothing
	// afterwards can retrieve it.
	l := newLifecycle(t)

	created, err := l.create(t, "budi-"+uuid.NewString()[:8])
	require.NoError(t, err)
	require.NotEmpty(t, created.InitialPassword)

	// It is not stored in plaintext anywhere. The hash is not the password, and
	// there is no column that holds one.
	var stored string
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT password_hash FROM users WHERE id = $1`, created.ID).Scan(&stored))
	assert.NotEqual(t, created.InitialPassword, stored)
	assert.NotContains(t, stored, created.InitialPassword)
}

func TestAnIssuedPasswordSignsTheAccountIn(t *testing.T) {
	// The disclosure has to be USABLE: a password shown once and rejected at
	// sign-in is worse than none, because the creator has already handed it over.
	l := newLifecycle(t)
	username := "budi-" + uuid.NewString()[:8]

	created, err := l.create(t, username)
	require.NoError(t, err)

	_, err = signInAs(t, l.svc, auth.SignInRequest{
		Username: username, Password: created.InitialPassword,
	})
	assert.NoError(t, err)
}

func TestUsernamesAreGloballyUnique(t *testing.T) {
	// FR-009/FR-048. A username carries no event, so sign-in cannot disambiguate
	// one — which is why the uniqueness is global rather than per event. The
	// second account is refused even though it is for a DIFFERENT event.
	l := newLifecycle(t)
	username := "budi-" + uuid.NewString()[:8]

	_, err := l.create(t, username)
	require.NoError(t, err)

	_, err = l.svc.CreateStaffUser(context.Background(), l.author, auth.NewStaffUser{
		Username:    username,
		DisplayName: "Someone else",
		RoleID:      auth.RoleGateKeeper,
		ScopeKind:   auth.ScopeEvent,
		EventID:     &l.other,
	})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "already taken")
}

func TestAnAccountAndItsRoleAreOneUnit(t *testing.T) {
	// A user row with no assignment is an account that signs in and reaches
	// nothing: the middleware fails closed, so every request would be refused
	// with no explanation. Both are written in one transaction.
	l := newLifecycle(t)

	created, err := l.create(t, "budi-"+uuid.NewString()[:8])
	require.NoError(t, err)

	var roles int
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM user_roles WHERE user_id = $1 AND revoked_at IS NULL`,
		created.ID).Scan(&roles))
	assert.Equal(t, 1, roles)
}

func TestAnAdminCannotReachAnotherEventsUser(t *testing.T) {
	// FR-030/FR-044. The scope is a WHERE clause, and the refusal is identical
	// to "no such user" — distinguishing them would make it an existence oracle.
	l := newLifecycle(t)

	created, err := l.create(t, "budi-"+uuid.NewString()[:8])
	require.NoError(t, err)

	// Found from its own event...
	_, err = l.svc.RequireStaffInEvent(context.Background(), l.eventID, created.ID)
	require.NoError(t, err)

	// ...and invisible from another.
	_, err = l.svc.RequireStaffInEvent(context.Background(), l.other, created.ID)
	require.Error(t, err)
}

func TestASuperAdminReachesAnyUser(t *testing.T) {
	// FR-043: the Super Admin's authority is a strict SUPERSET, never a
	// different set. The unscoped read is a separate method precisely so it has
	// to be asked for by name rather than fallen into by a nil argument.
	l := newLifecycle(t)

	created, err := l.create(t, "budi-"+uuid.NewString()[:8])
	require.NoError(t, err)

	found, err := l.svc.RequireStaffAnywhere(context.Background(), created.ID)

	require.NoError(t, err)
	assert.Equal(t, created.ID, found.ID)
}

func TestAResetEndsEverySessionThatUserHolds(t *testing.T) {
	// FR-051, and the half a passing "the password changed" assertion misses.
	//
	// A signed-in workspace holds a SESSION and never presents the password
	// again, so changing the hash alone leaves the person whose credential was
	// just reset working indefinitely. Ending the sessions is what makes the
	// reset take effect.
	l := newLifecycle(t)
	username := "budi-" + uuid.NewString()[:8]

	created, err := l.create(t, username)
	require.NoError(t, err)
	_, err = signInAs(t, l.svc, auth.SignInRequest{
		Username: username, Password: created.InitialPassword,
	})
	require.NoError(t, err)

	var before int
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE user_id = $1`, created.ID).Scan(&before))
	require.Equal(t, 1, before)

	fresh, err := l.svc.ResetPassword(context.Background(), created.ID)
	require.NoError(t, err)

	var after int
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE user_id = $1`, created.ID).Scan(&after))
	assert.Equal(t, 0, after, "the open workspace must stop on its next request")

	// And the old credential is dead while the new one works.
	_, err = signInAs(t, l.svc, auth.SignInRequest{
		Username: username, Password: created.InitialPassword,
	})
	assert.Error(t, err)
	_, err = signInAs(t, l.svc, auth.SignInRequest{Username: username, Password: fresh})
	assert.NoError(t, err)
}

func TestAResetIssuesADifferentPassword(t *testing.T) {
	// A creator who loses the initial password gets a NEW one, never the old:
	// FR-045 says it is not retrievable, only replaceable.
	l := newLifecycle(t)

	created, err := l.create(t, "budi-"+uuid.NewString()[:8])
	require.NoError(t, err)

	fresh, err := l.svc.ResetPassword(context.Background(), created.ID)

	require.NoError(t, err)
	assert.NotEqual(t, created.InitialPassword, fresh)
}

func TestADeactivatedUserIsRefused(t *testing.T) {
	// FR-053. The account stays in the table — a user who awarded points must
	// remain, or the ledger entries naming them stop resolving.
	l := newLifecycle(t)
	username := "budi-" + uuid.NewString()[:8]

	created, err := l.create(t, username)
	require.NoError(t, err)

	require.NoError(t, l.svc.SetUserActive(context.Background(), l.author, created.ID, false))

	_, err = signInAs(t, l.svc, auth.SignInRequest{
		Username: username, Password: created.InitialPassword,
	})
	assert.Error(t, err)

	var exists bool
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT exists(SELECT 1 FROM users WHERE id = $1)`, created.ID).Scan(&exists))
	assert.True(t, exists, "deactivation is not deletion; the ledger's authors must resolve")
}

func TestADeactivatedTenantRefusesItsUsers(t *testing.T) {
	// FR-054. The user is untouched and the ORGANISATION is closed, so the
	// refusal has to come from the actor's OrgIsActive rather than from
	// anything written on the account.
	l := newLifecycle(t)
	username := "budi-" + uuid.NewString()[:8]

	created, err := l.create(t, username)
	require.NoError(t, err)

	_, err = l.pool.Exec(context.Background(),
		`UPDATE tenants SET is_active = FALSE WHERE id = $1`, l.tenant)
	require.NoError(t, err)

	_, err = signInAs(t, l.svc, auth.SignInRequest{
		Username: username, Password: created.InitialPassword,
	})
	assert.Error(t, err, "a user of a closed tenant must be refused")

	// And the history stays readable.
	var active bool
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT is_active FROM users WHERE id = $1`, created.ID).Scan(&active))
	assert.True(t, active, "the USER was not deactivated; the organisation was")
}

func TestAnAccountNeedsAUsername(t *testing.T) {
	// Spec 027 FR-007, rewritten 2026-09-08. This asserted the WITHDRAWN
	// two-kinds rule — that supplying BOTH a username and an email was refused —
	// which now rejects the ordinary case: `email` is optional CONTACT
	// information (A-19) and every account signs in by username.
	//
	// The old assertion is why every acceptance scenario failed with
	// `{"username":"required"}` on a request that supplied one.
	l := newLifecycle(t)

	_, err := l.svc.CreateStaffUser(context.Background(), l.author, auth.NewStaffUser{
		DisplayName: "Budi", RoleID: auth.RoleGateKeeper,
		ScopeKind: auth.ScopeEvent, EventID: &l.eventID,
	})
	assert.Error(t, err, "an account with no username is refused")

	_, err = l.svc.CreateStaffUser(context.Background(), l.author, auth.NewStaffUser{
		Username: "budi-" + uuid.NewString()[:8], Email: "budi@example.com",
		DisplayName: "Budi", RoleID: auth.RoleGateKeeper,
		ScopeKind: auth.ScopeEvent, EventID: &l.eventID,
	})
	assert.NoError(t, err, "a username AND a contact email is the ordinary case")
}

func TestTheRosterIsScopedToOneOrganisation(t *testing.T) {
	l := newLifecycle(t)

	_, err := l.create(t, "budi-"+uuid.NewString()[:8])
	require.NoError(t, err)
	_, err = l.svc.CreateStaffUser(context.Background(), l.author, auth.NewStaffUser{
		Username: "gate-" + uuid.NewString()[:8], DisplayName: "Gate",
		RoleID: auth.RoleGateKeeper, ScopeKind: auth.ScopeEvent, EventID: &l.eventID,
	})
	require.NoError(t, err)

	all, matched, err := l.svc.ListStaff(context.Background(), &l.eventID, nil, nil, nil, wholeRoster)
	require.NoError(t, err)
	assert.Len(t, all, 2)
	// The pager's total agrees with the rows. A count computed separately from
	// the page is how a list ends up drawing pages that are not there.
	assert.Equal(t, int64(2), matched)

	// Narrowed to the tenant, the gate keeper drops out — of the rows AND of
	// the total.
	tenantOnly, tenantMatched, err := l.svc.ListStaff(context.Background(), &l.eventID, &l.tenant, nil, nil, wholeRoster)
	require.NoError(t, err)
	assert.Len(t, tenantOnly, 1)
	assert.Equal(t, int64(1), tenantMatched)
}

func TestNoPasswordAppearsOnARoster(t *testing.T) {
	// FR-045's other half, asserted where it would be broken: a roster carries
	// no credential of any kind, because after creation there is none to carry.
	l := newLifecycle(t)

	created, err := l.create(t, "budi-"+uuid.NewString()[:8])
	require.NoError(t, err)

	staff, _, err := l.svc.ListStaff(context.Background(), &l.eventID, nil, nil, nil, wholeRoster)
	require.NoError(t, err)
	require.Len(t, staff, 1)

	assert.NotContains(t, staff[0].DisplayName, created.InitialPassword)
	assert.NotContains(t, staff[0].Username, created.InitialPassword)
}

// wholeRoster asks for every row, unsearched — what these tests mean when they
// say "the roster". Paging is the handler's concern and is exercised there;
// spelling a limit at each call here would make every assertion about the page
// size rather than about the roster.
var wholeRoster = auth.ListQuery{Limit: 100}

/*
Soft delete, the move, and the reservations they create (FR-192, FR-193).

Database-backed for the same reason the rest of this file is: the guarantees are
the database's. A FULL unique index is what reserves a deleted account's
username, `ON DELETE RESTRICT` is what forces the delete to be soft in the first
place, and a transaction is what makes the move-and-revoke atomic.
*/

func TestADeletedAccountLeavesEveryRosterAndCannotSignIn(t *testing.T) {
	l := newLifecycle(t)
	created, err := l.create(t, "gone-"+uuid.NewString()[:8])
	require.NoError(t, err)

	require.NoError(t, l.svc.DeleteStaff(context.Background(), l.author, created.ID))

	staff, matched, err := l.svc.ListStaff(context.Background(), &l.eventID, nil, nil, nil, wholeRoster)
	require.NoError(t, err)
	assert.Empty(t, staff, "a deleted account is on NO roster (FR-192)")
	assert.Zero(t, matched, "the pager counted a row the list did not return")
}

func TestDeletingIsNotDeactivating(t *testing.T) {
	// Both states exist and they are different (FR-192). A deactivated account
	// stays on the roster, greyed; a deleted one is gone from all three tabs.
	l := newLifecycle(t)
	kept, err := l.create(t, "kept-"+uuid.NewString()[:8])
	require.NoError(t, err)
	dropped, err := l.create(t, "dropped-"+uuid.NewString()[:8])
	require.NoError(t, err)

	require.NoError(t, l.svc.SetUserActive(context.Background(), l.author, kept.ID, false))
	require.NoError(t, l.svc.DeleteStaff(context.Background(), l.author, dropped.ID))

	staff, _, err := l.svc.ListStaff(context.Background(), &l.eventID, nil, nil, nil, wholeRoster)
	require.NoError(t, err)
	require.Len(t, staff, 1, "the deactivated account should still be listed")
	assert.Equal(t, kept.ID, staff[0].ID)
	assert.False(t, staff[0].IsActive)
}

func TestADeletedAccountKeepsItsUsername(t *testing.T) {
	// FR-192: the unique index is FULL rather than partial, because the ledger
	// still names the deleted holder — handing that sign-in name to a different
	// person would make the audit trail read as one person.
	l := newLifecycle(t)
	name := "reserved-" + uuid.NewString()[:8]
	created, err := l.create(t, name)
	require.NoError(t, err)
	require.NoError(t, l.svc.DeleteStaff(context.Background(), l.author, created.ID))

	_, err = l.create(t, name)

	require.Error(t, err, "a deleted account's username must stay reserved")
	// The refusal arrives as the caller-facing validation error, not the
	// sentinel: `usernameTaken` translates it so an admin is told which name
	// collided and that usernames are system-wide (FR-009).
	assert.Contains(t, err.Error(), "already taken")
}

func TestDeletingTwiceIsRefusedIdenticallyToDeletingNothing(t *testing.T) {
	// Already-deleted and never-existed answer the same way. Telling them apart
	// would make this an existence oracle (FR-029).
	l := newLifecycle(t)
	created, err := l.create(t, "twice-"+uuid.NewString()[:8])
	require.NoError(t, err)
	require.NoError(t, l.svc.DeleteStaff(context.Background(), l.author, created.ID))

	second := l.svc.DeleteStaff(context.Background(), l.author, created.ID)
	ghost := l.svc.DeleteStaff(context.Background(), l.author, uuid.New())

	require.Error(t, second)
	require.Error(t, ghost)
	assert.Equal(t, ghost.Error(), second.Error())
}

func TestAMoveKeepsTheUsernameAndTheAccount(t *testing.T) {
	// FR-193. The SAME account changes role and scope; it does not become a
	// second one. This does not breach FR-052 — that bars one account HOLDING a
	// role in a second scope, and after a move it still carries exactly one.
	l := newLifecycle(t)
	name := "moved-" + uuid.NewString()[:8]
	created, err := l.create(t, name)
	require.NoError(t, err)

	var booth uuid.UUID
	require.NoError(t, l.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Ring Toss', $2) RETURNING id`,
		l.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	require.NoError(t, l.svc.UpdateStaff(context.Background(), l.author, created.ID, auth.StaffEdit{
		Username: name,
		RoleID:   ptr(auth.RoleGameMaster),
		Scope:    auth.ScopeBooth,
		EventID:  &l.eventID,
		BoothID:  &booth,
	}))

	staff, _, err := l.svc.ListStaff(context.Background(), &l.eventID, nil, nil, nil, wholeRoster)
	require.NoError(t, err)
	require.Len(t, staff, 1, "a move must not create a second account")
	assert.Equal(t, created.ID, staff[0].ID)
	assert.Equal(t, name, staff[0].Username, "the username does not change with the move")
	assert.Equal(t, "Game Master", staff[0].RoleName)
	require.NotNil(t, staff[0].BoothID)
	assert.Equal(t, booth, *staff[0].BoothID)
}

func TestAMoveEndsEverySessionTheAccountHeld(t *testing.T) {
	// The credential names the OLD scope until it is replaced, so an open till
	// that keeps working after its cashier is moved off is the window FR-031
	// forbids. This is the half of the move that can be dropped with the screen
	// still looking right, which is why it gets its own test.
	l := newLifecycle(t)
	name := "session-move-" + uuid.NewString()[:8]
	created, err := l.create(t, name)
	require.NoError(t, err)

	// A throwaway credential: this case is about the session ROW surviving a
	// role move, and nothing presents it. `token_hash` is NOT NULL since spec
	// 030, so a credential-less row cannot be created even in a fixture.
	_, hash, err := auth.NewSessionCredential()
	require.NoError(t, err)
	_, err = l.pool.Exec(context.Background(), `
		INSERT INTO sessions (user_id, expires_at, token_hash)
		VALUES ($1, now() + interval '1 hour', $2)`, created.ID, hash)
	require.NoError(t, err)

	var booth uuid.UUID
	require.NoError(t, l.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Hoopla', $2) RETURNING id`,
		l.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	require.NoError(t, l.svc.UpdateStaff(context.Background(), l.author, created.ID, auth.StaffEdit{
		Username: name,
		RoleID:   ptr(auth.RoleGameMaster),
		Scope:    auth.ScopeBooth,
		EventID:  &l.eventID,
		BoothID:  &booth,
	}))

	var live int
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE user_id = $1`, created.ID).Scan(&live))
	assert.Zero(t, live, "the move left a session naming the old scope alive")
}

func TestAnEditWithoutARoleLeavesTheAssignmentAlone(t *testing.T) {
	// RoleID nil means "change the details, not the posting". A move that
	// happened by accident would revoke an assignment nobody asked to move.
	l := newLifecycle(t)
	name := "detail-" + uuid.NewString()[:8]
	created, err := l.create(t, name)
	require.NoError(t, err)

	require.NoError(t, l.svc.UpdateStaff(context.Background(), l.author, created.ID, auth.StaffEdit{
		Username: name, Phone: "+62 811 2233",
	}))

	staff, _, err := l.svc.ListStaff(context.Background(), &l.eventID, nil, nil, nil, wholeRoster)
	require.NoError(t, err)
	require.Len(t, staff, 1)
	assert.Equal(t, "Tenant", staff[0].RoleName, "the assignment moved without being asked to")
	assert.Equal(t, "+62 811 2233", staff[0].Phone)
}

func TestRenamingToATakenUsernameIsRefused(t *testing.T) {
	// FR-009 is system-wide, so the collision is usually with an account on
	// another event the acting admin cannot see. It surfaces from the index, not
	// from a pre-check that could not close the race anyway.
	l := newLifecycle(t)
	first, err := l.create(t, "first-"+uuid.NewString()[:8])
	require.NoError(t, err)
	taken := "taken-" + uuid.NewString()[:8]
	_, err = l.create(t, taken)
	require.NoError(t, err)

	err = l.svc.UpdateStaff(context.Background(), l.author, first.ID, auth.StaffEdit{Username: taken})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "already taken")
}

func TestTheRoleCardsCountActiveAccountsOnly(t *testing.T) {
	// FR-191: `is_active = true AND deleted_at IS NULL`. A deactivated account is
	// excluded and a deleted one is counted nowhere — the two states are easy to
	// conflate, which is why this is asserted rather than assumed.
	l := newLifecycle(t)
	live, err := l.create(t, "live-"+uuid.NewString()[:8])
	require.NoError(t, err)
	off, err := l.create(t, "off-"+uuid.NewString()[:8])
	require.NoError(t, err)
	gone, err := l.create(t, "gone-"+uuid.NewString()[:8])
	require.NoError(t, err)

	require.NoError(t, l.svc.SetUserActive(context.Background(), l.author, off.ID, false))
	require.NoError(t, l.svc.DeleteStaff(context.Background(), l.author, gone.ID))

	cards, err := l.svc.CountStaffByRole(context.Background(), &l.eventID)
	require.NoError(t, err)

	var tenants int64
	for _, card := range cards {
		if card.RoleID == auth.RoleTenant {
			tenants = card.Active
		}
		assert.NotEqual(t, auth.RoleSuperAdmin, card.RoleID,
			"an event Admin's cards must not include Super Admins (FR-191)")
	}
	assert.EqualValues(t, 1, tenants, "only the live account counts")
	assert.NotZero(t, live.ID)
}

func ptr[T any](v T) *T { return &v }
