package event

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/money"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// Service holds the event domain's business rules.
//
// It also implements the quota contract the order domain depends on. That contract
// is declared by its consumer as order.EventProvider (ARCHITECTURE.md §3.2 shows
// the interface living with the consumer), so the two domains share a shape rather
// than an import edge — nothing in internal/order imports this package.
//
// The quota semantics that contract carries are worth stating once, here, because
// every caller depends on them: ticket_types.quota is the REMAINING quota, not an
// original allocation. Checkout decrements it and cancel/expire/deny/failure
// restore it (spec FR-018). SCHEMA.md defines no quota_total column, so there is
// never a total to reconcile against.
type Service struct {
	pool   db.Beginner
	repo   *Repository
	orders OrderChecker
	log    *logger.Logger
	cache  cache.Lists

	// brandAssets is the `uploads` table, which this domain does not own
	// (Principle II). brandStore is the object store itself. brandLinks signs
	// the links a browser reads banners and logos through (spec 032). All nil
	// means brand images cannot be uploaded or shown, reported as such — it must
	// never mean the event screens fail to load.
	brandAssets BrandAssets
	brandStore  objectstore.Proofs
	brandLinks  BrandLinker

	// points seeds a new event's point configuration. An interface satisfied in
	// cmd/api, because `event_point_settings` belongs to the points domain and
	// Principle II forbids importing its repository.
	points PointsSeeder

	// reissuer re-stamps default visitor handles when the prefix changes (spec
	// 029 FR-037), and notifier tells open boards afterwards. Both are
	// interfaces satisfied in cmd/api: `attendees` belongs to the order domain
	// and the live hub to points, and this one imports neither.
	reissuer HandleReissuer
	notifier LeaderboardNotifier
}

// PointsSeeder gives a new event the point configuration FR-074 promises.
//
// One method, and it takes only an id: this domain has no opinion about what
// the defaults are, and should not — they are the points domain's, expressed as
// column defaults, and a second copy here would be a second thing to keep in
// step.
type PointsSeeder interface {
	// The transaction is passed because the event row does not exist outside it
	// yet — a seeder on the pool is refused by the foreign key, which is the
	// constraint correctly insisting that settings cannot precede their event.
	SeedEventSettings(ctx context.Context, tx pgx.Tx, eventID uuid.UUID) error
}

// WithPointsSeeder attaches the seeder. Optional, and its absence is logged
// rather than silent — an unwired seeder means every event created is unusable
// for sales.
func (s *Service) WithPointsSeeder(p PointsSeeder) *Service {
	s.points = p
	return s
}

// NewService builds the event service.
//
// orders may be nil for callers that only use the guest-facing catalog reads and
// the quota contract; the admin delete guards and sold counts require it.
//
// The cache starts as a no-op, so a service built without WithCache behaves
// exactly as it did before the cache existed — which is what every existing test
// relies on.
func NewService(pool db.Beginner, repo *Repository, orders OrderChecker, log *logger.Logger) *Service {
	return &Service{pool: pool, repo: repo, orders: orders, log: log, cache: cache.NoOp{}}
}

// WithCache installs the list cache (Constitution Principle VII). Passing nil
// leaves the no-op in place rather than panicking later on a read.
func (s *Service) WithCache(c cache.Lists) *Service {
	if c != nil {
		s.cache = c
	}
	return s
}

// ListPublishedEvents returns the guest-facing catalog.
//
// This is the highest-traffic read in the product — every guest starts here — and
// it changes only when an admin edits an event, so it is cached. Freshness comes
// from the admin write path invalidating the events scope on commit, not from
// expiry: a newly published event is visible on the very next request. That
// includes a banner upload: SaveBrandAsset invalidates the same scope.
//
// Each card shows its event's UPLOADED banner when it has one (spec 032 FR-021),
// resolved for the whole page in one lookup inside the cached loader, so a cache
// hit costs no database read at all (FR-021a). What the cache holds is the
// banner's object KEY; the signed link is made AFTER the cache read, so a list's
// own lifetime never decides when a link expires (FR-015).
func (s *Service) ListPublishedEvents(ctx context.Context) ([]EventSummary, error) {
	entries, err := cache.Through(ctx, s.cache, cache.EventsPublicKey(),
		func(ctx context.Context) ([]catalogEntry, error) {
			events, err := s.repo.ListPublishedEvents(ctx)
			if err != nil {
				return nil, err
			}
			return s.withBannerKeys(ctx, events), nil
		})
	if err != nil {
		return nil, err
	}
	return s.resolveBanners(ctx, entries), nil
}

