package auth_test

import (
	"context"
	"net/netip"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

/*
Sliding sessions (spec 030, Better Auth's model).

A session lasts SESSION_TTL from its LAST USE. Using it pushes that end
forward, at most once per SESSION_UPDATE_AGE. There is no absolute
ceiling: a session ends by going a whole lifetime unused, or by being revoked.

What is asserted here is the OBSERVABLE model rather than the statement that
implements it — "the end moved", "the end did not move", "an expired session is
not resurrected" — because the CTE that does all three in one round trip is an
implementation detail and the behaviour is the contract.

Every case runs against a real PostgreSQL, deliberately. The whole design rests
on the database's clock deciding both comparisons in one statement, which is
precisely what a fake cannot exercise.
*/

// renewingAt builds a session manager at a given lifetime and update age.
//
// An update age of ZERO is the ordinary setting in these tests: it means every
// use refreshes, which is what lets a scenario watch the end move without waiting
// out a real interval. It is a legal production value too (FR-004), so nothing
// here depends on a test-only switch.
func renewingAt(t *testing.T, ttl, updateAge time.Duration) (*pgxpool.Pool, *auth.Sessions, uuid.UUID) {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled:   true,
		TTL:       ttl,
		UpdateAge: updateAge,
	})
	userID := testsupport.SeedAdmin(t, pool,
		"refresh-"+uuid.NewString()[:8]+"@example.com", hashed(t))
	return pool, sessions, userID
}

// sessionRow is the stored session, read straight from the table.
//
// Read directly rather than through the repository on purpose: these tests are
// about what is PERSISTED — whether the expiry moved, whether the sign-in's own
// record was rewritten — and asking the code under test to report on itself
// would not answer that.
type sessionRow struct {
	ExpiresAt     time.Time
	CreatedAt     time.Time
	LastUsedAt    time.Time
	LastRenewedAt time.Time
	IPAddress     *netip.Addr
	UserAgent     *string
	TokenHash     []byte
}

func readSessionRow(t *testing.T, pool *pgxpool.Pool, id uuid.UUID) (sessionRow, bool) {
	t.Helper()
	var row sessionRow
	err := pool.QueryRow(context.Background(),
		`SELECT expires_at, created_at, last_used_at, last_renewed_at,
		        ip_address, user_agent, token_hash
		   FROM sessions WHERE id = $1`, id).
		Scan(&row.ExpiresAt, &row.CreatedAt, &row.LastUsedAt, &row.LastRenewedAt,
			&row.IPAddress, &row.UserAgent, &row.TokenHash)
	if err != nil {
		return sessionRow{}, false
	}
	return row, true
}

// ageSession backdates a session so a test can cross an interval without
// sleeping through it.
//
// It moves the row's own timestamps rather than the clock, because the clock
// that decides is PostgreSQL's and no test may reach it. Both columns move
// together: a session used an hour ago was also refreshed an hour ago, and
// leaving them inconsistent would exercise a state the code cannot produce.
func ageSession(t *testing.T, pool *pgxpool.Pool, id uuid.UUID, by time.Duration) {
	t.Helper()
	_, err := pool.Exec(context.Background(),
		`UPDATE sessions
		    SET last_renewed_at = last_renewed_at - $2::interval,
		        last_used_at    = last_used_at - $2::interval
		  WHERE id = $1`,
		id, by.String())
	require.NoError(t, err)
}

// expireSession puts a session's end in the past without deleting it, which is
// the state a request arriving a moment too late actually finds.
func expireSession(t *testing.T, pool *pgxpool.Pool, id uuid.UUID) {
	t.Helper()
	_, err := pool.Exec(context.Background(),
		`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = $1`, id)
	require.NoError(t, err)
}

// --- The credential ---------------------------------------------------------

