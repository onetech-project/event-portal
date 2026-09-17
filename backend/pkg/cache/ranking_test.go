package cache_test

import (
	"context"
	"fmt"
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
	require.NoError(t, r.Admit(ctx, w, "b@example.com", time.Now()))

	built, err := r.Materialised(ctx, w)
	require.NoError(t, err)
	assert.False(t, built)
	assert.False(t, r.Enabled())
}

/*
────────────────────────────────────────────────────────────────────────────────
ADMISSION IS MEMBERSHIP (spec 029 FR-008, FR-009; Constitution v9.0.0).

A visitor the gate admits joins the ranking on zero, at the moment of admission.
Hundreds of them can share that zero, which is the tie a `limit+1` read was never
built for — so the widest tests below are about WHICH members make the cut.
────────────────────────────────────────────────────────────────────────────────
*/

func TestAdmitAddsAMemberOnZeroAtItsMoment(t *testing.T) {
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	require.NoError(t, r.Materialise(ctx, w, nil))
	admitted := time.Now().Add(-time.Minute).Truncate(time.Microsecond).UTC()

	require.NoError(t, r.Admit(ctx, w, "a@example.com", admitted))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	require.Len(t, top, 1)
	assert.True(t, top[0].Points.IsZero())
	assert.True(t, admitted.Equal(top[0].LastAt), "the tie instant is the admission")
}

func TestAdmitDoesNothingToAWindowNobodyBuilt(t *testing.T) {
	// The same rule Apply keeps: a member added to an unbuilt window is a
	// ranking of one that PostgreSQL did not produce.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})

	require.NoError(t, r.Admit(ctx, w, "a@example.com", time.Now()))

	built, err := r.Materialised(ctx, w)
	require.NoError(t, err)
	assert.False(t, built)
	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	assert.Empty(t, top)
}

func TestAdmitNeverMovesAMemberAlreadyThere(t *testing.T) {
	// A second ticket admitted for an address that already scored — or a
	// signal arriving after a rebuild already counted it — must change nothing.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	scored := time.Now().Add(-time.Hour).Truncate(time.Microsecond).UTC()
	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "b@example.com", Points: pts("50"), LastAt: scored},
	}))
	first := time.Now().Add(-30 * time.Minute).Truncate(time.Microsecond).UTC()

	require.NoError(t, r.Admit(ctx, w, "b@example.com", time.Now()))
	require.NoError(t, r.Admit(ctx, w, "a@example.com", first))
	require.NoError(t, r.Admit(ctx, w, "a@example.com", time.Now()))

	b, ok, err := r.Rank(ctx, w, "b@example.com")
	require.NoError(t, err)
	require.True(t, ok)
	assert.True(t, pts("50").Equal(b.Points), "an admission moved a score")
	assert.True(t, scored.Equal(b.LastAt), "an admission re-dated a scorer")

	a, ok, err := r.Rank(ctx, w, "a@example.com")
	require.NoError(t, err)
	require.True(t, ok)
	assert.True(t, first.Equal(a.LastAt), "a second admission re-dated the first")
}

func TestAdmitIgnoresTheWindowsDates(t *testing.T) {
	// Clarified 2026-09-17: the window decides which POINTS count, never who is
	// on the board. An admission the day before the window opens still counts.
	r, _ := newRanking(t)
	ctx := context.Background()
	from := time.Now().Add(-time.Hour)
	to := time.Now().Add(-time.Minute)
	w := window(from, to)
	require.NoError(t, r.Materialise(ctx, w, nil))

	require.NoError(t, r.Admit(ctx, w, "early@example.com", from.Add(-24*time.Hour)))
	require.NoError(t, r.Admit(ctx, w, "late@example.com", to.Add(time.Hour)))

	count, err := r.Count(ctx, w)
	require.NoError(t, err)
	assert.Equal(t, int64(2), count)
}

// wideTie builds a ranking where Redis's own order for a tie is the WRONG one:
// `m29` sorts first in reverse lexicographic order and was admitted last.
func wideTie(t *testing.T, r *cache.RedisRanking, w cache.Window) (time.Time, []string) {
	t.Helper()
	ctx := context.Background()
	base := time.Now().Add(-time.Hour).Truncate(time.Microsecond).UTC()
	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "top@example.com", Points: pts("10"), LastAt: base},
	}))
	byAdmission := make([]string, 0, 30)
	for i := range 30 {
		email := fmt.Sprintf("m%02d@example.com", i)
		require.NoError(t, r.Admit(ctx, w, email, base.Add(time.Duration(i)*time.Second)))
		byAdmission = append(byAdmission, email)
	}
	return base, byAdmission
}

func emails(entries []cache.RankEntry) []string {
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.Email)
	}
	return out
}

func TestTopCutsAWideTieByAdmissionNotByMemberName(t *testing.T) {
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	_, byAdmission := wideTie(t, r, w)

	top, err := r.Top(ctx, w, 20)

	require.NoError(t, err)
	want := append([]string{"top@example.com"}, byAdmission[:19]...)
	assert.Equal(t, want, emails(top))
	assert.Equal(t, 20, top[19].Rank)
}

func TestPageAcrossAWideTieReturnsTheRightRows(t *testing.T) {
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	_, byAdmission := wideTie(t, r, w)

	// Positions 21–25: `top` holds 1, so these are admissions 20 to 24.
	page, err := r.Page(ctx, w, 20, 5)

	require.NoError(t, err)
	assert.Equal(t, byAdmission[19:24], emails(page))
}

func TestAnUndatedMemberMaterialisesAndSortsLast(t *testing.T) {
	// An admission predating migration 000051 has no moment. Materialised with
	// none, it must neither fail the rebuild nor sort FIRST — a zero time is
	// before everything, which is the wrong answer read literally.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	dated := time.Now().Add(-time.Hour).Truncate(time.Microsecond).UTC()

	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "aaa-undated@example.com", Points: pts("0")},
		{Email: "zzz-dated@example.com", Points: pts("0"), LastAt: dated},
	}))

	top, err := r.Top(ctx, w, 10)
	require.NoError(t, err)
	assert.Equal(t, []string{"zzz-dated@example.com", "aaa-undated@example.com"}, emails(top))
	assert.True(t, top[1].LastAt.IsZero())

	// And a rebuild made of nothing BUT undated members is still a rebuild.
	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "only@example.com", Points: pts("0")},
	}))
	count, err := r.Count(ctx, w)
	require.NoError(t, err)
	assert.Equal(t, int64(1), count)
}

func TestAnExactTieBreaksOnTheAddress(t *testing.T) {
	// The ledger path's sortStandings ends in email, so the order is total. The
	// cache must end the same way, or a flush re-orders two visitors who tied on
	// score AND instant.
	r, _ := newRanking(t)
	ctx := context.Background()
	w := window(time.Time{}, time.Time{})
	same := time.Now().Add(-time.Hour).Truncate(time.Microsecond).UTC()
	require.NoError(t, r.Materialise(ctx, w, []cache.RankEntry{
		{Email: "b@example.com", Points: pts("5"), LastAt: same},
		{Email: "a@example.com", Points: pts("5"), LastAt: same},
	}))

	top, err := r.Top(ctx, w, 10)

	require.NoError(t, err)
	assert.Equal(t, []string{"a@example.com", "b@example.com"}, emails(top))
}
