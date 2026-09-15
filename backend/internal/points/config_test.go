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

// The shipped default: Rp 10.000 buys 10 points, in MULTIPLY mode.
func shipped() points.Settings {
	return multiplying("10000.00", "10.00")
}

func multiplying(amount, point string) points.Settings {
	return points.Settings{TenantRule: points.TenantRule{
		Mode:     points.TenantRuleMultiply,
		Multiply: points.TenantRuleMultiplyConfig{Amount: rp(amount), Point: rp(point)},
	}}
}

// conditioning builds a CONDITIONS rule from (operator, amount, point) triples.
//
// It deliberately keeps a MULTIPLY branch populated with values that would give
// a DIFFERENT answer, so every assertion below also proves the inactive branch
// is not being consulted (FR-211: persisted is not applied).
func conditioning(triples ...[3]string) points.Settings {
	conditions := make([]points.TenantRuleCondition, 0, len(triples))
	for _, t := range triples {
		conditions = append(conditions, points.TenantRuleCondition{
			Operator: points.TenantRuleOperator(t[0]),
			Amount:   rp(t[1]),
			Point:    rp(t[2]),
		})
	}
	return points.Settings{TenantRule: points.TenantRule{
		Mode:       points.TenantRuleConditions,
		Multiply:   points.TenantRuleMultiplyConfig{Amount: rp("1"), Point: rp("999")},
		Conditions: conditions,
	}}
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
	// Not an error, and no longer even unusual: there is no minimum transaction
	// (FR-068, withdrawn), so a sale below one step is an ordinary sale that
	// earns nothing and is still RECORDED with a zero-delta entry (FR-087).
	assert.True(t, shipped().PointsFor(rp("9999")).IsZero())
	assert.True(t, shipped().PointsFor(rp("0")).IsZero())
}

func TestTheRuleFollowsAReconfiguredStep(t *testing.T) {
	// The step and the award are both configuration; nothing here is hardcoded
	// to the shipped 10.000/10.
	s := multiplying("5000", "3")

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
	assert.True(t, multiplying("10000", "0").PointsFor(rp("50000")).IsZero())
	assert.True(t, multiplying("0", "10").PointsFor(rp("50000")).IsZero())
}

// ─────────────────────────────────────────────────────────────────────────────
// CONDITIONS mode (FR-213). The resolution is MAX over the matching rules.
// ─────────────────────────────────────────────────────────────────────────────

func TestTheHighestMatchingRewardWins(t *testing.T) {
	// The spec's own example. Rp35.000 satisfies both rules.
	//
	// 50 would mean the rewards were SUMMED. 20 would mean evaluation stopped at
	// the first match. Both are wrong, and both pass a test that only asserts
	// "some points were awarded" — which is why this asserts the number.
	rules := conditioning(
		[3]string{">", "20000", "20"},
		[3]string{">", "30000", "30"},
	)
	assert.True(t, rules.PointsFor(rp("35000")).Equal(rp("30")))

	// Only one rule matches here, so max and first-match agree — this is the
	// case that does NOT discriminate, kept so the pair reads honestly.
	assert.True(t, rules.PointsFor(rp("25000")).Equal(rp("20")))
}

func TestRowOrderCarriesNoMeaning(t *testing.T) {
	// THE ASSERTION A FIRST-MATCH IMPLEMENTATION FAILS AND NOTHING ELSE CATCHES.
	//
	// The same rules, declared the other way round, must price identically.
	// FR-213 makes the rule set a SET: order is presentation, never data.
	forwards := conditioning(
		[3]string{">", "20000", "20"},
		[3]string{">", "30000", "30"},
	)
	backwards := conditioning(
		[3]string{">", "30000", "30"},
		[3]string{">", "20000", "20"},
	)
	assert.True(t, forwards.PointsFor(rp("35000")).Equal(backwards.PointsFor(rp("35000"))))
	assert.True(t, backwards.PointsFor(rp("35000")).Equal(rp("30")))
}

