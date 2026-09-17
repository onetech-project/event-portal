package event

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/internal/event/eventsql"
	"github.com/manjo/ticketing/backend/internal/event/iconkeys"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/weblink"
)

// Spec 024: an event's own social channels.
//
// Two tables, deliberately governed by DIFFERENT rules, and conflating them is
// the mistake this file exists to prevent:
//
//   master_social_media  — the shared platform list. CACHED (constitution
//                          v6.2.0, admitted BY NAME). It HAS a write path — the
//                          admin CRUD below — so Principle VII's service-start
//                          rule no longer governs it: that rule applies only
//                          while a surface has no writer, and its first
//                          constraint is that commit-triggered invalidation
//                          becomes mandatory the moment one exists. Every write
//                          below therefore ends in InvalidateAfterCommit; the
//                          startup refresh in cmd/api/main.go stays as
//                          belt-and-braces, not as the mechanism.
//
//   event_social_media   — ordinary event-owned rows. NOT cached, because they
//                          are read on GetPublishedEventBySlug, a single-record
//                          detail read that Principle VII keeps outside the
//                          cacheable set. That is why the per-event writes below
//                          invalidate nothing: an edit is visible on the very
//                          next read.
//
// The structure follows content.go — one self-contained vertical slice holding
// DTOs, repository, service and handlers — NOT the admin_*.go quartet, which
// covers events, ticket types and packages only.

// ErrSocialPlatformLinked reports a unique violation on
// (event_id, platform_id) — the one-link-per-platform rule.
var ErrSocialPlatformLinked = errors.New("event: platform already linked to this event")

// ErrLeaderboardAccountTaken reports a violation of the PARTIAL unique index
// `event_social_media_one_leaderboard_account` — an event may point the
// leaderboard's mission at one account, and another already holds that place
// (spec 029 FR-080).
//
// A SEPARATE sentinel from the one above, because both arrive as 23505 and the
// two mean opposite things to an admin: "this platform is already listed" is
// about the row they are adding, and this is about a DIFFERENT row they cannot
// see from the field they just ticked.
var ErrLeaderboardAccountTaken = errors.New("event: another account is already used by the leaderboard")

// ErrSocialPlatformNameTaken reports a unique violation on the platform name.
var ErrSocialPlatformNameTaken = errors.New("event: social platform name already taken")

// ErrUnknownSocialPlatform reports a foreign-key violation on platform_id — the
// referenced platform does not exist. The service also refuses unknown and
// retired platforms up front; this is the backstop for the race between that
// check and the write.
var ErrUnknownSocialPlatform = errors.New("event: unknown social platform")

// foreignKeyViolation is postgres' SQLSTATE for a referenced row that is absent.
const foreignKeyViolation = "23503"

func isForeignKeyViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == foreignKeyViolation
}

// adminActor reads the acting administrator through the injected resolver. It
// returns nil when no resolver is installed, leaving the audit column NULL.
func (h *Handler) adminActor(c echo.Context) *string {
	if h.actor == nil {
		return nil
	}
	return h.actor(c)
}

// --- DTOs -------------------------------------------------------------------

// SocialPlatformDTO is one row of the shared platform list, as the admin
// authoring dropdown sees it.
type SocialPlatformDTO struct {
	ID   int16  `json:"id"`
	Name string `json:"name"`
	Icon string `json:"icon"`
	// IsActive is admin-facing only. A retired platform is withheld from the
	// authoring dropdown while links already saved against it keep resolving —
	// which is why the cached list carries retired rows and the ACTIVE filter is
	// applied above the cache rather than in SQL.
	IsActive bool `json:"is_active"`
}

// SocialPlatformRequest is the admin create/update body for the master list.
type SocialPlatformRequest struct {
	Name string `json:"name"`
	Icon string `json:"icon"`
}

