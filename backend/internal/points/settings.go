package points

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/internal/points/pointssql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// The event's point configuration, as an admin edits it (FR-065 to FR-074).

// SettingsWrite is a complete configuration. Every field is required except the
// award limit, whose nil is UNLIMITED rather than absent.
type SettingsWrite struct {
	// TenantRule is the WHOLE rule — both modes and the selector. It is written
	// as one value, so a save can never leave the mode and its rules disagreeing
	// (FR-211), and can never drop the branch the mode does not select.
	TenantRule        TenantRule
	DefaultBoothAward decimal.Decimal
	DefaultAwardLimit *int32
	// DefaultAwardPeriod is the GLOBAL every booth follows until it overrides
	// it. Never empty: the event inherits from nobody, so it has no "inherit"
	// state to express.
	DefaultAwardPeriod string

	// SocialPointsPerUpload and SocialUploadLimit configure the self-service
	// submission source (FR-216). Spec 028 enforces the cap; this only stores it.
	SocialPointsPerUpload decimal.Decimal
	SocialUploadLimit     int32
}

// `UsernamePrefix` WAS HERE, and moved to the event domain with its column
// (migration 000039). This package stored, validated and served it and never
// read it — the tell that it was never a point setting. Do not add it back:
// `events.username_prefix` is the one copy, and its validation belongs beside it.

// ValidateSettings enforces FR-073, and NAMES the offending value.
//
// ─────────────────────────────────────────────────────────────────────────────
// THESE RULES ARE NOT THE SAME RULE REPEATED, AND THE ASYMMETRY IS THE EASIEST
// THING HERE TO GET WRONG.
//
//   - multiply amount  — must be POSITIVE. Zero is a division by zero in
//     PointsFor, and negative would award points for spending less.
//   - multiply point   — may be ZERO. An event that awards nothing per rupiah is
//     a legitimate configuration, not an error.
//   - a condition's amount and point — may both be ZERO; neither may be
//     negative. "Spend anything, earn nothing" is a rule an organiser may write.
//   - booth award      — may be ZERO, for the same reason as the multiply point.
//   - award limit      — nil is UNLIMITED and valid; a stated limit must be at
//     least 1, because zero would be a booth that can never award, which
//     deactivating it already expresses.
//   - social award     — may be ZERO, same reason again.
//   - social limit     — may be ZERO, and that means submissions are switched
//     OFF. Unlike the award limit there is no "unlimited": Principle XII makes
//     this cap the only control on an unverified source, so uncapped is
//     deliberately not offered.
//
// So "must be positive" applies to exactly ONE value out of seven. A validator
// that treated them uniformly would refuse configurations the specification
// explicitly permits.
//
// AN EMPTY CONDITIONS LIST IS VALID (FR-214). It prices every sale at zero, and
// every sale is still recorded (FR-087). An organiser clearing the list is not
// an error state, and refusing it would strand them with no way to empty it.
// ─────────────────────────────────────────────────────────────────────────────
//
// Every refusal carries a field map, so the screen puts the message against the
// input that caused it rather than in a banner naming none of them. For a rule
// that means naming WHICH rule — `tenant_rule.conditions[1].operator` — because
// a refusal an admin cannot map to a row on screen is one they have to bisect.
func ValidateSettings(w *SettingsWrite) error {
	// NORMALISED BEFORE IT IS CHECKED, and this one is load-bearing rather than
	// tidy: a nil slice marshals to `null`, and the column CHECKs that
	// `conditions` is an ARRAY. Leaving it nil makes every MULTIPLY-only save
	// fail on a constraint, with a message no admin could act on.
	//
	// A pointer receiver exists for exactly this: the caller writes the
	// normalised value, so the document that reaches storage is the one that was
	// validated. `decodeTenantRule` does the same on the way back, so nil never
	// survives a round trip in either direction.
	if w.TenantRule.Conditions == nil {
		w.TenantRule.Conditions = []TenantRuleCondition{}
	}
	if err := validateTenantRule(w.TenantRule); err != nil {
		return err
	}
	if w.SocialPointsPerUpload.IsNegative() {
		return settingsRefusal("social_points_per_upload",
			"The points per upload must be zero or more.", "must be zero or more")
	}
	if w.SocialUploadLimit < 0 {
		return settingsRefusal("social_upload_limit",
			"The daily upload limit must be zero or more.", "must be zero or more")
	}
	if w.DefaultBoothAward.IsNegative() {
		return settingsRefusal("default_booth_award", "The booth award must be zero or more.",
			"must be zero or more")
	}
	if w.DefaultAwardLimit != nil && *w.DefaultAwardLimit < 1 {
		return settingsRefusal("default_award_limit", "The award limit must be unlimited or at least 1.",
			"must be unlimited or at least 1")
	}
	switch w.DefaultAwardPeriod {
	case PeriodLifetime, PeriodDay, PeriodWeek, PeriodMonth:
	default:
		return settingsRefusal("default_award_period",
			"Choose a reset period of lifetime, day, week or month.",
			"must be LIFETIME, DAY, WEEK or MONTH")
	}
	return nil
}

