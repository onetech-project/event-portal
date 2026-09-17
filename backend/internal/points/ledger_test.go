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
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

/*
The ledger IS the record (Constitution Principle XI).

Three properties, and all three are the database's rather than the code's:
entries are never updated or deleted, a correction is a NEW compensating entry,
and the balance always equals the sum of the ledger. Tested against a real
database because a mock would prove the mock was called.
*/

// stubTickets answers HoldsTicketAt from a set, so the adjustment path can be
// exercised without reaching into the ticket domain.
func (f fixture) adjust(t *testing.T, delta, reason string) (points.Entry, error) {
	t.Helper()
	return f.svc.Adjust(context.Background(), points.AdjustRequest{
		EventID: f.eventID,
		Admin:   f.cashier,
		Email:   f.email,
		Delta:   decimal.RequireFromString(delta),
		Reason:  reason,
	})
}

func (f fixture) ledgerSum(t *testing.T) decimal.Decimal {
	t.Helper()
	var sum decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT COALESCE(SUM(delta), 0) FROM visitor_point_ledger
		  WHERE event_id = $1 AND email = $2`, f.eventID, f.email).Scan(&sum))
	return sum
}

func TestTheLedgerRefusesAnUpdate(t *testing.T) {
	// Principle XI, enforced by a TRIGGER rather than by discipline. Code that
	// forgot the rule would still be refused, which is the point of putting it
	// in the database: the guarantee survives a caller nobody reviewed.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	_, err = f.pool.Exec(context.Background(),
		`UPDATE visitor_point_ledger SET delta = 999 WHERE event_id = $1`, f.eventID)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "append-only")
}

func TestTheLedgerRefusesADelete(t *testing.T) {
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	_, err = f.pool.Exec(context.Background(),
		`DELETE FROM visitor_point_ledger WHERE event_id = $1`, f.eventID)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "append-only")
	assert.Equal(t, 1, f.count(t, "visitor_point_ledger"))
}

func TestACorrectionIsANewEntryBesideTheMistake(t *testing.T) {
	// FR-112. The mistake STAYS VISIBLE: an adjustment is a compensating
	// movement, never an edit of the entry that caused the problem. An audit
	// trail that can be tidied is not one.
	f := newFixture(t, &noRanking{})
	sale, err := f.sale(t, "25000")
	require.NoError(t, err)
	require.True(t, sale.PointsAwarded.Equal(decimal.RequireFromString("20")))

	entry, err := f.adjust(t, "-20", "Mis-keyed at the till")
	require.NoError(t, err)

	// TWO entries, not one edited one.
	assert.Equal(t, 2, f.count(t, "visitor_point_ledger"))
	assert.True(t, entry.Delta.Equal(decimal.RequireFromString("-20")))
	assert.Equal(t, points.SourceAdminAdjustment, entry.Source)

	// The original is untouched.
	var original decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT delta FROM visitor_point_ledger WHERE source = $1 AND event_id = $2`,
		points.SourceTenantSale, f.eventID).Scan(&original))
	assert.True(t, original.Equal(decimal.RequireFromString("20")))
}

func TestTheBalanceAlwaysEqualsTheLedgerSum(t *testing.T) {
	// The invariant Principle XI turns on: the balance is DERIVED, so it must be
	// reconstructible from the entries alone. Exercised across all three sources
	// because each writes through the same Credit — and if one ever stopped, this
	// is what would notice.
	f := newFixture(t, &noRanking{})

	_, err := f.sale(t, "25000") // +20
	require.NoError(t, err)
	_, err = f.sale(t, "10000") // +10
	require.NoError(t, err)
	_, err = f.adjust(t, "-5", "Correction")
	require.NoError(t, err)
	_, err = f.adjust(t, "100", "Goodwill")
	require.NoError(t, err)

	assert.True(t, f.balance(t).Equal(f.ledgerSum(t)),
		"balance %s != ledger sum %s", f.balance(t), f.ledgerSum(t))
	assert.True(t, f.balance(t).Equal(decimal.RequireFromString("125")))
}

