package points

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/internal/points/pointssql"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// Repository is the only place that talks to the points tables.
type Repository struct {
	queries *pointssql.Queries
}

// NewRepository builds a repository over a pool or any other DBTX.
func NewRepository(dbtx pointssql.DBTX) *Repository {
	return &Repository{queries: pointssql.New(dbtx)}
}

// WithTx returns a repository bound to a transaction, so a caller inside
// db.InTx writes through the same connection its rollback would undo.
func (r *Repository) WithTx(tx pgx.Tx) *Repository {
	return &Repository{queries: pointssql.New(tx)}
}

// Settings reads an event's point configuration.
//
// It is seeded complete at event creation and backfilled for every pre-existing
// event, so a miss is a bug rather than a state to handle — and it is reported
// as one instead of being papered over with defaults, which would silently
// award points under a rule nobody configured.
// LeaderboardSocialAccount is the handle this event's mission asks visitors to
// follow, or "" when its organiser has marked none (spec 029 FR-080).
//
// NO ROWS IS AN ANSWER, not a failure: an event that has not chosen is the
// ordinary state of a new one, and the page says "our Instagram" for it. The
// partial unique index is what makes "the" account singular.
func (r *Repository) LeaderboardSocialAccount(ctx context.Context, eventID uuid.UUID) (string, error) {
	username, err := r.queries.LeaderboardSocialAccount(ctx, eventID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("leaderboard social account: %w", err)
	}
	if username == nil {
		return "", nil
	}
	return *username, nil
}

func (r *Repository) Settings(ctx context.Context, eventID uuid.UUID) (Settings, error) {
	row, err := r.queries.GetEventPointSettings(ctx, eventID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Settings{}, fmt.Errorf("%w: no point settings for event %s", ErrNotFound, eventID)
	}
	if err != nil {
		return Settings{}, fmt.Errorf("get point settings: %w", err)
	}
	// The tenant rule is stored as JSONB and arrives as bytes: sqlc's
	// `numeric -> decimal.Decimal` override maps COLUMNS and cannot reach inside
	// a document. Decoding here puts it at the same boundary as every other
	// row-to-domain mapping, which is where it belongs — `payments.raw_response`
	// is the existing precedent for a JSONB column in this codebase.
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
		LeaderboardFrom:       row.LeaderboardFrom,
		LeaderboardTo:         row.LeaderboardTo,
	}, nil
}

// EarningWindow is whether an event's leaderboard window admits a credit
// right now, and what the window is (spec 028 FR-275).
//
// The two booleans are PostgreSQL's answer, evaluated against its own `now()` —
// see the query for why that clock and no other. From and To are carried so a
// refusal can name the window without a second read.
type EarningWindow struct {
	From       *time.Time
	To         *time.Time
	NotYetOpen bool
	Closed     bool
}

// LeaderboardWindowState reads whether points may be earned at an event now.
//
// Call it on a repository bound by WithTx when the answer must be the crediting
// transaction's: inside one, `now()` is the instant the ledger entry receives.
// A miss is a bug for the reason Settings gives.
func (r *Repository) LeaderboardWindowState(ctx context.Context, eventID uuid.UUID) (EarningWindow, error) {
	row, err := r.queries.LeaderboardWindowState(ctx, eventID)
	if errors.Is(err, pgx.ErrNoRows) {
		return EarningWindow{}, fmt.Errorf("%w: no point settings for event %s", ErrNotFound, eventID)
	}
	if err != nil {
		return EarningWindow{}, fmt.Errorf("get leaderboard window state: %w", err)
	}
	return EarningWindow{
		From:       row.LeaderboardFrom,
		To:         row.LeaderboardTo,
		NotYetOpen: row.NotYetOpen,
		Closed:     row.Closed,
	}, nil
}

// RecordTenantSale writes the transaction row.
//
// Note the parameter list: no amount. The figure was validated and converted by
// the caller and does not travel this far — see config.go for why that is a
// storage guarantee rather than an oversight.
func (r *Repository) RecordTenantSale(ctx context.Context, eventID, tenantID, ticketID, cashierID uuid.UUID, amount, points decimal.Decimal) (uuid.UUID, error) {
	row, err := r.queries.RecordTenantTransaction(ctx, pointssql.RecordTenantTransactionParams{
		EventID:       eventID,
		TenantID:      tenantID,
		TicketID:      ticketID,
		RecordedBy:    cashierID,
		Amount:        amount,
		PointsAwarded: points,
	})
	if err != nil {
		return uuid.Nil, fmt.Errorf("record tenant transaction: %w", err)
	}
	return row.ID, nil
}

// Credit moves a visitor's balance and appends the ledger entry that explains
// it, in that order and in one transaction.
//
// The balance is upserted FIRST so its returned value is the authoritative
// running total under the row lock, and that value is what the ledger records
// as `balance_after`. Computing it the other way round — reading a balance,
// appending, then writing the sum back — is the read-then-write Principle XI
// forbids, and two concurrent credits would lose one of each other.
func (r *Repository) Credit(ctx context.Context, entry Entry, visitorName string) (Entry, error) {
	balance, err := r.queries.UpsertVisitorBalance(ctx, pointssql.UpsertVisitorBalanceParams{
		EventID:     entry.EventID,
		Email:       entry.Email,
		VisitorName: optional(visitorName),
		Balance:     entry.Delta,
	})
	if err != nil {
		return Entry{}, fmt.Errorf("move visitor balance: %w", err)
	}

	row, err := r.queries.AppendLedgerEntry(ctx, pointssql.AppendLedgerEntryParams{
		EventID:              entry.EventID,
		Email:                entry.Email,
		TicketID:             nullUUID(entry.TicketID),
		Source:               entry.Source,
		TenantID:             nullUUID(entry.TenantID),
		BoothID:              nullUUID(entry.BoothID),
		Delta:                entry.Delta,
		BalanceAfter:         balance,
		CreatedBy:            nullUUID(entry.CreatedBy),
		TransactionID:        nullUUID(entry.TransactionID),
		AppliedStepAmount:    nullDecimal(entry.AppliedStepAmount),
		AppliedPointsPerStep: nullDecimal(entry.AppliedPointsPerStep),
		Reason:               optional(entry.Reason),
		// NULL on every path but a reversal. When it is set, the partial unique
		// index is what decides whether this INSERT is allowed to happen at all.
		ReversesLedgerEntryID: nullUUID(entry.Reverses),
		StorySubmissionID:     nullUUID(entry.StorySubmissionID),
	})
	if err != nil {
		// A 23505 here is NOT a fault: it is the answer to "may this award be
		// reversed again?", asked by writing rather than by looking first
		// (FR-186, Principle XI). The caller translates it; wrapping would hide
		// the code errors.As needs.
		if isUniqueViolation(err) {
			return Entry{}, err
		}
		return Entry{}, fmt.Errorf("append ledger entry: %w", err)
	}

	entry.ID = row.ID
	entry.CreatedAt = row.CreatedAt
	entry.BalanceAfter = row.BalanceAfter
	return entry, nil
}