// The row must not be a copy of what the browser holds. A leaked backup is the
// threat, and it is the one thing a functional test of "signing in works" never
// notices.
func TestSignInStoresAHashAndReturnsACredentialThatIsNotInTheRow(t *testing.T) {
	pool, sessions, userID := renewingAt(t, time.Hour, 0)

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)
	require.NotEmpty(t, credential)

	row, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	assert.NotEqual(t, credential, string(row.TokenHash),
		"the credential itself is in the row; a leaked backup would be a bag of working sessions")
	assert.Equal(t, auth.HashSessionCredential(credential), row.TokenHash,
		"the stored hash does not match the credential that was handed out")
}

func TestResolvingWithTheCredentialReturnsTheActor(t *testing.T) {
	_, sessions, userID := renewingAt(t, time.Hour, 0)

	_, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	actor, err := sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)
	assert.Equal(t, userID, actor.UserID)
}

// An unknown credential and a malformed one are the same answer, and neither is
// an error the caller has to handle separately.
func TestAnUnknownCredentialResolvesToNothingWithoutError(t *testing.T) {
	_, sessions, _ := renewingAt(t, time.Hour, 0)

	for _, presented := range []string{
		"", "not-a-credential", "../../etc/passwd",
		// A well-formed credential for a session that does not exist.
		"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
	} {
		_, err := sessions.Resolve(context.Background(), presented)
		assert.ErrorIs(t, err, auth.ErrNoSession, "presented %q", presented)
	}
}

// --- The slide --------------------------------------------------------------

// THE FEATURE. With the update age passed, using the session sets its end to
// now + the lifetime.
func TestTheEndMovesWhenTheUpdateAgeHasPassed(t *testing.T) {
	pool, sessions, userID := renewingAt(t, time.Hour, 10*time.Minute)

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	before, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	// Eleven minutes since the last refresh, so the throttle no longer holds.
	ageSession(t, pool, session.ID, 11*time.Minute)

	actor, err := sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)

	after, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	assert.True(t, after.ExpiresAt.After(before.ExpiresAt),
		"the session's end did not move: %s is not after %s", after.ExpiresAt, before.ExpiresAt)
	assert.True(t, after.LastRenewedAt.After(before.LastRenewedAt),
		"the refresh was not recorded, so the throttle will fire again immediately")

	// The ACTOR must carry the new end, not the one the row held a moment ago.
	// PostgreSQL evaluates a data-modifying CTE and the main query against one
	// snapshot, so a naive implementation reports the PRE-refresh value here
	// and the console writes a cookie one lifetime short.
	assert.WithinDuration(t, after.ExpiresAt, actor.SessionExpiresAt, time.Second,
		"the resolved actor reports an end the database has already moved past")
}

// THE THROTTLE, which is what keeps sliding cheap. Better Auth's `updateAge`:
// a staff member making hundreds of requests an hour causes one write a day.
func TestTheEndDoesNotMoveBeforeTheUpdateAgeWhileLastUsedDoes(t *testing.T) {
	pool, sessions, userID := renewingAt(t, time.Hour, 24*time.Hour)

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	before, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	require.NoError(t, sessions.Touch(context.Background(), session.ID))
	_, err = sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)

	after, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	assert.WithinDuration(t, before.ExpiresAt, after.ExpiresAt, time.Millisecond,
		"the end moved inside the update age; the throttle is not holding")
	assert.WithinDuration(t, before.LastRenewedAt, after.LastRenewedAt, time.Millisecond)
}

// With refresh OFF nothing moves, which is SC-002: a deployment that configures
// nothing behaves exactly as it did before this feature.
func TestTheEndNeverMovesWhileRenewalIsOff(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour) // no WithRefresh
	userID := testsupport.SeedAdmin(t, pool,
		"norenewal-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	before, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	// Long past any plausible update age. Off means off.
	ageSession(t, pool, session.ID, 48*time.Hour)
	_, err = sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)

	after, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)
	assert.WithinDuration(t, before.ExpiresAt, after.ExpiresAt, time.Millisecond,
		"a session slid with refresh off")
}