func TestNoMatchingRuleAwardsZero(t *testing.T) {
	// And the sale is still recorded — FR-087, asserted where the recording
	// happens. Here the arithmetic simply says zero.
	rules := conditioning([3]string{">", "20000", "20"})
	assert.True(t, rules.PointsFor(rp("5000")).IsZero())
}

func TestAnEmptyRuleListIsAConfigurationNotAnError(t *testing.T) {
	// FR-214 permits it explicitly: an organiser clearing the list must not be
	// refused, and every sale then earns nothing.
	assert.True(t, conditioning().PointsFor(rp("35000")).IsZero())
}

func TestEveryOperatorInTheClosedSet(t *testing.T) {
	// The five ASCII symbols, each pinned against a Rp10.000 threshold. A
	// mis-wired comparison — `>` implemented as `>=`, say — changes exactly one
	// row here.
	for _, tc := range []struct {
		operator, amount, want string
	}{
		{">", "10000", "0"}, {">", "10001", "7"},
		{"<", "10000", "0"}, {"<", "9999", "7"},
		{">=", "10000", "7"}, {">=", "9999", "0"},
		{"<=", "10000", "7"}, {"<=", "10001", "0"},
		{"=", "10000", "7"}, {"=", "10001", "0"},
	} {
		got := conditioning([3]string{tc.operator, "10000", "7"}).PointsFor(rp(tc.amount))
		assert.True(t, got.Equal(rp(tc.want)),
			"%s 10000 against Rp%s should award %s, got %s",
			tc.operator, tc.amount, tc.want, got)
	}
}

func TestAnUnknownOperatorMatchesNothing(t *testing.T) {
	// Fail CLOSED. Such a value cannot be written — validation refuses it and the
	// column CHECKs the mode — so reaching this branch means the row was written
	// around both, and awarding points on an operator nobody can name is the
	// worse of the two failures.
	//
	// The Unicode glyphs are here on purpose: they are what the SCREEN renders
	// for >= and <=, and if one ever reaches storage this is the behaviour.
	for _, operator := range []string{"≥", "≤", "GREATER_THAN", "", "=="} {
		assert.True(t, conditioning([3]string{operator, "10000", "7"}).
			PointsFor(rp("50000")).IsZero(), "operator %q should match nothing", operator)
	}
}

func TestTheINACTIVEBranchNeverPrices(t *testing.T) {
	// FR-211: persisted is not applied. Both branches are always populated, and
	// exactly one prices a sale.
	rule := points.TenantRule{
		Multiply:   points.TenantRuleMultiplyConfig{Amount: rp("10000"), Point: rp("10")},
		Conditions: []points.TenantRuleCondition{{Operator: ">", Amount: rp("1"), Point: rp("500")}},
	}

	rule.Mode = points.TenantRuleMultiply
	assert.True(t, points.Settings{TenantRule: rule}.PointsFor(rp("50000")).Equal(rp("50")))

	rule.Mode = points.TenantRuleConditions
	assert.True(t, points.Settings{TenantRule: rule}.PointsFor(rp("50000")).Equal(rp("500")))
}

func TestAnUnknownModeFallsBackToMultiply(t *testing.T) {
	// Deliberately NOT zero. A mode outside the two is refused by validation and
	// by a CHECK constraint, so reaching here means the row was written around
	// both — and falling back to the rule every event is seeded with beats
	// silently ceasing to award, which looks like a misconfiguration rather than
	// the bug it is.
	rule := points.TenantRule{
		Mode:     points.TenantRuleMode("SOMETHING_ELSE"),
		Multiply: points.TenantRuleMultiplyConfig{Amount: rp("10000"), Point: rp("10")},
	}
	assert.True(t, points.Settings{TenantRule: rule}.PointsFor(rp("50000")).Equal(rp("50")))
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
