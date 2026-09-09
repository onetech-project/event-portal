package points_test

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// The per-booth, per-ticket award limit (FR-071, SC-010).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THESE RUN AGAINST A REAL DATABASE AND WHY THEY RUN CONCURRENTLY.
//
// The limit is not a rule the service applies; it is a rule ONE SQL STATEMENT
// applies, and its whole value is that it holds when two operators scan the
// same wristband at the same instant. A sequential test would pass against a
// read-then-write implementation that loses every race — which is precisely the
// farming hole the limit exists to close, so a sequential test would certify
// the bug.
//
// WHICH TEST CATCHES WHICH DEFECT — measured, not assumed. Both mutations below
// were actually applied and the results recorded.
//
//	Mutation A: express "unlimited" as 0 instead of NULL.
//	  → AnUnlimitedBoothCreditsEveryConcurrentAward FAILS (1 admitted, not 10).
//	  This is not hypothetical: the generated parameter WAS a non-nullable
//	  int32, making NULL unrepresentable, and 0 inverts the guard silently.
//
//	Mutation B: read the count first and compare in Go — the classic lost update.
//	  → AFiniteLimitAdmitsExactlyThatMany FAILS (10 admitted against a limit of 3).
//	  → TenConcurrentAwardsAgainstALimitOfOne **PASSES**, three runs out of three.
//
// That last line is the one worth reading twice. The limit-of-1 case is the
// behaviour SC-010 names, and it is asserted here for that reason — but it is a
// POOR RACE DETECTOR, because with a limit of one the very first commit makes
// every subsequent read observe the limit already spent, so a broken
// implementation looks correct. A limit ABOVE one is what leaves the window
// open long enough for the race to show. Do not delete the limit-of-3 test as
// redundant coverage of the limit-of-1 test; it is the only one of the two that
// fails when the guard stops being atomic.
// ─────────────────────────────────────────────────────────────────────────────

// boothWithLimit seeds a booth on the fixture's event. A nil limit is
// unlimited — the case the column and the guard both express as NULL.
func (f fixture) boothWithLimit(t *testing.T, limit *int32) uuid.UUID {
	t.Helper()
	// LIFETIME, because these are the pre-period cases and their behaviour must
	// be unchanged. The MODE has to be set explicitly now: `booths` refuses a
	// number without FIXED, and refuses a number with any other mode — an admin
	// who saw a value saved and silently ignored would believe it applied.
	return f.boothWith(t, limit, points.PeriodLifetime)
}

// boothOnAnotherEvent seeds an event this fixture's actor has no business with,
// and a booth on it.
func (f fixture) boothOnAnotherEvent(t *testing.T) uuid.UUID {
	t.Helper()
	other := testsupport.SeedEvent(t, f.pool, "other-"+uuid.NewString()[:8], "PUBLISHED")
	_, err := f.pool.Exec(context.Background(),
		`INSERT INTO event_point_settings (event_id) VALUES ($1)`, other.ID)
	require.NoError(t, err)

	var id uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Elsewhere', $2) RETURNING id`,
		other.ID, "booth-"+uuid.NewString()[:8]).Scan(&id))
	return id
}