func (r SocialPlatformRequest) validate() error {
	if strings.TrimSpace(r.Name) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "name is required.")
	}
	if len(strings.TrimSpace(r.Name)) > 100 {
		return apperr.BadRequest(apperr.CodeValidation, "name must be 100 characters or fewer.")
	}
	if strings.TrimSpace(r.Icon) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "icon is required.")
	}
	// Platform icons may come from EITHER catalog — that is the whole reason the
	// brand catalog exists. Content blocks stay lucide-only (ValidContentIcon).
	if !iconkeys.Valid(strings.TrimSpace(r.Icon)) {
		return apperr.BadRequest(apperr.CodeUnknownIcon,
			fmt.Sprintf("Unknown icon %q — pick one from the picker.", r.Icon))
	}
	return nil
}

// SocialPlatformActiveRequest retires or restores a platform.
type SocialPlatformActiveRequest struct {
	IsActive bool `json:"is_active"`
}

// SocialLinkDTO is one event's presence on one platform.
//
// The platform's name and icon are resolved SERVER-SIDE and carried here, so no
// guest surface ever fetches the master list to render a footer.
//
// It carries no audit fields and no is_active (FR-027): this shape is returned
// on the unauthenticated event detail read, and a DTO is the only thing standing
// between the wire and the table.
type SocialLinkDTO struct {
	ID           uuid.UUID `json:"id"`
	PlatformID   int16     `json:"platform_id"`
	PlatformName string    `json:"platform_name"`
	Icon         string    `json:"icon"`
	URL          string    `json:"url"`
	// Username is the account's handle WITHOUT its '@', or empty (spec 029
	// FR-080). It is as public as the URL beside it — both name an account
	// anybody may visit — which is what makes it safe on this unauthenticated
	// shape.
	Username string `json:"username"`
	// Leaderboard marks the one account per event whose handle the visitor
	// mission asks people to follow.
	Leaderboard bool `json:"leaderboard"`
}

// SocialLinkRequest is the admin create/update body.
type SocialLinkRequest struct {
	PlatformID int16  `json:"platform_id"`
	URL        string `json:"url"`
	// Username is optional and stored without its '@' — a leading one is
	// stripped rather than refused, because typing it is what anybody naming an
	// account does.
	Username string `json:"username"`
	// Leaderboard points the visitor mission at this account. At most one
	// row per event may carry it, and the DATABASE decides that (FR-080).
	Leaderboard bool `json:"leaderboard"`
}

// handle is the username as it is stored: trimmed, with any leading '@' gone.
func (r SocialLinkRequest) handle() string {
	return strings.TrimPrefix(strings.TrimSpace(r.Username), "@")
}

// validate checks the URL STRUCTURALLY. It deliberately never fetches it: a
// profile that is private, rate-limiting, or simply slow is not an authoring
// error, and a network call on a write path is a latency and failure mode the
// admin should not inherit.
//
// A host that disagrees with the platform (a YouTube URL under Instagram) is
// ACCEPTED here by design — the platform selects the mark, it does not police
// the destination. The admin form warns client-side so an obvious paste error is
// still caught at authoring time.
func (r SocialLinkRequest) validate() error {
	if r.PlatformID <= 0 {
		return apperr.BadRequest(apperr.CodeValidation, "platform_id is required.")
	}
	raw := strings.TrimSpace(r.URL)
	if raw == "" {
		return apperr.BadRequest(apperr.CodeValidation, "url is required.")
	}
	// The RULE is pkg/weblink's; the three sentences are this form's, because
	// only this caller knows an admin is reading them (consolidated
	// 2026-09-16).
	if _, err := weblink.Parse(raw); err != nil {
		switch {
		case errors.Is(err, weblink.ErrScheme):
			return apperr.BadRequest(apperr.CodeInvalidSocialURL,
				fmt.Sprintf("The URL must start with http:// or https:// — got %q.", schemeOf(raw)))
		case errors.Is(err, weblink.ErrNoHost):
			return apperr.BadRequest(apperr.CodeInvalidSocialURL,
				"The URL is missing a host. Use a full address such as https://instagram.com/your-event.")
		default:
			return apperr.BadRequest(apperr.CodeInvalidSocialURL,
				"The URL could not be parsed. Use a full address such as https://instagram.com/your-event.")
		}
	}

	// The handle's shape, mirroring the column's CHECK (FR-080). Both exist: the
	// database is what makes the rule true of every write, and this is what
	// turns it into a sentence an admin can act on instead of a 500.
	handle := r.handle()
	if handle != "" && !instagramHandle.MatchString(handle) {
		return apperr.BadRequest(apperr.CodeValidation,
			"A username may use up to 30 letters, digits, periods or underscores — no spaces.")
	}
	// A CHOICE THAT NAMES NOTHING IS NOT A CHOICE. The mission prints this
	// handle; ticking the box without one would leave it printing "our
	// Instagram" while the console showed the account as chosen.
	if r.Leaderboard && handle == "" {
		return apperr.BadRequest(apperr.CodeValidation,
			"Give the account's username before using it for the leaderboard.")
	}
	return nil
}

