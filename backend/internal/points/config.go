package points

import (
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// The event's point configuration, and the single rule that turns money into
// points.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE AMOUNT DOES NOT SURVIVE THIS FILE.
//
// Constitution Principle XI: "Where points are computed from a monetary figure,
// that figure is validated and converted in flight and then discarded — not
// written to a column, a structured log, a metric, or a trace."
//
// So the amount is a PARAMETER here and a field nowhere. `tenant_transactions`
// has no amount column and neither does the ledger; an organiser cannot see a
// merchant's takings even with direct database access. That guarantee is a
// property of the data model, and this file is where the figure last exists.
// Do not log it, do not put it on a span, and do not add it to a struct.
// ─────────────────────────────────────────────────────────────────────────────

// Settings is one event's point configuration, seeded complete at event
// creation so there is no unconfigured state to handle.
type Settings struct {
	EventID              uuid.UUID
	StepAmount           decimal.Decimal
	PointsPerStep        decimal.Decimal
	MinTransactionAmount decimal.Decimal
	DefaultBoothAward    decimal.Decimal

	// DefaultAwardLimit is the GLOBAL a booth follows until it overrides
	// (FR-070). nil means unlimited — a real setting, not a missing one.
	//
	// It is INHERITED at award time, not copied at booth creation. The
	// difference is visible: an event-level change reaches every non-overriding
	// booth, where a copy would have left each one frozen at whatever the value
	// happened to be the day it was made.
	DefaultAwardLimit *int32

	// DefaultAwardPeriod is what that limit is counted within: LIFETIME, DAY,
	// WEEK or MONTH. Never empty — the event inherits from nobody, so it has no
	// "inherit" state to express.
	DefaultAwardPeriod string

	// LeaderboardFrom and LeaderboardTo bound the ranking (FR-126). A nil bound
	// is UNBOUNDED on that side, which is the default all-time leaderboard —
	// a real configuration rather than an unset one.
	//
	// Half-open [from, to): an entry exactly on the upper bound belongs to the
	// next window, or two adjacent windows double-count the instant they share.
	LeaderboardFrom *time.Time
	LeaderboardTo   *time.Time

	// UsernamePrefix begins every visitor handle at this event — `jive` gives
	// `jive_04817263` (spec 027).
	//
	// Never empty: the column defaults to `user` and a CHECK constrains it to
	// `[A-Za-z0-9_-]{1,20}`, so there is no unset state and nothing downstream
	// has to substitute one.
	UsernamePrefix string
}

// PointsFor converts a transaction amount to points by the multiple rule, and
// it is the only rule: floor(amount / step) * pointsPerStep.
//
// The amount does not survive this call. It is validated, converted, and
// discarded — Principle XI makes that a storage guarantee rather than a display
// choice, which is why no type in this package has a field to keep it in.
func (s Settings) PointsFor(amount decimal.Decimal) decimal.Decimal {
	if s.StepAmount.LessThanOrEqual(decimal.Zero) {
		return decimal.Zero
	}
	steps := amount.Div(s.StepAmount).Floor()
	return steps.Mul(s.PointsPerStep)
}