// validateTenantRule enforces FR-214 on the whole document.
//
// BOTH BRANCHES ARE CHECKED, whichever mode is active. That is not
// over-validation: the inactive branch is retained and becomes active the moment
// an admin flips the toggle (FR-211), so accepting a broken one now is only
// deferring the failure to the least convenient moment.
func validateTenantRule(r TenantRule) error {
	switch r.Mode {
	case TenantRuleMultiply, TenantRuleConditions:
	default:
		return settingsRefusal("tenant_rule.mode",
			"Choose either the multiply rule or the condition rules.",
			"must be MULTIPLY or CONDITIONS")
	}

	// The ONE value that must be positive: PointsFor divides by it.
	if r.Multiply.Amount.LessThanOrEqual(decimal.Zero) {
		return settingsRefusal("tenant_rule.multiply.amount",
			"The multiply amount must be greater than zero.", "must be greater than zero")
	}
	if r.Multiply.Point.IsNegative() {
		return settingsRefusal("tenant_rule.multiply.point",
			"The multiply points must be zero or more.", "must be zero or more")
	}

	for i, condition := range r.Conditions {
		field := fmt.Sprintf("tenant_rule.conditions[%d]", i)
		if !condition.Operator.Valid() {
			return settingsRefusal(field+".operator",
				fmt.Sprintf("Rule %d needs a comparison of >, <, >=, <= or =.", i+1),
				"must be >, <, >=, <= or =")
		}
		if condition.Amount.IsNegative() {
			return settingsRefusal(field+".amount",
				fmt.Sprintf("Rule %d's transaction value must be zero or more.", i+1),
				"must be zero or more")
		}
		if condition.Point.IsNegative() {
			return settingsRefusal(field+".point",
				fmt.Sprintf("Rule %d's reward points must be zero or more.", i+1),
				"must be zero or more")
		}
	}
	return nil
}

func settingsRefusal(field, message, detail string) error {
	return apperr.BadRequest(apperr.CodeValidation, message).
		WithData(map[string]string{field: detail})
}

// SaveSettings validates and writes an event's configuration.
//
// It applies FORWARD ONLY (FR-072). Nothing here re-evaluates an award already
// granted, and nothing could: every ledger entry records the rule that produced
// it (FR-104), precisely so that changing this row cannot retroactively alter
// what a past figure meant.
func (s *Service) SaveSettings(ctx context.Context, eventID, author uuid.UUID, w SettingsWrite) (Settings, error) {
	if err := ValidateSettings(&w); err != nil {
		return Settings{}, err
	}

	// One row, one UPDATE. The rule needs no second write, so there is no
	// ordering to get right and no half-saved state to reach — which is how
	// FR-211's "the mode and its rules are saved together" is enforced rather
	// than hoped for.
	encoded, err := json.Marshal(w.TenantRule)
	if err != nil {
		return Settings{}, fmt.Errorf("encode tenant rule: %w", err)
	}

	row, err := s.repo.queries.UpdateEventPointSettings(ctx, pointssql.UpdateEventPointSettingsParams{
		EventID:               eventID,
		TenantRule:            encoded,
		DefaultBoothAward:     w.DefaultBoothAward,
		DefaultAwardLimit:     w.DefaultAwardLimit,
		DefaultAwardPeriod:    w.DefaultAwardPeriod,
		SocialPointsPerUpload: w.SocialPointsPerUpload,
		SocialUploadLimit:     w.SocialUploadLimit,
		UpdatedBy:             author,
	})
	if err != nil {
		return Settings{}, fmt.Errorf("save point settings: %w", err)
	}

	rule, err := decodeTenantRule(row.TenantRule)
	if err != nil {
		return Settings{}, err
	}

	return Settings{
		EventID:               row.EventID,
		TenantRule:            rule,
		DefaultBoothAward:     row.DefaultBoothAward,
		DefaultAwardLimit:     row.DefaultAwardLimit,
		DefaultAwardPeriod:    row.DefaultAwardPeriod,
		SocialPointsPerUpload: row.SocialPointsPerUpload,
		SocialUploadLimit:     row.SocialUploadLimit,
	}, nil
}

