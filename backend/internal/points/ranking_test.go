package points_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

/*
The leaderboard (FR-126 to FR-139).

────────────────────────────────────────────────────────────────────────────────
EVERY TEST HERE RUNS WITH NO CACHE.

`newFixture` wires `noRanking`, whose Materialised is always false — so every
read below takes the LEDGER FALLBACK. That is deliberate: the fallback is the
authoritative path, and the cache is an accelerator that must agree with it. A
suite that only exercised the fast path would be testing the copy.
────────────────────────────────────────────────────────────────────────────────
*/

// creditAt writes a ledger entry at a chosen instant, so a window can be tested
// without waiting for one. It goes through the repository's Credit — the same
// one the till, the booth and an adjustment use — and then backdates the row,
// because the entry's OWN time is what a window filters on.
func (f fixture) creditAt(t *testing.T, email, delta string, at time.Time) {
	t.Helper()
	entry, err := f.repo.Credit(context.Background(), points.Entry{
		EventID:   f.eventID,
		Email:     email,
		Source:    points.SourceAdminAdjustment,
		Delta:     decimal.RequireFromString(delta),
		CreatedBy: f.cashier,
	}, "")
	require.NoError(t, err)

	_, err = f.pool.Exec(context.Background(),
		`UPDATE visitor_point_balances SET updated_at = now() WHERE event_id = $1`, f.eventID)
	require.NoError(t, err)

	// The ledger refuses UPDATE by trigger, so the instant cannot be moved after
	// the fact. It is set by disabling the trigger for this one statement —
	// which is a TEST-ONLY liberty, and the fact that it takes a deliberate
	// override is the append-only rule working.
	_, err = f.pool.Exec(context.Background(),
		`ALTER TABLE visitor_point_ledger DISABLE TRIGGER visitor_point_ledger_no_update_or_delete`)
	require.NoError(t, err)
	_, err = f.pool.Exec(context.Background(),
		`UPDATE visitor_point_ledger SET created_at = $1 WHERE id = $2`, at, entry.ID)
	require.NoError(t, err)
	_, err = f.pool.Exec(context.Background(),
		`ALTER TABLE visitor_point_ledger ENABLE TRIGGER visitor_point_ledger_no_update_or_delete`)
	require.NoError(t, err)
}

func (f fixture) setWindow(t *testing.T, from, to *time.Time) {
	t.Helper()
	_, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: from, To: to})
	require.NoError(t, err)
}

func (f fixture) ranking(t *testing.T) []points.Standing {
	t.Helper()
	standings, _, err := f.svc.Leaderboard(context.Background(), f.eventID, 50)
	require.NoError(t, err)
	return standings
}

func at(day int) time.Time {
	return time.Date(2026, time.September, day, 12, 0, 0, 0, time.UTC)
}

func ptrTime(t time.Time) *time.Time { return &t }

func TestTheRankingOrdersByPointsWithinTheWindow(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "ada@example.com", "30", at(2))
	f.creditAt(t, "bo@example.com", "50", at(2))
	f.creditAt(t, "cy@example.com", "10", at(2))

	standings := f.ranking(t)

	require.Len(t, standings, 3)
	assert.Equal(t, []string{"bo@example.com", "ada@example.com", "cy@example.com"},
		[]string{standings[0].Email, standings[1].Email, standings[2].Email})
	assert.Equal(t, 1, standings[0].Rank)
	assert.Equal(t, 3, standings[2].Rank)
}