// schemeOf is what the admin typed before the "://", for the refusal to quote
// back. Parsing again is cheap and keeps the message as specific as it was.
func schemeOf(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	return parsed.Scheme
}

// instagramHandle is the account-name shape, the same one the column's CHECK
// holds: 1-30 of letters, digits, periods and underscores.
var instagramHandle = regexp.MustCompile(`^[A-Za-z0-9._]{1,30}$`)

// --- Repository ---------------------------------------------------------------

// ListSocialPlatforms returns the active platform master rows.
//
// Returns the domain's own record type rather than the eventsql row: this value
// is what goes INTO the cache, and Principle VII forbids serializing an
// sqlc-generated struct into it — that would smuggle the storage schema into a
// second contract.
func (r *Repository) ListSocialPlatforms(ctx context.Context) ([]SocialPlatformDTO, error) {
	rows, err := r.queries.ListSocialPlatforms(ctx)
	if err != nil {
		return nil, fmt.Errorf("list social platforms: %w", err)
	}
	out := make([]SocialPlatformDTO, 0, len(rows))
	for _, row := range rows {
		out = append(out, SocialPlatformDTO{
			ID: row.ID, Name: row.Name, Icon: row.Icon, IsActive: row.IsActive,
		})
	}
	return out, nil
}

func (r *Repository) CreateSocialPlatform(ctx context.Context, req SocialPlatformRequest, actor string) (SocialPlatformDTO, error) {
	row, err := r.queries.CreateSocialPlatform(ctx, eventsql.CreateSocialPlatformParams{
		Name: strings.TrimSpace(req.Name), Icon: strings.TrimSpace(req.Icon), CreatedBy: actor,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return SocialPlatformDTO{}, ErrSocialPlatformNameTaken
		}
		return SocialPlatformDTO{}, fmt.Errorf("create social platform: %w", err)
	}
	return SocialPlatformDTO{ID: row.ID, Name: row.Name, Icon: row.Icon, IsActive: row.IsActive}, nil
}

func (r *Repository) UpdateSocialPlatform(ctx context.Context, id int16, req SocialPlatformRequest, actor *string) (bool, error) {
	rows, err := r.queries.UpdateSocialPlatform(ctx, eventsql.UpdateSocialPlatformParams{
		ID: id, Name: strings.TrimSpace(req.Name), Icon: strings.TrimSpace(req.Icon), UpdatedBy: actor,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return false, ErrSocialPlatformNameTaken
		}
		return false, fmt.Errorf("update social platform: %w", err)
	}
	return rows > 0, nil
}

func (r *Repository) SetSocialPlatformActive(ctx context.Context, id int16, active bool, actor *string) (bool, error) {
	rows, err := r.queries.SetSocialPlatformActive(ctx, eventsql.SetSocialPlatformActiveParams{
		ID: id, IsActive: active, UpdatedBy: actor,
	})
	if err != nil {
		return false, fmt.Errorf("set social platform active: %w", err)
	}
	return rows > 0, nil
}

