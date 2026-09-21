package auth_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
)

/*
The expired-session sweeper (T116).

Database-backed, because the only interesting question is which rows the DELETE
matches — and that is `expires_at <= now()` evaluated by Postgres, not by Go.

Worth being explicit about what this does NOT prove. The sweeper enforces
nothing: an expired session already fails to resolve, so a suite that only
checked "expired sessions cannot sign in" would pass with the sweeper deleted
entirely. What is actually at stake is the opposite direction — that it does not
delete LIVE sessions, which would sign working staff out at every tick.
*/

// seedSession inserts a session with an explicit expiry, which is the whole
// variable under test. Backdating is arrangement of time, not of state.
//
// The credential is a throwaway: nothing here presents one, because the sweeper
// deletes by expiry and never resolves anything. It exists only because
// `token_hash` is NOT NULL, which is the constraint that makes a row without a
// credential impossible to create by accident (spec 030).
func (l lifecycle) seedSession(t *testing.T, expiresIn time.Duration) uuid.UUID {
	t.Helper()
	_, hash, err := auth.NewSessionCredential()
	require.NoError(t, err)

	var id uuid.UUID
	require.NoError(t, l.pool.QueryRow(context.Background(), `
		INSERT INTO sessions (user_id, expires_at, token_hash)
		VALUES ($1, now() + $2::interval, $3) RETURNING id`,
		l.author, expiresIn.String(), hash).Scan(&id))
	return id
}

func (l lifecycle) sessionExists(t *testing.T, id uuid.UUID) bool {
	t.Helper()
	var n int
	require.NoError(t, l.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE id = $1`, id).Scan(&n))
	return n == 1
}

func TestTheSweeperRemovesAnExpiredSession(t *testing.T) {
	l := newLifecycle(t)
	expired := l.seedSession(t, -time.Hour)

	removed, err := l.svc.SweepExpiredSessions(context.Background())
	require.NoError(t, err)

	assert.GreaterOrEqual(t, removed, int64(1))
	assert.False(t, l.sessionExists(t, expired))
}

func TestTheSweeperLeavesALiveSession(t *testing.T) {
	// The direction that matters: a sweep that took this row would sign a
	// working member of staff out on the hour, every hour.
	l := newLifecycle(t)
	live := l.seedSession(t, time.Hour)

	_, err := l.svc.SweepExpiredSessions(context.Background())
	require.NoError(t, err)

	assert.True(t, l.sessionExists(t, live), "the sweeper deleted a session that had not expired")
}

func TestTheSweeperLeavesASessionExpiringInAMoment(t *testing.T) {
	// The boundary. `<=` against a session one second from expiry must not
	// match — off-by-one here is a fleet of staff signed out just before their
	// sessions would have been renewed.
	l := newLifecycle(t)
	almost := l.seedSession(t, time.Second)

	_, err := l.svc.SweepExpiredSessions(context.Background())
	require.NoError(t, err)

	assert.True(t, l.sessionExists(t, almost))
}