// catalogEntry is one cached listing card: the wire summary plus the object key
// of the event's uploaded banner, if any. Never serialised to the wire.
//
// EMBEDDED, NOT WRAPPED, and that is load-bearing (spec 032 research R5). An
// embedded struct flattens on encode, so an entry cached by the previous release
// — a plain EventSummary array — decodes into this with an empty key, and an
// entry written here decodes into a plain EventSummary on an instance still
// running the previous release. A wrapper would decode the old shape
// SUCCESSFULLY into zero values, and cache.Through only treats a decode ERROR as
// a miss: the listing would be a page of blank events until the entry expired.
type catalogEntry struct {
	EventSummary
	BannerKey string `json:"banner_key,omitempty"`
}

// withBannerKeys attaches each event's uploaded-banner key, in ONE read. A lookup
// that fails costs the banners, never the listing (FR-011): the cards keep the
// text column.
func (s *Service) withBannerKeys(ctx context.Context, events []EventSummary) []catalogEntry {
	entries := make([]catalogEntry, len(events))
	ids := make([]uuid.UUID, len(events))
	for i, e := range events {
		entries[i] = catalogEntry{EventSummary: e}
		ids[i] = e.ID
	}
	if s.brandAssets == nil || len(ids) == 0 {
		return entries
	}
	keys, err := s.brandAssets.CurrentMany(ctx, objectstore.TypeEventBanner, ids)
	if err != nil {
		s.log.WarnContext(ctx, "event banners could not be resolved; the listing shows the stored banner URLs",
			"events", len(ids), "error", err.Error())
		return entries
	}
	for i := range entries {
		entries[i].BannerKey = keys[entries[i].ID]
	}
	return entries
}

// resolveBanners turns cached entries into wire summaries: the uploaded banner's
// signed link when there is one and it could be signed, the text column
// otherwise. One signing call for the page.
//
// It never modifies entries: on a cache miss every concurrent caller shares the
// loader's result, so each card is copied before its banner is set.
func (s *Service) resolveBanners(ctx context.Context, entries []catalogEntry) []EventSummary {
	var links map[string]string
	if s.brandLinks != nil {
		keys := make([]string, 0, len(entries))
		for _, e := range entries {
			if e.BannerKey != "" {
				keys = append(keys, e.BannerKey)
			}
		}
		if len(keys) > 0 {
			var err error
			links, err = s.brandLinks.Links(ctx, keys)
			if err != nil {
				s.log.WarnContext(ctx, "event banner links could not be signed; those cards show the stored banner URL",
					"banners", len(keys), "error", err.Error())
			}
		}
	}
	out := make([]EventSummary, len(entries))
	for i, e := range entries {
		summary := e.EventSummary
		if link, ok := links[e.BannerKey]; ok && e.BannerKey != "" {
			summary.BannerURL = &link
		}
		out[i] = summary
	}
	return out
}

// PublishedEventByID reads a published event by id for another domain, through
// an adapter (spec 029: the visitor leaderboard). Unpublished is ErrNotFound —
// translated by the caller, which owns the refusal its own surface speaks.
func (s *Service) PublishedEventByID(ctx context.Context, id uuid.UUID) (EventDetail, error) {
	return s.repo.GetPublishedEventByID(ctx, id)
}

