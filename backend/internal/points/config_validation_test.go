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

	step amount      MUST be positive   (zero divides by zero in PointsFor)
	points per step  MAY be zero        (an event awarding nothing is legitimate)
	minimum amount   MAY be zero        (that is "no minimum")
	booth award      MAY be zero        (same reason as points per step)
	award limit      nil is UNLIMITED   (and a stated one must be at least 1)

So a validator that treated them alike would refuse three configurations the
specification explicitly permits, and every test asserting only on the refusals
would still pass. Hence the permitted cases below.
*/

func settings() points.SettingsWrite {
	return points.SettingsWrite{
		StepAmount:           decimal.RequireFromString("10000"),
		PointsPerStep:        decimal.RequireFromString("10"),
		MinTransactionAmount: decimal.RequireFromString("10000"),
		DefaultBoothAward:    decimal.RequireFromString("10"),
		DefaultAwardLimit:    ptr(int32(1)),
		DefaultAwardPeriod:   points.PeriodLifetime,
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

func TestAZeroOrNegativeStepIsRefused(t *testing.T) {
	// Zero is the dangerous one: PointsFor divides by it.
	for _, step := range []string{"0", "-1", "-10000"} {
		w := settings()
		w.StepAmount = decimal.RequireFromString(step)
		assert.Equal(t, "step_amount", refusalField(t, points.ValidateSettings(&w)), "step %s", step)
	}
}

func TestANegativePointsPerStepIsRefused(t *testing.T) {
	w := settings()
	w.PointsPerStep = decimal.RequireFromString("-1")
	assert.Equal(t, "points_per_step", refusalField(t, points.ValidateSettings(&w)))
}

func TestANegativeMinimumIsRefused(t *testing.T) {
	w := settings()
	w.MinTransactionAmount = decimal.RequireFromString("-1")
	assert.Equal(t, "min_transaction_amount", refusalField(t, points.ValidateSettings(&w)))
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
		{"points per step", func(w *points.SettingsWrite) { w.PointsPerStep = decimal.Zero }},
		{"minimum amount", func(w *points.SettingsWrite) { w.MinTransactionAmount = decimal.Zero }},
		{"booth award", func(w *points.SettingsWrite) { w.DefaultBoothAward = decimal.Zero }},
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
		StepAmount:           decimal.RequireFromString("10000.00"),
		PointsPerStep:        decimal.RequireFromString("10.00"),
		MinTransactionAmount: decimal.RequireFromString("10000.00"),
		DefaultBoothAward:    decimal.RequireFromString("10.00"),
		DefaultAwardLimit:    ptr(int32(1)),
		DefaultAwardPeriod:   points.PeriodLifetime,
		// The handle prefix is deliberately LEFT EMPTY here, because that is
		// what a seeded event has before an organiser expresses a preference —
		// and the validator normalising it to the default is the behaviour the
		// column's own DEFAULT relies on.
	}

	assert.NoError(t, points.ValidateSettings(&seeded))
	assert.Equal(t, points.DefaultUsernamePrefix, seeded.UsernamePrefix,
		"an empty prefix must become the default rather than being refused")
}

/*
The handle prefix (spec 027).

It is the one settings field where EMPTY is valid: an organiser with no opinion
about visitor handles should not have to invent one, and the column's DEFAULT
already says what happens then. Everything else must match the pattern the
column's CHECK enforces — checked here so the refusal names the field and
reaches the form, rather than surfacing as a constraint violation and a 500.
*/
func TestAnEmptyHandlePrefixBecomesTheDefault(t *testing.T) {
	w := validSettings()
	w.UsernamePrefix = ""

	require.NoError(t, points.ValidateSettings(&w))
	assert.Equal(t, "user", w.UsernamePrefix)
}

func TestAHandlePrefixMayBeChosen(t *testing.T) {
	w := validSettings()
	w.UsernamePrefix = "jive-2026_x"

	require.NoError(t, points.ValidateSettings(&w))
	assert.Equal(t, "jive-2026_x", w.UsernamePrefix)
}

// A prefix appears in EVERY visitor handle at the event, so anything that would
// not survive being pasted into one is refused by name.
func TestAHandlePrefixTheColumnWouldRefuseIsNamedHere(t *testing.T) {
	for name, prefix := range map[string]string{
		"a space":       "jive fest",
		"a quote":       "jive's",
		"a slash":       "jive/2026",
		"over 20 chars": "abcdefghijklmnopqrstuvwxyz",
		"non-ascii":     "jivé",
	} {
		t.Run(name, func(t *testing.T) {
			w := validSettings()
			w.UsernamePrefix = prefix

			assert.Equal(t, "username_prefix",
				refusalField(t, points.ValidateSettings(&w)))
		})
	}
}

// The valid baseline every prefix scenario varies one field of.
func validSettings() points.SettingsWrite {
	return points.SettingsWrite{
		StepAmount:           decimal.RequireFromString("10000.00"),
		PointsPerStep:        decimal.RequireFromString("10.00"),
		MinTransactionAmount: decimal.RequireFromString("10000.00"),
		DefaultBoothAward:    decimal.RequireFromString("10.00"),
		DefaultAwardLimit:    ptr(int32(1)),
		DefaultAwardPeriod:   points.PeriodLifetime,
		UsernamePrefix:       "jive",
	}
}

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