// ticketID is the ticket the fixture seeded, read back for the claim.
func (f fixture) ticketID(t *testing.T) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT id FROM tickets WHERE ticket_code = $1`, f.code).Scan(&id))
	return id
}

// claimTimes fires n claims at once and reports how many were admitted.
//
// All n goroutines are released from one barrier rather than started in a loop:
// started in a loop, the first would usually finish before the last began, and
// the test would be sequential while looking concurrent.
func claimTimes(t *testing.T, repo *points.Repository, boothID, ticketID uuid.UUID, limit *int32, n int) (admitted int, refused int) {
	t.Helper()
	// LIFETIME unless a caller says otherwise: these are the pre-period cases,
	// and their behaviour must be identical to what it was.
	return claimTimesIn(t, repo, boothID, ticketID, points.PeriodLifetime, time.Now(), limit, n)
}

// claimTimesIn fires n claims at once within ONE period.
func claimTimesIn(t *testing.T, repo *points.Repository, boothID, ticketID uuid.UUID, period string, at time.Time, limit *int32, n int) (admitted int, refused int) {
	t.Helper()

	periodStart, err := points.PeriodStart(period, at)
	require.NoError(t, err)

	var start sync.WaitGroup
	var done sync.WaitGroup
	start.Add(1)

	results := make([]error, n)
	for i := 0; i < n; i++ {
		done.Add(1)
		go func(slot int) {
			defer done.Done()
			start.Wait()
			_, err := repo.ClaimBoothAward(context.Background(), boothID, ticketID, periodStart, limit)
			results[slot] = err
		}(i)
	}

	start.Done()
	done.Wait()

	for _, err := range results {
		switch {
		case err == nil:
			admitted++
		case errors.Is(err, points.ErrAwardLimitReached):
			refused++
		default:
			require.NoError(t, err, "a claim failed for a reason other than the limit")
		}
	}
	return admitted, refused
}

func (f fixture) awardedCount(t *testing.T, boothID, ticketID uuid.UUID) int32 {
	t.Helper()
	// Summed across every period, so the pre-period assertions keep meaning what
	// they meant: "how many claims landed", not "how many landed today".
	var n int32
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT COALESCE(SUM(awarded_count), 0)::int FROM booth_ticket_awards
		  WHERE booth_id = $1 AND ticket_id = $2`,
		boothID, ticketID).Scan(&n))
	return n
}

// lifetimeStart is the sentinel period a non-resetting limit counts under.
func lifetimeStart(t *testing.T) time.Time {
	t.Helper()
	at, err := points.PeriodStart(points.PeriodLifetime, time.Now())
	require.NoError(t, err)
	return at
}

func TestTenConcurrentAwardsAgainstALimitOfOneCreditExactlyOne(t *testing.T) {
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	booth := f.boothWithLimit(t, &limit)
	ticket := f.ticketID(t)

	admitted, refused := claimTimes(t, f.repo, booth, ticket, &limit, 10)

	// SC-010's literal claim. Note the header: this assertion is correct and
	// necessary, and it is NOT what catches a lost update — see mutation B.
	assert.Equal(t, 1, admitted, "exactly one claim may be admitted")
	assert.Equal(t, 9, refused)
	// And the stored tally agrees with the verdicts. A count above the limit
	// would mean the guard admitted the writes and only the return values lied.
	assert.Equal(t, int32(1), f.awardedCount(t, booth, ticket))
}

func TestAnUnlimitedBoothCreditsEveryConcurrentAward(t *testing.T) {
	// The other half of SC-010, and the half that catches the subtler defect.
	//
	// "Unlimited" is SQL NULL. Before this was caught, the generated parameter
	// was a NON-nullable int32, so unlimited was unrepresentable in Go and the
	// nearest stand-in — 0 — INVERTED the rule: `0 IS NULL OR count < 0` is
	// false, so an unlimited booth would have refused every award after the
	// first. Passing nil is what makes the guard permissive, and this asserts it.
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, nil)
	ticket := f.ticketID(t)

	admitted, refused := claimTimes(t, f.repo, booth, ticket, nil, 10)

	assert.Equal(t, 10, admitted, "an unlimited booth refuses nothing")
	assert.Equal(t, 0, refused)
	assert.Equal(t, int32(10), f.awardedCount(t, booth, ticket))
}

func TestAFiniteLimitAdmitsExactlyThatMany(t *testing.T) {
	// N=1 and unlimited are the two ends. A limit of 3 is the middle, and it
	// earns its place twice over: it fails if the guard is `awarded_count < 1`
	// hardcoded or off by one, AND it is THE test that fails when the claim
	// stops being atomic (mutation B in the header). Measured: a read-then-write
	// implementation admits all 10 here while still passing the limit-of-1 test.
	f := newFixture(t, &noRanking{})
	limit := int32(3)
	booth := f.boothWithLimit(t, &limit)
	ticket := f.ticketID(t)

	admitted, refused := claimTimes(t, f.repo, booth, ticket, &limit, 10)

	assert.Equal(t, 3, admitted)
	assert.Equal(t, 7, refused)
	assert.Equal(t, int32(3), f.awardedCount(t, booth, ticket))
}

