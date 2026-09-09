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
Voiding a tenant sale (spec 027 FR-184, Constitution Principle XI).

The rule these hold in place: a void REVERSES points by appending, and reverses
them exactly once. Deleting the sale or its ledger entry is forbidden outright,
and applying the reversal twice would take from a visitor more than the sale
ever gave them — a loss they can see on the leaderboard and an admin cannot
undo, because the correction for an over-deduction is yet another entry.
*/

// balanceOf reads the ledger's own answer, not a cached total: the sum of a
// visitor's entries IS the balance (Principle XI), so summing here asserts the
// thing the principle guarantees rather than a projection of it.
func balanceOf(t *testing.T, f fixture, email string) decimal.Decimal {
	t.Helper()
	var sum decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT COALESCE(SUM(delta), 0)::numeric FROM visitor_point_ledger
		  WHERE event_id = $1 AND email = $2`, f.eventID, email).Scan(&sum))
	return sum
}

func onlySale(t *testing.T, f fixture) points.TenantSale {
	t.Helper()
	sales, _, err := f.svc.TenantSales(context.Background(), f.eventID, f.tenantID,
		points.LeaderboardRequest{Limit: 50})
	require.NoError(t, err)
	require.Len(t, sales, 1, "expected exactly one live sale")
	return sales[0]
}

func TestAVoidReversesThePointsAndKeepsTheHistory(t *testing.T) {
	f := newFixture(t, &noRanking{})
	admin := uuid.MustParse(f.cashier.String())

	_, err := f.sale(t, distinctiveAmount)
	require.NoError(t, err)

	sale := onlySale(t, f)
	before := balanceOf(t, f, sale.Email)
	require.True(t, before.GreaterThan(decimal.Zero), "the sale credited nothing, so this proves nothing")

	require.NoError(t, f.svc.VoidSale(context.Background(), points.VoidRequest{
		EventID: f.eventID, TenantID: f.tenantID, SaleID: sale.ID, Admin: admin,
	}))

	// The balance fell by exactly what the sale awarded — no more, no less.
	assert.True(t, balanceOf(t, f, sale.Email).Equal(before.Sub(sale.Points)),
		"the balance did not fall by exactly the points the sale awarded")

	// NOTHING was deleted. The original sale row and its original ledger entry
	// are both still there; what changed is that a second entry now cancels it.
	var sales, entries int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM tenant_transactions WHERE id = $1`, sale.ID).Scan(&sales))
	assert.Equal(t, 1, sales, "the sale row was deleted; Principle XI forbids it")

	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM visitor_point_ledger WHERE event_id = $1 AND email = $2`,
		f.eventID, sale.Email).Scan(&entries))
	assert.Equal(t, 2, entries, "expected the sale entry plus one compensating entry")

	// The compensating entry is an ADMIN_ADJUSTMENT naming the admin who did it.
	// Attribution is the point: an entry nobody is accountable for is not an
	// audit trail.
	var source string
	var author uuid.UUID
	var delta decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT source, created_by, delta FROM visitor_point_ledger
		  WHERE event_id = $1 AND email = $2 ORDER BY created_at DESC LIMIT 1`,
		f.eventID, sale.Email).Scan(&source, &author, &delta))
	assert.Equal(t, "ADMIN_ADJUSTMENT", source)
	assert.Equal(t, admin, author)
	assert.True(t, delta.Equal(sale.Points.Neg()), "the compensating entry is not the sale's mirror")
}

func TestAVoidedSaleLeavesTheOverviewList(t *testing.T) {
	f := newFixture(t, &noRanking{})

	_, err := f.sale(t, distinctiveAmount)
	require.NoError(t, err)
	sale := onlySale(t, f)

	require.NoError(t, f.svc.VoidSale(context.Background(), points.VoidRequest{
		EventID: f.eventID, TenantID: f.tenantID, SaleID: sale.ID, Admin: f.cashier,
	}))

	sales, matched, err := f.svc.TenantSales(context.Background(), f.eventID, f.tenantID,
		points.LeaderboardRequest{Limit: 50})
	require.NoError(t, err)
	assert.Empty(t, sales, "a voided sale is still listed")
	assert.Equal(t, int64(0), matched,
		"the pager still counts the voided sale, so page two would be empty")
}

func TestVoidingTwiceIsRefusedAndTakesNothingFurther(t *testing.T) {
	f := newFixture(t, &noRanking{})

	_, err := f.sale(t, distinctiveAmount)
	require.NoError(t, err)
	sale := onlySale(t, f)

	require.NoError(t, f.svc.VoidSale(context.Background(), points.VoidRequest{
		EventID: f.eventID, TenantID: f.tenantID, SaleID: sale.ID, Admin: f.cashier,
	}))
	afterFirst := balanceOf(t, f, sale.Email)

	err = f.svc.VoidSale(context.Background(), points.VoidRequest{
		EventID: f.eventID, TenantID: f.tenantID, SaleID: sale.ID, Admin: f.cashier,
	})
	require.Error(t, err, "the second void was accepted; the visitor lost twice the sale")

	// The REASON matters as much as the refusal: an admin who clicked twice must
	// learn the first click worked, not go looking for a sale that never moved.
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, apperr.CodeSaleAlreadyVoided, appErr.Code)

	assert.True(t, balanceOf(t, f, sale.Email).Equal(afterFirst),
		"the refused void still moved the balance")
}

func TestVoidingASaleThatIsNotThereIsANotFound(t *testing.T) {
	f := newFixture(t, &noRanking{})

	err := f.svc.VoidSale(context.Background(), points.VoidRequest{
		EventID: f.eventID, TenantID: f.tenantID, SaleID: uuid.New(), Admin: f.cashier,
	})
	require.Error(t, err)

	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, apperr.CodeNotFound, appErr.Code,
		"an absent sale must read as absent, not as already voided")
}