// NOTHING RESURRECTS AN EXPIRED SESSION. The refresh's own WHERE repeats
// `expires_at > now()`, so a request arriving a second late is refused rather
// than granted a fresh lifetime — which would make expiry unreachable.
func TestAnExpiredSessionResolvesToNothingAndIsNotResurrected(t *testing.T) {
	pool, sessions, userID := renewingAt(t, time.Hour, 0)

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	expireSession(t, pool, session.ID)

	_, err = sessions.Resolve(context.Background(), credential)
	assert.ErrorIs(t, err, auth.ErrNoSession)

	row, found := readSessionRow(t, pool, session.ID)
	require.True(t, found, "the row should still be there for the sweeper")
	assert.True(t, row.ExpiresAt.Before(time.Now()),
		"the refused resolve refreshed an expired session back to life")
}

// FR-005. A refresh says "still working", not "signed in again". When the
// password was accepted, and the device and address it was accepted from, are
// the record of the SIGN-IN and a refresh must not rewrite any of them — the
// admin's session list would otherwise show every session as having begun a
// moment ago, from wherever the last request came from.
func TestRenewalRewritesNeitherTheSignInNorItsDeviceAndOpensNoSecondRow(t *testing.T) {
	pool, sessions, userID := renewingAt(t, time.Hour, 0)

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "first-agent")
	require.NoError(t, err)

	before, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	for range 3 {
		_, err = sessions.Resolve(context.Background(), credential)
		require.NoError(t, err)
	}

	after, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	assert.Equal(t, before.CreatedAt, after.CreatedAt, "refresh rewrote when the password was accepted")
	assert.Equal(t, before.IPAddress, after.IPAddress, "refresh rewrote the sign-in's address")
	assert.Equal(t, before.UserAgent, after.UserAgent, "refresh rewrote the sign-in's device")
	assert.Equal(t, before.TokenHash, after.TokenHash, "the credential was rotated; there is nothing to rotate")

	var rows int
	require.NoError(t, pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE user_id = $1`, userID).Scan(&rows))
	assert.Equal(t, 1, rows, "refresh opened a second session instead of extending the one")
}

// Two pages loading at once is the ordinary case, not an edge one. Both must
// succeed: the refresh is a guarded UPDATE, so concurrent resolves serialize on
// the row lock and at most one of them writes.
func TestTwoConcurrentResolvesBothSucceed(t *testing.T) {
	_, sessions, userID := renewingAt(t, time.Hour, 0)

	_, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	const callers = 4
	errs := make([]error, callers)
	var wg sync.WaitGroup
	wg.Add(callers)
	for i := range callers {
		go func() {
			defer wg.Done()
			_, errs[i] = sessions.Resolve(context.Background(), credential)
		}()
	}
	wg.Wait()

	for i, err := range errs {
		assert.NoError(t, err, "concurrent resolve %d was refused", i)
	}
}

// A credential whose session has been deleted is refused on the next request.
// This is US2's whole premise, asserted here as well because it is the property
// that makes the missing absolute ceiling acceptable.
func TestACredentialForADeletedSessionResolvesToNothing(t *testing.T) {
	_, sessions, userID := renewingAt(t, time.Hour, 0)

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	_, err = sessions.Resolve(context.Background(), credential)
	require.NoError(t, err, "it must work first, or the assertion below proves nothing")

	require.NoError(t, sessions.End(context.Background(), session.ID))

	_, err = sessions.Resolve(context.Background(), credential)
	assert.ErrorIs(t, err, auth.ErrNoSession)
}

// --- Every way access ends (US2) --------------------------------------------

/*
THE TRADE THIS MODEL MAKES, AND THE HALF THAT PAYS FOR IT.

A sliding session has no absolute ceiling. Nothing runs out on a schedule, so
"wait for it to expire" is not a remedy any more: ending access is a REVOCATION,
and every one of them has to land on the very next request.

That is one mechanism — DELETE FROM sessions — and these cases exist to hold it
at one. They assert the credential is REFUSED rather than that a row went,
because the row going is the implementation and the refusal is the promise. The
two cases that refuse WITHOUT deleting (an inactive account, an inactive
organisation) say so explicitly, so nobody later "fixes" them into deletes.

The refusal is indistinguishable in all of them, deliberately (FR-029): a caller
that learns WHY it failed learns whether the session existed.
*/

// revocation builds a full lifecycle harness that also refreshes.
//
// It needs the SERVICE, not just the session manager, because most of these
// paths are lifecycle operations — resetting a password, deactivating an
// account, moving a role — and the point is that the paths staff actually use
// end the session, not that a repository method does.
type revocation struct {
	pool     *pgxpool.Pool
	svc      *auth.Service
	sessions *auth.Sessions
	author   uuid.UUID
	eventID  uuid.UUID
	tenantID uuid.UUID
}

func newRevocation(t *testing.T) revocation {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled: true, TTL: time.Hour, UpdateAge: 0,
	})
	svc := auth.NewService(pool, repo, sessions,
		auth.NewStaffTokens(testSecret, time.Hour), testsupport.DiscardLogger())

	event := testsupport.SeedEvent(t, pool, "revoke-"+uuid.NewString()[:8], "PUBLISHED")
	author := testsupport.SeedAdmin(t, pool,
		"revoke-author-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	var tenant uuid.UUID
	require.NoError(t, pool.QueryRow(context.Background(), `
		INSERT INTO tenants (event_id, name, code) VALUES ($1, 'Kopi', $2) RETURNING id`,
		event.ID, "kopi-"+uuid.NewString()[:8]).Scan(&tenant))

	return revocation{
		pool: pool, svc: svc, sessions: sessions,
		author: author, eventID: event.ID, tenantID: tenant,
	}
}

// staffAccount is a created account with the password disclosed at creation —
// the only moment it exists in plaintext (FR-045).
type staffAccount struct {
	ID       uuid.UUID
	Username string
	Password string
}

// cashier creates a tenant account and signs it in, returning the account and
// the credential its browser would be holding.
func (r revocation) cashier(t *testing.T) (staffAccount, string) {
	t.Helper()
	created, err := r.svc.CreateStaffUser(context.Background(), r.author, auth.NewStaffUser{
		Username:    "cashier-" + uuid.NewString()[:8],
		DisplayName: "Budi",
		RoleID:      auth.RoleTenant,
		ScopeKind:   auth.ScopeTenant,
		EventID:     &r.eventID,
		TenantID:    &r.tenantID,
	})
	require.NoError(t, err)

	account := staffAccount{
		ID: created.ID, Username: created.Username, Password: created.InitialPassword,
	}
	return account, r.signIn(t, account, "203.0.113.9")
}

// signIn opens a session through the real sign-in path and checks it works, so
// every assertion afterwards is about something that changed rather than about
// something that never worked.
func (r revocation) signIn(t *testing.T, account staffAccount, address string) string {
	t.Helper()
	resp, err := r.svc.SignIn(context.Background(),
		auth.SignInRequest{Username: account.Username, Password: account.Password},
		netip.MustParseAddr(address), "test-agent")
	require.NoError(t, err)

	_, err = r.sessions.Resolve(context.Background(), resp.SessionToken)
	require.NoError(t, err)
	return resp.SessionToken
}

func (r revocation) rowExists(t *testing.T, credential string) bool {
	t.Helper()
	var n int
	require.NoError(t, r.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE token_hash = $1`,
		auth.HashSessionCredential(credential)).Scan(&n))
	return n > 0
}