// ListEventSocialLinks returns the rows UNRESOLVED — no platform name or icon.
// The service resolves those from the cached master list, which is what makes
// the cache read on every event page rather than only on the admin dropdown.
func (r *Repository) ListEventSocialLinks(ctx context.Context, eventID uuid.UUID) ([]SocialLinkDTO, error) {
	rows, err := r.queries.ListEventSocialLinks(ctx, eventID)
	if err != nil {
		return nil, fmt.Errorf("list event social links: %w", err)
	}
	out := make([]SocialLinkDTO, 0, len(rows))
	for _, row := range rows {
		out = append(out, SocialLinkDTO{
			ID: row.ID, PlatformID: row.PlatformID, URL: row.Url,
			Username: strv(row.Username), Leaderboard: row.Leaderboard,
		})
	}
	return out, nil
}

// CreateEventSocialLink maps the UNIQUE (event_id, platform_id) violation onto a
// domain sentinel. Without this the raw pg error reaches the service and renders
// as a 500 on what is an ordinary, expected authoring conflict.
func (r *Repository) CreateEventSocialLink(ctx context.Context, eventID uuid.UUID, req SocialLinkRequest, actor *string) (uuid.UUID, error) {
	row, err := r.queries.CreateEventSocialLink(ctx, eventsql.CreateEventSocialLinkParams{
		EventID: eventID, PlatformID: req.PlatformID, Url: strings.TrimSpace(req.URL),
		Username: nilIfEmpty(req.handle()), Leaderboard: req.Leaderboard, CreatedBy: actor,
	})
	if err != nil {
		if violates(err, leaderboardAccountIndex) {
			return uuid.Nil, ErrLeaderboardAccountTaken
		}
		if isUniqueViolation(err) {
			return uuid.Nil, ErrSocialPlatformLinked
		}
		if isForeignKeyViolation(err) {
			return uuid.Nil, ErrUnknownSocialPlatform
		}
		return uuid.Nil, fmt.Errorf("create event social link: %w", err)
	}
	return row.ID, nil
}

func (r *Repository) UpdateEventSocialLink(ctx context.Context, id, eventID uuid.UUID, req SocialLinkRequest, actor *string) (bool, error) {
	rows, err := r.queries.UpdateEventSocialLink(ctx, eventsql.UpdateEventSocialLinkParams{
		ID: id, EventID: eventID, PlatformID: req.PlatformID, Url: strings.TrimSpace(req.URL),
		Username: nilIfEmpty(req.handle()), Leaderboard: req.Leaderboard, UpdatedBy: actor,
	})
	if err != nil {
		if violates(err, leaderboardAccountIndex) {
			return false, ErrLeaderboardAccountTaken
		}
		if isUniqueViolation(err) {
			return false, ErrSocialPlatformLinked
		}
		if isForeignKeyViolation(err) {
			return false, ErrUnknownSocialPlatform
		}
		return false, fmt.Errorf("update event social link: %w", err)
	}
	return rows > 0, nil
}

// leaderboardAccountIndex is the partial unique index's name, as the migration
// and SCHEMA.md spell it. Matched by NAME because both it and the
// one-link-per-platform constraint arrive as 23505, and an admin told the wrong
// one of the two would go looking at the wrong field.
const leaderboardAccountIndex = "event_social_media_one_leaderboard_account"

func violates(err error, constraint string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.ConstraintName == constraint
}