// decodeTenantRule turns the stored document into the typed rule.
//
// A MALFORMED DOCUMENT IS AN ERROR, NEVER A ZERO VALUE. Returning an empty rule
// would price every sale at zero and read as a configuration mistake an admin
// went looking for, rather than as the bug it is.
func decodeTenantRule(raw []byte) (TenantRule, error) {
	var rule TenantRule
	if err := json.Unmarshal(raw, &rule); err != nil {
		return TenantRule{}, fmt.Errorf("decode tenant rule: %w", err)
	}
	if rule.Conditions == nil {
		// A nil slice and an empty one price identically, but the wire must
		// carry `[]` rather than `null` — a client rendering a rule table from
		// null is a crash, and the contract says the key is an array.
		rule.Conditions = []TenantRuleCondition{}
	}
	return rule, nil
}

// TotalsByTenant and TotalsByBooth serve the admin's organisation screens.
//
// TotalsByBooth has NO CALLER since 2026-09-07: FR-124 withdrew the
// awarded-point total from every booth surface, so `auth` stopped asking for it
// and the interface method it reached through is gone. Kept because it is this
// domain's own aggregate and the symmetric half of a pair — deleting one of two
// matching capabilities is a judgement for whoever next needs neither.
//
// They live here because the ledger lives here. `auth` displays them through an
// injected interface rather than reading these tables, which is Principle II in
// the direction it actually matters — the ledger's shape stays this domain's
// business.

// BoothAwardConfigs is every booth's resolved award configuration for one
// event, for the admin's management screen.
//
// It exposes the SAME resolution the award path enforces, from the same
// function, so a screen cannot state an allowance the booth does not honour.
func (s *Service) BoothAwardConfigs(ctx context.Context, eventID uuid.UUID) ([]BoothAward, error) {
	return s.repo.BoothAwardConfigs(ctx, eventID)
}

func (s *Service) TotalsByTenant(ctx context.Context, eventID uuid.UUID) (map[uuid.UUID]decimal.Decimal, error) {
	rows, err := s.repo.queries.TotalsByTenant(ctx, eventID)
	if err != nil {
		return nil, fmt.Errorf("totals by tenant: %w", err)
	}
	out := make(map[uuid.UUID]decimal.Decimal, len(rows))
	for _, row := range rows {
		if row.TenantID.Valid {
			out[row.TenantID.UUID] = row.Total
		}
	}
	return out, nil
}

func (s *Service) TotalsByBooth(ctx context.Context, eventID uuid.UUID) (map[uuid.UUID]decimal.Decimal, error) {
	rows, err := s.repo.queries.TotalsByBooth(ctx, eventID)
	if err != nil {
		return nil, fmt.Errorf("totals by booth: %w", err)
	}
	out := make(map[uuid.UUID]decimal.Decimal, len(rows))
	for _, row := range rows {
		if row.BoothID.Valid {
			out[row.BoothID.UUID] = row.Total
		}
	}
	return out, nil
}

// SeedEventSettings gives a new event the point configuration FR-074 promises.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS IS CALLED FROM `event` AND LIVES HERE.
//
// The row belongs to this domain and the moment belongs to that one: FR-074
// says the configuration is seeded COMPLETE at event creation, which is what
// lets every read assume a row exists rather than checking for NULL forever.
//
// `event` cannot import this repository (Principle II), so it declares the hop
// as an interface and cmd/api closes it. The TRANSACTION is passed in so the
// event and its settings commit together: an event that exists without them is
// exactly the state this fixes, and creating it in a second statement would
// reintroduce the window.
//
// It was missing entirely until 2026-09-02. Migration 000022 backfilled the
// events that existed when it ran and nothing seeded the ones created after, so
// every scan, sale and settings save on a NEW event answered 500. The Go tests
// did not catch it because they seed settings directly; the acceptance suite
// found it on the first scenario that created an event and tried to sell.
// ─────────────────────────────────────────────────────────────────────────────
// The TRANSACTION is a parameter, and it has to be: the event row does not
// exist outside it yet, so a seeder running on the pool is refused by the
// foreign key. That refusal is the constraint doing its job — the settings
// cannot precede the event they configure.
func (r *Repository) SeedEventSettings(ctx context.Context, tx pgx.Tx, eventID uuid.UUID) error {
	if err := r.WithTx(tx).queries.SeedEventPointSettings(ctx, eventID); err != nil {
		return fmt.Errorf("seed event point settings: %w", err)
	}
	return nil
}
