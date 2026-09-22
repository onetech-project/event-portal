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
	"github.com/manjo/ticketing/backend/internal/testsupport"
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
		CreatedBy: &f.cashier,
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

	/*
		THE EVENT IS RE-DATED TO SPAN THE WINDOW FIRST, and that is not a
		workaround (clarified 2026-09-16).

		A duration must fall inside its event's own dates. `SeedEvent` puts the
		event 30 days out, while every window in these tests is relative to NOW
		— so without this the fixture describes something that cannot exist: an
		event next month awarding points today. Widening the row is what an
		event actually running this duration looks like, and the rule itself is
		asserted directly in `leaderboard_window_test.go` rather than through
		this helper.

		EACH BOUND FALLS BACK TO THE OTHER, not to the column. `COALESCE($2,
		$3, start_date)` rather than `COALESCE($2, start_date)`.

		With only an END set, the old form widened the start relative to the
		START — `start_date - 1 day`, still 29 days out — so the event did not
		reach back to a window ending in an hour, and `SetLeaderboardWindow`
		refused with "must end inside the event's own dates". It only ever
		passed when a SIBLING subtest had already pulled the start back, and the
		three cases in `TestAnUnsetBoundNeverRefuses` share one fixture and are
		iterated from a MAP — so whether it passed depended on Go's randomised
		map order. Measured 2026-09-22: 3 failures in 15 runs.
	*/
	_, err := f.pool.Exec(context.Background(), `
		UPDATE events
		   SET start_date = LEAST(start_date, COALESCE($2, $3, start_date) - interval '1 day'),
		       end_date   = GREATEST(end_date, COALESCE($3, $2, end_date) + interval '1 day')
		 WHERE id = $1`, f.eventID, from, to)
	require.NoError(t, err)

	_, err = f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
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
	// Not admitted: the fixture's holder would otherwise be a participant on zero
	// (spec 029 FR-008) and stand in a ranking this test is not about.
	f := newFixture(t, &noRanking{}).notAdmitted(t)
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
	// Not admitted: the fixture's holder would otherwise be a participant on zero
	// (spec 029 FR-008) and stand in a ranking this test is not about.
	f := newFixture(t, &noRanking{}).notAdmitted(t)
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
	// answer, and the commonest one before an event opens. Since spec 029 FR-008
	// it is "nobody has scored AND nobody is through the gate", so the fixture's
	// holder is left outside.
	f := newFixture(t, &noRanking{}).notAdmitted(t)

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
	// Participants on nothing, dated and not (Constitution v9.0.0): they are
	// the rows a flush would re-order first, because a zero instant is the one
	// the two sorts could read in opposite directions.
	f.seedAdmitted(t, "eve@example.com", ptrTime(at(4)))
	f.seedAdmitted(t, "fay@example.com", nil)
	f.seedAdmitted(t, "dee@example.com", ptrTime(at(1)))

	fromLedger := f.ranking(t)
	require.Equal(t, []string{
		"cy@example.com", "bo@example.com", "ada@example.com",
		"dee@example.com", "eve@example.com", "fay@example.com",
	}, emailsOf(fromLedger))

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

/*
────────────────────────────────────────────────────────────────────────────────
ADMISSION IS MEMBERSHIP (spec 029 FR-008, FR-009; Constitution v9.0.0).

A visitor the gate has admitted is a participant on zero points, with or without
a single ledger entry. The fixture's own holder, ada, is seeded USED with no
`validated_at` — an admission predating migration 000051 — so she is on every
ranking below that does not credit her, and she is the undated one.
────────────────────────────────────────────────────────────────────────────────
*/

// seedAdmitted issues a ticket at the fixture's event to `email` and admits it
// at `admittedAt` — nil for an admission with no recorded moment. Go-tier
// seeding, as `newFixture` does for ada: the acceptance suite arranges this
// through the real gate instead.
func (f fixture) seedAdmitted(t *testing.T, email string, admittedAt *time.Time) {
	t.Helper()
	pool := f.pool
	ticketType := testsupport.SeedTicketType(t, pool, f.eventID, "GA-"+uuid.NewString()[:8], "100000", 10)
	order := testsupport.SeedOrder(t, pool, "ORD-"+uuid.NewString()[:8], "PAID")
	attendee := testsupport.SeedAttendee(t, pool, order.ID, ticketType.ID, "Holder", email)
	ticketID := testsupport.SeedTicket(t, pool, "TIX-"+uuid.NewString()[:8], order.ID, attendee, "USED")
	_, err := pool.Exec(context.Background(),
		`UPDATE tickets SET validated_at = $2 WHERE id = $1`, ticketID, admittedAt)
	require.NoError(t, err)
}

