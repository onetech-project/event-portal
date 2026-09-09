package points

import (
	"context"
	"fmt"
	"regexp"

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
	StepAmount           decimal.Decimal
	PointsPerStep        decimal.Decimal
	MinTransactionAmount decimal.Decimal
	DefaultBoothAward    decimal.Decimal
	DefaultAwardLimit    *int32
	// DefaultAwardPeriod is the GLOBAL every booth follows until it overrides
	// it. Never empty: the event inherits from nobody, so it has no "inherit"
	// state to express.
	DefaultAwardPeriod string

	// UsernamePrefix begins every visitor handle at this event — `jive` gives
	// `jive_04817263` (spec 027). Empty means "leave it as the default", which
	// `ValidateSettings` turns into `user`.
	UsernamePrefix string
}

// ValidateSettings enforces FR-073, and NAMES the offending value.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE FOUR RULES ARE NOT THE SAME RULE FOUR TIMES, AND THE ASYMMETRY IS THE
// EASIEST THING HERE TO GET WRONG.
//
//   - step amount     — must be POSITIVE. Zero is a division by zero in
//     PointsFor, and negative would award points for spending less.
//   - points per step — may be ZERO. An event that awards nothing per rupiah is
//     a legitimate configuration, not an error.
//   - minimum amount  — may be ZERO. That is "no minimum".
//   - booth award     — may be ZERO, for the same reason as points per step.
//   - award limit     — nil is UNLIMITED and valid; a stated limit must be at
//     least 1, because zero would be a booth that can never award, which
//     deactivating it already expresses.
//   - username prefix — EMPTY is valid and means `user`, the default. It is the
//     one field a blank form should not refuse, because an organiser who has
//     no opinion about handles should not have to invent one.
//
// So "must be positive" applies to exactly one of the five. A validator that
// treated them uniformly would refuse three configurations the specification
// explicitly permits.
// ─────────────────────────────────────────────────────────────────────────────
//
// Every refusal carries a field map, so the screen puts the message against the
// input that caused it rather than in a banner naming none of them.
func ValidateSettings(w *SettingsWrite) error {
	// Normalised BEFORE it is checked, so an empty prefix becomes the default
	// rather than failing the pattern. A pointer receiver for exactly this: the
	// caller writes the normalised value, and a validator that silently
	// accepted "" would leave the column's CHECK to refuse it at the database
	// with a message no admin could act on.
	if w.UsernamePrefix == "" {
		w.UsernamePrefix = DefaultUsernamePrefix
	}

	if w.StepAmount.LessThanOrEqual(decimal.Zero) {
		return settingsRefusal("step_amount", "The step amount must be greater than zero.",
			"must be greater than zero")
	}
	if w.PointsPerStep.IsNegative() {
		return settingsRefusal("points_per_step", "The points per step must be zero or more.",
			"must be zero or more")
	}
	if w.MinTransactionAmount.IsNegative() {
		return settingsRefusal("min_transaction_amount", "The minimum transaction must be zero or more.",
			"must be zero or more")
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
	// The same pattern the column's CHECK enforces, checked HERE so the refusal
	// names the field and reaches the form. Reaching the database first would
	// surface a constraint violation as a 500.
	if !usernamePrefixPattern.MatchString(w.UsernamePrefix) {
		return settingsRefusal("username_prefix",
			"The handle prefix may use up to 20 letters, digits, hyphens or underscores.",
			"must match [A-Za-z0-9_-]{1,20}")
	}
	return nil
}

// DefaultUsernamePrefix is what a visitor handle starts with when the organiser
// has expressed no preference. It matches the column's DEFAULT, deliberately:
// two places state it, and they must not disagree.
const DefaultUsernamePrefix = "user"

// The column's CHECK, in Go. Kept identical on purpose — this one produces a
// message an admin can act on, and the column's is what makes it true.
var usernamePrefixPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,20}$`)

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

	row, err := s.repo.queries.UpdateEventPointSettings(ctx, pointssql.UpdateEventPointSettingsParams{
		EventID:              eventID,
		StepAmount:           w.StepAmount,
		PointsPerStep:        w.PointsPerStep,
		MinTransactionAmount: w.MinTransactionAmount,
		DefaultBoothAward:    w.DefaultBoothAward,
		DefaultAwardLimit:    w.DefaultAwardLimit,
		DefaultAwardPeriod:   w.DefaultAwardPeriod,
		UsernamePrefix:       w.UsernamePrefix,
		UpdatedBy:            author,
	})
	if err != nil {
		return Settings{}, fmt.Errorf("save point settings: %w", err)
	}

	return Settings{
		EventID:              row.EventID,
		StepAmount:           row.StepAmount,
		PointsPerStep:        row.PointsPerStep,
		MinTransactionAmount: row.MinTransactionAmount,
		DefaultBoothAward:    row.DefaultBoothAward,
		DefaultAwardLimit:    row.DefaultAwardLimit,
		DefaultAwardPeriod:   row.DefaultAwardPeriod,
		UsernamePrefix:       row.UsernamePrefix,
	}, nil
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
