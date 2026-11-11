package event

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/money"
	"github.com/manjo/ticketing/backend/pkg/sanitize"
)

// --- Events ---------------------------------------------------------------

// ListEvents returns one page of events, in any status, for the admin dashboard.
//
// Shares the events scope with the guest catalogue: the same writes invalidate
// both — and every page of both — so the admin table can never lag behind an edit
// the admin just made.
func (s *Service) ListEvents(ctx context.Context, page httpx.PageRequest, filter EventFilter) (httpx.Page[EventAdminView], error) {
	page = page.Normalize()
	// The filters are part of the key (spec 027 FR-240). Two reads of "page 1"
	// no longer mean the same rows, and a key built from paging alone would
	// serve a search result to an unfiltered read.
	key := cache.EventsAdminKey(
		filter.Status,
		filter.Search,
		cache.Paging{Page: page.Page, Size: page.Size},
	)
	return cache.Through(ctx, s.cache, key,
		func(ctx context.Context) (httpx.Page[EventAdminView], error) {
			return s.listEvents(ctx, page, filter)
		})
}

func (s *Service) listEvents(ctx context.Context, page httpx.PageRequest, filter EventFilter) (httpx.Page[EventAdminView], error) {
	// Count first: clamping an out-of-range page to the last one needs the total,
	// and a page read past the end comes back empty with nothing to clamp against.
	total, err := s.repo.CountEvents(ctx, filter)
	if err != nil {
		return httpx.Page[EventAdminView]{}, err
	}
	if total == 0 {
		return httpx.EmptyPage[EventAdminView](page), nil
	}
	page = page.ClampTo(total)

	rows, err := s.repo.ListEvents(ctx, page, filter)
	if err != nil {
		return httpx.Page[EventAdminView]{}, err
	}
	return httpx.NewPage(rows, page, total), nil
}

// ListEventOptions returns every event as an id/name pair, for the filter
// dropdowns on the admin order and attendee lists.
//
// Deliberately uncached. It is two columns over a table that is small by
// construction, and leaving it out of the cache settles any question about
// whether a selector projection sits inside Constitution Principle VII's closed
// surface list — it simply is not cached at all (spec 021 research R6).
func (s *Service) ListEventOptions(ctx context.Context, query *string, offset, limit *int32) ([]EventOption, error) {
	return s.repo.ListEventOptions(ctx, query, offset, limit)
}

// GetEventDetail returns one event with its ticket types and their derived sold
// counts.
func (s *Service) GetEventDetail(ctx context.Context, id uuid.UUID) (EventAdminDetail, error) {
	view, err := s.repo.GetEventByID(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return EventAdminDetail{}, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	if err != nil {
		return EventAdminDetail{}, err
	}

	types, err := s.ListTicketTypes(ctx, id)
	if err != nil {
		return EventAdminDetail{}, err
	}
	return EventAdminDetail{EventAdminView: view, TicketTypes: types}, nil
}

// CreateEvent validates and inserts an event.
func (s *Service) CreateEvent(ctx context.Context, req EventRequest) (EventAdminView, error) {
	if err := req.Validate(); err != nil {
		return EventAdminView{}, err
	}

	// The event and its point configuration commit TOGETHER (FR-074).
	//
	// An event without settings is not a cosmetic gap: every read in the points
	// domain assumes the row exists, so a scan, a sale and a settings save all
	// answer 500 without it. That was the state until 2026-09-02 — migration
	// 000022 backfilled the events that existed and nothing seeded the ones
	// created afterwards.
	//
	// Seeding in a second statement after the insert would leave the same window
	// open, just narrower, so both go in one transaction.
	var created EventAdminView
	err := db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		var err error
		created, err = s.repo.WithTx(tx).CreateEvent(txCtx, toEventParams(req))
		if err != nil {
			return err
		}
		if s.points == nil {
			// Unset only in tests that do not exercise points. Loud in the log
			// rather than silent, because in a running system it would mean
			// every event created since start-up is unusable for sales.
			s.log.WarnContext(txCtx, "event created without point settings; the points seeder is not wired",
				"event_id", created.ID.String())
			return nil
		}
		return s.points.SeedEventSettings(txCtx, tx, created.ID)
	})
	if errors.Is(err, ErrSlugTaken) {
		return EventAdminView{}, slugTakenError(req.Slug)
	}
	if err != nil {
		return EventAdminView{}, err
	}

	// A new event joins the catalogue, so the catalogue's cached list is now
	// wrong. Only the events scope: a brand-new event has no per-event entries
	// derived from it yet.
	cache.InvalidateAfterCommit(ctx, s.cache, cache.Events())
	return created, nil
}