func TestAnAdmittedHolderOnNoPointsIsAParticipant(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "bo@example.com", "100", at(2))

	standings := f.ranking(t)

	require.Equal(t, []string{"bo@example.com", "ada@example.com"}, emailsOf(standings))
	assert.True(t, standings[1].Points.IsZero(), "an admission moves no points")
	assert.Equal(t, 2, standings[1].Rank)
}

func TestZeroPointParticipantsRankByEarliestAdmission(t *testing.T) {
	// FR-009: a participant who never scored reached their zero when the gate
	// admitted them. Seeded out of order, so insertion order cannot pass this.
	f := newFixture(t, &noRanking{})
	f.seedAdmitted(t, "third@example.com", ptrTime(at(3)))
	f.seedAdmitted(t, "first@example.com", ptrTime(at(1)))
	f.seedAdmitted(t, "second@example.com", ptrTime(at(2)))

	standings := f.ranking(t)

	// ada's admission has no recorded moment, so she ranks after every dated one.
	assert.Equal(t, []string{
		"first@example.com", "second@example.com", "third@example.com", "ada@example.com",
	}, emailsOf(standings))
}

func TestAnAdmissionOutsideTheWindowStillCounts(t *testing.T) {
	// Clarified 2026-09-17: the window decides which POINTS count, never who is
	// on the board.
	f := newFixture(t, &noRanking{})
	f.seedAdmitted(t, "early@example.com", ptrTime(at(1)))
	f.creditAt(t, "bo@example.com", "10", at(6))
	f.setWindow(t, ptrTime(at(5)), ptrTime(at(7)))

	standings := f.ranking(t)

	assert.Equal(t, []string{"bo@example.com", "early@example.com", "ada@example.com"},
		emailsOf(standings))
}

func TestAHolderTheGateHasNotAdmittedIsNotAParticipant(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t)

	standings, _, err := f.svc.Leaderboard(context.Background(), f.eventID, 50)

	require.NoError(t, err)
	assert.Empty(t, standings, "an issued ticket is recognised, but it is not on the board")
}

func TestAnAdmittedTicketWithNoAddressIsNotListed(t *testing.T) {
	// FR-008 names an EMAIL holding a ticket. A holder with no address still
	// earns under a placeholder key, and joins the ranking the way they always
	// did — by scoring.
	f := newFixture(t, &noRanking{})
	f.seedAdmitted(t, "", ptrTime(at(1)))

	standings := f.ranking(t)

	assert.Equal(t, []string{"ada@example.com"}, emailsOf(standings))
}

func TestAZeroTotalFromMovementsTiesWithAdmissionsByTime(t *testing.T) {
	// A credit and its reversal leave a zero reached at the reversal. It is the
	// same total an admission stands on, so the instants decide between them.
	f := newFixture(t, &noRanking{})
	f.seedAdmitted(t, "before@example.com", ptrTime(at(2)))
	f.creditAt(t, "cy@example.com", "50", at(3))
	f.creditAt(t, "cy@example.com", "-50", at(3))
	f.seedAdmitted(t, "after@example.com", ptrTime(at(4)))

	standings := f.ranking(t)

	assert.Equal(t, []string{
		"before@example.com", "cy@example.com", "after@example.com", "ada@example.com",
	}, emailsOf(standings))
}

// --- Ranking doubles --------------------------------------------------------

// replayRanking serves back whatever it was materialised with, which is what a
// warm cache does. It is how the fast path and the fallback are held to each
// other.
type replayRanking struct{ entries []points.RankedEmail }

func (r *replayRanking) Apply(context.Context, uuid.UUID, *time.Time, *time.Time, string, decimal.Decimal, interface{ UnixMicro() int64 }) error {
	return nil
}
func (r *replayRanking) Drop(context.Context, uuid.UUID, *time.Time, *time.Time) error {
	return nil
}
func (r *replayRanking) Admit(context.Context, uuid.UUID, *time.Time, *time.Time, string, time.Time) error {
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

func (d *driftingRanking) Apply(context.Context, uuid.UUID, *time.Time, *time.Time, string, decimal.Decimal, interface{ UnixMicro() int64 }) error {
	return nil
}
func (d *driftingRanking) Drop(context.Context, uuid.UUID, *time.Time, *time.Time) error {
	return nil
}
func (d *driftingRanking) Admit(context.Context, uuid.UUID, *time.Time, *time.Time, string, time.Time) error {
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