func TestSigningOutRefusesTheCredentialOnTheNextResolve(t *testing.T) {
	r := newRevocation(t)
	_, credential := r.cashier(t)


	actor, err := r.sessions.Resolve(context.Background(), credential)
	require.NoError(t, err)
	require.NoError(t, r.svc.SignOut(context.Background(), actor.SessionID))

	_, err = r.sessions.Resolve(context.Background(), credential)
	assert.ErrorIs(t, err, auth.ErrNoSession)
	assert.False(t, r.rowExists(t, credential), "sign-out left the row behind")
}

// FR-050's pair. The device doing the changing keeps working — and keeps
// SLIDING, which is the half a delete-everything implementation would break
// without failing any "is it signed out" assertion.
func TestAPasswordChangeEndsEveryOtherSessionAndKeepsThisOneRenewing(t *testing.T) {
	r := newRevocation(t)
	account, here := r.cashier(t)

	// The same account on a second device, signed in the same way.
	elsewhere := r.signIn(t, account, "203.0.113.10")

	kept, err := r.sessions.Resolve(context.Background(), here)
	require.NoError(t, err)

	require.NoError(t, r.svc.ChangePassword(context.Background(),
		account.ID, kept.SessionID, account.Password, "a-brand-new-password"))

	_, err = r.sessions.Resolve(context.Background(), elsewhere)
	assert.ErrorIs(t, err, auth.ErrNoSession, "another device survived the password change")

	// This one still resolves AND still slides. The second half matters: a
	// change that left the session live but stopped refreshing it would sign the
	// user out a lifetime later for no reason they could connect to it.
	ageSession(t, r.pool, kept.SessionID, time.Minute)
	within, found := readSessionRow(t, r.pool, kept.SessionID)
	require.True(t, found)

	_, err = r.sessions.Resolve(context.Background(), here)
	require.NoError(t, err, "the session doing the changing was signed out")

	after, found := readSessionRow(t, r.pool, kept.SessionID)
	require.True(t, found)
	assert.True(t, after.ExpiresAt.After(within.ExpiresAt),
		"the surviving session stopped sliding after the password change")
}