// UpdateEvent validates and replaces an event's fields.
func (s *Service) UpdateEvent(ctx context.Context, id uuid.UUID, req EventRequest) (EventAdminView, error) {
	if err := req.Validate(); err != nil {
		return EventAdminView{}, err
	}

	updated, err := s.repo.UpdateEvent(ctx, id, toEventParams(req))
	switch {
	case errors.Is(err, ErrSlugTaken):
		return EventAdminView{}, slugTakenError(req.Slug)
	case errors.Is(err, ErrNotFound):
		return EventAdminView{}, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	case err != nil:
		return EventAdminView{}, err
	}

	// Both scopes. A publish/unpublish or a title change alters the catalogue row
	// AND the event's own admin and ticket views, and there is no cheap way to
	// tell which fields moved — bumping both costs two INCRs.
	cache.InvalidateAfterCommit(ctx, s.cache, cache.Events(), cache.Event(id))
	return updated, nil
}

// DeleteEvent removes an event and all of its ticket types in one transaction.
//
// The sequence matters and cannot be collapsed: ticket_types.event_id is
// ON DELETE RESTRICT, so the ticket types must go first, and the order guard must
// run inside the same transaction or an order could be placed between the check
// and the delete. Packages are checked first: packages.event_id is ON DELETE
// RESTRICT, so the DB would reject the delete with a raw constraint violation if
// a package existed, but we surface a clean 400 instead (Constitution Principle
// VI). If anything is referenced, the whole transaction rolls back and
// nothing is deleted.
func (s *Service) DeleteEvent(ctx context.Context, id uuid.UUID) error {
	if s.orders == nil {
		return errors.New("event: no order checker configured")
	}

	var found bool

	err := db.InTx(ctx, s.pool, func(ctx context.Context, tx pgx.Tx) error {
		// Guard 1: packages with this event cannot exist.
		packageCount, err := s.repo.CountPackagesByEventID(ctx, id)
		if err != nil {
			return err
		}
		if packageCount > 0 {
			return apperr.BadRequest(apperr.CodeEventHasOrders,
				"This event cannot be deleted because it has associated packages.")
		}

		ticketTypeIDs, err := s.repo.ListTicketTypeIDsByEventID(ctx, tx, id)
		if err != nil {
			return err
		}

		hasOrders, err := s.orders.HasOrdersForTicketTypes(ctx, tx, ticketTypeIDs)
		if err != nil {
			return err
		}
		if hasOrders {
			return apperr.BadRequest(apperr.CodeEventHasOrders,
				"This event cannot be deleted because one of its ticket types has been ordered.")
		}

		if err := s.repo.DeleteTicketTypesByEventID(ctx, tx, id); err != nil {
			return err
		}

		found, err = s.repo.DeleteEvent(ctx, tx, id)
		if err != nil {
			return err
		}

		// Registered inside the transaction, executed after it commits — so a
		// guard that rolls the delete back never invalidates anything. Both
		// scopes: the event leaves the catalogue and its ticket types went with
		// it. Note this runs from the transaction context on purpose; issuing the
		// cache command here directly would hold the row locks across a network
		// round-trip, which is exactly what Principle VII forbids.
		cache.InvalidateAfterCommit(ctx, s.cache, cache.Events(), cache.Event(id))
		return nil
	})
	if err != nil {
		return err
	}
	if !found {
		return apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	return nil
}

// --- Lookups consumed by the order domain ---------------------------------

// TicketTypeNames resolves ticket type ids to display names, so the admin order
// views can label rows without reading this domain's tables directly.
func (s *Service) TicketTypeNames(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error) {
	return s.repo.TicketTypeNamesByIDs(ctx, ids)
}

// TicketTypeQuotas reports how many seats each of the given ticket types has
// left. Read-only, and outside any transaction: it informs an operator, it does
// not guard a deduction — CheckAndDeductQuota is what makes overselling
// impossible, and it does so under a row lock this cannot and must not hold.
func (s *Service) TicketTypeQuotas(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]TicketTypeQuotaRecord, error) {
	return s.repo.TicketTypeQuotasByIDs(ctx, ids)
}