// nilIfEmpty keeps "no username" as NULL rather than as an empty string: the
// column's CHECK admits NULL and refuses "", and two spellings of absent is how
// a query for "has a handle" starts returning rows that have none.
func nilIfEmpty(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func (r *Repository) DeleteEventSocialLink(ctx context.Context, id, eventID uuid.UUID) (bool, error) {
	rows, err := r.queries.DeleteEventSocialLink(ctx, eventsql.DeleteEventSocialLinkParams{ID: id, EventID: eventID})
	if err != nil {
		return false, fmt.Errorf("delete event social link: %w", err)
	}
	return rows > 0, nil
}

// --- Service ------------------------------------------------------------------

// socialPlatforms is the cached read of the platform master — EVERY platform,
// retired ones included.
//
// One key, one query. The active-only projection the authoring dropdown wants is
// filtered above this call, not cached separately: two keys would split the hit
// rate on a surface every event page reads while making nothing more correct.
// Retired rows have to be in here regardless, because a link saved against a
// withdrawn platform must still render its mark (FR-005).
//
// Freshness: the surface HAS a write path now, so every write below ends in
// InvalidateAfterCommit. The startup Invalidate(Master()) in cmd/api/main.go
// remains as a backstop; it is no longer the mechanism.
func (s *Service) socialPlatforms(ctx context.Context) ([]SocialPlatformDTO, error) {
	return cache.Through(ctx, s.cache, cache.SocialPlatformsKey(),
		func(ctx context.Context) ([]SocialPlatformDTO, error) {
			return s.repo.ListSocialPlatforms(ctx)
		})
}

// ListSocialPlatforms serves the authoring dropdown: ACTIVE platforms only.
func (s *Service) ListSocialPlatforms(ctx context.Context) ([]SocialPlatformDTO, error) {
	all, err := s.socialPlatforms(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]SocialPlatformDTO, 0, len(all))
	for _, p := range all {
		if p.IsActive {
			out = append(out, p)
		}
	}
	return out, nil
}

// ListAllSocialPlatforms serves the master-list management screen, where a
// retired platform must remain visible so it can be restored.
func (s *Service) ListAllSocialPlatforms(ctx context.Context) ([]SocialPlatformDTO, error) {
	return s.socialPlatforms(ctx)
}

func socialPlatformNotFound() error {
	return apperr.NotFound(apperr.CodeNotFound, "Social platform not found.")
}

func socialPlatformNameTakenError(name string) error {
	return apperr.Conflict(apperr.CodeSocialPlatformNameTaken,
		fmt.Sprintf("A social platform named %q already exists.", name))
}

// CreateSocialPlatform adds a platform to the shared master list.
//
// The invalidation is the load-bearing line. Without it every reader keeps
// serving the pre-write list until the next restart or TTL lapse — and because
// this surface shares gen:master, a bump here also refreshes the gender
// projections, which is harmless (they rebuild from the database on the next
// read) and is the accepted cost of one shared counter.
func (s *Service) CreateSocialPlatform(ctx context.Context, req SocialPlatformRequest, actor *string) (SocialPlatformDTO, error) {
	if err := req.validate(); err != nil {
		return SocialPlatformDTO{}, err
	}
	created := "SYSTEM"
	if actor != nil && *actor != "" {
		created = *actor
	}

	platform, err := s.repo.CreateSocialPlatform(ctx, req, created)
	if errors.Is(err, ErrSocialPlatformNameTaken) {
		return SocialPlatformDTO{}, socialPlatformNameTakenError(req.Name)
	}
	if err != nil {
		return SocialPlatformDTO{}, err
	}

	cache.InvalidateAfterCommit(ctx, s.cache, cache.Master())
	return platform, nil
}

func (s *Service) UpdateSocialPlatform(ctx context.Context, id int16, req SocialPlatformRequest, actor *string) error {
	if err := req.validate(); err != nil {
		return err
	}
	updated, err := s.repo.UpdateSocialPlatform(ctx, id, req, actor)
	if errors.Is(err, ErrSocialPlatformNameTaken) {
		return socialPlatformNameTakenError(req.Name)
	}
	if err != nil {
		return err
	}
	if !updated {
		return socialPlatformNotFound()
	}

	cache.InvalidateAfterCommit(ctx, s.cache, cache.Master())
	return nil
}