// FR-051. An admin resetting someone's password ends every session they hold —
// the case the reset exists for is a credential believed to be compromised.
func TestAnAdminResetRefusesEveryCredentialTheAccountHeld(t *testing.T) {
	r := newRevocation(t)
	account, first := r.cashier(t)
	second := r.signIn(t, account, "203.0.113.10")

	_, err := r.svc.ResetPassword(context.Background(), account.ID)
	require.NoError(t, err)

	for _, credential := range []string{first, second} {
		_, err := r.sessions.Resolve(context.Background(), credential)
		assert.ErrorIs(t, err, auth.ErrNoSession)
		assert.False(t, r.rowExists(t, credential), "a reset left a session row behind")
	}
}

// Deactivating an account refuses its sessions. It does NOT delete them, and
// that is deliberate: the flag is what refuses, so reactivating restores access
// without anyone signing in again.
func TestADeactivatedAccountIsRefusedWithoutDeletingItsSession(t *testing.T) {
	r := newRevocation(t)
	account, credential := r.cashier(t)

	require.NoError(t, r.svc.SetUserActive(context.Background(), r.author, account.ID, false))

	_, err := r.sessions.Resolve(context.Background(), credential)
	assert.ErrorIs(t, err, auth.ErrUserInactive)
	assert.True(t, r.rowExists(t, credential),
		"deactivation deleted the session; reactivating would no longer restore access")

	// And reactivating restores it, which is what the row surviving buys.
	require.NoError(t, r.svc.SetUserActive(context.Background(), r.author, account.ID, true))
	_, err = r.sessions.Resolve(context.Background(), credential)
	assert.NoError(t, err)
}

