package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/internal/auth/authsql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// Tenants and booths — the operator organisations an event admin stands up.
//
// They live in `auth` rather than in a domain of their own because a user
// attaches to exactly one of them, and the single actor-resolution query joins
// users, roles, assignments and organisations at once. Splitting them out would
// put that join across a boundary Principle II forbids crossing, costing two
// round trips on every authenticated request in the system.
//
// ─────────────────────────────────────────────────────────────────────────────
// EVERY READ AND WRITE IS SCOPED BY EVENT, IN SQL.
//
// An admin is confined to their own event (FR-044) and naming another event's
// organisation must be refused (FR-030). That is enforced by a WHERE clause on
// every statement rather than by a check the caller remembers — there is
// deliberately no "get by id" in this file for anything an admin can reach, so
// the unsafe version does not exist to be called by accident.
//
// The refusal is also deliberately indistinguishable from "no such row". A 403
// that only appears for organisations that exist is an existence oracle.
// ─────────────────────────────────────────────────────────────────────────────

// Tenant is a merchant operating at an event.
type Tenant struct {
	ID       uuid.UUID
	EventID  uuid.UUID
	Name     string
	Code     string
	IsActive bool

	// StaffCount is how many live user assignments this organisation has, which
	// is what the management screen lists beside it.
	StaffCount int64

	// Points is the tenant's accumulated total. There is NO revenue field and
	// none can be added: the transaction amount is never stored (FR-090,
	// FR-122), so an organiser's view of a merchant is a points view by
	// construction rather than by which columns a screen selects.
	Points decimal.Decimal
}

// Booth is an activity operating at an event.
type Booth struct {
	ID       uuid.UUID
	EventID  uuid.UUID
	Name     string
	Code     string
	IsActive bool

	StaffCount int64

	// There is deliberately NO awarded-point total here (FR-124, revised
	// 2026-09-07). It is not omitted from a projection — nothing computes one
	// for a booth any more, so no screen can surface it by accident. That is the
	// same guarantee FR-090 gets for the transaction amount, by the same means.

	// Award is the value IN FORCE — the booth's own override where it has one,
	// the event default where it does not — resolved the same way the operator
	// scan resolves it, so the screen and the booth cannot disagree (FR-124).
	Award decimal.Decimal

	// AwardOverride is nil when this booth inherits. Carried alongside the
	// resolved Award because an editor has to show which of the two states it
	// is in: "10, inherited" and "10, set here" look identical otherwise.
	AwardOverride *decimal.Decimal

	// AwardLimit is nil for UNLIMITED, already resolved against the event
	// (FR-070). AwardLimitMode says which state produced it, which an editor
	// needs and a reader does not: "1, inherited" and "1, set here" look the
	// same until you try to clear one.
	AwardLimit     *int32
	AwardLimitMode string

	// AwardPeriod is what the limit is counted within: LIFETIME, DAY, WEEK or
	// MONTH, resolved against the event.
	AwardPeriod string
}

// Award limit modes, mirroring the CHECK on `booths.award_limit_mode`.
const (
	LimitInherit   = "INHERIT"
	LimitUnlimited = "UNLIMITED"
	LimitFixed     = "FIXED"
)

// TenantWrite is a create or a partial update. A nil field is "leave alone" on
// update, and takes the column default on create.
type TenantWrite struct {
	Name     *string
	Code     *string
	IsActive *bool
}

// BoothWrite is a create or a partial update.
//
// The two award fields are POINTERS TO POINTERS in effect: a nil pointer means
// "leave alone", and a non-nil pointer to a nil value means "clear it" — back to
// inheriting, or back to unlimited. A plain optional cannot express that, and
// without it a booth could never be returned to either state.
type BoothWrite struct {
	Name     *string
	Code     *string
	IsActive *bool

	// SetAward, SetLimit and SetPeriod say whether the companion value is meant.
	// `LimitMode` needs no flag: it is NOT NULL in the table, so a nil here can
	// only mean "not supplied". That is the second dividend of naming the state
	// rather than overloading a NULL.
	SetAward  bool
	Award     *decimal.Decimal
	LimitMode *string
	SetLimit  bool
	Limit     *int32
	SetPeriod bool
	Period    *string
}