// TicketTypeDisplays resolves ticket type ids to their display labels and owning
// event, so the guest-facing order page can name what was bought and which event
// it belongs to without reading this domain's tables directly.
func (s *Service) TicketTypeDisplays(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]TicketTypeDisplayRecord, error) {
	return s.repo.TicketTypeDisplaysByIDs(ctx, ids)
}

// TicketTypeIDsForEvent resolves an event to its ticket type ids, letting the
// order domain filter its own tables by event without JOINing across the boundary.
func (s *Service) TicketTypeIDsForEvent(ctx context.Context, eventID uuid.UUID) ([]uuid.UUID, error) {
	return s.repo.ListTicketTypeIDsByEventID(ctx, nil, eventID)
}

// EventIDsForTicketTypes is the inverse, and satisfies payment.EventScopeLookup.
//
// The payment domain calls it after a webhook or the sweeper restores quota: it
// knows which ticket types were credited but not which events they belong to, and
// the guest-facing ticket lists it must invalidate are scoped per event.
func (s *Service) EventIDsForTicketTypes(ctx context.Context, ticketTypeIDs []uuid.UUID) ([]uuid.UUID, error) {
	return s.repo.EventIDsByTicketTypeIDs(ctx, ticketTypeIDs)
}

// --- Ticket types ---------------------------------------------------------

// ListTicketTypes returns one event's ticket types with their derived sold counts.
//
// The sold count is derived from order_items, so it moves on every booking —
// which is exactly why booking bumps this event's scope alongside the quota it
// deducts.
func (s *Service) ListTicketTypes(ctx context.Context, eventID uuid.UUID) ([]TicketTypeAdminView, error) {
	return cache.Through(ctx, s.cache, cache.TicketTypesAdminKey(eventID),
		func(ctx context.Context) ([]TicketTypeAdminView, error) {
			rows, err := s.repo.ListTicketTypesAdmin(ctx, eventID)
			if err != nil {
				return nil, err
			}
			return s.withSoldCounts(ctx, rows)
		})
}

// GetTicketType returns one ticket type with its derived sold count.
func (s *Service) GetTicketType(ctx context.Context, id uuid.UUID) (TicketTypeAdminView, error) {
	row, err := s.repo.GetTicketTypeAdmin(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return TicketTypeAdminView{}, ticketTypeNotFound()
	}
	if err != nil {
		return TicketTypeAdminView{}, err
	}

	views, err := s.withSoldCounts(ctx, []TicketTypeRow{row})
	if err != nil {
		return TicketTypeAdminView{}, err
	}
	return views[0], nil
}