func TestTheLimitIsPerBoothNotPerTicket(t *testing.T) {
	// FR-071 and A-06: a visitor who has spent one booth's allowance is still
	// entitled to every OTHER booth. A counter on the ticket would refuse them
	// everywhere, which is why the primary key is (booth_id, ticket_id).
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	first := f.boothWithLimit(t, &limit)
	second := f.boothWithLimit(t, &limit)
	ticket := f.ticketID(t)

	lifetime := lifetimeStart(t)
	_, err := f.repo.ClaimBoothAward(context.Background(), first, ticket, lifetime, &limit)
	require.NoError(t, err)
	_, err = f.repo.ClaimBoothAward(context.Background(), first, ticket, lifetime, &limit)
	require.ErrorIs(t, err, points.ErrAwardLimitReached)

	// The second booth knows nothing about the first.
	count, err := f.repo.ClaimBoothAward(context.Background(), second, ticket, lifetime, &limit)
	require.NoError(t, err)
	assert.Equal(t, int32(1), count)
}

func TestGamesPlayedSumsEveryBooth(t *testing.T) {
	// FR-097. Derived from the same rows the limit reads, so the number shown to
	// an operator and the allowance enforced against them cannot drift apart.
	f := newFixture(t, &noRanking{})
	limit := int32(2)
	first := f.boothWithLimit(t, &limit)
	second := f.boothWithLimit(t, &limit)
	ticket := f.ticketID(t)

	for _, booth := range []uuid.UUID{first, first, second} {
		_, err := f.repo.ClaimBoothAward(context.Background(), booth, ticket, lifetimeStart(t), &limit)
		require.NoError(t, err)
	}

	played, err := f.repo.GamesPlayed(context.Background(), ticket)
	require.NoError(t, err)
	assert.Equal(t, int64(3), played)
}

func TestABoothInheritsTheEventAwardWhenItOverridesNothing(t *testing.T) {
	// FR-070. `award_override` NULL means INHERIT, while `award_limit` NULL
	// means UNLIMITED — two nullable columns on one row whose NULLs mean
	// opposite things, which is the mistake this pins.
	f := newFixture(t, &noRanking{})
	// A booth that overrides NOTHING — no award, no limit mode, no period. The
	// default mode is INHERIT, which is what a new booth should be.
	var booth uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Ring Toss', $2) RETURNING id`,
		f.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	config, err := f.repo.BoothConfig(context.Background(), booth)
	require.NoError(t, err)

	// Resolved against the event default of 10, never returned as nothing.
	assert.True(t, config.Points.Equal(decimalTen()), "got %s", config.Points)
	// The limit inherits too, now that the event value is a global rather than
	// a copied default (FR-070). It is the event's 1, not nil — nil is
	// UNLIMITED, and this booth said no such thing.
	require.NotNil(t, config.Limit)
	assert.Equal(t, int32(1), *config.Limit)
	assert.Equal(t, points.PeriodLifetime, config.Period)
	assert.True(t, config.IsActive)
	assert.Equal(t, f.eventID, config.EventID)
}

func decimalTen() decimal.Decimal { return decimal.RequireFromString("10") }

// --- The award as a whole interaction (FR-097 to FR-100) --------------------

func (f fixture) award(t *testing.T, boothID uuid.UUID) (points.AwardResult, error) {
	t.Helper()
	return f.svc.AwardPoints(context.Background(), points.AwardRequest{
		EventID: f.eventID, BoothID: boothID, Operator: f.cashier,
		TicketID: f.ticketID(t),
	})
}

func (f fixture) deactivate(t *testing.T, boothID uuid.UUID) {
	t.Helper()
	_, err := f.pool.Exec(context.Background(),
		`UPDATE booths SET is_active = FALSE WHERE id = $1`, boothID)
	require.NoError(t, err)
}