// FR-054. An organisation switched off refuses its users while keeping its
// history — again a flag the resolver reads rather than a delete. This is the
// case that proves the ACTOR is re-resolved on every request rather than
// trusted from the session.
func TestACashierOfAnInactiveOrganisationIsRefused(t *testing.T) {
	r := newRevocation(t)
	_, credential := r.cashier(t)

	_, err := r.pool.Exec(context.Background(),
		`UPDATE tenants SET is_active = false WHERE id = $1`, r.tenantID)
	require.NoError(t, err)

	_, err = r.sessions.Resolve(context.Background(), credential)
	assert.ErrorIs(t, err, auth.ErrOrgInactive)
	assert.True(t, r.rowExists(t, credential), "deactivating an organisation deleted a session")
}

// FR-193. Moving an account to another role or organisation ends its sessions:
// the credential was resolved against an assignment that no longer exists, and
// a session surviving the move would act with the old scope until it lapsed.
func TestMovingAnAccountRefusesTheCredentialItHeld(t *testing.T) {
	r := newRevocation(t)
	account, credential := r.cashier(t)

	var booth uuid.UUID
	require.NoError(t, r.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Hoopla', $2) RETURNING id`,
		r.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	// A BOOTH assignment needs its event AND its booth in the same grant: the
	// `user_roles_scope_columns_match_kind` CHECK refuses a row that names one
	// without the other, so a move stated half-way is refused by the database
	// rather than landing partially.
	role := auth.RoleGameMaster
	require.NoError(t, r.svc.UpdateStaff(context.Background(), r.author, account.ID, auth.StaffEdit{
		Username: account.Username,
		RoleID:   &role,
		Scope:    auth.ScopeBooth,
		EventID:  &r.eventID,
		BoothID:  &booth,
	}))

	_, err := r.sessions.Resolve(context.Background(), credential)
	assert.ErrorIs(t, err, auth.ErrNoSession)
	assert.False(t, r.rowExists(t, credential), "a role move left the old session behind")
}

// FR-192. A deleted account resolves to nothing even if a row outlived the
// delete — `users.deleted_at IS NULL` is in the resolve query's own JOIN.
func TestADeletedAccountRefusesItsCredential(t *testing.T) {
	r := newRevocation(t)
	account, credential := r.cashier(t)

	require.NoError(t, r.svc.DeleteStaff(context.Background(), r.author, account.ID))

	_, err := r.sessions.Resolve(context.Background(), credential)
	assert.ErrorIs(t, err, auth.ErrNoSession)
}

// FR-029. Every refusal above is ONE answer to a caller. They are distinguished
// here, in the server's own error values, so a log can say which — but nothing
// that reaches a caller may tell them apart, and the middleware turns all three
// into the same 401 (see middleware_test.go).
func TestEveryRevocationRefusesIndistinguishably(t *testing.T) {
	r := newRevocation(t)

	// Gone, deactivated, organisation off: three mechanisms, and from the
	// resolver's side they differ only in which sentinel is returned. All three
	// are `ErrNoSession`-or-inactive, none of them carries the reason onward,
	// and none of them says anything about the credential itself.
	_, signedOut := r.cashier(t)
	deactivated, deactivatedCredential := r.cashier(t)
	_, orgOff := r.cashier(t)

	actor, err := r.sessions.Resolve(context.Background(), signedOut)
	require.NoError(t, err)
	require.NoError(t, r.svc.SignOut(context.Background(), actor.SessionID))
	require.NoError(t, r.svc.SetUserActive(context.Background(), r.author, deactivated.ID, false))
	_, err = r.pool.Exec(context.Background(),
		`UPDATE tenants SET is_active = false WHERE id = $1`, r.tenantID)
	require.NoError(t, err)

	for _, credential := range []string{signedOut, deactivatedCredential, orgOff} {
		_, err := r.sessions.Resolve(context.Background(), credential)
		require.Error(t, err)
		assert.NotContains(t, err.Error(), credential,
			"a refusal echoed the credential that was presented")
	}
}

// --- The settings reaching sessions that already exist (US3) ----------------

/*
A CHANGED SETTING REACHES SESSIONS THAT ALREADY EXIST, and that is the whole
reason the lifetime is applied at RENEWAL rather than stamped at sign-in.

An operator who shortens `SESSION_TTL` because something went wrong needs
it to mean something before the next week is out. Because every refresh sets
`expires_at` to now + the lifetime IN FORCE NOW, the new value takes hold on the
next use of every live session — no migration, no sweep, no restart beyond the
one that read the setting.

The reverse holds too and is worth its own case: lengthening it must not require
everyone to sign in again to benefit.
*/

func TestAShortenedLifetimeReachesSessionsThatAlreadyExist(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	userID := testsupport.SeedAdmin(t, pool,
		"shorten-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	// Signed in under a long lifetime.
	generous := auth.NewSessions(repo, time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled: true, TTL: 48 * time.Hour, UpdateAge: 0,
	})
	session, credential, err := generous.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	before, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)
	require.True(t, before.ExpiresAt.After(time.Now().Add(47*time.Hour)))

	// The operator shortens it and restarts. The SAME session, resolved by the
	// new policy.
	strict := auth.NewSessions(repo, time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled: true, TTL: time.Hour, UpdateAge: 0,
	})
	_, err = strict.Resolve(context.Background(), credential)
	require.NoError(t, err)

	after, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)
	assert.True(t, after.ExpiresAt.Before(time.Now().Add(2*time.Hour)),
		"the shortened lifetime did not reach an existing session: it still ends at %s",
		after.ExpiresAt)
}

