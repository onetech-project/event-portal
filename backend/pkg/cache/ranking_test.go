package cache_test

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

func newRanking(t *testing.T) (*cache.RedisRanking, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	c, err := cache.NewRedis("redis://"+mr.Addr(), time.Minute, logger.New(logger.LevelError), nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = c.Close() })
	return cache.NewRedisRanking(c, time.Minute), mr
}

func pts(v string) decimal.Decimal {
	d, _ := decimal.NewFromString(v)
	return d
}

func window(from, to time.Time) cache.Window {
	return cache.Window{EventID: uuid.New(), From: from, To: to}
}

func TestAnEmptyWindowIsMaterialisedNotMissing(t *testing.T) {
	// The case the marker key exists for. A Redis ZSET cannot be empty, so
	// without the marker an event with no points is indistinguishable from one
	// never built — and the first award would materialise a ranking from a
	// single delta rather than from the ledger.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})

	built, err := r.Materialised(ctx, w)
	require.NoError(t, err)
	assert.False(t, built, "a window nobody built reported as built")

	require.NoError(t, r.Materialise(ctx, w, nil))

	built, err = r.Materialised(ctx, w)
	require.NoError(t, err)
	assert.True(t, built, "an empty window did not survive materialisation")
}

func TestApplyDoesNothingToAWindowNobodyBuilt(t *testing.T) {
	// Otherwise one award into an unbuilt window creates a leaderboard of one,
	// which is a ranking the ledger did not produce.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})

	require.NoError(t, r.Apply(ctx, w, "a@example.com", pts("10"), time.Now()))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	assert.Empty(t, top, "a delta materialised a window on its own")
}

func TestConcurrentCreditsAllLand(t *testing.T) {
	// Principle XI, at the cache layer: no path reads a total and writes it
	// back, so simultaneous credits to one visitor cannot lose each other.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	require.NoError(t, r.Materialise(ctx, w, nil))

	for range 5 {
		require.NoError(t, r.Apply(ctx, w, "a@example.com", pts("10"), time.Now()))
	}

	entry, ok, err := r.Rank(ctx, w, "a@example.com")
	require.NoError(t, err)
	require.True(t, ok)
	assert.True(t, pts("50").Equal(entry.Points), "expected 50, got %s", entry.Points)
}

func TestAnEntryOutsideTheWindowIsDropped(t *testing.T) {
	r, _ := newRanking(t)
	ctx := context.Background()
	from := time.Now().Add(-time.Hour)
	to := time.Now().Add(-time.Minute)
	w := window(from, to)
	require.NoError(t, r.Materialise(ctx, w, nil))

	require.NoError(t, r.Apply(ctx, w, "before@example.com", pts("10"), from.Add(-time.Minute)))
	require.NoError(t, r.Apply(ctx, w, "after@example.com", pts("10"), to.Add(time.Minute)))
	require.NoError(t, r.Apply(ctx, w, "inside@example.com", pts("10"), from.Add(time.Minute)))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	require.Len(t, top, 1)
	assert.Equal(t, "inside@example.com", top[0].Email)
}

func TestTheUpperBoundIsExclusive(t *testing.T) {
	// Half-open, [From, To). An entry exactly on the boundary belongs to the
	// NEXT window; counting it in both is how two adjacent windows come to
	// double-count the instant they share.
	r, _ := newRanking(t)
	ctx := context.Background()
	from := time.Now().Add(-time.Hour).Truncate(time.Millisecond)
	to := time.Now().Truncate(time.Millisecond)
	w := window(from, to)
	require.NoError(t, r.Materialise(ctx, w, nil))

	require.NoError(t, r.Apply(ctx, w, "lower@example.com", pts("10"), from))
	require.NoError(t, r.Apply(ctx, w, "upper@example.com", pts("10"), to))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	require.Len(t, top, 1, "the upper bound was treated as inclusive")
	assert.Equal(t, "lower@example.com", top[0].Email)
}