// ConsumeProofs attaches uploads to the sale that justifies them.
//
// Until this runs they are orphans: invisible to every surface and eligible for
// the sweeper. It returns how many were actually claimed, which is how a caller
// notices it was handed an id belonging to somebody else's upload — the WHERE
// clause simply matches nothing rather than raising.
//
// The claim is scoped to TENANT_PROOF as well as to the ids. Without that, an id
// belonging to a brand asset could be claimed by a sale: the ids are opaque
// UUIDs, and nothing else in the statement would notice.
func (r *Repository) ConsumeProofs(ctx context.Context, transactionID uuid.UUID, uploadIDs []uuid.UUID, sizeBytes *int64) (int64, error) {
	if len(uploadIDs) == 0 {
		return 0, nil
	}
	n, err := r.queries.ClaimUploads(ctx, pointssql.ClaimUploadsParams{
		RefID:         uuid.NullUUID{UUID: transactionID, Valid: true},
		FileSizeBytes: sizeBytes,
		Column3:       uploadIDs,
		TypeID:        int16(objectstore.TypeTenantProof),
	})
	if err != nil {
		return 0, fmt.Errorf("claim proof uploads: %w", err)
	}
	return n, nil
}

// CreateUpload records the intent to upload, before the object exists.
//
// It takes NO event and NO tenant, and that is the change rather than an
// oversight: both are still needed to build the object key and both live there,
// but neither is a column any more. `ref_id` is left NULL — the row is not
// claimed by anything yet, and that NULL is the whole orphan test.
func (r *Repository) CreateUpload(ctx context.Context, objectKey string, uploadType objectstore.Type, createdBy uuid.UUID, contentType string) (uuid.UUID, error) {
	row, err := r.queries.CreateUpload(ctx, pointssql.CreateUploadParams{
		ObjectKey:   objectKey,
		TypeID:      int16(uploadType),
		CreatedBy:   uuid.NullUUID{UUID: createdBy, Valid: true},
		ContentType: contentType,
	})
	if err != nil {
		return uuid.Nil, fmt.Errorf("create upload: %w", err)
	}
	return row.ID, nil
}

// CreateVisitorUpload records a visitor's intent to upload one story proof.
//
// The uploader is the canonical EMAIL, not a staff user — a visitor has no
// users row (spec 029). Like CreateUpload, ref_id stays NULL until a submission
// claims the row, and that NULL is what the sweeper reads.
func (r *Repository) CreateVisitorUpload(ctx context.Context, objectKey string, uploadType objectstore.Type, email, contentType string) (uuid.UUID, error) {
	row, err := r.queries.CreateVisitorUpload(ctx, pointssql.CreateVisitorUploadParams{
		ObjectKey:       objectKey,
		TypeID:          int16(uploadType),
		UploadedByEmail: &email,
		ContentType:     contentType,
	})
	if err != nil {
		return uuid.Nil, fmt.Errorf("create visitor upload: %w", err)
	}
	return row.ID, nil
}

// DeleteOrphanUploads removes every intent row still unclaimed at `before`,
// returning the object keys so the objects can follow.
//
// The rows go FIRST and the objects after, never the reverse. A key removed
// from the store while its row survives is an upload that resolves to a 404 for
// the rest of its life; a row removed while its object survives is a byte of
// rubbish the next sweep cannot see — which is the failure worth having, and
// the one T118's "listing disabled" bucket policy keeps from being enumerable.
func (r *Repository) DeleteOrphanUploads(ctx context.Context, before time.Time) ([]string, error) {
	keys, err := r.queries.DeleteOrphanUploads(ctx, before)
	if err != nil {
		return nil, fmt.Errorf("delete orphan uploads: %w", err)
	}
	return keys, nil
}

// EventOwning resolves which event an upload belongs to, for FR-093/FR-094's
// "staff of the owning event" check.
//
// ─────────────────────────────────────────────────────────────────────────────
// RESOLVED, NOT READ, AND NEVER PARSED OUT OF THE KEY.
//
// `uploads` deliberately carries no event_id: three id columns was one too many
// and `ref_id` means what CLAIMED the upload, not who owns it. So the event is
// derived from the type — for a brand asset `ref_id` IS the event, for a proof
// it is reached through the transaction.
//
// The object key does contain the event id, and using it would be quicker. It is
// not used, on purpose: a key is chosen to be unguessable and to select a
// storage prefix, and treating it as a parseable authorization record would turn
// any future change to the key format into a privilege change.
// ─────────────────────────────────────────────────────────────────────────────
//
// An unclaimed upload belongs to nobody yet and resolves to ErrNotFound, which
// is the correct answer: there is no owner to check a reader against.
func (r *Repository) EventOwning(ctx context.Context, upload Upload) (uuid.UUID, error) {
	if upload.RefID == nil {
		return uuid.Nil, fmt.Errorf("%w: upload %s is unclaimed", ErrNotFound, upload.ID)
	}

	switch upload.Type {
	case objectstore.TypeEventBanner, objectstore.TypeEventLogo:
		return *upload.RefID, nil
	case objectstore.TypeTenantProof:
		eventID, err := r.queries.EventOfTransaction(ctx, *upload.RefID)
		if errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, fmt.Errorf("%w: no transaction %s", ErrNotFound, *upload.RefID)
		}
		if err != nil {
			return uuid.Nil, fmt.Errorf("resolve event of transaction: %w", err)
		}
		return eventID, nil
	case objectstore.TypeStoryFollowEvent, objectstore.TypeStoryFollowPlatform, objectstore.TypeStoryProof:
		eventID, err := r.queries.EventOfStorySubmission(ctx, *upload.RefID)
		if errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, fmt.Errorf("%w: no story submission %s", ErrNotFound, *upload.RefID)
		}
		if err != nil {
			return uuid.Nil, fmt.Errorf("resolve event of story submission: %w", err)
		}
		return eventID, nil
	default:
		// A type added to master_upload_type without a case here fails loudly
		// rather than defaulting to some event, which would be an authorization
		// answer nobody chose.
		return uuid.Nil, fmt.Errorf("%w: %d", objectstore.ErrUnknownType, upload.Type)
	}
}

// Upload reads one upload row.
func (r *Repository) Upload(ctx context.Context, id uuid.UUID) (Upload, error) {
	row, err := r.queries.GetUpload(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Upload{}, fmt.Errorf("%w: no upload %s", ErrNotFound, id)
	}
	if err != nil {
		return Upload{}, fmt.Errorf("get upload: %w", err)
	}
	return Upload{
		ID:            row.ID,
		ObjectKey:     row.ObjectKey,
		Type:          objectstore.Type(row.TypeID),
		RefID:         refOf(row.RefID),
		ContentType:   row.ContentType,
		FileSizeBytes: row.FileSizeBytes,
		CreatedAt:     row.CreatedAt,
	}, nil
}

// SupersedeBrandAsset removes the row a replacement supersedes and returns its
// object key, so the object can be deleted after the transaction commits.
//
// Runs BEFORE the replacement is claimed: `uploads_one_live_brand_asset` would
// otherwise refuse the claim, which is the constraint working rather than an
// obstacle to route around.
func (r *Repository) SupersedeBrandAsset(ctx context.Context, uploadType objectstore.Type, eventID uuid.UUID) ([]string, error) {
	keys, err := r.queries.SupersedeBrandAsset(ctx, pointssql.SupersedeBrandAssetParams{
		TypeID: int16(uploadType),
		RefID:  uuid.NullUUID{UUID: eventID, Valid: true},
	})
	if err != nil {
		return nil, fmt.Errorf("supersede brand asset: %w", err)
	}
	return keys, nil
}