// CreateTicketType validates and inserts a ticket type under an existing event.
func (s *Service) CreateTicketType(ctx context.Context, req TicketTypeRequest) (TicketTypeAdminView, error) {
	if err := req.Validate(true); err != nil {
		return TicketTypeAdminView{}, err
	}

	// Checked explicitly so an unknown event_id is a clear 400 rather than a raw
	// foreign-key violation. The row is kept, not discarded: containment needs
	// the parent's own dates and this is the only read that would fetch them.
	parent, err := s.repo.GetEventByID(ctx, req.EventID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return TicketTypeAdminView{}, apperr.BadRequest(apperr.CodeEventNotFound,
				fmt.Sprintf("Event %s does not exist.", req.EventID))
		}
		return TicketTypeAdminView{}, err
	}
	if err := checkSalesWindowWithin(req, parent); err != nil {
		return TicketTypeAdminView{}, err
	}
	if err := checkEventWindowWithin(req, parent); err != nil {
		return TicketTypeAdminView{}, err
	}

	created, err := s.repo.CreateTicketType(ctx, AdminTicketTypeParams{
		EventID:     req.EventID,
		Name:        req.Name,
		Description: normalizeOptionalText(req.Description),
		Price:       req.Price.Decimal(),
		Quota:       req.Quota,
		SalesStart:  req.SalesStart,
		SalesEnd:    req.SalesEnd,
		EventStart:  req.EventStart,
		EventEnd:    req.EventEnd,

		IsVisible: req.Visible(),
	})
	if err != nil {
		return TicketTypeAdminView{}, err
	}

	// The event's guest-facing ticket list and its admin table both gained a row.
	// Only this event's scope — another event's cached lists are untouched (FR-009).
	cache.InvalidateAfterCommit(ctx, s.cache, cache.Event(created.EventID))

	// A freshly created ticket type has no sales yet, so every bucket is zero.
	// The master list is still read: FR-009 wants the buckets present-and-zero,
	// not absent, and a client must not have to infer the status set.
	var statuses []string
	if s.orders != nil {
		statuses, err = s.orders.OrderStatuses(ctx)
		if err != nil {
			return TicketTypeAdminView{}, err
		}
	}
	return toTicketTypeView(created, buildSoldBreakdown(statuses, nil)), nil
}

// UpdateTicketType validates and replaces a ticket type's fields.
//
// event_id is immutable and ignored if sent. The submitted quota replaces the
// remaining quota absolutely.
func (s *Service) UpdateTicketType(ctx context.Context, id uuid.UUID, req TicketTypeRequest) (TicketTypeAdminView, error) {
	if err := req.Validate(false); err != nil {
		return TicketTypeAdminView{}, err
	}

	// Unlike create, this path knows nothing about the parent event — event_id is
	// immutable and ignored on update, so the request cannot be trusted for it.
	// Resolve the owning event from the stored row to check containment BEFORE
	// the write; afterwards the old window is gone and the check is unprovable.
	existing, err := s.repo.GetTicketTypeAdmin(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return TicketTypeAdminView{}, ticketTypeNotFound()
	}
	if err != nil {
		return TicketTypeAdminView{}, err
	}
	parent, err := s.repo.GetEventByID(ctx, existing.EventID)
	if err != nil {
		return TicketTypeAdminView{}, err
	}
	if err := checkSalesWindowWithin(req, parent); err != nil {
		return TicketTypeAdminView{}, err
	}
	if err := checkEventWindowWithin(req, parent); err != nil {
		return TicketTypeAdminView{}, err
	}

	// Spec 022 FR-005: a ticket type inside a bundle cannot BECOME
	// registration-only. A package sells its constituents, so flagging one mid-
	// composition would leave a purchasable bundle containing a type that is not
	// purchasable — the package would still be buyable while its component was
	// refused at expansion, which is a checkout that fails after the guest has
	// committed. Only the transition into the flag is guarded; a type that is
	// already registration-only was never addable to a package in the first place.
	//
	// Reads as "the request makes it invisible AND it is currently visible" —
	// the transition INTO registration-only. Both halves inverted when the
	// column became is_visible; a half-inverted version of this line would guard
	// the transition OUT of registration-only, which is always safe and would
	// leave FR-005 unenforced.
	if !req.Visible() && existing.IsVisible {
		packages, err := s.repo.ListPackagesByTicketTypeID(ctx, id)
		if err != nil {
			return TicketTypeAdminView{}, err
		}
		if len(packages) > 0 {
			return TicketTypeAdminView{}, apperr.Conflict(apperr.CodePackageCompositionLocked,
				fmt.Sprintf(
					"This ticket type cannot become registration-only while it is part of package %q. Remove it from the package first.",
					packages[0].Name))
		}
	}

	updated, err := s.repo.UpdateTicketType(ctx, id, AdminTicketTypeParams{
		Name:        req.Name,
		Description: normalizeOptionalText(req.Description),
		Price:       req.Price.Decimal(),
		Quota:       req.Quota,
		SalesStart:  req.SalesStart,
		SalesEnd:    req.SalesEnd,
		EventStart:  req.EventStart,
		EventEnd:    req.EventEnd,

		IsVisible: req.Visible(),
	})
	if errors.Is(err, ErrNotFound) {
		return TicketTypeAdminView{}, ticketTypeNotFound()
	}
	if err != nil {
		return TicketTypeAdminView{}, err
	}

	// Price, sales window and quota all appear in the guest list, so any of them
	// moving makes the cached copy wrong.
	cache.InvalidateAfterCommit(ctx, s.cache, cache.Event(updated.EventID))

	views, err := s.withSoldCounts(ctx, []TicketTypeRow{updated})
	if err != nil {
		return TicketTypeAdminView{}, err
	}
	return views[0], nil
}