// SetSocialPlatformActive retires or restores a platform.
//
// There is no delete, and that is FR-005 rather than an omission: a row saved
// links point at must keep resolving, and the FK is ON DELETE RESTRICT so a
// delete would fail anyway the moment one event used it.
func (s *Service) SetSocialPlatformActive(ctx context.Context, id int16, active bool, actor *string) error {
	changed, err := s.repo.SetSocialPlatformActive(ctx, id, active, actor)
	if err != nil {
		return err
	}
	if !changed {
		return socialPlatformNotFound()
	}

	cache.InvalidateAfterCommit(ctx, s.cache, cache.Master())
	return nil
}

func socialLinkNotFound() error {
	return apperr.NotFound(apperr.CodeNotFound, "Social link not found.")
}

func socialPlatformLinkedError() error {
	return apperr.Conflict(apperr.CodeSocialPlatformLinked,
		"This event already has a link for that platform. Edit the existing one instead.")
}

// leaderboardAccountTakenError names the OTHER row, because the admin is
// looking at the one they just ticked and nothing on it explains the refusal.
//
// Its own code since spec 026 FR-019b. It borrowed CodeSocialPlatformLinked,
// and the console maps that number to "already has a link for that platform",
// which named the wrong reason for exactly the case this sentence exists for.
func leaderboardAccountTakenError() error {
	return apperr.Conflict(apperr.CodeLeaderboardAccountTaken,
		"Another account is already the one the leaderboard uses. Turn that one off first.")
}

func unknownSocialPlatformError() error {
	return apperr.BadRequest(apperr.CodeUnknownSocialPlatform,
		"That social platform does not exist or is no longer offered.")
}

// ListEventSocialLinks is the admin read. requireEvent is called here, matching
// content.go's List.
func (s *Service) ListEventSocialLinks(ctx context.Context, eventID uuid.UUID) ([]SocialLinkDTO, error) {
	if err := s.requireEvent(ctx, eventID); err != nil {
		return nil, err
	}
	return s.eventSocialLinks(ctx, eventID)
}

// eventSocialLinks reads the rows and resolves each one's platform name and icon
// from the CACHED master list.
//
// Resolving here rather than with a SQL join is what makes the cached surface
// genuinely read on every event page — the grounds on which the constitution
// admitted it. It also drops a join from the event detail read.
//
// It resolves against the FULL list, retired platforms included: a link saved
// against a platform that was later withdrawn must keep rendering its mark
// (FR-005). A link whose platform has vanished entirely — impossible while the
// FK stands — is skipped rather than rendered nameless.
func (s *Service) eventSocialLinks(ctx context.Context, eventID uuid.UUID) ([]SocialLinkDTO, error) {
	links, err := s.repo.ListEventSocialLinks(ctx, eventID)
	if err != nil {
		return nil, err
	}
	if len(links) == 0 {
		return links, nil
	}

	platforms, err := s.socialPlatforms(ctx)
	if err != nil {
		return nil, err
	}
	byID := make(map[int16]SocialPlatformDTO, len(platforms))
	for _, p := range platforms {
		byID[p.ID] = p
	}

	out := make([]SocialLinkDTO, 0, len(links))
	for _, l := range links {
		p, ok := byID[l.PlatformID]
		if !ok {
			continue
		}
		l.PlatformName = p.Name
		l.Icon = p.Icon
		out = append(out, l)
	}
	return out, nil
}

func (s *Service) CreateEventSocialLink(ctx context.Context, eventID uuid.UUID, req SocialLinkRequest, actor *string) (SocialLinkDTO, error) {
	if err := req.validate(); err != nil {
		return SocialLinkDTO{}, err
	}
	if err := s.requireEvent(ctx, eventID); err != nil {
		return SocialLinkDTO{}, err
	}
	// Resolve the platform BEFORE any write, and note where this read happens:
	// outside a transaction. cache.Through returns ErrInTransaction — a hard
	// error, not a degradation — so hoisting a platform read into one would turn
	// an ordinary create into a 500.
	if err := s.requireKnownPlatform(ctx, req.PlatformID); err != nil {
		return SocialLinkDTO{}, err
	}

	id, err := s.repo.CreateEventSocialLink(ctx, eventID, req, actor)
	switch {
	case errors.Is(err, ErrLeaderboardAccountTaken):
		return SocialLinkDTO{}, leaderboardAccountTakenError()
	case errors.Is(err, ErrSocialPlatformLinked):
		return SocialLinkDTO{}, socialPlatformLinkedError()
	case errors.Is(err, ErrUnknownSocialPlatform):
		return SocialLinkDTO{}, unknownSocialPlatformError()
	case err != nil:
		return SocialLinkDTO{}, err
	}

	return s.socialLinkByID(ctx, id, eventID)
}

