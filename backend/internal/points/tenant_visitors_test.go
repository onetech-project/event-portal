package points_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

/*
A tenant's Overview tab: who earned points here (spec 027 FR-180).

────────────────────────────────────────────────────────────────────────────────
THE MONEY RULE IS KEPT BY CONSTRUCTION, AND THAT IS THE POINT OF THE SHAPE.

The design this replaces showed "Revenue Generated" and a per-visitor "Total
Spent". FR-090 forbids any response returning the amount and FR-122 makes the
organiser's view of a merchant a POINTS view — so the aggregate reads the
LEDGER, which has no amount column, rather than `tenant_transactions`, which
does. There is nothing to omit and nothing to forget to omit.
────────────────────────────────────────────────────────────────────────────────
*/

func (f fixture) tenantVisitors(t *testing.T, query string) ([]points.TenantVisitor, int64) {
	t.Helper()
	rows, matched, err := f.svc.TenantVisitors(context.Background(), f.eventID, f.tenantID,
		points.LeaderboardRequest{Query: query, Limit: 20})
	require.NoError(t, err)
	return rows, matched
}

func TestATenantsOverviewListsWhoEarnedPointsThere(t *testing.T) {
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	rows, matched := f.tenantVisitors(t, "")

	require.Len(t, rows, 1)
	assert.Equal(t, f.email, rows[0].Email)
	// Rp 25.000 at the shipped 10.000/10 rule: two whole steps.
	assert.True(t, rows[0].Points.Equal(decimalTwenty()), "got %s", rows[0].Points)
	assert.Equal(t, int64(1), matched)
	// The HANDLE, so one visitor reads the same here as on the leaderboard.
	assert.Regexp(t, `^user_\d{8}$`, rows[0].Username)
}

func TestOneRowPerVISITOR_NotPerTransaction(t *testing.T) {
	// FR-180. Three sales to one person is ONE row carrying their total — which
	// is what the screen's columns describe, and what makes the search useful.
	f := newFixture(t, &noRanking{})
	for range 3 {
		_, err := f.sale(t, "25000")
		require.NoError(t, err)
	}

	rows, matched := f.tenantVisitors(t, "")

	require.Len(t, rows, 1, "one row per sale rather than per visitor")
	assert.Equal(t, int64(1), matched)
	assert.True(t, rows[0].Points.Equal(decimalSixty()), "got %s", rows[0].Points)
}

func TestATenantsOverviewCountsOnlyItsOwnSales(t *testing.T) {
	/*
		The scoping that makes this a TENANT screen rather than a leaderboard.

		A visitor earning at another tenant, or at a booth, must not appear here:
		the tab answers "who earned points AT THIS MERCHANT", and a total that
		swept in everything would tell an organiser a merchant drove traffic it
		never saw.
	*/
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	// The same visitor earns elsewhere — a booth award, credited by email.
	var booth uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Ring Toss', $2) RETURNING id`,
		f.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))
	_, err = f.award(t, booth)
	require.NoError(t, err)

	rows, _ := f.tenantVisitors(t, "")

	require.Len(t, rows, 1)
	// Still twenty: the booth award is not this tenant's.
	assert.True(t, rows[0].Points.Equal(decimalTwenty()),
		"the booth's award leaked into the tenant's total: %s", rows[0].Points)
}

func TestATenantsOverviewIsSearchedByHandleAndAddress(t *testing.T) {
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)
	all, _ := f.tenantVisitors(t, "")
	require.Len(t, all, 1)
	handle := all[0].Username

	byHandle, _ := f.tenantVisitors(t, handle)
	byEmail, _ := f.tenantVisitors(t, "ada@")
	byNobody, matched := f.tenantVisitors(t, "nobody-matches-this")

	assert.Len(t, byHandle, 1)
	assert.Len(t, byEmail, 1)
	assert.Empty(t, byNobody)
	assert.Equal(t, int64(0), matched)
}

func TestAnotherTenantsOverviewIsEmpty(t *testing.T) {
	// Scoped by tenant id, so a second merchant at the same event sees none of
	// the first's activity.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	var other uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO tenants (event_id, name, code) VALUES ($1, 'Teh Botol', $2) RETURNING id`,
		f.eventID, "teh-"+uuid.NewString()[:8]).Scan(&other))

	rows, matched, err := f.svc.TenantVisitors(context.Background(), f.eventID, other,
		points.LeaderboardRequest{Limit: 20})

	require.NoError(t, err)
	assert.Empty(t, rows)
	assert.Equal(t, int64(0), matched)
}

func decimalTwenty() decimal.Decimal { return decimal.RequireFromString("20") }
func decimalSixty() decimal.Decimal  { return decimal.RequireFromString("60") }