func TestAnAdjustmentIsUnrestrictedUPWARDAndFlooredDOWNWARD(t *testing.T) {
	/*
		FR-110 as amended 2026-09-11 (FR-223). This test used to assert the
		absence of any limit in BOTH directions, and its name said so.

		HALF OF IT STILL HOLDS: a credit has no cap. The control there is
		accountability — the entry names its author — rather than restriction, so
		a test asserting an upper limit would assert the opposite of the
		requirement. That half is kept deliberately; nothing else makes it.

		THE OTHER HALF INVERTED. A deduction may no longer take a balance below
		zero. A-31 named this outcome years before it happened and prescribed the
		shape: "the fix is to REFUSE the adjustment at write time, not to clamp
		the total." Refusing means the entry is never written, so FR-106's
		invariant — the balance equals the sum of its entries — is untouched. A
		clamp would have broken it, which is why it was never on the table.
	*/
	f := newFixture(t, &noRanking{})

	// UPWARD: still unrestricted.
	big, err := f.adjust(t, "1000000", "Prize pool top-up")
	require.NoError(t, err)
	assert.True(t, big.Delta.Equal(decimal.RequireFromString("1000000")))

	// DOWNWARD: past zero is refused, and nothing is written.
	before := f.balance(t)
	entries := f.count(t, "visitor_point_ledger")
	_, err = f.adjust(t, before.Add(decimal.RequireFromString("1")).Neg().String(),
		"One more than they have")
	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, entries, f.count(t, "visitor_point_ledger"),
		"a refused adjustment still wrote an entry")
	assert.True(t, f.balance(t).Equal(before), "a refused adjustment moved the balance")
}

func TestADeductionOfExactlyTheBalanceIsAllowed(t *testing.T) {
	// THE BOUNDARY, and the correction an organiser makes most often: taking a
	// visitor back to nothing. The rule is "must not EXCEED the current total",
	// so landing ON zero is legitimate and an off-by-one here refuses it.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	balance := f.balance(t)
	require.True(t, balance.IsPositive())

	_, err = f.adjust(t, balance.Neg().String(), "Zeroing the account")
	require.NoError(t, err)
	assert.True(t, f.balance(t).IsZero())
	// And the invariant still holds at the boundary.
	assert.True(t, f.balance(t).Equal(f.ledgerSum(t)))
}

func TestNegativeBalancesAreStillReachableByOtherPaths(t *testing.T) {
	/*
		"A BALANCE NEVER GOES NEGATIVE" IS FALSE, AND THIS TEST EXISTS TO KEEP IT
		FALSE ON PURPOSE.

		FR-110's floor is a rule on the ADJUSTMENT path only. Voiding a sale
		(FR-184) and removing a booth award (FR-186) both append compensating
		negatives without checking the total, and extending the rule to them was
		offered and DECLINED on 2026-09-11: a void refused because of something
		that happened after the sale is a worse failure than a negative balance.

		Without this, the next reader takes the adjustment rule for a system
		invariant and "fixes" the other two to match — a change nobody asked for.
		`repo.Credit` is the shared path all three use; driving it directly is
		what shows the floor lives in `Adjust` rather than in the write itself.
	*/
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	balance := f.balance(t)
	require.True(t, balance.IsPositive())

	// A compensating entry larger than the balance, written the way a void or an
	// award reversal writes one — not through Adjust.
	f.creditAt(t, f.email, balance.Add(decimal.RequireFromString("50")).Neg().String(), time.Now())

	assert.True(t, f.balance(t).IsNegative(),
		"the floor leaked out of Adjust and onto the shared credit path")
	assert.True(t, f.balance(t).Equal(f.ledgerSum(t)))
}

func TestAnAdjustmentNamesItsAuthorAndKeepsItsReason(t *testing.T) {
	// FR-111. An entry that cannot be attributed is not an audit trail, and the
	// reason is what makes a correction reviewable months later.
	f := newFixture(t, &noRanking{})

	entry, err := f.adjust(t, "50", "Goodwill after a queue failure")
	require.NoError(t, err)

	require.NotNil(t, entry.CreatedBy)
	assert.Equal(t, f.cashier, *entry.CreatedBy)
	assert.Equal(t, "Goodwill after a queue failure", entry.Reason)

	var author uuid.UUID
	var reason *string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT created_by, reason FROM visitor_point_ledger WHERE source = $1`,
		points.SourceAdminAdjustment).Scan(&author, &reason))
	assert.Equal(t, f.cashier, author)
	require.NotNil(t, reason)
	assert.Equal(t, "Goodwill after a queue failure", *reason)
}

func TestAnAdjustmentRecordsNoPerAmountRule(t *testing.T) {
	// An adjustment applies no rule — it is a figure an admin chose. Recording
	// a step amount would claim an arithmetic that never happened (FR-104).
	f := newFixture(t, &noRanking{})
	_, err := f.adjust(t, "50", "Goodwill after a mis-scan")
	require.NoError(t, err)

	var step *decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT applied_step_amount FROM visitor_point_ledger WHERE source = $1`,
		points.SourceAdminAdjustment).Scan(&step))
	assert.Nil(t, step)
}

