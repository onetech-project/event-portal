package points_test

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

// The guarantees Principle XI puts on this domain are database guarantees, so
// they are tested against a database. A mock would prove only that the mock was
// called.

type fixture struct {
	pool     *testsupport.Pool
	svc      *points.Service
	repo     *points.Repository
	eventID  uuid.UUID
	tenantID uuid.UUID
	cashier  uuid.UUID
	code     string
	email    string
}

// stubTickets stands in for the ticket domain, which points reaches through an
// interface. The holder is seeded for real; only the hop is stubbed.
type stubTickets struct{ holder points.TicketHolder }

func (s stubTickets) HolderOf(context.Context, string) (points.TicketHolder, error) {
	return s.holder, nil
}

// Both lookups answer with the same seeded holder. The stub is the HOP, not the
// data — the ticket, attendee and order are seeded for real, so a query that
// would fail against a real schema still fails here.
func (s stubTickets) HolderByID(context.Context, uuid.UUID) (points.TicketHolder, error) {
	return s.holder, nil
}

// HoldsTicketAt answers for the seeded holder's address and nobody else, which
// is what lets FR-114's refusal be exercised: an unknown address must be turned
// away rather than given a balance it never earned.
func (s stubTickets) HoldsTicketAt(_ context.Context, _ uuid.UUID, email string) (bool, error) {
	return email == points.CanonicalEmail(s.holder.Email), nil
}

// noRanking is the disabled cache. Awarding MUST work without it (Principle XI).
type noRanking struct{ calls int }

func (n *noRanking) Apply(context.Context, uuid.UUID, string, decimal.Decimal, interface{ UnixMicro() int64 }) error {
	n.calls++
	return nil
}

// The read half. Materialised is always FALSE, so every leaderboard read takes
// the LEDGER FALLBACK — which is the authoritative path, and the one worth
// exercising by default. A suite that read from a warm cache would be testing
// the copy.
func (n *noRanking) Materialised(context.Context, uuid.UUID, *time.Time, *time.Time) (bool, error) {
	return false, nil
}
func (n *noRanking) Materialise(context.Context, uuid.UUID, *time.Time, *time.Time, []points.RankedEmail) error {
	return nil
}

// Page and Count exist so the disabled cache satisfies the port. They report
// NOTHING rather than an error, which is the honest shape for a cache that is
// switched off: the caller falls through to the ledger, which is the
// authoritative answer and not a degraded one (FR-136).
func (n *noRanking) Page(context.Context, uuid.UUID, *time.Time, *time.Time, int, int) ([]points.RankedEmail, error) {
	return nil, nil
}
func (n *noRanking) Count(context.Context, uuid.UUID, *time.Time, *time.Time) (int64, error) {
	return 0, nil
}
func (n *noRanking) Top(context.Context, uuid.UUID, *time.Time, *time.Time, int) ([]points.RankedEmail, error) {
	return nil, nil
}
func (n *noRanking) Rank(context.Context, uuid.UUID, *time.Time, *time.Time, string) (points.RankedEmail, bool, error) {
	return points.RankedEmail{}, false, nil
}

func newFixture(t *testing.T, ranking points.Ranking) fixture {
	t.Helper()
	pool := testsupport.RequirePool(t)

	event := testsupport.SeedEvent(t, pool, "points-"+uuid.NewString()[:8], "PUBLISHED")
	ticketType := testsupport.SeedTicketType(t, pool, event.ID, "GA", "100000", 10)
	order := testsupport.SeedOrder(t, pool, "ORD-"+uuid.NewString()[:8], "PAID")
	email := "ada@example.com"
	attendee := testsupport.SeedAttendee(t, pool, order.ID, ticketType.ID, "Ada", email)
	code := "TIX-" + uuid.NewString()[:8]
	// USED, not ACTIVE. Spec 027 makes admission the precondition for earning
	// anything, so the fixture seeds a visitor who is already inside — which is
	// what every test below is about. The refusal has its own fixture in
	// admission_test.go, seeded ACTIVE.
	ticketID := testsupport.SeedTicket(t, pool, code, order.ID, attendee, "USED")

	cashier := testsupport.SeedAdmin(t, pool, "cashier-"+uuid.NewString()[:8]+"@example.com", "x")

	var tenantID uuid.UUID
	require.NoError(t, pool.QueryRow(context.Background(), `
		INSERT INTO tenants (event_id, name, code) VALUES ($1, 'Kopi', 'kopi') RETURNING id`,
		event.ID).Scan(&tenantID))

	_, err := pool.Exec(context.Background(),
		`INSERT INTO event_point_settings (event_id) VALUES ($1)`, event.ID)
	require.NoError(t, err)

	repo := points.NewRepository(pool)
	holder := points.TicketHolder{
		TicketID: ticketID, TicketCode: code, EventID: event.ID, Email: email, Name: "Ada",
		Admitted: true,
	}
	svc := points.NewService(pool, repo, stubTickets{holder: holder}, ranking,
		testsupport.DiscardLogger())

	return fixture{
		pool: pool, svc: svc, repo: repo, eventID: event.ID,
		tenantID: tenantID, cashier: cashier, code: code, email: email,
	}
}