func TestAnAwardCreditsTheBoothsValueAndNamesBothAuthorAndBooth(t *testing.T) {
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	booth := f.boothWithLimit(t, &limit)

	result, err := f.award(t, booth)
	require.NoError(t, err)

	// The event default, since this booth overrides nothing (FR-070).
	assert.True(t, result.PointsAwarded.Equal(decimalTen()))
	assert.True(t, f.balance(t).Equal(decimalTen()))

	var source string
	var boothID, createdBy uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT source, booth_id, created_by FROM visitor_point_ledger WHERE event_id = $1`,
		f.eventID).Scan(&source, &boothID, &createdBy))

	assert.Equal(t, points.SourceBoothAward, source)
	// Attributed to the operator AND the booth. Either alone leaves an entry
	// nobody can account for: the person explains who, the booth explains where.
	assert.Equal(t, booth, boothID)
	assert.Equal(t, f.cashier, createdBy)
}

func TestABoothAwardRecordsNoPerAmountRule(t *testing.T) {
	// FR-104 requires the rule IN FORCE to be recorded for a computed figure.
	// A booth award computes nothing — it is a fixed value — so recording a step
	// amount would claim an arithmetic that never happened.
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, nil)
	_, err := f.award(t, booth)
	require.NoError(t, err)

	var step, per *decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT applied_step_amount, applied_points_per_step FROM visitor_point_ledger
		 WHERE event_id = $1`, f.eventID).Scan(&step, &per))
	assert.Nil(t, step)
	assert.Nil(t, per)
}

func TestAtTheLimitTheAwardIsRefusedAndNothingIsWritten(t *testing.T) {
	// FR-100's second half, and the half a passing 409 does not prove on its own:
	// "with no ledger entry written". A refusal that still moved the balance
	// would look correct to the operator and be wrong in the record.
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	booth := f.boothWithLimit(t, &limit)

	_, err := f.award(t, booth)
	require.NoError(t, err)
	before := f.balance(t)

	_, err = f.award(t, booth)
	require.Error(t, err)

	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, http.StatusConflict, appErr.HTTPStatus,
		"the ticket is valid and the operator is entitled; only the allowance is spent")
	assert.Equal(t, apperr.CodeAwardLimitReached, appErr.Code)
	// The message NAMES the limit, so the operator can explain it to the person
	// in front of them rather than reporting an unexplained failure.
	assert.Contains(t, appErr.Message, "Ring Toss")

	assert.Equal(t, 1, f.count(t, "visitor_point_ledger"), "no second entry")
	assert.True(t, f.balance(t).Equal(before), "the balance did not move")
}

func TestTheTicketStillResolvesValidAtTheLimit(t *testing.T) {
	// FR-100's first half. The operator needs to know the visitor is legitimate;
	// only the award is refused. Reporting "invalid" would send them away.
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	booth := f.boothWithLimit(t, &limit)
	_, err := f.award(t, booth)
	require.NoError(t, err)

	view, err := f.svc.ResolveForAward(context.Background(), f.eventID, booth, f.code)

	require.NoError(t, err, "a spent allowance must not make the ticket unresolvable")
	assert.Equal(t, f.code, view.Visitor.TicketCode)
	assert.Equal(t, int32(1), view.AlreadyAwarded)
	require.NotNil(t, view.Booth.Limit)
	assert.Equal(t, int32(1), *view.Booth.Limit)
}

func TestADeactivatedBoothAwardsNothing(t *testing.T) {
	// Distinct from the limit, and told differently: "this booth is closed" and
	// "your allowance is spent" are different things for an operator to hear.
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, nil)
	f.deactivate(t, booth)

	_, err := f.award(t, booth)

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.NotEqual(t, apperr.CodeAwardLimitReached, appErr.Code)
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))
}