func TestAnAdjustmentIsRefusedForAnAddressWithNoTicket(t *testing.T) {
	// FR-114. A balance exists only for someone who attended, so adjusting an
	// unknown address would invent a balance — and a leaderboard competitor —
	// for a person who was never there.
	f := newFixture(t, &noRanking{})

	_, err := f.svc.Adjust(context.Background(), points.AdjustRequest{
		EventID: f.eventID, Admin: f.cashier,
		Email: "nobody@example.com",
		Delta: decimal.RequireFromString("50"),
		// A real reason, so this exercises FR-114 rather than tripping FR-111's
		// requirement first — the reason is checked before the ticket lookup,
		// which avoids a database round trip for a request that cannot succeed.
		Reason: "Goodwill",
	})

	require.Error(t, err)
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Contains(t, appErr.Message, "no ticket")
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))
}

func TestTheLedgerIsFilteredAndScopedToOneEvent(t *testing.T) {
	// FR-108/FR-109. The event is not a filter a caller supplies — it comes from
	// the session — so there is no argument here that could name another one.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)
	_, err = f.adjust(t, "5", "Goodwill")
	require.NoError(t, err)

	all, total, err := f.svc.Ledger(context.Background(), f.eventID, points.LedgerFilter{})
	require.NoError(t, err)
	assert.Len(t, all, 2)
	assert.Equal(t, int64(2), total)

	// By source.
	sales, _, err := f.svc.Ledger(context.Background(), f.eventID,
		points.LedgerFilter{Source: points.SourceTenantSale})
	require.NoError(t, err)
	require.Len(t, sales, 1)
	assert.Equal(t, points.SourceTenantSale, sales[0].Source)

	// By visitor, and the filtered deltas sum to that visitor's balance.
	mine, _, err := f.svc.Ledger(context.Background(), f.eventID,
		points.LedgerFilter{Email: f.email})
	require.NoError(t, err)
	sum := decimal.Zero
	for _, row := range mine {
		sum = sum.Add(row.Delta)
	}
	assert.True(t, sum.Equal(f.balance(t)))

	// Another event's ledger is empty here, because the scope is the argument.
	other := f.boothOnAnotherEvent(t)
	_ = other
	elsewhere, _, err := f.svc.Ledger(context.Background(), uuid.New(), points.LedgerFilter{})
	require.NoError(t, err)
	assert.Empty(t, elsewhere)
}

func TestTheLedgerCarriesNoAmount(t *testing.T) {
	// FR-090, asserted where a screen would read it. The figure was discarded
	// before the transaction row existed, so a dispute is settled by the proof
	// image rather than by arithmetic against a stored sum (A-28).
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "123456")
	require.NoError(t, err)

	rows, _, err := f.svc.Ledger(context.Background(), f.eventID, points.LedgerFilter{})
	require.NoError(t, err)
	require.Len(t, rows, 1)

	// The rule in force IS recorded — that is what keeps the arithmetic
	// verifiable — but the amount it was applied to is not.
	require.NotNil(t, rows[0].AppliedStepAmount)
	assert.NotContains(t, rows[0].Reason, "123456")
	assert.True(t, rows[0].Delta.Equal(decimal.RequireFromString("120")))
}

// TestOnlyASaleReportsAProof was DELETED on 2026-09-10 with FR-221. It asserted
// `LedgerRow.HasProof`, a field that existed only to say whether a per-row proof
// CONTROL should be drawn — and Visitor History became a read-only table with no
// row action. The proof opens from the tenant Overview now, through the
// unchanged `/admin/ledger/:id/proofs`, whose own refusals are covered where
// that route is tested. Nothing about proofs regressed; the question this test
// asked simply stopped being one this type can answer.

func TestALedgerRowCarriesTheVisitorsHandle(t *testing.T) {
	// FR-221. The table shows a HANDLE beside the address, the same handle the
	// leaderboard and the booth Activity list show — one visitor must read the
	// same on every surface, which is why all four resolve it the same way.
	//
	// Driven through a real sale so the handle comes from the attendee row the
	// booking actually created, rather than from a value this test wrote.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	rows, _, err := f.svc.Ledger(context.Background(), f.eventID, points.LedgerFilter{})
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, f.email, rows[0].Email)
	assert.Regexp(t, `^user_\d{8}$`, rows[0].Username,
		"the ledger row arrived with no handle")
}

func TestAnAddressWithNoAttendeeRowHasAnEmptyHandle(t *testing.T) {
	// The COALESCE in the query is what keeps sqlc typing the column
	// non-nullable, and this is the row that proves it: an adjustment can name
	// any address on the event, including one that never booked. It must render
	// as an EMPTY handle rather than failing the scan.
	//
	// That is not a hypothetical. An admin correcting a mis-keyed award types an
	// address, and the ledger keys on the address rather than on a ticket.
	f := newFixture(t, &noRanking{})
	f.creditAt(t, "never-booked@example.com", "5", time.Now())

	rows, _, err := f.svc.Ledger(context.Background(), f.eventID,
		points.LedgerFilter{Email: "never-booked@example.com"})
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Empty(t, rows[0].Username, "a handle was invented for an address that never booked")
}