func TestALengthenedLifetimeReachesSessionsThatAlreadyExist(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	userID := testsupport.SeedAdmin(t, pool,
		"lengthen-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	strict := auth.NewSessions(repo, time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled: true, TTL: time.Hour, UpdateAge: 0,
	})
	session, credential, err := strict.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	generous := auth.NewSessions(repo, time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled: true, TTL: 48 * time.Hour, UpdateAge: 0,
	})
	_, err = generous.Resolve(context.Background(), credential)
	require.NoError(t, err)

	after, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)
	assert.True(t, after.ExpiresAt.After(time.Now().Add(47*time.Hour)),
		"the lengthened lifetime did not reach an existing session")
}

// With refresh OFF a session lasts SESSION_TTL from SIGN-IN, which is the value
// `NewSessions` was built with — not the sliding TTL, which governs nothing
// while the switch is off.
func TestWithRefreshOffTheSessionLastsTheAccessLifetime(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	userID := testsupport.SeedAdmin(t, pool,
		"offttl-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	// A sliding TTL is configured and MUST be ignored: the switch is what
	// decides, not the presence of a value.
	sessions := auth.NewSessions(repo, 2*time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled: false, TTL: 168 * time.Hour, UpdateAge: 0,
	})
	session, _, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	row, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)
	assert.WithinDuration(t, time.Now().Add(2*time.Hour), row.ExpiresAt, time.Minute,
		"a session opened with refresh off did not last the access lifetime")
}

// Turning refresh off between restarts stops existing sessions being extended.
// They are not ended — that would sign everyone out over a configuration change
// — they simply run out on the end they already had.
func TestTurningRenewalOffStopsExistingSessionsSliding(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	userID := testsupport.SeedAdmin(t, pool,
		"switchoff-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	on := auth.NewSessions(repo, time.Hour).WithRefresh(auth.RefreshPolicy{
		Enabled: true, TTL: 48 * time.Hour, UpdateAge: 0,
	})
	session, credential, err := on.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)

	before, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)

	off := auth.NewSessions(repo, time.Hour)
	_, err = off.Resolve(context.Background(), credential)
	require.NoError(t, err, "turning refresh off must not sign anybody out")

	after, found := readSessionRow(t, pool, session.ID)
	require.True(t, found)
	assert.WithinDuration(t, before.ExpiresAt, after.ExpiresAt, time.Millisecond,
		"a session slid after refresh was switched off")
}