// DeleteTicketType removes a ticket type, guarded inside the same transaction as
// the delete so no order can appear between the check and the DELETE.
//
// A ticket type that is part of a package composition cannot be deleted until it
// is removed from that composition: package_tickets.ticket_type_id is ON DELETE
// RESTRICT, but we surface a clean 400 naming the packages (Constitution
// Principle VI) instead of letting a raw constraint violation surface.
func (s *Service) DeleteTicketType(ctx context.Context, id uuid.UUID) error {
	if s.orders == nil {
		return errors.New("event: no order checker configured")
	}

	// Guard: ticket type referenced by a package composition cannot be deleted.
	packages, err := s.repo.ListPackagesByTicketTypeID(ctx, id)
	if err != nil {
		return err
	}
	if len(packages) > 0 {
		return apperr.BadRequest(apperr.CodeTicketTypeHasOrders,
			fmt.Sprintf(
				"This ticket type cannot be deleted because it is part of package %q.",
				packages[0].Name))
	}

	// Resolved before the delete, because afterwards the row is gone and with it
	// the only link back to the event whose cached lists must be invalidated.
	// A missing row is not an error here: the delete below reports that.
	var eventID uuid.UUID
	if row, lookupErr := s.repo.GetTicketTypeAdmin(ctx, id); lookupErr == nil {
		eventID = row.EventID
	}

	var found bool

	err = db.InTx(ctx, s.pool, func(ctx context.Context, tx pgx.Tx) error {
		hasOrders, err := s.orders.HasOrdersForTicketType(ctx, tx, id)
		if err != nil {
			return err
		}
		if hasOrders {
			return apperr.BadRequest(apperr.CodeTicketTypeHasOrders,
				"This ticket type cannot be deleted because it has been ordered.")
		}

		found, err = s.repo.DeleteTicketType(ctx, tx, id)
		if err != nil {
			return err
		}
		if found && eventID != uuid.Nil {
			// Registered inside, fired after commit: the has-orders guard above
			// rolls back, and a rolled-back delete must not invalidate.
			cache.InvalidateAfterCommit(ctx, s.cache, cache.Event(eventID))
		}
		return nil
	})
	if err != nil {
		return err
	}
	if !found {
		return ticketTypeNotFound()
	}
	return nil
}

// withSoldCounts attaches the derived per-status sold breakdown to a page of
// ticket types using one batched query, never an N+1 loop and never a cross-domain
// JOIN.
//
// Both reads happen ONCE here, outside the row loop: the batched count, and the
// status master list that zero-fills it. Moving either into the loop would issue
// work proportional to the number of rows on the page, which FR-013 forbids and
// which is the N+1 this function's whole shape exists to avoid.
func (s *Service) withSoldCounts(ctx context.Context, rows []TicketTypeRow) ([]TicketTypeAdminView, error) {
	views := make([]TicketTypeAdminView, 0, len(rows))
	if len(rows) == 0 {
		return views, nil
	}

	sold := map[uuid.UUID]map[string]int{}
	var statuses []string
	if s.orders != nil {
		ids := make([]uuid.UUID, 0, len(rows))
		for _, row := range rows {
			ids = append(ids, row.ID)
		}

		var err error
		sold, err = s.orders.SoldCountByTicketType(ctx, ids)
		if err != nil {
			return nil, err
		}

		statuses, err = s.orders.OrderStatuses(ctx)
		if err != nil {
			return nil, err
		}
	}

	for _, row := range rows {
		views = append(views, toTicketTypeView(row, buildSoldBreakdown(statuses, sold[row.ID])))
	}
	return views, nil
}