// newFixtureWith builds a second service over the SAME seeded data with a
// different ranking.
//
// It exists so the cached path and the ledger fallback can be compared against
// one another over identical rows — which is the only way to assert they agree,
// and the property that makes flushing the cache safe (FR-136).
func newFixtureWith(t *testing.T, ranking points.Ranking, f fixture) *points.Service {
	t.Helper()
	holder := points.TicketHolder{
		TicketID: f.ticketID(t), TicketCode: f.code, EventID: f.eventID,
		Email: f.email, Name: "Ada", Admitted: true,
	}
	return points.NewService(f.pool, f.repo, stubTickets{holder: holder}, ranking,
		testsupport.DiscardLogger())
}

func (f fixture) sale(t *testing.T, amount string, proofs ...uuid.UUID) (points.SaleResult, error) {
	t.Helper()
	return f.svc.RecordSale(context.Background(), points.SaleRequest{
		EventID: f.eventID, TenantID: f.tenantID, Cashier: f.cashier,
		TicketCode: f.code, Amount: decimal.RequireFromString(amount),
		ProofUploads: proofs,
	})
}

func (f fixture) balance(t *testing.T) decimal.Decimal {
	t.Helper()
	var b decimal.Decimal
	err := f.pool.QueryRow(context.Background(),
		`SELECT balance FROM visitor_point_balances WHERE event_id = $1 AND email = $2`,
		f.eventID, f.email).Scan(&b)
	if err != nil {
		return decimal.Zero
	}
	return b
}

func (f fixture) count(t *testing.T, table string) int {
	t.Helper()
	var n int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		fmt.Sprintf(`SELECT count(*) FROM %s WHERE event_id = $1`, table), f.eventID).Scan(&n))
	return n
}

func TestASaleMovesTheBalanceAndLeavesAnExplainingEntry(t *testing.T) {
	f := newFixture(t, &noRanking{})

	result, err := f.sale(t, "25000")

	require.NoError(t, err)
	// Rp 25.000 at the shipped 10.000/10 rule: two whole steps.
	assert.True(t, result.PointsAwarded.Equal(decimal.RequireFromString("20")))
	assert.True(t, f.balance(t).Equal(decimal.RequireFromString("20")))
	assert.Equal(t, 1, f.count(t, "visitor_point_ledger"))
	assert.Equal(t, 1, f.count(t, "tenant_transactions"))
}

func TestTheLedgerRecordsTheRuleThatProducedTheFigure(t *testing.T) {
	// FR-104: without this, the arithmetic becomes unverifiable the moment an
	// admin edits the configuration — nothing would say which rule the old
	// entries were computed under.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	var step, per decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT applied_step_amount, applied_points_per_step FROM visitor_point_ledger
		 WHERE event_id = $1`, f.eventID).Scan(&step, &per))

	assert.True(t, step.Equal(decimal.RequireFromString("10000")))
	assert.True(t, per.Equal(decimal.RequireFromString("10")))
}

func TestTheTransactionAmountIsStoredOnTheTransaction(t *testing.T) {
	// FR-090 as revised 2026-09-02. The amount IS persisted now, so the old
	// version of this test — which asserted it appeared in no table at all —
	// no longer describes the system and was replaced rather than deleted.
	f := newFixture(t, &noRanking{})

	const paid = "123456"
	_, err := f.sale(t, paid)
	require.NoError(t, err)

	var stored string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT amount::text FROM tenant_transactions WHERE event_id = $1`,
		f.eventID).Scan(&stored))
	assert.Equal(t, "123456.00", stored)
}