// OrgPoints is the point totals this domain displays and does not own.
//
// Declared here, by the consumer, and satisfied in cmd/api — the points domain
// owns the ledger and `auth` may not import it (Principle II). It is a read for
// a screen: a failure degrades the figure, never the listing.
type OrgPoints interface {
	TotalsByTenant(ctx context.Context, eventID uuid.UUID) (map[uuid.UUID]decimal.Decimal, error)

	// AwardConfigs is every booth's award value, limit and period WITH
	// INHERITANCE ALREADY APPLIED (FR-070).
	//
	// This domain deliberately does not compute that. The rule lives where it is
	// ENFORCED, so the management screen and the till cannot drift into
	// disagreeing about what a booth grants — and asking for it is what lets
	// `auth` stop reading `event_point_settings` altogether.
	AwardConfigs(ctx context.Context, eventID uuid.UUID) (map[uuid.UUID]BoothAwardConfig, error)
}

// BoothAwardConfig is one booth's resolved award settings, as this domain
// displays them. Declared here by the consumer and satisfied in cmd/api.
type BoothAwardConfig struct {
	Award     decimal.Decimal
	Override  *decimal.Decimal
	Limit     *int32
	LimitMode string
	Period    string
}

// --- Reads -----------------------------------------------------------------

// ListQuery is one page of a staff list (spec 027 FR-174).
//
// Declared once and shared by every list in this domain, because "what a page
// is" must be one answer: a per-list copy is how two screens end up disagreeing
// about what `limit` means.
type ListQuery struct {
	// Query is a case-insensitive SUBSTRING. Which columns it covers is each
	// list's own business — a tenant is found by name or code, a staff member
	// by username or display name — and the SQL states it, so there is one
	// place per list rather than a shared column list that is wrong for all.
	Query string
	/*
		The STATUS filter, and nil means ALL (spec 027 FR-183).

		A three-state pointer rather than a bool, because "no filter chosen" and
		"filter set to inactive" are different requests and a plain `bool` cannot
		tell them apart — its zero value would silently mean "inactive only" and
		hide every active tenant on first load.
	*/
	IsActive *bool
	Limit    int
	Offset   int
}