func refOf(v uuid.NullUUID) *uuid.UUID {
	if !v.Valid {
		return nil
	}
	id := v.UUID
	return &id
}

// BoothConfig reads what one booth awards and how often it may award it.
//
// The two nullables in that row mean OPPOSITE things and the query already
// treats them differently, so this method must not flatten them: `award_points`
// arrives resolved against the event default (a booth that overrides nothing
// still awards something), while `Limit` stays nil-for-unlimited. Collapsing
// the second to a number would invent a limit that does not exist.
func (r *Repository) BoothConfig(ctx context.Context, boothID uuid.UUID) (BoothAward, error) {
	row, err := r.queries.GetBoothAwardConfig(ctx, boothID)
	if errors.Is(err, pgx.ErrNoRows) {
		return BoothAward{}, fmt.Errorf("%w: no booth %s", ErrNotFound, boothID)
	}
	if err != nil {
		return BoothAward{}, fmt.Errorf("get booth award config: %w", err)
	}
	limit, err := resolveLimit(row.AwardLimitMode, row.BoothAwardLimit, row.DefaultAwardLimit)
	if err != nil {
		return BoothAward{}, err
	}
	return BoothAward{
		BoothID:  row.ID,
		EventID:  row.EventID,
		Name:     row.Name,
		IsActive: row.IsActive,
		Points:   row.AwardPoints,
		Limit:    limit,
		Period:   row.AwardPeriod,
	}, nil
}

// resolveLimit applies FR-070's inheritance to a booth's award limit.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE ONE PLACE THIS RULE EXISTS, AND IT HAS TO STAY THAT WAY.
//
// The admin screen shows what a booth grants and the till enforces it. If those
// two ever computed it separately they would eventually disagree, and the
// symptom is the worst kind: a screen that confidently states an allowance the
// booth does not actually honour. So the `auth` domain does not compute this —
// it asks this domain through an interface, exactly as it does for point
// totals.
//
// Note that nil is returned for UNLIMITED and for nothing else. INHERIT with an
// event limit of nil is also unlimited, because that is what the event said.
// ─────────────────────────────────────────────────────────────────────────────
func resolveLimit(mode string, boothLimit, eventLimit *int32) (*int32, error) {
	switch mode {
	case LimitInherit:
		return eventLimit, nil
	case LimitUnlimited:
		return nil, nil
	case LimitFixed:
		// A FIXED mode with no number is a limit nobody set. The table
		// constraint refuses it, so reaching here means the constraint was
		// dropped — report it rather than silently treating it as unlimited,
		// which is the most permissive reading of a broken row.
		if boothLimit == nil {
			return nil, fmt.Errorf("%w: booth limit is FIXED with no value", ErrNotFound)
		}
		return boothLimit, nil
	default:
		return nil, fmt.Errorf("%w: unknown award limit mode %q", ErrNotFound, mode)
	}
}

// BoothAwardConfigs is every booth's resolved configuration for one event.
//
// Serves the admin's booth list. Same resolution as the single-booth read, by
// construction rather than by convention — see resolveLimit.
func (r *Repository) BoothAwardConfigs(ctx context.Context, eventID uuid.UUID) ([]BoothAward, error) {
	rows, err := r.queries.ListBoothAwardConfigs(ctx, eventID)
	if err != nil {
		return nil, fmt.Errorf("list booth award configs: %w", err)
	}

	out := make([]BoothAward, 0, len(rows))
	for _, row := range rows {
		limit, err := resolveLimit(row.AwardLimitMode, row.BoothAwardLimit, row.DefaultAwardLimit)
		if err != nil {
			return nil, err
		}
		out = append(out, BoothAward{
			BoothID: row.ID, EventID: row.EventID, Name: row.Name,
			IsActive: row.IsActive, Points: row.AwardPoints,
			Override: nullableDecimal(row.AwardOverride),
			Limit:    limit, LimitMode: row.AwardLimitMode, Period: row.AwardPeriod,
		})
	}
	return out, nil
}

// AwardedAtBooth is how many times this booth has already awarded this ticket.
//
// FOR DISPLAY ONLY. Nothing may decide from it whether another award is
// permitted — that is ClaimBoothAward's job and the database's alone. Deciding
// here would be exactly the read-then-write the guard exists to replace, and it
// would look correct in every sequential test.
func (r *Repository) AwardedAtBooth(ctx context.Context, boothID, ticketID uuid.UUID, periodStart time.Time) (int32, error) {
	n, err := r.queries.CountBoothTicketAwards(ctx, pointssql.CountBoothTicketAwardsParams{
		BoothID: boothID, TicketID: ticketID, PeriodStart: dateOf(periodStart),
	})
	if err != nil {
		return 0, fmt.Errorf("count booth ticket awards: %w", err)
	}
	return n, nil
}