// GetPublishedEventBySlug returns one published event's content-only detail
// (clarification 2026-08-05): no ticket or package data — those load through
// TicketTypesForEventSlug / PackagesForEventSlug on the selection page only.
// Unpublished events are reported as not found so drafts stay invisible.
func (s *Service) GetPublishedEventBySlug(ctx context.Context, slug string) (EventDetail, error) {
	detail, err := s.repo.GetPublishedEventBySlug(ctx, slug)
	if errors.Is(err, ErrNotFound) {
		return EventDetail{}, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	if err != nil {
		return EventDetail{}, err
	}

	hasTerms, err := s.repo.EventHasTerms(ctx, detail.ID)
	if err != nil {
		return EventDetail{}, err
	}
	detail.HasTerms = hasTerms

	// CMS content blocks, position-ordered (T032). Three cheap indexed reads;
	// the detail page is static content, not live inventory.
	activities, err := s.repo.ListActivities(ctx, detail.ID)
	if err != nil {
		return EventDetail{}, err
	}
	detail.Activities = make([]ActivityDTO, 0, len(activities))
	for _, row := range activities {
		detail.Activities = append(detail.Activities, ActivityDTO{
			ID: row.ID, Title: row.Title, Description: row.Description,
			Icon: row.Icon, Position: row.Position,
		})
	}

	stars, err := s.repo.ListGuestStars(ctx, detail.ID)
	if err != nil {
		return EventDetail{}, err
	}
	detail.GuestStars = make([]GuestStarDTO, 0, len(stars))
	for _, row := range stars {
		detail.GuestStars = append(detail.GuestStars, GuestStarDTO{
			ID: row.ID, Name: row.Name, Position: row.Position,
		})
	}

	guidelines, err := s.repo.ListGuidelines(ctx, detail.ID)
	if err != nil {
		return EventDetail{}, err
	}
	detail.Guidelines = make([]GuidelineDTO, 0, len(guidelines))
	for _, row := range guidelines {
		detail.Guidelines = append(detail.Guidelines, GuidelineDTO{
			ID: row.ID, Description: row.Description, Icon: row.Icon, Position: row.Position,
		})
	}

	// Spec 024: the event's social channels, already joined to their platform's
	// name and icon and ordered by platform id — the master list's own order, so
	// every event presents its channels consistently rather than in save order.
	//
	// This read is NOT cached, and that is the point: it rides on this
	// single-record detail read, which Principle VII keeps outside the cacheable
	// set. An admin's link edit is therefore visible on the very next guest read
	// with no invalidation anywhere. The repository already returns an empty
	// slice rather than nil, so the field serializes as [] for an event with no
	// links and the footer can map without a guard.
	// s.eventSocialLinks, NOT s.repo.ListEventSocialLinks: the repository method
	// returns rows with no platform name or icon. Resolution happens in the
	// service, against the CACHED master list — which is what makes that surface
	// read on every event page rather than only on the admin dropdown.
	links, err := s.eventSocialLinks(ctx, detail.ID)
	if err != nil {
		return EventDetail{}, err
	}
	detail.SocialLinks = links

	// Spec 031 FR-001: the event's own brand mark, for every guest surface
	// scoped to this event.
	//
	// DELIBERATELY NOT FATAL (FR-002). The logo is decoration and the store is a
	// soft dependency, so an error here leaves the field nil and the event
	// complete — the same degradation the visitor leaderboard's adapter already
	// chose, and what the constitution requires of any guest-facing path that
	// references a brand asset.
	//
	// Riding on this read rather than a dedicated endpoint, for the same reason
	// the social links do: this response is already fetched on every
	// event-scoped page, so no new unauthenticated surface is created. It is
	// also NOT cached — Principle VII keeps single-record detail reads outside
	// the cacheable set — so an organiser's upload is visible on the very next
	// guest request with no invalidation anywhere.
	//
	// The BANNER rides along (spec 032 FR-021): the uploaded one's signed link
	// wins, the text column is the fallback — the same rule as the listing, and
	// the venue guidelines card reads the same field.
	detail.LogoURL, detail.BannerURL = s.brandImages(ctx, detail.ID, detail.BannerURL)

	return detail, nil
}

// brandImages resolves the detail page's logo and banner: the logo's signed link
// or nil, and the uploaded banner's signed link or bannerColumn. Both are looked
// up in ONE read and signed in ONE call, so a detail read costs one database
// round trip and one cache round trip for its images, not two of each.
//
// Every "no image" cause — the event has none, the store is switched off, a
// lookup or a signature failed — collapses to the same value on purpose, so each
// consumer has a single case (spec 031 FR-002, spec 032 FR-011). Errors are
// swallowed because no caller may fail a page over a decorative image; they are
// logged so the cause is still visible to an operator.
func (s *Service) brandImages(ctx context.Context, eventID uuid.UUID, bannerColumn *string) (logo, banner *string) {
	banner = bannerColumn
	if s.brandAssets == nil || s.brandLinks == nil {
		return nil, banner
	}
	current, err := s.brandAssets.CurrentAll(ctx, eventID)
	if err != nil {
		s.log.WarnContext(ctx, "event brand images could not be resolved",
			"event_id", eventID.String(), "error", err.Error())
		return nil, banner
	}
	logoKey := current[objectstore.TypeEventLogo]
	bannerKey := current[objectstore.TypeEventBanner]

	keys := make([]string, 0, 2)
	for _, k := range []string{logoKey, bannerKey} {
		if k != "" {
			keys = append(keys, k)
		}
	}
	if len(keys) == 0 {
		return nil, banner
	}
	links, err := s.brandLinks.Links(ctx, keys)
	if err != nil {
		s.log.WarnContext(ctx, "event brand images could not be signed",
			"event_id", eventID.String(), "error", err.Error())
	}
	if link, ok := links[logoKey]; ok && logoKey != "" {
		logo = &link
	}
	if link, ok := links[bannerKey]; ok && bannerKey != "" {
		banner = &link
	}
	return logo, banner
}

// TermsForEventSlug returns the published event's current Terms & Conditions
// document (GET /ticket/terms-condition/:event_id).
//
// The two failure modes carry distinct codes on purpose: an unknown or
// unpublished event is 404001, while a known event whose organizer has not
// authored terms yet is 404002 — the dialog words those differently.
func (s *Service) TermsForEventSlug(ctx context.Context, slug string) (EventTermsDTO, error) {
	detail, err := s.repo.GetPublishedEventBySlug(ctx, slug)
	if errors.Is(err, ErrNotFound) {
		return EventTermsDTO{}, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	if err != nil {
		return EventTermsDTO{}, err
	}

	row, err := s.repo.GetEventTermsByEventID(ctx, detail.ID)
	if errors.Is(err, ErrNotFound) {
		return EventTermsDTO{}, apperr.NotFound(apperr.CodeTermsMissing,
			"This event has no Terms & Conditions yet.")
	}
	if err != nil {
		return EventTermsDTO{}, err
	}
	return EventTermsDTO{ID: row.ID, Content: row.Content, UpdatedAt: row.UpdatedAt}, nil
}

// TicketTypesForEventSlug returns the sellable ticket types of a published
// event with live remaining quota (GET /ticket/:event_id).
func (s *Service) TicketTypesForEventSlug(ctx context.Context, slug string) ([]TicketTypeSummary, error) {
	detail, err := s.repo.GetPublishedEventBySlug(ctx, slug)
	if errors.Is(err, ErrNotFound) {
		return nil, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	if err != nil {
		return nil, err
	}

	// Cached per event. QuotaRemaining is live inventory, so this list is only
	// safe to cache because every quota movement invalidates the event scope on
	// commit — booking, cancellation, expiry, denial and failure alike. The
	// number here is a DISPLAY value: no sale is ever authorised against it, only
	// against the row-locked UPDATE in the booking transaction (Principle VII).
	return cache.Through(ctx, s.cache, cache.TicketTypesPublicKey(detail.ID),
		func(ctx context.Context) ([]TicketTypeSummary, error) {
			rows, err := s.repo.ListTicketTypesByEventID(ctx, detail.ID)
			if err != nil {
				return nil, err
			}

			out := make([]TicketTypeSummary, 0, len(rows))
			for _, row := range rows {
				out = append(out, TicketTypeSummary{
					ID:             row.ID,
					Name:           row.Name,
					Description:    row.Description,
					Price:          money.From(row.Price),
					QuotaRemaining: row.Quota,
					SalesStart:     row.SalesStart,
					SalesEnd:       row.SalesEnd,
					EventStart:     row.EventStart,
					EventEnd:       row.EventEnd,
				})
			}
			return out, nil
		})
}

// PackagesForEventSlug returns the ACTIVE packages of a published event with
// derived availability (GET /packages/:event_id).
func (s *Service) PackagesForEventSlug(ctx context.Context, slug string) ([]PackageSummaryDTO, error) {
	detail, err := s.repo.GetPublishedEventBySlug(ctx, slug)
	if errors.Is(err, ErrNotFound) {
		return nil, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	if err != nil {
		return nil, err
	}
	return s.PackagesForEvent(ctx, detail.ID)
}

// PackagesForEvent returns every ACTIVE package of an event as public summary
// rows with derived availability, in exactly two queries regardless of package
// count. Used by GET /events/:slug and the availability-only polling route.
func (s *Service) PackagesForEvent(ctx context.Context, eventID uuid.UUID) ([]PackageSummaryDTO, error) {
	// Same reasoning as the ticket list: AvailableUnits is derived from the
	// constituents' remaining quota, so it moves with every booking and every
	// restore, and every one of those bumps this event's scope.
	return cache.Through(ctx, s.cache, cache.PackagesByEventKey(eventID),
		func(ctx context.Context) ([]PackageSummaryDTO, error) {
			rows, err := s.repo.ListPackagesWithAvailabilityByEventID(ctx, eventID)
			if err != nil {
				return nil, err
			}

			// Only ACTIVE packages appear to guests; inactive ones are admin-visible only.
			filtered := rows[:0]
			for _, row := range rows {
				if row.IsActive {
					filtered = append(filtered, row)
				}
			}

			return s.assemblePackageSummaries(ctx, filtered)
		})
}

// assemblePackageSummaries attaches batched components and maps rows to the
// public DTO. Rows already carry availability, so this never re-queries it.
func (s *Service) assemblePackageSummaries(ctx context.Context, rows []PackageRowWithAvailability) ([]PackageSummaryDTO, error) {
	ids := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}

	components, err := s.repo.ListPackageComponentsByPackageIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	byPackage := make(map[uuid.UUID][]PackageComponentRow, len(rows))
	for _, c := range components {
		byPackage[c.PackageID] = append(byPackage[c.PackageID], c)
	}

	out := make([]PackageSummaryDTO, 0, len(rows))
	for _, row := range rows {
		purchasable := false
		if row.Purchasable != nil {
			purchasable = *row.Purchasable
		}
		packageComponents := byPackage[row.ID]
		componentDTOs := make([]PackageComponentDTO, 0, len(packageComponents))
		for _, c := range packageComponents {
			componentDTOs = append(componentDTOs, PackageComponentDTO{
				TicketTypeID:    c.TicketTypeID.String(),
				TicketTypeName:  c.Name,
				QuantityPerUnit: c.QuantityPerUnit,
			})
		}
		out = append(out, PackageSummaryDTO{
			ID:             row.ID.String(),
			Name:           row.Name,
			Description:    row.Description,
			Price:          money.From(row.Price),
			SalesStart:     row.SalesStart,
			SalesEnd:       row.SalesEnd,
			AvailableUnits: row.AvailableUnits,
			Purchasable:    purchasable,
			Components:     componentDTOs,
		})
	}
	return out, nil
}

// --- Quota contract (consumed by the order domain) ------------------------

// CheckAndDeductQuota atomically reserves qty seats on a ticket type inside the
// caller's transaction, returning an insufficient-quota error when the remaining
// quota cannot cover the request.
func (s *Service) CheckAndDeductQuota(ctx context.Context, tx pgx.Tx, ticketTypeID uuid.UUID, qty int32) error {
	return s.repo.CheckAndDeductQuota(ctx, tx, ticketTypeID, qty)
}

// RestoreQuota returns qty seats to a ticket type inside the caller's transaction.
func (s *Service) RestoreQuota(ctx context.Context, tx pgx.Tx, ticketTypeID uuid.UUID, qty int32) error {
	return s.repo.RestoreQuota(ctx, tx, ticketTypeID, qty)
}

// CurrentTermsForEvent returns the identity of the event's current Terms &
// Conditions document, or ErrNotFound when none is authored. The order domain
// consumes this through its EventProvider contract: booking refuses events
// without terms, and agreement recording pins the id the guest actually saw.
func (s *Service) CurrentTermsForEvent(ctx context.Context, eventID uuid.UUID) (TermsRow, error) {
	return s.repo.GetEventTermsByEventID(ctx, eventID)
}

// GetTicketTypeForCheckout returns the current server-side price and sales window
// for a ticket type, so checkout never trusts a client-supplied total. It reads
// inside the caller's transaction.
func (s *Service) GetTicketTypeForCheckout(ctx context.Context, tx pgx.Tx, id uuid.UUID) (TicketTypeRow, error) {
	row, err := s.repo.GetTicketTypeByID(ctx, tx, id)
	if errors.Is(err, ErrNotFound) {
		return TicketTypeRow{}, apperr.BadRequest(apperr.CodeTicketTypeNotFound,
			fmt.Sprintf("Ticket type %s does not exist.", id))
	}
	if err != nil {
		return TicketTypeRow{}, err
	}
	return row, nil
}