func TestTheSearchMatchesTheHandleAndTheAddressButNotTheReason(t *testing.T) {
	// FR-174 and FR-221. The searched set is a PRODUCT decision and this is
	// where it is pinned down: the handle and the address, and nothing else.
	//
	// The REASON case is the one that earns its keep. Searching a handle passes
	// against the old predicate too, so it cannot tell you the set narrowed —
	// only a word living exclusively in a reason can. The reason is still SHOWN,
	// as the muted second line of the activity cell; it simply stopped being
	// searched.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)
	_, err = f.adjust(t, "-5", "Zebracrossing keyed in error")
	require.NoError(t, err)

	rows, _, err := f.svc.Ledger(context.Background(), f.eventID, points.LedgerFilter{})
	require.NoError(t, err)
	require.Len(t, rows, 2)
	handle := rows[0].Username
	require.NotEmpty(t, handle)

	// The HANDLE narrows to that visitor.
	byHandle, byHandleTotal, err := f.svc.Ledger(context.Background(), f.eventID,
		points.LedgerFilter{Query: handle})
	require.NoError(t, err)
	assert.Len(t, byHandle, 2)
	assert.Equal(t, int64(2), byHandleTotal)

	// The ADDRESS does too — the other half of the declared set.
	byEmail, byEmailTotal, err := f.svc.Ledger(context.Background(), f.eventID,
		points.LedgerFilter{Query: f.email})
	require.NoError(t, err)
	assert.Len(t, byEmail, 2)
	assert.Equal(t, int64(2), byEmailTotal)

	// The REASON matches NOTHING — and the TOTAL agrees with the rows.
	//
	// Asserting both is the only guard against the two queries drifting apart.
	// `ListEventLedger` and `CountEventLedger` carry the same predicate in two
	// places; change one and the pager promises rows the list cannot serve,
	// which presents as a paging bug rather than a search one.
	byReason, byReasonTotal, err := f.svc.Ledger(context.Background(), f.eventID,
		points.LedgerFilter{Query: "Zebracrossing"})
	require.NoError(t, err)
	assert.Empty(t, byReason, "the search still reaches the adjustment reason")
	assert.Equal(t, int64(0), byReasonTotal, "the count and the list disagree")
}

func TestAnAdjustmentIsRefusedWithoutAReason(t *testing.T) {
	// FR-111 as amended 2026-09-10 (FR-223). An adjustment is the only movement
	// in the ledger built from nothing but an admin's judgement: a sale has its
	// transaction, a booth award has its booth, and this has only the sentence
	// somebody typed. Without it the entry is a number that moved a ranking for
	// no recorded cause.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	for _, reason := range []string{"", "   ", "\t\n"} {
		_, err := f.adjust(t, "-5", reason)
		require.Error(t, err, "a blank reason was accepted: %q", reason)
		var appErr *apperr.Error
		require.ErrorAs(t, err, &appErr)
		// Named on the FIELD, so a screen can put it on the input that caused it.
		// A SENTENCE, not the fragment "required" (spec 026 FR-016a): this value
		// is what lands under the input.
		assert.Equal(t, map[string]string{"reason": "Say why this adjustment was made."}, appErr.Data)
		assert.Equal(t, 1, f.count(t, "visitor_point_ledger"),
			"a refused adjustment still wrote an entry")
	}

	// Whitespace is not a reason, but a real one still commits.
	entry, err := f.adjust(t, "-5", "Cashier keyed the wrong ticket")
	require.NoError(t, err)
	assert.Equal(t, "Cashier keyed the wrong ticket", entry.Reason)
}

func TestAnAdjustmentStoresItsReasonTrimmed(t *testing.T) {
	// Leading and trailing whitespace would otherwise decide how the text reads
	// on Visitor History's second line, where a dispute is settled.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	entry, err := f.adjust(t, "-5", "  Refunded at the gate  ")
	require.NoError(t, err)
	assert.Equal(t, "Refunded at the gate", entry.Reason)
}

func TestZeroIsStillRefusedIndependentlyOfTheReason(t *testing.T) {
	// Both refusals live in the same function, and one can swallow the other:
	// a zero delta WITH a good reason must still be refused, or the reason check
	// has quietly become the only gate.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	_, err = f.adjust(t, "0", "A perfectly good reason")
	require.Error(t, err, "a zero adjustment was accepted because the reason was present")
}