// UpdateEventSocialLink deliberately does NOT call requireEvent — matching
// content.go's Update. It is not redundancy: with requireEvent, a link id
// belonging to another event would answer CodeEventNotFound instead of
// CodeNotFound, and clients and tests branch on that difference.
func (s *Service) UpdateEventSocialLink(ctx context.Context, id, eventID uuid.UUID, req SocialLinkRequest, actor *string) error {
	if err := req.validate(); err != nil {
		return err
	}
	if err := s.requireKnownPlatform(ctx, req.PlatformID); err != nil {
		return err
	}

	updated, err := s.repo.UpdateEventSocialLink(ctx, id, eventID, req, actor)
	switch {
	case errors.Is(err, ErrLeaderboardAccountTaken):
		return leaderboardAccountTakenError()
	case errors.Is(err, ErrSocialPlatformLinked):
		return socialPlatformLinkedError()
	case errors.Is(err, ErrUnknownSocialPlatform):
		return unknownSocialPlatformError()
	case err != nil:
		return err
	}
	if !updated {
		return socialLinkNotFound()
	}
	return nil
}

// DeleteEventSocialLink also skips requireEvent, for the same reason as Update.
func (s *Service) DeleteEventSocialLink(ctx context.Context, id, eventID uuid.UUID) error {
	deleted, err := s.repo.DeleteEventSocialLink(ctx, id, eventID)
	if err != nil {
		return err
	}
	if !deleted {
		return socialLinkNotFound()
	}
	return nil
}

// requireKnownPlatform refuses a platform id that is unknown OR retired.
//
// It reads the cached ACTIVE list, so a retired platform is refused for new
// links while links already saved against it keep resolving — the FK's
// ON DELETE RESTRICT is what protects those, not this check.
func (s *Service) requireKnownPlatform(ctx context.Context, platformID int16) error {
	platforms, err := s.socialPlatforms(ctx)
	if err != nil {
		return err
	}
	for _, p := range platforms {
		// IsActive is checked here, not in SQL: the cached list deliberately
		// carries retired rows so saved links keep resolving (FR-005). Omitting
		// this check would let a retired platform be chosen for a NEW link,
		// which is the half of FR-005 that has no other guard.
		if p.ID == platformID && p.IsActive {
			return nil
		}
	}
	return unknownSocialPlatformError()
}

func (s *Service) socialLinkByID(ctx context.Context, id, eventID uuid.UUID) (SocialLinkDTO, error) {
	links, err := s.eventSocialLinks(ctx, eventID)
	if err != nil {
		return SocialLinkDTO{}, err
	}
	for _, l := range links {
		if l.ID == id {
			return l, nil
		}
	}
	return SocialLinkDTO{}, socialLinkNotFound()
}

// --- HTTP (admin routes) -------------------------------------------------------

// RegisterAdminSocialRoutes mounts the social surface under the same
// JWT-protected group as the other admin routes.
//
// The master list has a full write path. There is deliberately NO DELETE: FR-005
// retires a platform through its active flag so saved links keep resolving, and
// the FK is ON DELETE RESTRICT so a delete would fail anyway once any event used
// it.
func (h *Handler) RegisterAdminSocialRoutes(g *echo.Group) {
	g.GET("/social-media", h.adminListSocialPlatforms)
	g.POST("/social-media", h.adminCreateSocialPlatform)
	g.PUT("/social-media/:platformId", h.adminUpdateSocialPlatform)
	g.PUT("/social-media/:platformId/active", h.adminSetSocialPlatformActive)

	g.GET("/events/:id/social-media", h.adminListEventSocialLinks)
	g.POST("/events/:id/social-media", h.adminCreateEventSocialLink)
	g.PUT("/events/:id/social-media/:blockId", h.adminUpdateEventSocialLink)
	g.DELETE("/events/:id/social-media/:blockId", h.adminDeleteEventSocialLink)
}

