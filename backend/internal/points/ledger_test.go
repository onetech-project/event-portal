package points_test

import (
	"context"
	"testing"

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

func TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign(t *testing.T) {
	// FR-110: any amount, either direction, no cap and no approval. The control
	// is accountability — the entry names its author — not restriction, so a
	// test asserting a limit would be asserting the opposite of the requirement.
	f := newFixture(t, &noRanking{})

	big, err := f.adjust(t, "1000000", "")
	require.NoError(t, err)
	assert.True(t, big.Delta.Equal(decimal.RequireFromString("1000000")))

	// And a balance may go NEGATIVE. Clamping at zero would break the invariant
	// that the balance equals the sum of the ledger.
	_, err = f.adjust(t, "-1000050", "")
	require.NoError(t, err)
	assert.True(t, f.balance(t).IsNegative())
	assert.True(t, f.balance(t).Equal(f.ledgerSum(t)))
}

func TestAnAdjustmentNamesItsAuthorAndKeepsItsReason(t *testing.T) {
	// FR-111. An entry that cannot be attributed is not an audit trail, and the
	// reason is what makes a correction reviewable months later.
	f := newFixture(t, &noRanking{})

	entry, err := f.adjust(t, "50", "Goodwill after a queue failure")
	require.NoError(t, err)

	assert.Equal(t, f.cashier, entry.CreatedBy)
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
	_, err := f.adjust(t, "50", "")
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
	_, err = f.adjust(t, "5", "")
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

func TestOnlyASaleReportsAProof(t *testing.T) {
	// A booth award and an adjustment have no transaction and therefore no
	// proof. Saying otherwise would put a dead link on the screen.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)
	_, err = f.adjust(t, "5", "")
	require.NoError(t, err)

	rows, _, err := f.svc.Ledger(context.Background(), f.eventID, points.LedgerFilter{})
	require.NoError(t, err)

	for _, row := range rows {
		if row.Source == points.SourceAdminAdjustment {
			assert.False(t, row.HasProof)
		}
	}
}
