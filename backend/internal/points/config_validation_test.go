package points_test

import (
	"testing"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

/*
FR-073, one case per refusal — and one per PERMISSION, which is the half a
uniform validator gets wrong.

The five rules are not the same rule five times:

	multiply amount  MUST be positive   (zero divides by zero in PointsFor)
	multiply point   MAY be zero        (an event awarding nothing is legitimate)
	condition values MAY be zero        (neither may be negative)
	booth award      MAY be zero        (same reason as the multiply point)
	award limit      nil is UNLIMITED   (and a stated one must be at least 1)
	social award     MAY be zero        (same reason again)
	social limit     MAY be zero        (which switches submissions OFF; there is
	                                     deliberately no "unlimited" — Principle
	                                     XII makes this the only control on an
	                                     unverified source)

So "must be positive" applies to exactly ONE value out of seven, and a validator
that treated them alike would refuse configurations the specification explicitly
permits while every refusal test below still passed. Hence the permitted cases.
*/

func settings() points.SettingsWrite {
	return points.SettingsWrite{
		TenantRule:            multiplyRule(),
		DefaultBoothAward:     decimal.RequireFromString("10"),
		DefaultAwardLimit:     ptr(int32(1)),
		DefaultAwardPeriod:    points.PeriodLifetime,
		SocialPointsPerUpload: decimal.RequireFromString("10"),
		SocialUploadLimit:     1,
	}
}

func multiplyRule() points.TenantRule {
	return points.TenantRule{
		Mode: points.TenantRuleMultiply,
		Multiply: points.TenantRuleMultiplyConfig{
			Amount: decimal.RequireFromString("10000"),
			Point:  decimal.RequireFromString("10"),
		},
		Conditions: []points.TenantRuleCondition{},
	}
}

func ptr[T any](v T) *T { return &v }

// refusalField returns the field a refusal names, which FR-073 requires it to.
func refusalField(t *testing.T, err error) string {
	t.Helper()
	require.Error(t, err)

	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, apperr.CodeValidation, appErr.Code)

	fields, ok := appErr.Data.(map[string]string)
	require.True(t, ok, "the refusal carries no field map, so no input can be marked")
	require.Len(t, fields, 1, "a refusal must name exactly one offending value")
	for field := range fields {
		return field
	}
	return ""
}

func TestAZeroOrNegativeMultiplyAmountIsRefused(t *testing.T) {
	// Zero is the dangerous one: PointsFor divides by it.
	for _, step := range []string{"0", "-1", "-10000"} {
		w := settings()
		w.TenantRule.Multiply.Amount = decimal.RequireFromString(step)
		assert.Equal(t, "tenant_rule.multiply.amount",
			refusalField(t, points.ValidateSettings(&w)), "amount %s", step)
	}
}

func TestANegativeMultiplyPointIsRefused(t *testing.T) {
	w := settings()
	w.TenantRule.Multiply.Point = decimal.RequireFromString("-1")
	assert.Equal(t, "tenant_rule.multiply.point", refusalField(t, points.ValidateSettings(&w)))
}

func TestAModeOutsideTheTwoIsRefused(t *testing.T) {
	w := settings()
	w.TenantRule.Mode = points.TenantRuleMode("TIERS")
	assert.Equal(t, "tenant_rule.mode", refusalField(t, points.ValidateSettings(&w)))
}

// FR-214 requires a refusal to name WHICH rule was wrong. A message naming only
// `tenant_rule` leaves an admin to bisect their own configuration, and that is
// the whole reason this validation is in Go rather than a CHECK constraint.
func TestARuleRefusalNamesTheRule(t *testing.T) {
	for _, tc := range []struct {
		name  string
		apply func(*points.TenantRuleCondition)
		field string
	}{
		{"an operator outside the five", func(c *points.TenantRuleCondition) {
			c.Operator = "GREATER_THAN"
		}, "tenant_rule.conditions[1].operator"},
		{"a negative transaction value", func(c *points.TenantRuleCondition) {
			c.Amount = decimal.RequireFromString("-1")
		}, "tenant_rule.conditions[1].amount"},
		{"negative reward points", func(c *points.TenantRuleCondition) {
			c.Point = decimal.RequireFromString("-1")
		}, "tenant_rule.conditions[1].point"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := settings()
			w.TenantRule.Conditions = []points.TenantRuleCondition{
				{Operator: ">", Amount: decimal.RequireFromString("10000"), Point: decimal.RequireFromString("10")},
				{Operator: ">", Amount: decimal.RequireFromString("20000"), Point: decimal.RequireFromString("20")},
			}
			tc.apply(&w.TenantRule.Conditions[1])
			assert.Equal(t, tc.field, refusalField(t, points.ValidateSettings(&w)))
		})
	}
}

// The INACTIVE branch is validated too. It becomes active the moment an admin
// flips the toggle (FR-211), so accepting a broken one now only defers the
// failure to the least convenient moment.
func TestTheInactiveBranchIsStillValidated(t *testing.T) {
	w := settings()
	w.TenantRule.Mode = points.TenantRuleConditions
	w.TenantRule.Multiply.Amount = decimal.Zero

	assert.Equal(t, "tenant_rule.multiply.amount", refusalField(t, points.ValidateSettings(&w)))
}