// toTicketTypeView is a pure mapper: it performs no reads, so it is safe to call
// once per row. The breakdown is assembled by the caller for that reason.
func toTicketTypeView(row TicketTypeRow, soldByStatus []SoldBucket) TicketTypeAdminView {
	return TicketTypeAdminView{
		ID:           row.ID,
		EventID:      row.EventID,
		Name:         row.Name,
		Description:  row.Description,
		Price:        money.From(row.Price),
		Quota:        row.Quota,
		SoldByStatus: soldByStatus,
		SalesStart:   row.SalesStart,
		SalesEnd:     row.SalesEnd,
		EventStart:   row.EventStart,
		EventEnd:     row.EventEnd,
		// Admin sees it; the guest list never does (FR-004 / FR-009).
		IsVisible: row.IsVisible,
	}
}

// checkSalesWindowWithin refuses a ticket type still on sale after its parent
// event has finished (spec 027 FR-247).
//
// ═════════════════════════════════════════════════════════════════════════════
// THIS IS SALES-VERSUS-EVENT-END. IT IS NOT THE RULE `admin_dto.go` DECLINES.
//
// That file says: "Nothing relates the two windows: a ticket may stay on sale
// after the day it admits to (spec 015 FR-003)." Both statements are true and
// they are about different pairs — a ticket admitting on day one may go on
// selling all week, and that stays allowed. What is refused here is selling
// after the whole EVENT has ended, which no buyer could ever attend.
//
// Do not collapse the two. Deleting this because of that comment would remove a
// rule it never spoke about.
// ═════════════════════════════════════════════════════════════════════════════
//
// ONLY `sales_end` IS BOUNDED. Sales MAY start before the event — that is the
// normal case, and an organiser sells for weeks ahead of the gates opening.
//
// ONE-DIRECTIONAL, exactly like `checkEventWindowWithin` below, and for the same
// reason: enforcing the mirror rule on an EVENT edit would deadlock a genuine
// reschedule, since neither the event nor its ticket types could move first. An
// event edit that strands a sales window is WARNED about in the console
// (FR-236's stranded-ticket notice), never refused here.
func checkSalesWindowWithin(req TicketTypeRequest, parent EventAdminView) error {
	if req.SalesEnd.After(parent.EndDate) {
		// Keyed by the FIELD the request sent, with a sentence (spec 026
		// FR-016a). This carried the parent event's end date as `data` until
		// 2026-09-17, and a client reading `data` as field messages filed a
		// timestamp under a name no input has — the form showed nothing.
		return apperr.BadRequest(apperr.CodeInvalidDateRange,
			"Sales must end by the time the event ends.").
			WithData(map[string]string{
				"sales_end": "Sales must end by the time the event ends.",
			})
	}
	return nil
}

// checkEventWindowWithin refuses a ticket type whose admission window falls
// outside its parent event's own dates (spec 015 FR-005).
//
// Deliberately one-directional. The mirror-image rule — refusing an EVENT edit
// that would strand an existing ticket window — is NOT enforced, because the two
// together deadlock a genuine reschedule: an event running 1-2 August cannot move
// to 5-6 August while its tickets sit at 1-2, and its tickets cannot move to 5-6
// while the event still says 1-2. Neither can go first. Leaving the event edit
// unguarded forces the one order that works — move the event, then its ticket
// types — and the admin console warns about the windows stranded in between
// (FR-005a, FR-005b).
func checkEventWindowWithin(req TicketTypeRequest, parent EventAdminView) error {
	startsEarly := req.EventStart.Before(parent.StartDate)
	endsLate := req.EventEnd.After(parent.EndDate)
	if startsEarly || endsLate {
		// Keyed by the offending FIELD, with a sentence and no dates (spec 026
		// FR-016a). This carried the parent event's dates as `data` until
		// 2026-09-17: a client reading `data` as field messages filed two
		// timestamps under names no input has, and the ticket dialog showed
		// NOTHING — the defect that started that audit. The dates are the
		// form's to render (FR-016d): it holds the event, and only it knows the
		// reader's display zone.
		const sentence = "Must fall within the event's own dates."
		fields := map[string]string{}
		if startsEarly {
			fields["event_start"] = sentence
		}
		if endsLate {
			fields["event_end"] = sentence
		}
		return apperr.BadRequest(apperr.CodeInvalidDateRange,
			"The admission window must fall within the event's own dates.").
			WithData(fields)
	}
	return nil
}

