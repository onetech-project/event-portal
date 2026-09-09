package auth_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
)

func TestAnIdentifierLocksAtTheThreshold(t *testing.T) {
	l := auth.NewLockout(3, time.Minute)

	assert.False(t, l.Fail("ada"))
	assert.False(t, l.Fail("ada"))
	locked, _ := l.Locked("ada")
	require.False(t, locked, "locked before reaching the threshold")

	assert.True(t, l.Fail("ada"), "the threshold attempt did not report a lock")

	locked, remaining := l.Locked("ada")
	assert.True(t, locked)
	assert.Positive(t, remaining)
}

func TestOneIdentifierLockingDoesNotLockAnother(t *testing.T) {
	// Otherwise one attacker locks the whole venue's staff out mid-event, which
	// turns the defence into the outage.
	l := auth.NewLockout(2, time.Minute)

	l.Fail("ada")
	l.Fail("ada")

	locked, _ := l.Locked("grace")
	assert.False(t, locked)
}

func TestAnUnknownIdentifierIsCountedLikeAnyOther(t *testing.T) {
	// Counting only REAL accounts would make the lockout an enumeration oracle:
	// "this one eventually locks, that one never does" answers precisely the
	// question the refusal message is careful not to.
	l := auth.NewLockout(2, time.Minute)

	l.Fail("nobody@example.com")
	require.True(t, l.Fail("nobody@example.com"))

	locked, _ := l.Locked("nobody@example.com")
	assert.True(t, locked, "an identifier with no account behind it was never locked")
}

func TestASuccessClearsTheCount(t *testing.T) {
	l := auth.NewLockout(3, time.Minute)

	l.Fail("ada")
	l.Fail("ada")
	l.Succeed("ada")

	assert.False(t, l.Fail("ada"), "failures survived a successful sign-in")
	locked, _ := l.Locked("ada")
	assert.False(t, locked)
}

func TestALockLiftsAfterItsWindow(t *testing.T) {
	l := auth.NewLockout(1, 40*time.Millisecond)

	require.True(t, l.Fail("ada"))
	locked, _ := l.Locked("ada")
	require.True(t, locked)

	time.Sleep(60 * time.Millisecond)

	locked, _ = l.Locked("ada")
	assert.False(t, locked, "the lock outlived its window")
}

func TestADisabledLockoutLocksNobody(t *testing.T) {
	for _, l := range []*auth.Lockout{
		auth.NewLockout(0, time.Minute),
		auth.NewLockout(3, 0),
	} {
		require.False(t, l.Enabled())
		for range 10 {
			assert.False(t, l.Fail("ada"))
		}
		locked, _ := l.Locked("ada")
		assert.False(t, locked)
	}
}

func TestASweepAcrossManyIdentifiersDoesNotAccumulate(t *testing.T) {
	// Unbounded growth here would be a memory-exhaustion vector reachable by
	// the very attack the lockout exists to stop: an attacker sweeping a
	// dictionary of usernames would fill the map faster than they would ever
	// lock anything.
	l := auth.NewLockout(5, 30*time.Millisecond)

	for i := range 500 {
		l.Fail(string(rune('a'+i%26)) + string(rune('a'+i/26)))
	}
	time.Sleep(50 * time.Millisecond)
	l.Fail("trigger-the-eviction")

	assert.LessOrEqual(t, l.Size(), 2, "expired entries were retained; the map grows without bound")
}