func TestAMovementOutsideTheWindowIsExcluded(t *testing.T) {
	// FR-127: only entries whose time falls INSIDE the window count. The
	// excluded movement is still in the ledger and still in the balance — the
	// window decides what is counted, not what exists.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "ada@example.com", "30", at(2))
	f.creditAt(t, "bo@example.com", "500", at(9)) // long after

	f.setWindow(t, ptrTime(at(1)), ptrTime(at(3)))

	standings := f.ranking(t)

	require.Len(t, standings, 1)
	assert.Equal(t, "ada@example.com", standings[0].Email)

	// Bo's points still exist. They are simply not in this ranking.
	var balance decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT balance FROM visitor_point_balances WHERE event_id = $1 AND email = $2`,
		f.eventID, "bo@example.com").Scan(&balance))
	assert.True(t, balance.Equal(decimal.RequireFromString("500")))
}

func TestTheWindowIsHalfOpen(t *testing.T) {
	// [from, to). An entry exactly on the upper bound belongs to the NEXT
	// window, or two adjacent windows double-count the instant they share.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "lower@example.com", "10", at(2))
	f.creditAt(t, "upper@example.com", "10", at(4))

	f.setWindow(t, ptrTime(at(2)), ptrTime(at(4)))

	standings := f.ranking(t)

	require.Len(t, standings, 1, "the lower bound is included and the upper is not")
	assert.Equal(t, "lower@example.com", standings[0].Email)
}

func TestChangingTheWindowReDerivesWithoutAlteringAnything(t *testing.T) {
	// FR-131. The window decides which entries are COUNTED; nothing about the
	// entries or the balances moves. This is what makes changing it safe
	// mid-event.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "ada@example.com", "30", at(2))
	f.creditAt(t, "bo@example.com", "500", at(9))

	before := f.ledgerSum(t)
	entriesBefore := f.count(t, "visitor_point_ledger")

	f.setWindow(t, ptrTime(at(1)), ptrTime(at(3)))
	narrow := f.ranking(t)
	require.Len(t, narrow, 1)

	f.setWindow(t, nil, nil) // back to all time
	wide := f.ranking(t)

	// The ranking re-derived...
	require.Len(t, wide, 2)
	assert.Equal(t, "bo@example.com", wide[0].Email)

	// ...and nothing else changed.
	assert.Equal(t, entriesBefore, f.count(t, "visitor_point_ledger"))
	assert.True(t, f.ledgerSum(t).Equal(before))
}

func TestATieBreaksByWhoReachedItFirst(t *testing.T) {
	// FR-129: deterministic, so two viewers at the same moment see the same
	// order. The EARLIER scorer ranks higher.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "later@example.com", "40", at(5))
	f.creditAt(t, "earlier@example.com", "40", at(2))

	standings := f.ranking(t)

	require.Len(t, standings, 2)
	assert.Equal(t, "earlier@example.com", standings[0].Email,
		"the visitor who reached the tied score first ranks higher")
	assert.Equal(t, "later@example.com", standings[1].Email)
}

func TestOneEmailIsOneCompetitor(t *testing.T) {
	// FR-127/A-34: a person with several tickets appears ONCE. The ranking keys
	// on the address, which is also what the balance keys on — the asymmetry
	// with the award LIMIT, which counts tickets, is deliberate.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "ada@example.com", "30", at(2))
	f.creditAt(t, "ada@example.com", "25", at(3))

	standings := f.ranking(t)

	require.Len(t, standings, 1)
	assert.True(t, standings[0].Points.Equal(decimal.RequireFromString("55")))
}

func TestANegativeTotalRanksLast(t *testing.T) {
	// An admin adjustment is unrestricted, so a total may be negative — and a
	// ranking that clamped would disagree with the ledger it derives from.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "ada@example.com", "10", at(2))
	f.creditAt(t, "owing@example.com", "-40", at(2))

	standings := f.ranking(t)

	require.Len(t, standings, 2)
	assert.Equal(t, "owing@example.com", standings[1].Email)
	assert.True(t, standings[1].Points.IsNegative())
}

func TestAnEmptyRankingIsEmptyRatherThanAnError(t *testing.T) {
	// FR-133: the screen renders an explicit empty state, so this must return an
	// empty ranking rather than fail — "nobody has scored" is an ordinary
	// answer, and the commonest one before an event opens.
	f := newFixture(t, &noRanking{})

	standings, window, err := f.svc.Leaderboard(context.Background(), f.eventID, 50)

	require.NoError(t, err)
	assert.Empty(t, standings)
	assert.Nil(t, window.From, "an unconfigured window is all time, not an error")
}

func TestTheLedgerFallbackReturnsTheSameOrderAsTheCache(t *testing.T) {
	// FR-136/FR-139, and the property that makes the cache safe to flush.
	//
	// The recording ranking below stands in for a cache that has been
	// materialised: whatever the ledger fallback computed is fed back as the
	// cached answer, and the two orders must be identical. If the fallback
	// sorted differently from the cache's own ordering, flushing would silently
	// re-order the leaderboard.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "ada@example.com", "40", at(5))
	f.creditAt(t, "bo@example.com", "40", at(2))
	f.creditAt(t, "cy@example.com", "90", at(3))

	fromLedger := f.ranking(t)

	replay := &replayRanking{}
	replayed := newFixtureWith(t, replay, f)
	served, _, err := replayed.Leaderboard(context.Background(), f.eventID, 50)
	require.NoError(t, err)

	require.Len(t, served, len(fromLedger))
	for i := range served {
		assert.Equal(t, fromLedger[i].Email, served[i].Email, "position %d", i)
		assert.Equal(t, i+1, served[i].Rank)
	}
}

func TestReconciliationReportsDriftAndRebuildsFromTheLedger(t *testing.T) {
	// FR-138/FR-139. An incremental counter can drift when an update is lost —
	// Apply runs after the transaction and its failure is swallowed by design —
	// so drift is expected, detectable, and corrected by REPLACING the cached
	// value. Never the reverse: the ledger refuses UPDATE.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "ada@example.com", "40", at(2))

	drifting := &driftingRanking{points: decimal.RequireFromString("999")}
	svc := newFixtureWith(t, drifting, f)

	result, err := svc.Reconcile(context.Background(), f.eventID)

	require.NoError(t, err)
	assert.Equal(t, 1, result.Checked)
	require.Len(t, result.Drifted, 1, "a cached 999 against a ledger 40 must be reported")
	assert.Equal(t, "ada@example.com", result.Drifted[0].Email)
	assert.True(t, result.Drifted[0].Ledger.Equal(decimal.RequireFromString("40")))
	assert.True(t, result.Rebuilt)

	// The rebuild carried the LEDGER's figure, not the cache's.
	require.Len(t, drifting.materialised, 1)
	assert.True(t, drifting.materialised[0].Points.Equal(decimal.RequireFromString("40")))
}

// --- Ranking doubles --------------------------------------------------------

// replayRanking serves back whatever it was materialised with, which is what a
// warm cache does. It is how the fast path and the fallback are held to each
// other.
type replayRanking struct{ entries []points.RankedEmail }

func (r *replayRanking) Apply(context.Context, uuid.UUID, string, decimal.Decimal, interface{ UnixMicro() int64 }) error {
	return nil
}
func (r *replayRanking) Materialised(context.Context, uuid.UUID, *time.Time, *time.Time) (bool, error) {
	return r.entries != nil, nil
}
func (r *replayRanking) Materialise(_ context.Context, _ uuid.UUID, _, _ *time.Time, entries []points.RankedEmail) error {
	r.entries = entries
	return nil
}
func (r *replayRanking) Page(context.Context, uuid.UUID, *time.Time, *time.Time, int, int) ([]points.RankedEmail, error) {
	return nil, nil
}
func (r *replayRanking) Count(context.Context, uuid.UUID, *time.Time, *time.Time) (int64, error) {
	return 0, nil
}
func (r *replayRanking) Top(_ context.Context, _ uuid.UUID, _, _ *time.Time, limit int) ([]points.RankedEmail, error) {
	if limit < len(r.entries) {
		return r.entries[:limit], nil
	}
	return r.entries, nil
}
func (r *replayRanking) Rank(context.Context, uuid.UUID, *time.Time, *time.Time, string) (points.RankedEmail, bool, error) {
	return points.RankedEmail{}, false, nil
}

// driftingRanking reports a total that disagrees with the ledger, which is the
// state a lost increment leaves behind.
type driftingRanking struct {
	points       decimal.Decimal
	materialised []points.RankedEmail
}

func (d *driftingRanking) Apply(context.Context, uuid.UUID, string, decimal.Decimal, interface{ UnixMicro() int64 }) error {
	return nil
}
func (d *driftingRanking) Materialised(context.Context, uuid.UUID, *time.Time, *time.Time) (bool, error) {
	return true, nil
}
func (d *driftingRanking) Materialise(_ context.Context, _ uuid.UUID, _, _ *time.Time, entries []points.RankedEmail) error {
	d.materialised = entries
	return nil
}
func (d *driftingRanking) Page(context.Context, uuid.UUID, *time.Time, *time.Time, int, int) ([]points.RankedEmail, error) {
	return nil, nil
}
func (d *driftingRanking) Count(context.Context, uuid.UUID, *time.Time, *time.Time) (int64, error) {
	return 0, nil
}
func (d *driftingRanking) Top(context.Context, uuid.UUID, *time.Time, *time.Time, int) ([]points.RankedEmail, error) {
	return nil, nil
}
func (d *driftingRanking) Rank(_ context.Context, _ uuid.UUID, _, _ *time.Time, email string) (points.RankedEmail, bool, error) {
	return points.RankedEmail{Email: email, Points: d.points}, true, nil
}