// normalizeOptionalText collapses a whitespace-only optional field to nil.
//
// Without this, a form that submits an empty textarea would store "" and the
// booking card would render a blank notice line instead of falling back to the
// standard non-refundable wording (FR-042).
func normalizeOptionalText(value *string) *string {
	if value == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*value)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}

func toEventParams(req EventRequest) AdminEventParams {
	// The description is WYSIWYG HTML — sanitized on write (spec 008 T031), so
	// nothing stored ever needs escaping on the way out.
	description := req.Description
	if description != nil {
		clean := sanitize.HTML(*description)
		description = &clean
	}
	// Scale is a count; zero or negative means "no scale line" and is stored
	// as NULL rather than rendering "0+ Visitors".
	scale := req.Scale
	if scale != nil && *scale <= 0 {
		scale = nil
	}
	return AdminEventParams{
		Name:        req.Name,
		Slug:        req.Slug,
		Description: description,
		Venue:       req.Venue,
		Address:     req.Address,
		StartDate:   req.StartDate,
		EndDate:     req.EndDate,
		BannerURL:   req.BannerURL,
		Status:      req.Status,
		Scale:       scale,
	}
}

func slugTakenError(slug string) error {
	return apperr.BadRequest(apperr.CodeSlugNotUnique,
		fmt.Sprintf("The slug %q is already used by another event.", slug))
}

func ticketTypeNotFound() error {
	return apperr.NotFound(apperr.CodeTicketTypeNotFound, "Ticket type not found.")
}

// EventPrefix reads the event's visitor handle prefix.
func (s *Service) EventPrefix(ctx context.Context, eventID uuid.UUID) (PrefixView, error) {
	prefix, err := s.repo.UsernamePrefix(ctx, eventID)
	if errors.Is(err, ErrNotFound) {
		return PrefixView{}, apperr.NotFound(apperr.CodeNotFound, "Event not found.")
	}
	if err != nil {
		return PrefixView{}, err
	}
	return PrefixView{UsernamePrefix: prefix}, nil
}

// HandleReissuer re-stamps an event's default visitor handles under a new
// prefix. Declared HERE, by the consumer, and satisfied by an adapter in
// cmd/api over the order repository — `attendees` belongs to that domain, and
// this one never imports it (Principle II).
type HandleReissuer interface {
	ReissueDefaultHandles(ctx context.Context, tx pgx.Tx, eventID uuid.UUID, prefix string) (int64, error)
}

// LeaderboardNotifier tells open boards that an event's names moved. Satisfied
// by an adapter over the points domain's live hub.
type LeaderboardNotifier interface {
	PrefixChanged(eventID uuid.UUID)
}

// WithHandleReissuer attaches the re-stamping half of a prefix change. Without
// it the prefix still writes and NO handle follows it, which is the behaviour
// spec 029 FR-037 replaced — so the composition root always attaches one.
func (s *Service) WithHandleReissuer(r HandleReissuer) *Service {
	s.reissuer = r
	return s
}

// WithLeaderboardNotifier attaches the after-commit signal to open boards.
func (s *Service) WithLeaderboardNotifier(n LeaderboardNotifier) *Service {
	s.notifier = n
	return s
}