func TestABoothFromAnotherEventIsRefusedWithoutSayingSo(t *testing.T) {
	// FR-029: the refusal must not become an existence oracle. A booth that
	// belongs elsewhere gets the same answer as one that does not exist.
	f := newFixture(t, &noRanking{})
	// A second event in the SAME fixture, not a second fixture: `newFixture`
	// takes a truncating pool, so calling it twice in one test wipes the first
	// one's ticket out from under it.
	foreign := f.boothOnAnotherEvent(t)

	_, err := f.award(t, foreign)

	require.Error(t, err)
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))
}

func TestAwardingSurvivesAnUnreachableCache(t *testing.T) {
	// Principle XI: the ledger is the record and the ranking is an accelerator.
	// An outage may not stop a booth awarding points.
	f := newFixture(t, brokenRanking{})
	booth := f.boothWithLimit(t, nil)

	result, err := f.award(t, booth)

	require.NoError(t, err)
	assert.True(t, result.PointsAwarded.Equal(decimalTen()))
	assert.Equal(t, 1, f.count(t, "visitor_point_ledger"))
}

// --- The reset period (FR-071) ---------------------------------------------

// boothWith seeds a booth with an explicit limit and period. `nil` limit is
// UNLIMITED; the mode is set to match so the table's CHECK is satisfied.
func (f fixture) boothWith(t *testing.T, limit *int32, period string) uuid.UUID {
	t.Helper()
	mode := points.LimitUnlimited
	if limit != nil {
		mode = points.LimitFixed
	}

	var id uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code, award_limit_mode, award_limit, award_period)
		VALUES ($1, 'Ring Toss', $2, $3, $4, $5) RETURNING id`,
		f.eventID, "booth-"+uuid.NewString()[:8], mode, limit, period).Scan(&id))
	return id
}

func TestAPeriodicLimitResetsOnItsBoundary(t *testing.T) {
	// The requirement in one test: "5 games per day" means the next day the
	// visitor can be scanned again.
	f := newFixture(t, &noRanking{})
	limit := int32(2)
	booth := f.boothWith(t, &limit, points.PeriodDay)
	ticket := f.ticketID(t)

	today := wibNoon(2026, 9, 2)
	tomorrow := wibNoon(2026, 9, 3)

	admitted, refused := claimTimesIn(t, f.repo, booth, ticket, points.PeriodDay, today, &limit, 5)
	assert.Equal(t, 2, admitted, "today's allowance is two")
	assert.Equal(t, 3, refused)

	// The next day is a different row, so the allowance is whole again.
	admitted, refused = claimTimesIn(t, f.repo, booth, ticket, points.PeriodDay, tomorrow, &limit, 5)
	assert.Equal(t, 2, admitted, "tomorrow's allowance must be untouched by today's")
	assert.Equal(t, 3, refused)

	// Two rows, one per day — the history is kept rather than overwritten.
	assert.Equal(t, int32(4), f.awardedCount(t, booth, ticket))
	assert.Equal(t, 2, f.periodRows(t, booth, ticket))
}

func TestALifetimeLimitNeverResets(t *testing.T) {
	// The behaviour that existed before this feature, asserted so the feature
	// cannot quietly change it. Same booth, same ticket, a year apart.
	f := newFixture(t, &noRanking{})
	limit := int32(2)
	booth := f.boothWith(t, &limit, points.PeriodLifetime)
	ticket := f.ticketID(t)

	admitted, _ := claimTimesIn(t, f.repo, booth, ticket, points.PeriodLifetime, wibNoon(2026, 9, 2), &limit, 5)
	assert.Equal(t, 2, admitted)

	admitted, refused := claimTimesIn(t, f.repo, booth, ticket, points.PeriodLifetime, wibNoon(2027, 9, 2), &limit, 5)
	assert.Equal(t, 0, admitted, "a lifetime limit is spent for good")
	assert.Equal(t, 5, refused)

	assert.Equal(t, 1, f.periodRows(t, booth, ticket), "LIFETIME is ONE row, whatever the date")
}

func TestConcurrencyHoldsWithinAPeriod(t *testing.T) {
	// SC-010 restated for a periodic limit: ten operators scanning one
	// wristband at once, against "1 per day", must credit exactly one.
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	booth := f.boothWith(t, &limit, points.PeriodDay)
	ticket := f.ticketID(t)

	admitted, refused := claimTimesIn(t, f.repo, booth, ticket, points.PeriodDay, wibNoon(2026, 9, 2), &limit, 10)

	assert.Equal(t, 1, admitted)
	assert.Equal(t, 9, refused)
}

func TestTheDayBoundaryIsJakartaNotTheServerClock(t *testing.T) {
	// The claim two instants apart that a UTC boundary would put in ONE day and
	// a Jakarta boundary puts in TWO.
	//
	// 2026-09-02 16:00Z is 23:00 WIB the same day; 18:00Z is 01:00 WIB the NEXT
	// day. Under UTC both are 2026-09-02 and the second is refused.
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	booth := f.boothWith(t, &limit, points.PeriodDay)
	ticket := f.ticketID(t)

	beforeMidnight := time.Date(2026, time.September, 2, 16, 0, 0, 0, time.UTC)
	afterMidnight := time.Date(2026, time.September, 2, 18, 0, 0, 0, time.UTC)

	admitted, _ := claimTimesIn(t, f.repo, booth, ticket, points.PeriodDay, beforeMidnight, &limit, 1)
	require.Equal(t, 1, admitted)

	admitted, refused := claimTimesIn(t, f.repo, booth, ticket, points.PeriodDay, afterMidnight, &limit, 1)
	assert.Equal(t, 1, admitted, "01:00 WIB is a new day; a UTC boundary would refuse this")
	assert.Equal(t, 0, refused)
}

func TestABoothInheritsTheEventsLimitAndPeriod(t *testing.T) {
	// FR-070: the event setting is a GLOBAL read at award time, so changing it
	// moves a booth that overrides nothing. Under the previous copy-at-creation
	// behaviour this booth would have kept whatever the default was when it was
	// made, and this test would fail.
	f := newFixture(t, &noRanking{})

	var booth uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Inheritor', $2) RETURNING id`,
		f.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	// Seeded: limit 1, LIFETIME.
	config, err := f.repo.BoothConfig(context.Background(), booth)
	require.NoError(t, err)
	require.NotNil(t, config.Limit)
	assert.Equal(t, int32(1), *config.Limit)
	assert.Equal(t, points.PeriodLifetime, config.Period)

	// An event-level change reaches it.
	_, err = f.pool.Exec(context.Background(),
		`UPDATE event_point_settings SET default_award_limit = 5, default_award_period = 'DAY' WHERE event_id = $1`,
		f.eventID)
	require.NoError(t, err)

	config, err = f.repo.BoothConfig(context.Background(), booth)
	require.NoError(t, err)
	require.NotNil(t, config.Limit)
	assert.Equal(t, int32(5), *config.Limit)
	assert.Equal(t, points.PeriodDay, config.Period)
}

func TestAnUnlimitedBoothIgnoresTheEventsLimit(t *testing.T) {
	// UNLIMITED and INHERIT are different answers, which is the whole reason
	// the mode is a named state rather than a NULL. The event says 1; this
	// booth says unlimited and must win.
	f := newFixture(t, &noRanking{})
	booth := f.boothWith(t, nil, points.PeriodDay)

	config, err := f.repo.BoothConfig(context.Background(), booth)

	require.NoError(t, err)
	assert.Nil(t, config.Limit, "an UNLIMITED booth must not inherit the event's number")
}

// periodRows counts how many period buckets exist for one (booth, ticket).
func (f fixture) periodRows(t *testing.T, boothID, ticketID uuid.UUID) int {
	t.Helper()
	var n int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM booth_ticket_awards WHERE booth_id = $1 AND ticket_id = $2`,
		boothID, ticketID).Scan(&n))
	return n
}

// wibNoon is midday Jakarta on a given date — far from any boundary, so a test
// using it is asserting about the DAY and not about the edge.
func wibNoon(year, month, day int) time.Time {
	return time.Date(year, time.Month(month), day, 12, 0, 0, 0, time.FixedZone("WIB", 7*60*60))
}
