package points

import (
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// The event's point configuration, and the rules that turn money into points.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHERE THE AMOUNT GOES, STATED PRECISELY.
//
// This block used to say the amount "is a PARAMETER here and a field nowhere"
// and that "`tenant_transactions` has no amount column". Both stopped being true
// on 2026-09-02, when FR-090 was revised and Principle XI reached v7.0.0 and
// then v8.0.0. SCHEMA.md section 26 has said so since. The correction is kept
// rather than quietly deleted because the comment was load-bearing: a reader
// trusts it, and one that lies about a storage guarantee is worse than none.
//
// What is true now:
//
//   - The amount IS stored, on exactly one column: `tenant_transactions.amount`.
//   - Exactly ONE read path may return it: the event Admin's per-sale list on a
//     single tenant's Overview. One row's own figure, never a sum, an average or
//     any roll-up across rows.
//   - It MUST NOT be copied onto a ledger entry, which is a points record.
//   - It MUST NOT reach a structured log, a metric, or a trace.
//
// The last two are absolute and have never been weakened, and the reason is
// asymmetry of control: a column is access-controlled, auditable and deletable,
// while a log line is copied to wherever logs ship. So the amount is still a
// PARAMETER in this file and a field on no type in it. Do not log it, do not put
// it on a span, and do not add it to a struct here.
//
// THE THRESHOLDS BELOW ARE NOT AMOUNTS IN THAT SENSE. `TenantRuleCondition.Amount`
// is a number an admin typed into a configuration screen; it belongs to no sale
// and identifies no purchase. Principle XI's rule is about the amount OF A SALE.
// ─────────────────────────────────────────────────────────────────────────────

// TenantRuleMode says which of the two pricing rules is in force. Exactly one
// is, and the other is retained rather than cleared (FR-211).
type TenantRuleMode string

const (
	// TenantRuleMultiply prices a sale as floor(amount / step) * point.
	TenantRuleMultiply TenantRuleMode = "MULTIPLY"
	// TenantRuleConditions prices a sale as the highest matching reward.
	TenantRuleConditions TenantRuleMode = "CONDITIONS"
)

// TenantRuleOperator compares a sale amount against a rule's threshold.
//
// THE VALUES ARE ASCII SYMBOLS, and that is the stored form. The screen renders
// `>=` and `<=` as `≥` and `≤`; those glyphs are presentation and MUST NOT reach
// this type, the wire or the column. A confusable character inside an operator
// is invisible in a diff and in a log, and turns a pricing rule into one that
// silently matches nothing.
type TenantRuleOperator string

const (
	OpGreaterThan    TenantRuleOperator = ">"
	OpLessThan       TenantRuleOperator = "<"
	OpGreaterOrEqual TenantRuleOperator = ">="
	OpLessOrEqual    TenantRuleOperator = "<="
	OpEqualTo        TenantRuleOperator = "="
)

// TenantRuleOperators is the closed set, in the order an admin reads them.
var TenantRuleOperators = []TenantRuleOperator{
	OpGreaterThan, OpLessThan, OpGreaterOrEqual, OpLessOrEqual, OpEqualTo,
}

// Valid reports whether o is one of the five. Anything else is refused on write
// (FR-214) and matches nothing at award time.
func (o TenantRuleOperator) Valid() bool {
	for _, known := range TenantRuleOperators {
		if o == known {
			return true
		}
	}
	return false
}

// TenantRuleMultiplyConfig is `MULTIPLY` mode: every completed step of Amount
// earns Point (FR-212).
type TenantRuleMultiplyConfig struct {
	Amount decimal.Decimal `json:"amount"`
	Point  decimal.Decimal `json:"point"`
}

// TenantRuleCondition is one rule of `CONDITIONS` mode (FR-213).
//
// It has NO id and NO position. Resolution is by highest matching reward, so
// order carries no meaning, and persisting one would be storing a fact the
// resolution promises to ignore.
type TenantRuleCondition struct {
	Operator TenantRuleOperator `json:"operator"`
	Amount   decimal.Decimal    `json:"amount"`
	Point    decimal.Decimal    `json:"point"`
}

// TenantRule is the whole tenant pricing rule: both modes, and the selector.
//
// BOTH BRANCHES ARE ALWAYS POPULATED. `Mode` says which one prices a sale; the
// other is RETAINED, not applied. Holding them in one value is what makes
// FR-211's "a mode switch preserves what the other mode held" structural rather
// than a discipline someone has to remember — there is no write that can omit a
// branch, because there is no separate field to omit.
//
// PERSISTED IS NOT APPLIED. There is no configuration in which a sale is priced
// by Multiply and Conditions together, and no reading of this type that produces
// one.
type TenantRule struct {
	Mode       TenantRuleMode           `json:"mode"`
	Multiply   TenantRuleMultiplyConfig `json:"multiply"`
	Conditions []TenantRuleCondition    `json:"conditions"`
}

// Settings is one event's point configuration, seeded complete at event
// creation so there is no unconfigured state to handle.
type Settings struct {
	EventID           uuid.UUID
	TenantRule        TenantRule
	DefaultBoothAward decimal.Decimal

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

	// SocialPointsPerUpload is what one validated self-service submission
	// awards, and SocialUploadLimit is how many one visitor may make PER DAY,
	// refilling at midnight Asia/Jakarta (FR-216).
	//
	// CONFIGURED HERE, ENFORCED BY SPEC 028. This package stores and validates
	// the two numbers; the visitor upload flow, the ledger write and the ATOMIC
	// enforcement of the cap belong to the visitor-leaderboard feature. Storing
	// a cap is not enforcing one, and nothing in this package may be mistaken
	// for the enforcement — Principle XII makes that cap the only control on an
	// unverified point source.
	//
	// The period is FIXED at a day, so there is no period field beside the
	// limit: the design states "per day" and offers no selector.
	SocialPointsPerUpload decimal.Decimal
	SocialUploadLimit     int32

	// LeaderboardFrom and LeaderboardTo bound the ranking (FR-126). A nil bound
	// is UNBOUNDED on that side, which is the default all-time leaderboard —
	// a real configuration rather than an unset one.
	//
	// Half-open [from, to): an entry exactly on the upper bound belongs to the
	// next window, or two adjacent windows double-count the instant they share.
	LeaderboardFrom *time.Time
	LeaderboardTo   *time.Time
}

// PointsFor converts a transaction amount to points by the event's ACTIVE mode.
//
// The amount does not survive this call: it is a parameter, and no type in this
// package has a field to keep it in. See the block at the top of the file for
// where a sale's amount does and does not go.
func (s Settings) PointsFor(amount decimal.Decimal) decimal.Decimal {
	if s.TenantRule.Mode == TenantRuleConditions {
		return s.TenantRule.conditionsAward(amount)
	}
	// MULTIPLY is the default for anything else, deliberately. A mode outside
	// the two is already refused by validation and by a CHECK constraint, so
	// reaching here means the row was written around both — and falling back to
	// the rule every event is seeded with beats falling back to zero, which
	// would silently stop an event awarding and look like a configuration
	// mistake rather than a bug.
	return s.TenantRule.multiplyAward(amount)
}

// appliedMultiplyRule is the rule to STAMP on the ledger entry, or nils.
//
// It returns a value only in MULTIPLY mode. Under CONDITIONS there is no step
// and no points-per-step — the award is a threshold's reward, not an arithmetic
// over the amount — and stamping two numbers that did not produce the figure
// would make the ledger claim an arithmetic that never happened. That is the
// same reason a fixed booth award leaves both unset (see RecordAward), and the
// same reason an adjustment does.
//
// The cost is stated rather than hidden: a CONDITIONS sale's ledger entry does
// NOT record which rule priced it, so an admin editing the rules afterwards
// makes that figure unverifiable from the entry alone. The alternative — new
// columns holding a matched threshold — was not built, because FR-072 already
// guarantees the award itself is never re-evaluated, and the entry keeps the
// number that was granted.
func (s Settings) appliedMultiplyRule() (*decimal.Decimal, *decimal.Decimal) {
	if s.TenantRule.Mode == TenantRuleConditions {
		return nil, nil
	}
	amount := s.TenantRule.Multiply.Amount
	point := s.TenantRule.Multiply.Point
	return &amount, &point
}

// multiplyAward is floor(amount / step) * point, rounding DOWN to the completed
// step: Rp19.999 against a Rp10.000 step earns one step's points, not one and a
// bit. Partial steps earn nothing (FR-212).
func (r TenantRule) multiplyAward(amount decimal.Decimal) decimal.Decimal {
	if r.Multiply.Amount.LessThanOrEqual(decimal.Zero) {
		return decimal.Zero
	}
	steps := amount.Div(r.Multiply.Amount).Floor()
	return steps.Mul(r.Multiply.Point)
}

// conditionsAward is the HIGHEST reward among the rules the amount satisfies
// (FR-213).
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS IS A MAX, NOT A SORT, AND NOT A FIRST MATCH.
//
// Every rule is tested and there is no early exit. A sort plus "take the first"
// returns the same answer today, reads like precedence, and invites the next
// reader to "correct" the sort direction. An early exit IS first-match, which
// FR-213 rules out precisely because row order carries no meaning.
//
// Rewards are never SUMMED. Rp35.000 against "> 20.000 → 20" and "> 30.000 → 30"
// awards 30, not 50: the card is a tier ladder, and a spend reaches a tier and is
// paid at that tier.
//
// No match yields zero, and the sale is still RECORDED with a zero-delta ledger
// entry (FR-087). Zero is a safe starting value rather than a sentinel because
// FR-214 refuses negative rewards on write, so "the best of no rules" and "the
// best of rules that all award zero" are the same answer.
// ─────────────────────────────────────────────────────────────────────────────
func (r TenantRule) conditionsAward(amount decimal.Decimal) decimal.Decimal {
	best := decimal.Zero
	for _, condition := range r.Conditions {
		if condition.Matches(amount) && condition.Point.GreaterThan(best) {
			best = condition.Point
		}
	}
	return best
}

// Matches reports whether amount satisfies this rule's operator and threshold.
//
// An operator outside the closed set matches NOTHING. That is fail-closed on
// purpose: such a value cannot be written (FR-214, plus the column's CHECK), so
// reaching this branch means the row was written around both, and awarding
// points on an operator nobody can name is the worse of the two failures.
func (c TenantRuleCondition) Matches(amount decimal.Decimal) bool {
	cmp := amount.Cmp(c.Amount)
	switch c.Operator {
	case OpGreaterThan:
		return cmp > 0
	case OpLessThan:
		return cmp < 0
	case OpGreaterOrEqual:
		return cmp >= 0
	case OpLessOrEqual:
		return cmp <= 0
	case OpEqualTo:
		return cmp == 0
	default:
		return false
	}
}