func TestTheTransactionAmountReachesNoTableButTheTransaction(t *testing.T) {
	// The half of FR-090 that survived, and the one still worth guarding: the
	// ledger is a POINTS record and is what the admin's screen reads. Copying
	// the figure there would put merchant revenue in front of the organiser by
	// accident, which is the outcome the original rule existed to prevent.
	//
	// Asserted on the VALUE, not on column names. An earlier version rejected
	// any column whose name contained "amount" and failed on
	// `applied_step_amount` — which is the RULE in force, required by FR-104,
	// and is configuration rather than takings.
	f := newFixture(t, &noRanking{})

	// Distinctive, and impossible to confuse with the 120 points it earns.
	const paid = "123456"
	_, err := f.sale(t, paid)
	require.NoError(t, err)

	var dump string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT COALESCE(string_agg(t::text, ' '), '') FROM visitor_point_ledger t WHERE t.event_id = $1`,
		f.eventID).Scan(&dump))

	assert.NotContains(t, dump, paid,
		"the amount paid was copied onto the ledger, which is what the admin reads: %s", dump)
}

func TestASaleBelowTheMinimumIsRefusedAndWritesNothing(t *testing.T) {
	// FR-080: refused by the API independently of any disabled browser control.
	f := newFixture(t, &noRanking{})

	_, err := f.sale(t, "9999")

	require.Error(t, err)
	assert.Zero(t, f.count(t, "tenant_transactions"))
	assert.Zero(t, f.count(t, "visitor_point_ledger"))
	assert.True(t, f.balance(t).IsZero())
}

func TestAFailedProofClaimRollsTheWholeSaleBack(t *testing.T) {
	// All-or-nothing. A sale that credited points but lost its evidence, and a
	// proof attached to a sale that never happened, are both states the audit
	// trail must not be able to reach.
	f := newFixture(t, &noRanking{})

	// An upload id belonging to nobody: the claim matches no row.
	_, err := f.sale(t, "25000", uuid.New())

	require.Error(t, err)
	assert.Zero(t, f.count(t, "tenant_transactions"), "the transaction survived a failed claim")
	assert.Zero(t, f.count(t, "visitor_point_ledger"), "the ledger entry survived a failed claim")
	assert.True(t, f.balance(t).IsZero(), "the balance moved despite the rollback")
}

func TestConcurrentCreditsToOneEmailAllLand(t *testing.T) {
	// FR-107 and Principle XI: "concurrent credits to one visitor MUST all
	// land". This is the test that fails if the balance is ever computed by
	// reading a total into Go and writing it back — the classic lost update.
	f := newFixture(t, &noRanking{})

	const sales = 8
	var wg sync.WaitGroup
	errs := make([]error, sales)
	for i := range sales {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, errs[i] = f.sale(t, "10000")
		}(i)
	}
	wg.Wait()

	for i, err := range errs {
		require.NoError(t, err, "sale %d failed", i)
	}

	// Eight sales of one step each.
	assert.True(t, f.balance(t).Equal(decimal.NewFromInt(sales*10)),
		"expected %d points, got %s", sales*10, f.balance(t))
	assert.Equal(t, sales, f.count(t, "visitor_point_ledger"))
}

func TestTheBalanceAlwaysEqualsTheSumOfTheLedger(t *testing.T) {
	// The invariant that makes the balance a convenience rather than a second
	// authority: it must be reconstructible from the ledger alone (FR-106).
	f := newFixture(t, &noRanking{})
	for _, amount := range []string{"10000", "25000", "31000"} {
		_, err := f.sale(t, amount)
		require.NoError(t, err)
	}

	var summed, stored decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT COALESCE(SUM(delta), 0) FROM visitor_point_ledger WHERE event_id = $1 AND email = $2`,
		f.eventID, f.email).Scan(&summed))
	stored = f.balance(t)

	assert.True(t, summed.Equal(stored), "ledger sums to %s, balance says %s", summed, stored)
}

func TestAwardingSucceedsWhileTheRankingCacheIsBroken(t *testing.T) {
	// Principle XI: "Awarding points MUST NOT depend on the cache." Only the
	// ranking READ may degrade.
	f := newFixture(t, brokenRanking{})

	result, err := f.sale(t, "25000")

	require.NoError(t, err, "a broken cache refused a sale")
	assert.True(t, result.PointsAwarded.Equal(decimal.RequireFromString("20")))
	assert.True(t, f.balance(t).Equal(decimal.RequireFromString("20")))
}

type brokenRanking struct{}

func (brokenRanking) Apply(context.Context, uuid.UUID, string, decimal.Decimal, interface{ UnixMicro() int64 }) error {
	return fmt.Errorf("redis is down")
}

// Every read fails too. FR-137: the cache being unreachable degrades a READ and
// never an award — so a leaderboard read against this must still answer, from
// the ledger.
func (brokenRanking) Materialised(context.Context, uuid.UUID, *time.Time, *time.Time) (bool, error) {
	return false, fmt.Errorf("redis is down")
}
func (brokenRanking) Materialise(context.Context, uuid.UUID, *time.Time, *time.Time, []points.RankedEmail) error {
	return fmt.Errorf("redis is down")
}
func (brokenRanking) Page(context.Context, uuid.UUID, *time.Time, *time.Time, int, int) ([]points.RankedEmail, error) {
	return nil, fmt.Errorf("redis is down")
}
func (brokenRanking) Count(context.Context, uuid.UUID, *time.Time, *time.Time) (int64, error) {
	return 0, fmt.Errorf("redis is down")
}
func (brokenRanking) Top(context.Context, uuid.UUID, *time.Time, *time.Time, int) ([]points.RankedEmail, error) {
	return nil, fmt.Errorf("redis is down")
}
func (brokenRanking) Rank(context.Context, uuid.UUID, *time.Time, *time.Time, string) (points.RankedEmail, bool, error) {
	return points.RankedEmail{}, false, fmt.Errorf("redis is down")
}

func TestTheCacheIsTouchedOnlyAfterTheCommit(t *testing.T) {
	// A cache call between BEGIN and COMMIT holds the balance row lock across a
	// network round trip and serialises every concurrent buyer behind it
	// (Principles IV, VII, XI). The observable proof is that a rolled-back sale
	// touches the cache not at all.
	ranking := &noRanking{}
	f := newFixture(t, ranking)

	_, err := f.sale(t, "25000", uuid.New()) // rolls back on the bad proof id
	require.Error(t, err)
	assert.Zero(t, ranking.calls, "the cache was updated for a sale that rolled back")

	_, err = f.sale(t, "25000")
	require.NoError(t, err)
	assert.Equal(t, 1, ranking.calls)
}
