package auth_test

import (
	"context"
	"net/netip"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

/*
Signing out (spec 027).

Deleting the browser's cookie used to be the whole of it, and `endSession` said
so plainly: a token captured before sign-out kept working until it expired,
because nothing told the API. The session is the authority, so ending it is what
makes the credential stop working — and that is the property below, stated as
"the same token is now refused" rather than as "a row was deleted".
*/

// signedIn seeds an account and issues it a real session, returning the service
// under test, the resolver, the account and the session WITH ITS CREDENTIAL.
//
// The session is ISSUED directly rather than read off a sign-in response,
// because these cases need both halves — the id, to sign that session out, and
// the credential, to prove it stopped working.
func signedIn(t *testing.T) (*auth.Service, *auth.Sessions, uuid.UUID, auth.Session, string) {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := auth.NewRepository(pool)
	sessions := auth.NewSessions(repo, time.Hour)
	tokens := auth.NewStaffTokens(testSecret, time.Hour)
	svc := auth.NewService(pool, repo, sessions, tokens, testsupport.DiscardLogger())

	userID := testsupport.SeedAdmin(t, pool,
		"signout-"+uuid.NewString()[:8]+"@example.com", hashed(t))

	session, credential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.9"), "test-agent")
	require.NoError(t, err)
	return svc, sessions, userID, session, credential
}

// THE POINT OF THE WHOLE CHANGE. Not "a row went" — the credential is refused.
func TestSigningOutStopsTheCredentialWorking(t *testing.T) {
	svc, sessions, _, session, credential := signedIn(t)

	// It works first, or the assertion afterwards proves nothing.
	_, err := sessions.Resolve(context.Background(), credential)
	require.NoError(t, err, "the session should resolve before sign-out")

	require.NoError(t, svc.SignOut(context.Background(), session.ID))

	_, err = sessions.Resolve(context.Background(), credential)
	assert.Error(t, err, "the credential still resolves after sign-out")
}

// Pressing the button twice, or a retry after a dropped response, must not be
// an error. The handler answers 200 either way, so a client that cannot tell
// the two apart is not required to.
func TestSigningOutTwiceIsNotAnError(t *testing.T) {
	svc, _, _, session, _ := signedIn(t)

	require.NoError(t, svc.SignOut(context.Background(), session.ID))
	assert.NoError(t, svc.SignOut(context.Background(), session.ID),
		"a second sign-out must be a no-op, not a failure")
}

// A session id nobody issued is the same no-op. It arrives from a forged or
// stale cookie, and refusing it would tell the sender that the id was real.
func TestSigningOutAnUnknownSessionIsANoOp(t *testing.T) {
	svc, _, _, _, _ := signedIn(t)

	assert.NoError(t, svc.SignOut(context.Background(), uuid.New()))
}

// One person signing out must not sign out the other. Sessions are per
// sign-in, and a delete keyed on the user rather than the session would end a
// colleague's shift from a different till.
func TestSigningOutEndsOnlyThatSession(t *testing.T) {
	svc, sessions, userID, first, _ := signedIn(t)

	// The same account signs in again — a second till, or a phone.
	_, secondCredential, err := sessions.Issue(context.Background(), userID,
		netip.MustParseAddr("203.0.113.10"), "second-device")
	require.NoError(t, err)

	require.NoError(t, svc.SignOut(context.Background(), first.ID))

	_, err = sessions.Resolve(context.Background(), secondCredential)
	assert.NoError(t, err, "signing out one session ended another")
}