// ListTenants returns one page of an event's tenants with their accumulated points.
func (s *Service) ListTenants(ctx context.Context, eventID uuid.UUID, q ListQuery) ([]Tenant, int64, error) {
	rows, err := s.repo.queries.ListTenants(ctx, authsql.ListTenantsParams{
		EventID:   eventID,
		Query:     searchNeedle(q.Query),
		IsActive:  q.IsActive,
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list tenants: %w", err)
	}

	totals := s.tenantTotals(ctx, eventID)
	out := make([]Tenant, 0, len(rows))
	var matched int64
	for _, row := range rows {
		// Every row carries the same window count; taking it from each is how
		// count(*) OVER () is read back.
		matched = row.Matched
		out = append(out, Tenant{
			ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code,
			IsActive: row.IsActive, StaffCount: row.StaffCount,
			Points: totals[row.ID],
		})
	}
	return out, matched, nil
}

// searchNeedle turns a raw search box into an ILIKE argument, or nothing.
//
// Blank means ABSENT rather than "match the empty string", which would match
// every row and read as a filter that silently did nothing.
//
// The wildcards are ESCAPED. ILIKE reads `%` and `_` as patterns, so an
// operator searching for "a_b" would otherwise match "axb" — a filter that
// returns the wrong rows is worse than one that returns none.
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

// ListBooths returns an event's booths with the award in force for each.
//
// Two sources, joined in Go: identity from this domain's own table, award
// configuration from `points`. The join is by booth id and is exact — both read
// the same rows of the same table.
func (s *Service) ListBooths(ctx context.Context, eventID uuid.UUID, q ListQuery) ([]Booth, int64, error) {
	rows, err := s.repo.queries.ListBooths(ctx, authsql.ListBoothsParams{
		EventID:   eventID,
		Query:     searchNeedle(q.Query),
		IsActive:  q.IsActive,
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list booths: %w", err)
	}

	configs := s.awardConfigs(ctx, eventID)

	out := make([]Booth, 0, len(rows))
	var matched int64
	for _, row := range rows {
		matched = row.Matched
		booth := Booth{
			ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code,
			IsActive: row.IsActive, StaffCount: row.StaffCount,
		}
		applyAwardConfig(&booth, configs)
		out = append(out, booth)
	}
	return out, matched, nil
}

// applyAwardConfig copies the points-owned settings onto a booth, if they are
// available. A booth whose configuration could not be read lists with a zero
// award rather than not listing at all — the screen's job is managing
// organisations, and a figure is not worth taking that away.
func applyAwardConfig(booth *Booth, configs map[uuid.UUID]BoothAwardConfig) {
	cfg, ok := configs[booth.ID]
	if !ok {
		return
	}
	booth.Award = cfg.Award
	booth.AwardOverride = cfg.Override
	booth.AwardLimit = cfg.Limit
	booth.AwardLimitMode = cfg.LimitMode
	booth.AwardPeriod = cfg.Period
}

// awardConfigs degrades the same way the totals below do.
func (s *Service) awardConfigs(ctx context.Context, eventID uuid.UUID) map[uuid.UUID]BoothAwardConfig {
	if s.points == nil {
		return nil
	}
	configs, err := s.points.AwardConfigs(ctx, eventID)
	if err != nil {
		s.log.WarnContext(ctx, "booth award configuration unavailable; listing without it",
			"event_id", eventID.String(), "error", err.Error())
		return nil
	}
	return configs
}

// tenantTotals degrades rather than fails.
//
// The listing's job is to let an admin manage organisations. A points backend
// that is briefly unreachable must not take that away — the figures show as
// zero and the screen still works, which is the same call Principle XI makes
// for the ranking on the awarding path.
func (s *Service) tenantTotals(ctx context.Context, eventID uuid.UUID) map[uuid.UUID]decimal.Decimal {
	if s.points == nil {
		return nil
	}
	totals, err := s.points.TotalsByTenant(ctx, eventID)
	if err != nil {
		s.log.WarnContext(ctx, "tenant point totals unavailable; listing without them",
			"event_id", eventID.String(), "error", err.Error())
		return nil
	}
	return totals
}

// Tenant reads one tenant of the caller's event.
//
// Addressed by (id, event_id) — there is deliberately no by-id-alone read in
// this domain, so the unsafe version does not exist to be called by accident.
func (s *Service) Tenant(ctx context.Context, eventID, id uuid.UUID) (Tenant, error) {
	row, err := s.repo.queries.GetTenant(ctx, authsql.GetTenantParams{ID: id, EventID: eventID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Tenant{}, notInYourEvent("tenant")
	}
	if err != nil {
		return Tenant{}, fmt.Errorf("get tenant: %w", err)
	}
	return Tenant{ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code, IsActive: row.IsActive}, nil
}

// Booth reads one booth of the caller's event.
func (s *Service) Booth(ctx context.Context, eventID, id uuid.UUID) (Booth, error) {
	row, err := s.repo.queries.GetBooth(ctx, authsql.GetBoothParams{ID: id, EventID: eventID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Booth{}, notInYourEvent("booth")
	}
	if err != nil {
		return Booth{}, fmt.Errorf("get booth: %w", err)
	}

	booth := Booth{
		ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code,
		IsActive: row.IsActive,
	}
	applyAwardConfig(&booth, s.awardConfigs(ctx, eventID))
	return booth, nil
}

// --- Writes ----------------------------------------------------------------

// CreateTenant adds a tenant to the caller's event.
func (s *Service) CreateTenant(ctx context.Context, eventID, author uuid.UUID, w TenantWrite) (Tenant, error) {
	name, err := requireName(w.Name)
	if err != nil {
		return Tenant{}, err
	}

	/*
		THE CODE IS GENERATED, AND ANY CODE THE CALLER SENT IS IGNORED (FR-183).

		Not rejected — ignored. A client sending one is not doing anything
		dangerous, and refusing the request would make an old client fail on a
		field that no longer means anything. The code is this service's to decide.

		Retried rather than pre-checked. "Does this code exist?" followed by an
		insert is a read-then-write two admins can both pass, so the UNIQUE
		constraint decides and a loser draws again. Three attempts, then the
		error is honest: looping forever on a constraint that might not be the
		one assumed hangs a request instead of failing it.
	*/
	var lastErr error
	for attempt := 0; attempt < organisationCodeAttempts; attempt++ {
		code, genErr := generateOrganisationCode(name, "tenant")
		if genErr != nil {
			return Tenant{}, genErr
		}

		row, err := s.repo.queries.CreateTenant(ctx, authsql.CreateTenantParams{
			EventID: eventID, Name: name, Code: code,
			CreatedBy: uuid.NullUUID{UUID: author, Valid: true},
		})
		if err == nil {
			return Tenant{ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code, IsActive: row.IsActive}, nil
		}
		if !isUniqueViolation(err) {
			return Tenant{}, organisationWriteError(err, "tenant")
		}
		lastErr = err
	}
	return Tenant{}, fmt.Errorf("generate a unique tenant code after %d attempts: %w",
		organisationCodeAttempts, lastErr)
}

// UpdateTenant renames, re-codes or deactivates a tenant of the caller's event.
func (s *Service) UpdateTenant(ctx context.Context, eventID, id, author uuid.UUID, w TenantWrite) (Tenant, error) {
	if err := validateOptionalName(w.Name); err != nil {
		return Tenant{}, err
	}

	/*
		THE CODE IS NOT UPDATABLE (FR-183). `w.Code` is dropped here rather than
		refused, for the reason CreateTenant gives: a client still sending one is
		harmless, and failing the whole update over an ignored field would break
		a rename for no benefit. Passing nil leaves the column untouched.
	*/
	row, err := s.repo.queries.UpdateTenant(ctx, authsql.UpdateTenantParams{
		Name: w.Name, Code: nil, IsActive: w.IsActive,
		UpdatedBy: author, ID: id, EventID: eventID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return Tenant{}, notInYourEvent("tenant")
	}
	if err != nil {
		return Tenant{}, organisationWriteError(err, "tenant")
	}
	return Tenant{ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code, IsActive: row.IsActive}, nil
}

// CreateBooth adds a booth, INHERITING the event's award settings.
//
// Inherited, not copied (FR-070). Nothing is frozen at creation, so a later
// event-level change reaches this booth — the behaviour a booth that overrode
// nothing should have, and the opposite of what this function used to do.
func (s *Service) CreateBooth(ctx context.Context, eventID, author uuid.UUID, w BoothWrite) (Booth, error) {
	name, err := requireName(w.Name)
	if err != nil {
		return Booth{}, err
	}
	mode, err := validateAward(w.Award, w.LimitMode, w.Limit, w.Period)
	if err != nil {
		return Booth{}, err
	}

	/*
		THE CODE IS GENERATED, ON THE SAME TERMS AS A TENANT'S (FR-188).

		It used to be required, and the Create dialog has no field for one — so
		asking would have refused every submission with an error naming a field
		the admin was never shown. Any code a caller sends is IGNORED rather than
		rejected, for the reason CreateTenant gives: refusing would break an old
		client over a field that no longer means anything.

		Retried rather than pre-checked, against `booths_event_id_code_key`.
		Three attempts, then an honest error. See CreateTenant for the full
		argument; the only difference here is the fallback prefix, which must be
		"booth" or a name that slugs to nothing produces `tenant-0417` on a booth.
	*/
	var lastErr error
	for attempt := 0; attempt < organisationCodeAttempts; attempt++ {
		code, genErr := generateOrganisationCode(name, "booth")
		if genErr != nil {
			return Booth{}, genErr
		}

		row, err := s.repo.queries.CreateBooth(ctx, authsql.CreateBoothParams{
			EventID:        eventID,
			Name:           name,
			Code:           code,
			AwardOverride:  nullDecimalArg(w.Award),
			AwardLimitMode: mode,
			AwardLimit:     w.Limit,
			AwardPeriod:    w.Period,
			CreatedBy:      uuid.NullUUID{UUID: author, Valid: true},
		})
		if err == nil {
			booth := Booth{
				ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code,
				IsActive: row.IsActive,
			}
			applyAwardConfig(&booth, s.awardConfigs(ctx, eventID))
			return booth, nil
		}
		if !isUniqueViolation(err) {
			return Booth{}, organisationWriteError(err, "booth")
		}
		lastErr = err
	}
	return Booth{}, fmt.Errorf("generate a unique booth code after %d attempts: %w",
		organisationCodeAttempts, lastErr)
}

// UpdateBooth edits a booth of the caller's event, including returning any
// override to inheriting the event's value.
func (s *Service) UpdateBooth(ctx context.Context, eventID, id, author uuid.UUID, w BoothWrite) (Booth, error) {
	if err := validateOptionalNameAndCode(w.Name, w.Code); err != nil {
		return Booth{}, err
	}
	if _, err := validateAward(w.Award, w.LimitMode, w.Limit, w.Period); err != nil {
		return Booth{}, err
	}

	row, err := s.repo.queries.UpdateBooth(ctx, authsql.UpdateBoothParams{
		Name:             w.Name,
		Code:             w.Code,
		IsActive:         w.IsActive,
		SetAwardOverride: w.SetAward,
		AwardOverride:    nullDecimalArg(w.Award),
		AwardLimitMode:   w.LimitMode,
		SetAwardLimit:    w.SetLimit,
		AwardLimit:       w.Limit,
		SetAwardPeriod:   w.SetPeriod,
		AwardPeriod:      w.Period,
		UpdatedBy:        author,
		ID:               id,
		EventID:          eventID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return Booth{}, notInYourEvent("booth")
	}
	if err != nil {
		return Booth{}, organisationWriteError(err, "booth")
	}

	booth := Booth{
		ID: row.ID, EventID: row.EventID, Name: row.Name, Code: row.Code,
		IsActive: row.IsActive,
	}
	applyAwardConfig(&booth, s.awardConfigs(ctx, eventID))
	return booth, nil
}

// --- Validation ------------------------------------------------------------

// validateAward enforces FR-073's organisation-level rules, NAMES the offending
// value, and returns the limit mode to write.
//
// The mode defaults to INHERIT when the caller supplies none, which is what a
// new booth should be: following the event until somebody says otherwise.
func validateAward(award *decimal.Decimal, mode *string, limit *int32, period *string) (string, error) {
	if award != nil && award.IsNegative() {
		return "", apperr.BadRequest(apperr.CodeValidation,
			"The award must be zero or more.").
			WithData(map[string]string{"award_override": "The award must be zero or more."})
	}

	resolved := LimitInherit
	if mode != nil {
		resolved = *mode
	}
	switch resolved {
	case LimitInherit, LimitUnlimited:
		// The number is not applicable here, and it is REFUSED rather than
		// ignored: an admin who saw a value saved and silently disregarded would
		// believe it applied. The table's CHECK says the same thing.
		if limit != nil {
			return "", apperr.BadRequest(apperr.CodeValidation,
				"A limit number only applies when the limit is set on this booth.").
				WithData(map[string]string{"award_limit": "A limit number only applies when the limit is set on this booth."})
		}
	case LimitFixed:
		// Zero would be a booth that can never award, which deactivating it
		// already expresses.
		if limit == nil || *limit < 1 {
			return "", apperr.BadRequest(apperr.CodeValidation,
				"Set a limit of at least 1, or choose unlimited.").
				WithData(map[string]string{"award_limit": "Set a limit of at least 1, or choose unlimited."})
		}
	default:
		return "", apperr.BadRequest(apperr.CodeValidation,
			"Choose whether the limit is inherited, unlimited, or set on this booth.").
			WithData(map[string]string{"award_limit_mode": "Choose whether the limit is inherited, unlimited, or set on this booth."})
	}

	// nil is INHERIT and is valid.
	if period != nil {
		switch *period {
		case "LIFETIME", "DAY", "WEEK", "MONTH":
		default:
			return "", apperr.BadRequest(apperr.CodeValidation,
				"Choose a reset period of lifetime, day, week or month.").
				WithData(map[string]string{"award_period": "Choose a reset period of lifetime, day, week or month."})
		}
	}
	return resolved, nil
}

// requireName is what CreateTenant needs now that the code is generated.
func requireName(name *string) (string, error) {
	if name == nil || strings.TrimSpace(*name) == "" {
		return "", apperr.BadRequest(apperr.CodeValidation,
			"A name is required.").WithData(map[string]string{"name": "A name is required."})
	}
	return strings.TrimSpace(*name), nil
}

// validateOptionalName is the update-side equivalent: present means non-blank.
func validateOptionalName(name *string) error {
	if name != nil && strings.TrimSpace(*name) == "" {
		return apperr.BadRequest(apperr.CodeValidation,
			"A name is required.").WithData(map[string]string{"name": "A name is required."})
	}
	return nil
}

func validateOptionalNameAndCode(name, code *string) error {
	if name != nil && strings.TrimSpace(*name) == "" {
		return apperr.BadRequest(apperr.CodeValidation,
			"A name is required.").WithData(map[string]string{"name": "A name is required."})
	}
	if code != nil && strings.TrimSpace(*code) == "" {
		return apperr.BadRequest(apperr.CodeValidation,
			"A code is required.").WithData(map[string]string{"code": "A code is required."})
	}
	return nil
}

// notInYourEvent is the ONE answer for "no such organisation" and "not yours".
//
// Distinguishing them would let an admin enumerate other events' organisations
// by watching which ids answer 403 and which answer 404 (FR-030).
func notInYourEvent(kind string) error {
	return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
		fmt.Sprintf("That %s is not available to you.", kind))
}

// organisationWriteError turns the (event_id, code) uniqueness violation into
// something an admin can act on. A code is how an operator identifies their
// organisation, so a duplicate is a real mistake with a real fix.
func organisationWriteError(err error, kind string) error {
	if isUniqueViolation(err) {
		return apperr.Conflict(apperr.CodeValidation,
			fmt.Sprintf("Another %s at this event already uses that code.", kind))
	}
	return fmt.Errorf("write %s: %w", kind, err)
}

func nullableDecimal(v decimal.NullDecimal) *decimal.Decimal {
	if !v.Valid {
		return nil
	}
	d := v.Decimal
	return &d
}

func nullDecimalArg(v *decimal.Decimal) decimal.NullDecimal {
	if v == nil {
		return decimal.NullDecimal{}
	}
	return decimal.NullDecimal{Decimal: *v, Valid: true}
}

// isUniqueViolation reports a duplicate-key error.
//
// Duplicated from `internal/event` rather than shared, and that is Principle II
// working as intended: domains do not import one another, and a three-line
// predicate over a driver error code is a poorer reason than most to open a
// shared package between them.
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// OrgOption is one tenant or booth as a picker or filter offers it (FR-198).
type OrgOption struct {
	ID   uuid.UUID
	Name string
	// Code is the organisation's short identifier, shown UNDER its name in the
	// picker (design nodes 1432-12785, 1432-14465). Two shops on one event may
	// trade under near-identical names; the code is what tells them apart on a
	// list an admin is choosing from.
	Code string
	// EventName qualifies the organisation when the list spans events.
	//
	// Two events may each have a booth called "Ring Toss", and an unscoped
	// picker showing that name twice cannot be used to choose between them
	// (FR-203). The caller drops it once an event is chosen, where it is
	// redundant.
	EventName string
}

// ListOrgOptions returns the tenants or booths a picker offers.
//
// `eventID` nil spans EVERY event, which is what a Super Admin's filter does
// (FR-203); set, it narrows — and is what their placement picker passes, having
// asked for the event first (FR-199). An event Admin always passes their own.
func (s *Service) ListOrgOptions(ctx context.Context, kind string, eventID *uuid.UUID, query string, offset, limit int) ([]OrgOption, error) {
	needle := searchNeedle(query)
	rows := make([]OrgOption, 0, limit)
	// The picker fetches the NEXT page as the reader scrolls (FR-208), so the
	// offset travels with the limit.
	start := int32(offset)

	if kind == "booths" {
		found, err := s.repo.queries.ListBoothOptions(ctx, authsql.ListBoothOptionsParams{
			EventID: nullableUUID(eventID), Query: needle, RowOffset: &start, RowLimit: int32(limit),
		})
		if err != nil {
			return nil, fmt.Errorf("list booth options: %w", err)
		}
		for _, r := range found {
			rows = append(rows, OrgOption{ID: r.ID, Name: r.Name, Code: r.Code, EventName: r.EventName})
		}
		return rows, nil
	}

	found, err := s.repo.queries.ListTenantOptions(ctx, authsql.ListTenantOptionsParams{
		EventID: nullableUUID(eventID), Query: needle, RowOffset: &start, RowLimit: int32(limit),
	})
	if err != nil {
		return nil, fmt.Errorf("list tenant options: %w", err)
	}
	for _, r := range found {
		rows = append(rows, OrgOption{ID: r.ID, Name: r.Name, Code: r.Code, EventName: r.EventName})
	}
	return rows, nil
}