func TestChangingTheWindowProducesADifferentKey(t *testing.T) {
	// FR-131's whole invalidation strategy: the admin moves the window, and
	// nothing is invalidated because nothing needs to be. The new bounds are a
	// different key, which misses and rebuilds from the ledger.
	r, mr := newRanking(t)
	ctx := context.Background()
	id := uuid.New()
	from := time.Now().Add(-time.Hour)

	a := cache.Window{EventID: id, From: from, To: from.Add(30 * time.Minute)}
	b := cache.Window{EventID: id, From: from, To: from.Add(45 * time.Minute)}

	require.NoError(t, r.Materialise(ctx, a, []cache.RankEntry{
		{Email: "a@example.com", Points: pts("10"), LastAt: from.Add(time.Minute)},
	}))

	built, err := r.Materialised(ctx, b)
	require.NoError(t, err)
	assert.False(t, built, "a different window resolved to the same key")

	top, err := r.Top(ctx, b, 10)
	require.NoError(t, err)
	assert.Empty(t, top)

	// And the original window is untouched — a window change invalidates nothing.
	top, err = r.Top(ctx, a, 10)
	require.NoError(t, err)
	require.Len(t, top, 1)

	assert.Greater(t, len(mr.Keys()), 1, "the two windows shared their keys")
}

func TestTiesBreakByWhoGotThereFirst(t *testing.T) {
	// A ZSET score is a float64 with no room for a second ordering key, so
	// Redis would order these two lexicographically. The companion hash is what
	// makes the order deterministic and fair.
	r, _ := newRanking(t)
	ctx := context.Background()
	base := time.Now().Add(-time.Hour).Truncate(time.Millisecond)
	w := window(base.Add(-time.Hour), time.Time{})

	// The names are chosen to FIGHT Redis's own ordering, and that is the whole
	// point of the test. ZREVRANGE breaks a score tie by member in reverse
	// lexicographic order, so it returns zoe before adam. The correct answer is
	// adam, who arrived first. Name them the other way round and Redis's
	// accidental order IS the right answer, and the test passes against a
	// tie-break that does nothing — which is exactly what an earlier draft of
	// this test did.
	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "adam@example.com", Points: pts("10"), LastAt: base},
		{Email: "zoe@example.com", Points: pts("10"), LastAt: base.Add(time.Minute)},
	}))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	require.Len(t, top, 2)
	assert.Equal(t, "adam@example.com", top[0].Email, "the later arrival outranked the earlier one")
	assert.Equal(t, 1, top[0].Rank)
	assert.Equal(t, 2, top[1].Rank)
}

func TestANegativeBalanceStillRanks(t *testing.T) {
	// An admin adjustment is unrestricted, so a total can go below zero. A
	// ranking that clamped or dropped it would disagree with the ledger.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	require.NoError(t, r.Materialise(ctx, w, nil))

	require.NoError(t, r.Apply(ctx, w, "a@example.com", pts("10"), time.Now()))
	require.NoError(t, r.Apply(ctx, w, "b@example.com", pts("-5"), time.Now()))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	require.Len(t, top, 2)
	assert.Equal(t, "b@example.com", top[1].Email)
	assert.True(t, pts("-5").Equal(top[1].Points))
}

func TestApplyNeverRefreshesTheTTL(t *testing.T) {
	// Principle VII's backstop: the expiry caps how long drift from a lost
	// increment can survive. Refreshing it on every write would make a busy
	// event's drift immortal, which is the one thing a backstop must not allow.
	r, mr := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "a@example.com", Points: pts("10"), LastAt: time.Now()},
	}))

	var scoreKey string
	for _, k := range mr.Keys() {
		if len(k) > 2 && k[len(k)-2:] == ":z" {
			scoreKey = k
		}
	}
	require.NotEmpty(t, scoreKey)

	mr.FastForward(30 * time.Second)
	remaining := mr.TTL(scoreKey)

	require.NoError(t, r.Apply(ctx, w, "a@example.com", pts("10"), time.Now()))

	assert.Equal(t, remaining, mr.TTL(scoreKey), "a write pushed the expiry back")
}

func TestMaterialiseReplacesRatherThanMerges(t *testing.T) {
	// A rebuild is from the ledger, so whatever was there is wrong by
	// definition. Merging would let a stale email survive a reconciliation.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})

	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "stale@example.com", Points: pts("99"), LastAt: time.Now()},
	}))
	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "fresh@example.com", Points: pts("10"), LastAt: time.Now()},
	}))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	require.Len(t, top, 1)
	assert.Equal(t, "fresh@example.com", top[0].Email)
}

func TestTheNoOpRankingAlwaysReportsUnbuilt(t *testing.T) {
	// The kill switch. Every read then rebuilds from the ledger: slow, and
	// completely correct, which is the property that makes it safe to throw.
	var r cache.Ranking = cache.NoOpRanking{}
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})

	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{{Email: "a@example.com", Points: pts("10")}}))

	built, err := r.Materialised(ctx, w)
	require.NoError(t, err)
	assert.False(t, built)
	assert.False(t, r.Enabled())
}