// SetEventPrefix writes the prefix AND re-issues every default handle at the
// event (spec 027 FR-230, spec 029 FR-037, FR-038).
//
// ─────────────────────────────────────────────────────────────────────────────
// IT USED TO LEAVE EXISTING HANDLES ALONE. THAT WAS REVERSED ON 2026-09-15.
//
// The old rule read well — "a display name already shown to a visitor must not
// change under them" — and produced a leaderboard showing two shapes at once,
// `JAVER_04817263` beside `MANJOR_00918822`, which nobody could read as anything
// but a fault. An organiser renaming their event's prefix means all of it.
//
// ONE TRANSACTION, because FR-038 makes the re-issue all-or-nothing for the
// event: the prefix write takes the `events` row lock, and the re-stamp runs
// against the same transaction. A booking racing this is ordered by the
// `FOR SHARE OF e` the order domain's statements now take (research R11).
//
// A name the visitor CHOSE is never touched: it lives in `visitor_usernames`,
// which this statement cannot reach.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) SetEventPrefix(ctx context.Context, eventID uuid.UUID, req PrefixRequest) (PrefixView, error) {
	if err := req.Validate(); err != nil {
		return PrefixView{}, err
	}
	prefix := strings.TrimSpace(req.UsernamePrefix)

	var saved string
	var reissued int64
	err := db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		stored, err := s.repo.WithTx(tx).UpdateUsernamePrefix(txCtx, eventID, prefix)
		if errors.Is(err, ErrNotFound) {
			return apperr.NotFound(apperr.CodeNotFound, "Event not found.")
		}
		if err != nil {
			return err
		}
		saved = stored

		if s.reissuer == nil {
			return nil
		}
		moved, err := s.reissuer.ReissueDefaultHandles(txCtx, tx, eventID, stored)
		if err != nil {
			return err
		}
		reissued = moved

		// After COMMIT: every open board re-reads, so the new names appear
		// within one frame (FR-038). A signal for a change that then rolled
		// back would make the board flicker for no reason.
		db.AfterCommit(txCtx, func(context.Context) {
			if s.notifier != nil {
				s.notifier.PrefixChanged(eventID)
			}
		})
		return nil
	})
	if err != nil {
		return PrefixView{}, err
	}

	// The COUNT, and no name: which event was renamed and how many handles
	// followed is what an operator needs; whose they were is not (FR-074).
	s.log.InfoContext(ctx, "event visitor handle prefix changed",
		"route", "admin.event.prefix", "outcome", "reissued",
		"event_id", eventID.String(), "reissued", reissued)

	return PrefixView{UsernamePrefix: saved, Reissued: reissued}, nil
}

// EventTableStats reports the event table's uncached numbers: remaining quota
// per event, and how many events hold each status (spec 027 FR-232, FR-233).
//
// ─────────────────────────────────────────────────────────────────────────────
// ITS OWN READ, DELIBERATELY UNCACHED, AND NOT A FIELD ON THE EVENT LIST.
//
// `ListEvents` goes through the read cache. Remaining quota moves on EVERY
// booking, so folding it into that payload would attach Principle VII's
// invalidation duty to the event list on every purchase — turning a cache that
// exists because events rarely change into one that is invalidated constantly.
//
// Reading it separately means the number can be a few seconds old while the
// event rows are cached for much longer, which is the correct trade for a
// column an operator scans rather than acts on.
// ─────────────────────────────────────────────────────────────────────────────
//
// An event with no ticket types is ABSENT from the map, not zero: "nothing to
// sell yet" and "sold out" are different states and the console says so.
func (s *Service) EventTableStats(ctx context.Context, ids []uuid.UUID) (EventTableStats, error) {
	quotas, err := s.repo.RemainingQuotaForEvents(ctx, ids)
	if err != nil {
		return EventTableStats{}, err
	}
	counts, err := s.repo.CountEventsByStatus(ctx)
	if err != nil {
		return EventTableStats{}, err
	}

	remaining := make(map[string]int64, len(quotas))
	for id, value := range quotas {
		remaining[id.String()] = value
	}
	return EventTableStats{RemainingQuota: remaining, StatusCounts: counts}, nil
}