// adminListSocialPlatforms returns EVERY platform, retired ones included, each
// carrying is_active. One representation serves both consumers: the management
// screen needs the retired rows in order to restore them, and the authoring
// dropdown filters to the active ones. A second endpoint for the filtered view
// would be two things to keep in step for no gain.
func (h *Handler) adminListSocialPlatforms(c echo.Context) error {
	platforms, err := h.svc.ListAllSocialPlatforms(c.Request().Context())
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, platforms)
}

// platformID parses the master list's smallint key from the path.
func platformID(c echo.Context) (int16, error) {
	raw := c.Param("platformId")
	n, err := strconv.ParseInt(raw, 10, 16)
	if err != nil || n <= 0 {
		return 0, apperr.BadRequest(apperr.CodeValidation, "The platform id is not valid.")
	}
	return int16(n), nil
}

func (h *Handler) adminCreateSocialPlatform(c echo.Context) error {
	req, err := bindContent[SocialPlatformRequest](c)
	if err != nil {
		return err
	}
	platform, err := h.svc.CreateSocialPlatform(c.Request().Context(), req, h.adminActor(c))
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, platform)
}

func (h *Handler) adminUpdateSocialPlatform(c echo.Context) error {
	id, err := platformID(c)
	if err != nil {
		return err
	}
	req, err := bindContent[SocialPlatformRequest](c)
	if err != nil {
		return err
	}
	if err := h.svc.UpdateSocialPlatform(c.Request().Context(), id, req, h.adminActor(c)); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, nil)
}

func (h *Handler) adminSetSocialPlatformActive(c echo.Context) error {
	id, err := platformID(c)
	if err != nil {
		return err
	}
	req, err := bindContent[SocialPlatformActiveRequest](c)
	if err != nil {
		return err
	}
	if err := h.svc.SetSocialPlatformActive(c.Request().Context(), id, req.IsActive, h.adminActor(c)); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, nil)
}

func (h *Handler) adminListEventSocialLinks(c echo.Context) error {
	eventID, _, err := contentIDs(c)
	if err != nil {
		return err
	}
	links, err := h.svc.ListEventSocialLinks(c.Request().Context(), eventID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, links)
}

func (h *Handler) adminCreateEventSocialLink(c echo.Context) error {
	eventID, _, err := contentIDs(c)
	if err != nil {
		return err
	}
	req, err := bindContent[SocialLinkRequest](c)
	if err != nil {
		return err
	}
	link, err := h.svc.CreateEventSocialLink(c.Request().Context(), eventID, req, h.adminActor(c))
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, link)
}

// PUT and DELETE answer 200 with a null data field, NOT 204.
//
// Two conventions coexist in this domain: the event and ticket-type admin routes
// use 204, content.go uses this one. Social links follow content.go's because
// the frontend content hooks and the e2e assertions are built against it.
func (h *Handler) adminUpdateEventSocialLink(c echo.Context) error {
	eventID, linkID, err := contentIDs(c)
	if err != nil {
		return err
	}
	req, err := bindContent[SocialLinkRequest](c)
	if err != nil {
		return err
	}
	if err := h.svc.UpdateEventSocialLink(c.Request().Context(), linkID, eventID, req, h.adminActor(c)); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, nil)
}

func (h *Handler) adminDeleteEventSocialLink(c echo.Context) error {
	eventID, linkID, err := contentIDs(c)
	if err != nil {
		return err
	}
	if err := h.svc.DeleteEventSocialLink(c.Request().Context(), linkID, eventID); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, nil)
}
