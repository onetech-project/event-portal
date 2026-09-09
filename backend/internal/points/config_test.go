package points_test

import (
	"testing"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"

	"github.com/manjo/ticketing/backend/internal/points"
)

func rp(v string) decimal.Decimal {
	d, err := decimal.NewFromString(v)
	if err != nil {
		panic(err)
	}
	return d
}

// The shipped default: Rp 10.000 buys 10 points.
func shipped() points.Settings {
	return points.Settings{
		StepAmount:    rp("10000.00"),
		PointsPerStep: rp("10.00"),
	}
}

func TestTheMultipleRuleRoundsDOWN(t *testing.T) {
	// FR-067's arithmetic, pinned by example. The rule is a MULTIPLE, not a
	// ratio: change floor() to a plain division and the second and fourth cases
	// below start paying for a fraction of a step nobody bought.
	for _, tc := range []struct {
		amount, want string
	}{
		{"10000", "10"},
		{"12000", "10"},
		{"20000", "20"},
		{"25000", "20"},
	} {
		got := shipped().PointsFor(rp(tc.amount))
		assert.True(t, got.Equal(rp(tc.want)),
			"Rp %s should award %s points, got %s", tc.amount, tc.want, got)
	}
}

func TestBelowOneStepAwardsNothing(t *testing.T) {
	// Not an error — the API refuses a sale below the configured minimum
	// separately. This is the arithmetic saying zero, which is what a sale of
	// Rp 9.999 is worth under a Rp 10.000 step.
	assert.True(t, shipped().PointsFor(rp("9999")).IsZero())
	assert.True(t, shipped().PointsFor(rp("0")).IsZero())
}

func TestTheRuleFollowsAReconfiguredStep(t *testing.T) {
	// The step and the award are both configuration; nothing here is hardcoded
	// to the shipped 10.000/10.
	s := points.Settings{StepAmount: rp("5000"), PointsPerStep: rp("3")}

	assert.True(t, s.PointsFor(rp("5000")).Equal(rp("3")))
	assert.True(t, s.PointsFor(rp("14999")).Equal(rp("6")))
	assert.True(t, s.PointsFor(rp("15000")).Equal(rp("9")))
}

func TestAZeroAwardIsAllowedAndAZeroStepIsNot(t *testing.T) {
	// points_per_step CHECKs >= 0, so an event may run a promotion that awards
	// nothing; step_amount CHECKs > 0 because dividing by it is the rule.
	// A zero step should never reach here, and if it does the answer is zero
	// rather than a panic — a division by zero in a sale path would take the
	// till down mid-transaction.
	assert.True(t, points.Settings{StepAmount: rp("10000"), PointsPerStep: rp("0")}.
		PointsFor(rp("50000")).IsZero())
	assert.True(t, points.Settings{StepAmount: rp("0"), PointsPerStep: rp("10")}.
		PointsFor(rp("50000")).IsZero())
}

func TestAFractionalAmountDoesNotEarnAFractionalStep(t *testing.T) {
	// Rupiah has no minor unit in practice, but the column is NUMERIC(20,2) and
	// a client can send one. floor() must apply to the STEP COUNT, not to the
	// resulting points.
	assert.True(t, shipped().PointsFor(rp("19999.99")).Equal(rp("10")))
}

func TestALargeSaleDoesNotOverflow(t *testing.T) {
	// decimal, not float64: a billion-rupiah sale is arithmetic this must get
	// exactly right, and floats stop being exact well below that.
	assert.True(t, shipped().PointsFor(rp("1000000000")).Equal(rp("1000000")))
}