// ClaimBoothAward takes one award against this (booth, ticket) pair, or reports
// that the booth's limit is spent.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE VERDICT IS THE ROW COUNT, AND THAT IS THE WHOLE DESIGN.
//
// No count is read into Go first. A read-then-write would let two concurrent
// scans of the same ticket both observe "1 of 2 used" and both proceed — the
// farming hole the per-ticket limit exists to close. Instead one statement
// inserts-or-increments under a guard, and `pgx.ErrNoRows` means the guard
// refused. The shape mirrors event.CheckAndDeductQuota, which resists
// overselling the same way.
//
// `limit` nil is unlimited and is passed through as SQL NULL, which the guard
// reads as "always permitted" — so N=1, N>1 and unlimited are one statement
// rather than three branches that could disagree.
//
// The returned count is the ticket's tally AT THIS BOOTH after the claim, which
// is what a refusal message and a receipt both need.
// ─────────────────────────────────────────────────────────────────────────────
func (r *Repository) ClaimBoothAward(ctx context.Context, boothID, ticketID uuid.UUID, periodStart time.Time, limit *int32) (int32, error) {
	count, err := r.queries.ClaimBoothAward(ctx, pointssql.ClaimBoothAwardParams{
		BoothID:     boothID,
		TicketID:    ticketID,
		PeriodStart: dateOf(periodStart),
		AwardLimit:  limit,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrAwardLimitReached
	}
	if err != nil {
		return 0, fmt.Errorf("claim booth award: %w", err)
	}
	return count, nil
}

// GamesPlayed is a ticket's award total across EVERY booth (FR-097).
//
// Derived, never stored. A `tickets.game_count` column would be wrong twice
// over: it would put one counter per ticket where the limit needs one per
// (booth, ticket), so a visitor who played one activity would be refused at
// every other booth — and it would have this domain writing into a `ticket`
// domain table, which Principle II forbids. Deriving it means the number shown
// and the limit enforced read the same rows and cannot drift.
func (r *Repository) GamesPlayed(ctx context.Context, ticketID uuid.UUID) (int64, error) {
	n, err := r.queries.CountTicketAwards(ctx, ticketID)
	if err != nil {
		return 0, fmt.Errorf("count ticket awards: %w", err)
	}
	return n, nil
}

// TotalsByEmail sums the ledger per address, which is what rebuilds a cached
// ranking and what a reconciliation checks it against. The ledger is the
// authority; nothing here reads the cache to answer.
// A nil bound is unbounded on that side, which is how the all-time ranking asks
// for everything without a sentinel date nobody can read.
func (r *Repository) TotalsByEmail(ctx context.Context, eventID uuid.UUID, from, to *time.Time) ([]Balance, error) {
	// pgtype rather than *time.Time: the query casts these to timestamptz, and
	// sqlc's nullable-timestamptz override does not reach a cast expression. The
	// conversion is here rather than in the query so the domain keeps a signature
	// a caller can read.
	rows, err := r.queries.SumLedgerByEmail(ctx, pointssql.SumLedgerByEmailParams{
		EventID: eventID,
		From:    timestamptz(from),
		To:      timestamptz(to),
	})
	if err != nil {
		return nil, fmt.Errorf("sum ledger by email: %w", err)
	}

	out := make([]Balance, 0, len(rows))
	for _, row := range rows {
		out = append(out, Balance{EventID: eventID, Email: row.Email, Points: row.Total})
	}
	return out, nil
}

// timestamptz converts an optional bound; a nil one is SQL NULL, which the
// query reads as "do not filter on this side".
func timestamptz(t *time.Time) pgtype.Timestamptz {
	if t == nil {
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: *t, Valid: true}
}

func nullUUID(v *uuid.UUID) uuid.NullUUID {
	if v == nil {
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: *v, Valid: true}
}

func nullDecimal(v *decimal.Decimal) decimal.NullDecimal {
	if v == nil {
		return decimal.NullDecimal{}
	}
	return decimal.NullDecimal{Decimal: *v, Valid: true}
}

func optional(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// dateOf carries a period label into a DATE column.
//
// The value is a calendar date, not an instant — PeriodStart computed it from
// the Jakarta calendar and returned it zoneless on purpose, so nothing here
// re-interprets it into a different day.
func dateOf(t time.Time) pgtype.Date {
	return pgtype.Date{Time: t, Valid: true}
}

// nullableDecimal unwraps an optional numeric column.
func nullableDecimal(v decimal.NullDecimal) *decimal.Decimal {
	if !v.Valid {
		return nil
	}
	d := v.Decimal
	return &d
}

// TotalsByEmailWithTimes reads the ranking's PARTICIPANTS inside a window: every
// address with an in-window ledger entry, and every address the gate has
// admitted, on zero (spec 029 FR-008, research R26 — Constitution v9.0.0).
//
// The instant is the tie-break (FR-129) and cannot be recovered from a total, so
// it is aggregated alongside rather than looked up afterwards — a second query
// would see a different set of rows if an award landed in between.
//
// An admission with no recorded moment arrives as the ZERO time, which both
// sorts rank after every dated instant. Read literally a zero time is before
// everything, so that rule is what keeps it from ranking first.
func (r *Repository) TotalsByEmailWithTimes(ctx context.Context, eventID uuid.UUID, from, to *time.Time) ([]RankedEmail, error) {
	rows, err := r.queries.RankingTotals(ctx, pointssql.RankingTotalsParams{
		EventID: eventID,
		From:    timestamptz(from),
		To:      timestamptz(to),
	})
	if err != nil {
		return nil, fmt.Errorf("ranking totals: %w", err)
	}

	out := make([]RankedEmail, 0, len(rows))
	for _, row := range rows {
		out = append(out, RankedEmail{Email: row.Email, Points: row.Total, LastAt: instantOrZero(row.LastAt)})
	}
	return out, nil
}

// instantOrZero reads a nullable instant, with NULL as the zero time — the
// undated admission (FR-009).
func instantOrZero(t pgtype.Timestamptz) time.Time {
	if !t.Valid {
		return time.Time{}
	}
	return t.Time
}

// StorySubmission is a recorded claim of the Instagram Story mission.
type StorySubmission struct {
	ID          uuid.UUID
	SubmittedAt time.Time
}

// ErrStoryAllowanceSpent reports that the visitor has used today's allowance —
// no row came back from the conditional upsert (spec 029 FR-058, research R12).
var ErrStoryAllowanceSpent = errors.New("points: story allowance spent for the day")

// ClaimStoryAllowance takes one slot of a visitor's daily allowance, or reports
// ErrStoryAllowanceSpent. The claim is the CAP: nothing counts first.
func (r *Repository) ClaimStoryAllowance(ctx context.Context, eventID uuid.UUID, email string, day time.Time, limit int32) (int32, error) {
	used, err := r.queries.ClaimStoryAllowance(ctx, pointssql.ClaimStoryAllowanceParams{
		EventID:    eventID,
		Email:      CanonicalEmail(email),
		Day:        dateOf(day),
		DailyLimit: limit,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrStoryAllowanceSpent
	}
	if err != nil {
		return 0, fmt.Errorf("claim story allowance: %w", err)
	}
	return used, nil
}

// ErrStoryLinkTaken reports that this story has already been claimed at this
// event, by anybody — the unique index refused the row (FR-062).
var ErrStoryLinkTaken = errors.New("points: story link already submitted")

// InsertStorySubmission records the claim. `link` and `key` are both nil when
// no link was given, which the table's paired CHECK requires.
func (r *Repository) InsertStorySubmission(ctx context.Context, eventID uuid.UUID, email string, link, key *string, award decimal.Decimal, day time.Time) (StorySubmission, error) {
	row, err := r.queries.InsertStorySubmission(ctx, pointssql.InsertStorySubmissionParams{
		EventID:       eventID,
		Email:         CanonicalEmail(email),
		StoryLink:     link,
		StoryLinkKey:  key,
		PointsAwarded: award,
		JakartaDay:    dateOf(day),
	})
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && isUniqueViolation(err) &&
		pgErr.ConstraintName == "story_submissions_one_per_link" {
		return StorySubmission{}, ErrStoryLinkTaken
	}
	if err != nil {
		return StorySubmission{}, fmt.Errorf("insert story submission: %w", err)
	}
	return StorySubmission{ID: row.ID, SubmittedAt: row.SubmittedAt}, nil
}

// ClaimStoryUpload attaches one minted proof to its submission, and reports
// whether it matched. False means the id was another visitor's, another
// event's, another role's, or already claimed — every one of which the caller
// turns into the same refusal, because none of them may credit a submission.
func (r *Repository) ClaimStoryUpload(ctx context.Context, submissionID, uploadID, eventID uuid.UUID, uploadType objectstore.Type, email string, sizeBytes *int64) (bool, error) {
	canonical := CanonicalEmail(email)
	n, err := r.queries.ClaimStoryUpload(ctx, pointssql.ClaimStoryUploadParams{
		SubmissionID:    uuid.NullUUID{UUID: submissionID, Valid: true},
		FileSizeBytes:   sizeBytes,
		ID:              uploadID,
		TypeID:          int16(uploadType),
		UploadedByEmail: &canonical,
		EventID:         eventID.String(),
	})
	if err != nil {
		return false, fmt.Errorf("claim story upload: %w", err)
	}
	return n == 1, nil
}

// ErrUsernameTaken reports that somebody else at this event already holds the
// name, compared case-insensitively — the unique index refused the write.
var ErrUsernameTaken = errors.New("points: username taken at this event")

// ErrUsernameShape reports that the name is not one the table will hold: too
// short or long, a disallowed character, untrimmed, or shaped like a default
// name. The CHECK is the refusal (spec 029 FR-035).
var ErrUsernameShape = errors.New("points: username has an unacceptable shape")

// SetVisitorUsername records the name a visitor chose, replacing any earlier
// one. Both refusals come from the database rather than from a read.
func (r *Repository) SetVisitorUsername(ctx context.Context, eventID uuid.UUID, email, username string) (string, error) {
	saved, err := r.queries.UpsertVisitorUsername(ctx, pointssql.UpsertVisitorUsernameParams{
		EventID:  eventID,
		Email:    CanonicalEmail(email),
		Username: username,
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) {
			switch {
			case isUniqueViolation(err) && pgErr.ConstraintName == "visitor_usernames_unique_per_event":
				return "", ErrUsernameTaken
			case pgErr.Code == "23514" && pgErr.ConstraintName == "visitor_usernames_shape":
				return "", ErrUsernameShape
			}
		}
		return "", fmt.Errorf("set visitor username: %w", err)
	}
	return saved, nil
}

// ClearVisitorUsername removes a visitor's chosen name, returning them to their
// own default handle. It reports whether there was one to remove — the caller
// treats both as success, because "already reset" is the state asked for.
func (r *Repository) ClearVisitorUsername(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	n, err := r.queries.DeleteVisitorUsername(ctx, pointssql.DeleteVisitorUsernameParams{
		EventID: eventID,
		Email:   CanonicalEmail(email),
	})
	if err != nil {
		return false, fmt.Errorf("clear visitor username: %w", err)
	}
	return n == 1, nil
}

// StorySubmissionRow is one row of Story Management's list.
type StorySubmissionRow struct {
	ID            uuid.UUID
	EventID       uuid.UUID
	EventName     string
	SubmittedAt   time.Time
	Email         string
	VisitorName   string
	Username      string
	StoryLink     *string
	PointsAwarded decimal.Decimal
}

// StorySubmissionFilter is what Story Management is looking at: one event or
// every event, a search, and a page.
type StorySubmissionFilter struct {
	// EventID is nil for a Super Admin who has not narrowed to an event.
	EventID *uuid.UUID
	Query   string
	Limit   int
	Offset  int
}

// ListStorySubmissions reads one page of active submissions, newest first,
// with the total the pager needs.
func (r *Repository) ListStorySubmissions(ctx context.Context, filter StorySubmissionFilter) ([]StorySubmissionRow, int64, error) {
	rows, err := r.queries.ListStorySubmissions(ctx, pointssql.ListStorySubmissionsParams{
		EventID:   uuidOrNil(filter.EventID),
		Query:     textOrNil(filter.Query),
		RowLimit:  int32(filter.Limit),
		RowOffset: int32(filter.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list story submissions: %w", err)
	}

	out := make([]StorySubmissionRow, 0, len(rows))
	var total int64
	for _, row := range rows {
		total = row.Total
		out = append(out, StorySubmissionRow{
			ID: row.ID, EventID: row.EventID, EventName: row.EventName,
			SubmittedAt: row.SubmittedAt, Email: row.Email, VisitorName: row.VisitorName,
			Username: row.Username, StoryLink: row.StoryLink, PointsAwarded: row.PointsAwarded,
		})
	}
	return out, total, nil
}

// StorySubmissionForReversal locks the submission a member of staff is deleting
// and returns the ledger entry that credited it. ErrNotFound when it does not
// exist, belongs to another event, or has already been deleted.
func (r *Repository) StorySubmissionForReversal(ctx context.Context, eventID *uuid.UUID, id uuid.UUID) (ReversibleSubmission, error) {
	row, err := r.queries.StorySubmissionForReversal(ctx, pointssql.StorySubmissionForReversalParams{
		ID: id, EventID: uuidOrNil(eventID),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ReversibleSubmission{}, ErrNotFound
	}
	if err != nil {
		return ReversibleSubmission{}, fmt.Errorf("story submission for reversal: %w", err)
	}
	return ReversibleSubmission{
		ID: row.ID, EventID: row.EventID, Email: row.Email,
		PointsAwarded: row.PointsAwarded, CreditEntryID: row.CreditEntryID,
	}, nil
}

// ReversibleSubmission is an active submission and the credit that will be
// reversed with it.
type ReversibleSubmission struct {
	ID            uuid.UUID
	EventID       uuid.UUID
	Email         string
	PointsAwarded decimal.Decimal
	CreditEntryID uuid.UUID
}

// MarkStorySubmissionDeleted stamps who removed it and when, and reports
// whether it was still active. The row itself stays.
func (r *Repository) MarkStorySubmissionDeleted(ctx context.Context, id, deletedBy uuid.UUID) (bool, error) {
	n, err := r.queries.MarkStorySubmissionDeleted(ctx, pointssql.MarkStorySubmissionDeletedParams{
		ID: id, DeletedBy: uuid.NullUUID{UUID: deletedBy, Valid: true},
	})
	if err != nil {
		return false, fmt.Errorf("mark story submission deleted: %w", err)
	}
	return n == 1, nil
}

// StoryProofKeys are the stored objects behind one submission, by role.
func (r *Repository) StoryProofKeys(ctx context.Context, eventID *uuid.UUID, id uuid.UUID) ([]StoredProof, error) {
	rows, err := r.queries.StorySubmissionProofs(ctx, pointssql.StorySubmissionProofsParams{
		ID: id, EventID: uuidOrNil(eventID),
	})
	if err != nil {
		return nil, fmt.Errorf("story submission proofs: %w", err)
	}
	out := make([]StoredProof, 0, len(rows))
	for _, row := range rows {
		out = append(out, StoredProof{
			ID: row.ID, ObjectKey: row.ObjectKey, Type: objectstore.Type(row.TypeID),
		})
	}
	return out, nil
}

// StoredProof is one stored object and which of the three roles it fills.
type StoredProof struct {
	ID        uuid.UUID
	ObjectKey string
	Type      objectstore.Type
}

// uuidOrNil renders an optional id for a `sqlc.narg` uuid parameter.
func uuidOrNil(id *uuid.UUID) uuid.NullUUID {
	if id == nil {
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: *id, Valid: true}
}

// textOrNil renders an empty search as "no filter" rather than as an empty
// pattern, which would match nothing.
func textOrNil(value string) *string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}

// VisitorWindowTotal is one visitor's total inside the leaderboard window — the
// ranking's own figure for them, read without ranking anyone (spec 029 R8).
func (r *Repository) VisitorWindowTotal(ctx context.Context, eventID uuid.UUID, email string, from, to *time.Time) (decimal.Decimal, error) {
	total, err := r.queries.VisitorWindowTotal(ctx, pointssql.VisitorWindowTotalParams{
		EventID: eventID,
		Email:   CanonicalEmail(email),
		From:    timestamptz(from),
		To:      timestamptz(to),
	})
	if err != nil {
		return decimal.Zero, fmt.Errorf("visitor window total: %w", err)
	}
	return total, nil
}

// VisitorAllowanceUsed is how many story submissions a visitor has claimed on
// the Jakarta day `day` labels (a PeriodStart(PeriodDay, …) date). 0 when none.
func (r *Repository) VisitorAllowanceUsed(ctx context.Context, eventID uuid.UUID, email string, day time.Time) (int32, error) {
	used, err := r.queries.VisitorAllowanceUsed(ctx, pointssql.VisitorAllowanceUsedParams{
		EventID: eventID,
		Email:   CanonicalEmail(email),
		Day:     dateOf(day),
	})
	if err != nil {
		return 0, fmt.Errorf("visitor allowance used: %w", err)
	}
	return used, nil
}

// LeaderboardQuery is one page of a searched ranking.
//
// Skip is how many top positions the podium already holds — 3 in practice
// (FR-172), and a field rather than a constant because the query has no opinion
// about how many the screen shows.
type LeaderboardQuery struct {
	From, To *time.Time
	Query    string
	Skip     int
	Limit    int
	Offset   int
}

// RankedPage is a page of standings plus how many rows the filter matched.
//
// Matched is the count AFTER the search and AFTER the skip, because that is
// what a pager divides into pages. Reporting the unfiltered total would draw a
// pager whose last pages are empty.
type RankedPage struct {
	Rows    []RankedStanding
	Matched int64
}

// RankedStanding is one competitor's row. Position IS the rank: the ranking's
// order is strictly total, so no two competitors ever share a number. See the
// query's own comment.
type RankedStanding struct {
	Email    string
	Username string
	// UsernameChosen reports a name from visitor_usernames rather than the
	// default handle (spec 029).
	UsernameChosen bool
	Points         decimal.Decimal
	LastAt         time.Time
	Position       int
}

// RankLedgerPage answers the leaderboard from the LEDGER, which is the
// authority. The sorted-set accelerator cannot serve this: it is ordered by
// score and holds no text to match (FR-171).
func (r *Repository) RankLedgerPage(ctx context.Context, eventID uuid.UUID, q LeaderboardQuery) (RankedPage, error) {
	needle := searchNeedle(q.Query)

	rows, err := r.queries.RankLedgerPage(ctx, pointssql.RankLedgerPageParams{
		EventID:   eventID,
		From:      timestamptz(q.From),
		To:        timestamptz(q.To),
		Query:     needle,
		Skip:      int32(q.Skip),
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return RankedPage{}, fmt.Errorf("rank ledger page: %w", err)
	}

	out := RankedPage{Rows: make([]RankedStanding, 0, len(rows))}
	for _, row := range rows {
		// Every row carries the same window count; taking it from the first is
		// how COUNT(*) OVER () is read back.
		out.Matched = row.Matched
		out.Rows = append(out.Rows, RankedStanding{
			Email: row.Email, Username: row.Username, UsernameChosen: row.UsernameChosen,
			Points: row.Total, LastAt: instantOrZero(row.LastAt), Position: int(row.Position),
		})
	}
	return out, nil
}

// HandlesForEmails resolves display handles for a page of addresses.
//
// Returns a map so the caller can fill rows in place. An address with no
// attendee row at this event is simply absent — which happens for a placeholder
// key, derived from a ticket id and never anybody's address.
func (r *Repository) HandlesForEmails(ctx context.Context, eventID uuid.UUID, emails []string) (map[string]Handle, error) {
	if len(emails) == 0 {
		return map[string]Handle{}, nil
	}

	// Canonicalised here, because the ledger's keys already are and the query
	// matches on lower(email). Doing it at the call sites would be one more
	// place to forget.
	keys := make([]string, 0, len(emails))
	for _, email := range emails {
		keys = append(keys, CanonicalEmail(email))
	}

	rows, err := r.queries.HandlesForEmails(ctx, pointssql.HandlesForEmailsParams{
		EventID: eventID, Emails: keys,
	})
	if err != nil {
		return nil, fmt.Errorf("handles for emails: %w", err)
	}

	out := make(map[string]Handle, len(rows))
	for _, row := range rows {
		out[row.Email] = Handle{Username: row.Username, Chosen: row.UsernameChosen}
	}
	return out, nil
}

// Handle is a visitor's display name at an event and whether they chose it.
// Not chosen means it is their default handle, which follows the event's prefix
// (spec 029 FR-031, FR-037).
type Handle struct {
	Username string
	Chosen   bool
}

// BalancesForEmails reads the stored balance for the addresses on one page
// (spec 027 FR-223).
//
// A SEPARATE query from HandlesForEmails rather than a join onto it: that one
// reads `attendees` and deliberately not `visitor_point_balances`, because a
// withdrawn status feature routed it through the balances table on 2026-09-04
// and taking it back out is what restored the leaderboard's sources to the
// ledger and the handle. See the SQL comment.
//
// An address with NO balance row is simply ABSENT from the map, and a caller
// reads absence as zero. That is the honest shape: a visitor who has never
// scored has no row, not a row holding nothing.
func (r *Repository) BalancesForEmails(ctx context.Context, eventID uuid.UUID, emails []string) (map[string]decimal.Decimal, error) {
	if len(emails) == 0 {
		return map[string]decimal.Decimal{}, nil
	}

	// Canonicalised for the same reason HandlesForEmails canonicalises: the
	// ledger's keys already are, and doing it at the call sites is one more
	// place to forget.
	keys := make([]string, 0, len(emails))
	for _, email := range emails {
		keys = append(keys, CanonicalEmail(email))
	}

	rows, err := r.queries.BalancesForEmails(ctx, pointssql.BalancesForEmailsParams{
		EventID: eventID, Emails: keys,
	})
	if err != nil {
		return nil, fmt.Errorf("balances for emails: %w", err)
	}

	out := make(map[string]decimal.Decimal, len(rows))
	for _, row := range rows {
		out[row.Email] = row.Balance
	}
	return out, nil
}

// TenantVisitor is one competitor's activity at one tenant (FR-180).
//
// Points and NO money. The amount lives on `tenant_transactions` and FR-090
// forbids returning it; this aggregate reads the ledger, which has no amount
// column to return.
type TenantVisitor struct {
	Email    string
	Username string
	Points   decimal.Decimal
}

// TenantVisitors reads one page of the visitors who earned points at a tenant.
func (r *Repository) TenantVisitors(ctx context.Context, eventID, tenantID uuid.UUID, q LeaderboardQuery) ([]TenantVisitor, int64, error) {
	rows, err := r.queries.TenantVisitors(ctx, pointssql.TenantVisitorsParams{
		EventID:   eventID,
		TenantID:  uuid.NullUUID{UUID: tenantID, Valid: true},
		Query:     searchNeedle(q.Query),
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("tenant visitors: %w", err)
	}

	out := make([]TenantVisitor, 0, len(rows))
	var matched int64
	for _, row := range rows {
		matched = row.Matched
		out = append(out, TenantVisitor{
			Email: row.Email, Username: row.Username, Points: row.Points,
		})
	}
	return out, matched, nil
}

// TenantTransactions reads one tenant's live sales (spec 027 FR-180).
//
// The AMOUNT comes back, which no other read in this repository does. See
// `TenantSale` for why that is permitted and what still bounds it.
func (r *Repository) TenantTransactions(ctx context.Context, eventID, tenantID uuid.UUID, q LeaderboardQuery) ([]TenantSale, int64, error) {
	rows, err := r.queries.TenantTransactionsPage(ctx, pointssql.TenantTransactionsPageParams{
		EventID:   eventID,
		TenantID:  tenantID,
		Query:     searchNeedle(q.Query),
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("tenant transactions: %w", err)
	}

	out := make([]TenantSale, 0, len(rows))
	var matched int64
	for _, row := range rows {
		matched = row.Matched
		out = append(out, TenantSale{
			ID:         row.ID,
			EntryID:    row.EntryID,
			CreatedAt:  row.CreatedAt,
			Amount:     row.Amount,
			Points:     row.PointsAwarded,
			Email:      row.Email,
			Username:   row.Username,
			HasReceipt: row.HasReceipt,
		})
	}
	return out, matched, nil
}

// SaleUnderVoid is one sale, locked, with what a void needs to reverse it.
type SaleUnderVoid struct {
	ID            uuid.UUID
	Points        decimal.Decimal
	TicketID      uuid.UUID
	Email         string
	AlreadyVoided bool
}

// LockSaleForVoid reads and LOCKS the sale an admin is voiding (FR-184).
//
// MUST be called inside the same transaction as the compensating write. The
// lock is what makes a double void impossible rather than unlikely: two admins
// pressing the button together would otherwise both read "not voided" and both
// append an entry, deducting twice what the sale ever awarded.
func (r *Repository) LockSaleForVoid(ctx context.Context, eventID, tenantID, saleID uuid.UUID) (SaleUnderVoid, error) {
	row, err := r.queries.SaleForVoid(ctx, pointssql.SaleForVoidParams{
		ID:       saleID,
		EventID:  eventID,
		TenantID: tenantID,
	})
	if err != nil {
		return SaleUnderVoid{}, fmt.Errorf("lock sale for void: %w", err)
	}
	return SaleUnderVoid{
		ID:            row.ID,
		Points:        row.PointsAwarded,
		TicketID:      row.TicketID,
		Email:         row.Email,
		AlreadyVoided: row.AlreadyVoided,
	}, nil
}

// MarkVoided stamps the void, and reports whether it was THIS call that did it.
//
// Zero rows means the sale was already voided — the statement carries
// `voided_at IS NULL` itself, so the refusal is a property of the write rather
// than of the caller having looked first.
func (r *Repository) MarkVoided(ctx context.Context, eventID, tenantID, saleID, admin uuid.UUID) (int64, error) {
	n, err := r.queries.MarkTransactionVoided(ctx, pointssql.MarkTransactionVoidedParams{
		ID:       saleID,
		EventID:  eventID,
		TenantID: tenantID,
		VoidedBy: uuid.NullUUID{UUID: admin, Valid: true},
	})
	if err != nil {
		return 0, fmt.Errorf("mark transaction voided: %w", err)
	}
	return n, nil
}

// searchNeedle turns a raw search box into an ILIKE argument, or nothing.
//
// Blank means ABSENT rather than "match the empty string", which would match
// every row and read as a filter that silently did nothing.
//
// The wildcards are ESCAPED. ILIKE reads `%` and `_` as patterns, so an
// operator searching for "a_b" means those three characters and would otherwise
// match "axb" — a filter returning the WRONG rows is worse than one returning
// none.
func searchNeedle(raw string) *string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	escaped := likeEscaper.Replace(trimmed)
	return &escaped
}

// likeEscaper neutralises the two ILIKE wildcards and the escape character
// itself. The backslash goes FIRST: escaping it after the others would double
// the backslashes this replacer had just inserted.
var likeEscaper = strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`)

// Scan states, mirroring migration 000023's CHECK. Named here rather than left
// as bare integers at the call sites, because `scan_state = 3` in a service
// method is a magic number whose meaning lives in a SQL file.
const (
	scanAwaiting int16 = 0
	scanPending  int16 = 1
	scanVerified int16 = 2
	scanRejected int16 = 3
)

// MarkUploadLanded records that the store reported an object, enqueuing it for
// verification. Reports whether a row was actually moved.
//
// A false return is the ordinary case, not an error: a notification for a key
// we never minted, or a redelivery of one already scanned, matches nothing.
func (r *Repository) MarkUploadLanded(
	ctx context.Context, key string, at time.Time, size *int64,
) (bool, error) {
	rows, err := r.queries.MarkUploadLanded(ctx, pointssql.MarkUploadLandedParams{
		ObjectKey:     key,
		LandedAt:      &at,
		FileSizeBytes: size,
	})
	if err != nil {
		return false, fmt.Errorf("points: mark upload landed: %w", err)
	}
	return rows > 0, nil
}

// PendingScan is one upload waiting to have its real type checked.
type PendingScan struct {
	ID          uuid.UUID
	ObjectKey   string
	ContentType string
}

// UploadsPendingScan reads a bounded batch of the verification queue.
func (r *Repository) UploadsPendingScan(ctx context.Context, limit int32) ([]PendingScan, error) {
	rows, err := r.queries.UploadsPendingScan(ctx, limit)
	if err != nil {
		return nil, fmt.Errorf("points: uploads pending scan: %w", err)
	}
	out := make([]PendingScan, 0, len(rows))
	for _, row := range rows {
		out = append(out, PendingScan{
			ID:          row.ID,
			ObjectKey:   row.ObjectKey,
			ContentType: row.ContentType,
		})
	}
	return out, nil
}

// MarkUploadVerified records that an upload's bytes matched its declared type.
func (r *Repository) MarkUploadVerified(ctx context.Context, id uuid.UUID, at time.Time) error {
	return r.markScanned(ctx, id, scanVerified, at, nil)
}

// MarkUploadRejected records why an upload's bytes were refused.
func (r *Repository) MarkUploadRejected(
	ctx context.Context, id uuid.UUID, at time.Time, reason string,
) error {
	return r.markScanned(ctx, id, scanRejected, at, &reason)
}

func (r *Repository) markScanned(
	ctx context.Context, id uuid.UUID, state int16, at time.Time, reason *string,
) error {
	if err := r.queries.MarkUploadScanned(ctx, pointssql.MarkUploadScannedParams{
		ID:          id,
		ScanState:   state,
		ScannedAt:   &at,
		ScanFailure: reason,
	}); err != nil {
		return fmt.Errorf("points: mark upload scanned: %w", err)
	}
	return nil
}

// isUniqueViolation reports a duplicate-key error.
//
// Duplicated from `internal/auth`, `internal/event`, `internal/order` and
// `internal/ticket` rather than shared, and that is Principle II working as
// intended: domains do not import one another, and a three-line predicate over
// a driver error code is a poorer reason than most to open a shared package
// between them. Five copies is a real argument for one in `pkg/db`; making that
// move is its own change, not a passenger on this one.
//
// It matters more here than elsewhere. In the other four domains a 23505 is a
// collision to retry. Here it is the ANSWER: the partial unique index on
// `reverses_ledger_entry_id` is what refuses a second reversal, so this
// predicate is the difference between "already reversed" and "500".
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// GrantedAward is one award a booth granted, as the Activity list shows it
// (spec 027 FR-188).
//
// Named for the grant rather than for the booth because `BoothAward` is already
// this domain's word for a booth's CONFIGURATION — what it awards and how often
// (dto.go). One is a rule, this is an event that happened under it.
//
// Points and no money — a booth award has no monetary figure at all, so unlike
// `TenantSale` there is nothing here for Principle XI to bound.
type GrantedAward struct {
	ID        uuid.UUID
	CreatedAt time.Time
	Points    decimal.Decimal
	Email     string
	Username  string
}

// BoothAwards reads one page of a booth's awards, newest first, excluding any
// that have been reversed (spec 027 FR-186).
func (r *Repository) BoothAwards(
	ctx context.Context, eventID, boothID uuid.UUID, q LeaderboardQuery,
) ([]GrantedAward, int64, error) {
	rows, err := r.queries.BoothAwardsPage(ctx, pointssql.BoothAwardsPageParams{
		EventID:   eventID,
		BoothID:   uuid.NullUUID{UUID: boothID, Valid: true},
		Query:     searchNeedle(q.Query),
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("booth awards: %w", err)
	}

	out := make([]GrantedAward, 0, len(rows))
	var matched int64
	for _, row := range rows {
		matched = row.Matched
		out = append(out, GrantedAward{
			ID:        row.ID,
			CreatedAt: row.CreatedAt,
			Points:    row.Delta,
			Email:     row.Email,
			Username:  row.Username,
		})
	}
	return out, matched, nil
}

// AwardUnderReversal is one booth award, with what a reversal needs to cancel it.
//
// Deliberately WITHOUT an `AlreadyReversed` flag, unlike `SaleUnderVoid`. Asking
// that question here and acting on the answer is the read-then-write Principle
// XI forbids; the unique index answers it at INSERT time instead.
type AwardUnderReversal struct {
	ID       uuid.UUID
	Email    string
	Points   decimal.Decimal
	TicketID *uuid.UUID
}

// BoothAwardForReversal resolves the award an admin is removing, scoped to the
// booth and the event so an id from elsewhere finds nothing.
func (r *Repository) BoothAwardForReversal(
	ctx context.Context, eventID, boothID, entryID uuid.UUID,
) (AwardUnderReversal, error) {
	row, err := r.queries.BoothAwardForReversal(ctx, pointssql.BoothAwardForReversalParams{
		EntryID: entryID,
		EventID: eventID,
		BoothID: uuid.NullUUID{UUID: boothID, Valid: true},
	})
	if err != nil {
		return AwardUnderReversal{}, err
	}

	award := AwardUnderReversal{ID: row.ID, Email: row.Email, Points: row.Delta}
	if row.TicketID.Valid {
		id := row.TicketID.UUID
		award.TicketID = &id
	}
	return award, nil
}

// --- The one-time move (spec 032 FR-026) ------------------------------------

// LegacyUpload is one row still under a folder spec 032 replaced, with its
// owner's columns RAW and nullable. Owner() resolves them by type, in Go,
// because sqlc cannot type a CASE and the NULL that marks an unresolvable owner
// has to survive (the `resolveLimit` precedent).
type LegacyUpload struct {
	ID           uuid.UUID
	ObjectKey    string
	Type         objectstore.Type
	CreatedAt    time.Time
	RefID        uuid.NullUUID
	ScanState    int16
	TxEventID    uuid.NullUUID
	TxTenantID   uuid.NullUUID
	StoryEventID uuid.NullUUID
}

// Owner is the event, and for a tenant proof the tenant, the row belongs to — read
// from the DATABASE, never parsed out of the key (spec 028 FR-094). ok is false
// when a column the type needs is NULL: an unclaimed row, or a claim naming a
// transaction or submission that cannot be found. The move then leaves the row
// alone rather than write a zero UUID into a key.
func (u LegacyUpload) Owner() (eventID, tenantID uuid.UUID, ok bool) {
	switch u.Type {
	case objectstore.TypeEventBanner, objectstore.TypeEventLogo:
		if !u.RefID.Valid {
			return uuid.Nil, uuid.Nil, false
		}
		return u.RefID.UUID, uuid.Nil, true
	case objectstore.TypeTenantProof:
		if !u.TxEventID.Valid || !u.TxTenantID.Valid {
			return uuid.Nil, uuid.Nil, false
		}
		return u.TxEventID.UUID, u.TxTenantID.UUID, true
	case objectstore.TypeStoryFollowEvent, objectstore.TypeStoryFollowPlatform, objectstore.TypeStoryProof:
		if !u.StoryEventID.Valid {
			return uuid.Nil, uuid.Nil, false
		}
		return u.StoryEventID.UUID, uuid.Nil, true
	default:
		return uuid.Nil, uuid.Nil, false
	}
}

// LegacyUploads returns the next page of legacy rows after afterID, in id order.
func (r *Repository) LegacyUploads(ctx context.Context, afterID uuid.UUID, limit int32) ([]LegacyUpload, error) {
	rows, err := r.queries.ListLegacyUploads(ctx, pointssql.ListLegacyUploadsParams{
		Folders:  objectstore.LegacyFolders(),
		AfterID:  afterID,
		RowLimit: limit,
	})
	if err != nil {
		return nil, fmt.Errorf("list legacy uploads: %w", err)
	}
	out := make([]LegacyUpload, 0, len(rows))
	for _, row := range rows {
		out = append(out, LegacyUpload{
			ID:           row.ID,
			ObjectKey:    row.ObjectKey,
			Type:         objectstore.Type(row.TypeID),
			CreatedAt:    row.CreatedAt,
			RefID:        row.RefID,
			ScanState:    row.ScanState,
			TxEventID:    row.TxEventID,
			TxTenantID:   row.TxTenantID,
			StoryEventID: row.StoryEventID,
		})
	}
	return out, nil
}

// RekeyUpload points a row at its moved copy. False means the row no longer
// matches — something moved it, or its verification verdict changed — and the
// caller must not delete the original.
func (r *Repository) RekeyUpload(ctx context.Context, id uuid.UUID, oldKey, newKey string) (bool, error) {
	n, err := r.queries.RekeyUpload(ctx, pointssql.RekeyUploadParams{ID: id, OldKey: oldKey, NewKey: newKey})
	if err != nil {
		return false, fmt.Errorf("rekey upload: %w", err)
	}
	return n == 1, nil
}

// UploadKeyExists reports whether any row in THIS database references key.
func (r *Repository) UploadKeyExists(ctx context.Context, key string) (bool, error) {
	ok, err := r.queries.UploadKeyExists(ctx, key)
	if err != nil {
		return false, fmt.Errorf("upload key exists: %w", err)
	}
	return ok, nil
}

// CountLegacyUploads is how many rows still sit under a replaced folder.
func (r *Repository) CountLegacyUploads(ctx context.Context) (int64, error) {
	n, err := r.queries.CountLegacyUploads(ctx, objectstore.LegacyFolders())
	if err != nil {
		return 0, fmt.Errorf("count legacy uploads: %w", err)
	}
	return n, nil
}