func TestANegativeSocialSettingIsRefused(t *testing.T) {
	w := settings()
	w.SocialPointsPerUpload = decimal.RequireFromString("-1")
	assert.Equal(t, "social_points_per_upload", refusalField(t, points.ValidateSettings(&w)))

	w = settings()
	w.SocialUploadLimit = -1
	assert.Equal(t, "social_upload_limit", refusalField(t, points.ValidateSettings(&w)))
}

func TestANegativeBoothAwardIsRefused(t *testing.T) {
	w := settings()
	w.DefaultBoothAward = decimal.RequireFromString("-1")
	assert.Equal(t, "default_booth_award", refusalField(t, points.ValidateSettings(&w)))
}

func TestAnAwardLimitBelowOneIsRefused(t *testing.T) {
	// Zero would be a booth that can never award, which deactivating it already
	// expresses — so it is refused rather than quietly accepted as a synonym.
	for _, limit := range []int32{0, -1} {
		w := settings()
		w.DefaultAwardLimit = ptr(limit)
		assert.Equal(t, "default_award_limit", refusalField(t, points.ValidateSettings(&w)), "limit %d", limit)
	}
}

func TestUnlimitedIsAValidAwardLimit(t *testing.T) {
	// nil is a real setting, not a missing one. A validator requiring a number
	// would make "unlimited" unconfigurable while every refusal test above
	// still passed.
	w := settings()
	w.DefaultAwardLimit = nil
	assert.NoError(t, points.ValidateSettings(&w))
}

func TestZeroIsPermittedWhereTheSpecPermitsIt(t *testing.T) {
	// The three FR-073 does NOT refuse. Without this, a validator that demanded
	// "greater than zero" everywhere would pass every other test in this file.
	for _, tc := range []struct {
		name  string
		apply func(*points.SettingsWrite)
	}{
		{"multiply point", func(w *points.SettingsWrite) { w.TenantRule.Multiply.Point = decimal.Zero }},
		{"booth award", func(w *points.SettingsWrite) { w.DefaultBoothAward = decimal.Zero }},
		{"social award", func(w *points.SettingsWrite) { w.SocialPointsPerUpload = decimal.Zero }},
		// Zero here switches submissions OFF. It is a setting, not an error, and
		// it is the only way to turn the source off at all.
		{"social limit", func(w *points.SettingsWrite) { w.SocialUploadLimit = 0 }},
		// FR-214 says so explicitly: an organiser clearing the rule list must not
		// be refused, or they are stranded with rules they cannot remove.
		{"an empty condition list", func(w *points.SettingsWrite) {
			w.TenantRule.Mode = points.TenantRuleConditions
			w.TenantRule.Conditions = []points.TenantRuleCondition{}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := settings()
			tc.apply(&w)
			assert.NoError(t, points.ValidateSettings(&w))
		})
	}
}

func TestTheShippedDefaultsAreValid(t *testing.T) {
	// FR-074: every event carries a complete, usable configuration from the
	// moment it exists. The seeded values must therefore survive their own
	// validator — a rule stricter than the seed would make every event
	// unsaveable until edited.
	seeded := points.SettingsWrite{
		TenantRule:            multiplyRule(),
		DefaultBoothAward:     decimal.RequireFromString("10.00"),
		DefaultAwardLimit:     ptr(int32(1)),
		DefaultAwardPeriod:    points.PeriodLifetime,
		SocialPointsPerUpload: decimal.RequireFromString("10.00"),
		SocialUploadLimit:     1,
	}

	assert.NoError(t, points.ValidateSettings(&seeded))
}

/*
THE HANDLE PREFIX IS NO LONGER VALIDATED HERE, and its tests are gone rather
than moved.

It lived on `event_point_settings` until migration 000039 and moved to `events`.
This package stored it, validated it and served it and NEVER READ IT — which was
the tell that it was not a point setting at all. Its real reader builds visitor
handles at ticket issue.

There is deliberately no Go validation for it anywhere yet: nothing can write it.
FR-219 removed its editor and Event Management has not been built, so the
column's DEFAULT and its CHECK are the whole enforcement — which is sufficient
precisely because there is no writer to get it wrong. The pattern comes back,
beside the event form, when that surface arrives.
*/

func TestEveryResetPeriodIsAccepted(t *testing.T) {
	// All four are legitimate configurations. A validator that admitted only
	// the ones it had been shown would make the feature half-usable while every
	// refusal test still passed.
	for _, period := range []string{
		points.PeriodLifetime, points.PeriodDay, points.PeriodWeek, points.PeriodMonth,
	} {
		w := settings()
		w.DefaultAwardPeriod = period
		assert.NoError(t, points.ValidateSettings(&w), "period %s", period)
	}
}

func TestAnUnknownOrAbsentResetPeriodIsRefused(t *testing.T) {
	// The empty string is the one that actually happens: a client that omits
	// the field. It must be refused rather than silently becoming LIFETIME,
	// which would turn a periodic limit into a permanent one without saying so.
	for _, period := range []string{"", "FORTNIGHT", "day", "YEAR"} {
		w := settings()
		w.DefaultAwardPeriod = period
		assert.Equal(t, "default_award_period",
			refusalField(t, points.ValidateSettings(&w)), "period %q", period)
	}
}
