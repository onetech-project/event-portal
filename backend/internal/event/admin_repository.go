package event

import (
	"context"
	"errors"
	"fmt"

	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/internal/event/eventsql"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

const uniqueViolation = "23505"

type timeValue = time.Time

// AdminEventParams carries the server-validated fields for an event write.
type AdminEventParams struct {
	Name        string
	Slug        string
	Description *string
	Venue       string
	Address     string
	StartDate   timeValue
	EndDate     timeValue
	BannerURL   *string
	Status      string
	Scale       *int64
}

// AdminTicketTypeParams carries the server-validated fields for a ticket-type
// write. Quota is the absolute remaining quota to store.
type AdminTicketTypeParams struct {
	EventID     uuid.UUID
	Name        string
	Description *string
	Price       decimal.Decimal
	Quota       int32
	SalesStart  timeValue
	SalesEnd    timeValue
	EventStart  timeValue
	EventEnd    timeValue
	// IsVisible travels on BOTH writes. UpdateTicketType replaces every
	// column, so omitting it here would silently clear the flag (spec 022).
	IsVisible bool
}

// --- Admin event reads ----------------------------------------------------

// EventFilter narrows the admin event list (spec 027 FR-240). A nil field means
// "no filter" — never the empty string, which would match nothing at all.
type EventFilter struct {
	// Status is the STORED value: DRAFT, PUBLISHED or COMPLETED. Nothing here
	// derives a status from a date — an event whose end_date has passed while
	// its status still reads PUBLISHED is not COMPLETED (FR-233).
	Status *string
	// Search matches a partial event name or venue.
	Search *string
}

// CountEvents reports how many events match, for the paged admin read.
func (r *Repository) CountEvents(ctx context.Context, filter EventFilter) (int64, error) {
	total, err := r.queries.CountEvents(ctx, eventsql.CountEventsParams{
		Status: filter.Status,
		Search: filter.Search,
	})
	if err != nil {
		return 0, fmt.Errorf("count events: %w", err)
	}
	return total, nil
}

// ListEvents returns one page of events, in any status unless one is asked for.
//
// The filter MUST match `CountEvents` above: a count that narrows differently
// from the rows produces a pager promising pages that come back empty.
func (r *Repository) ListEvents(ctx context.Context, page httpx.PageRequest, filter EventFilter) ([]EventAdminView, error) {
	rows, err := r.queries.ListEvents(ctx, eventsql.ListEventsParams{
		Status:    filter.Status,
		Search:    filter.Search,
		RowLimit:  int32(page.Limit()),
		RowOffset: int32(page.Offset()),
	})
	if err != nil {
		return nil, fmt.Errorf("list events: %w", err)
	}

	out := make([]EventAdminView, 0, len(rows))
	for _, row := range rows {
		out = append(out, toAdminView(row))
	}
	return out, nil
}

// ListEventOptions returns events as id/name pairs, for the pickers and filter
// selectors that name one.
//
// A NIL limit returns EVERY event, which is what the admin order and attendee
// filters need — see EventOption for why truncating those would be a filter that
// quietly lies. A limit set is a page, which is what the staff pickers need so
// they can load on open and page as the reader scrolls (spec 027 FR-208).
func (r *Repository) ListEventOptions(ctx context.Context, query *string, offset, limit *int32) ([]EventOption, error) {
	rows, err := r.queries.ListEventOptions(ctx, eventsql.ListEventOptionsParams{
		Query: query, RowOffset: offset, RowLimit: limit,
	})
	if err != nil {
		return nil, fmt.Errorf("list event options: %w", err)
	}

	out := make([]EventOption, 0, len(rows))
	for _, row := range rows {
		out = append(out, EventOption{ID: row.ID, Name: row.Name})
	}
	return out, nil
}

// GetEventByID returns one event regardless of status.
func (r *Repository) GetEventByID(ctx context.Context, id uuid.UUID) (EventAdminView, error) {
	row, err := r.queries.GetEventByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return EventAdminView{}, ErrNotFound
	}
	if err != nil {
		return EventAdminView{}, fmt.Errorf("get event: %w", err)
	}
	return toAdminView(row), nil
}

// --- Admin event writes ---------------------------------------------------

// CreateEvent inserts an event, reporting a slug collision as ErrSlugTaken rather
// than a raw constraint violation.
func (r *Repository) CreateEvent(ctx context.Context, p AdminEventParams) (EventAdminView, error) {
	row, err := r.queries.CreateEvent(ctx, eventsql.CreateEventParams{
		Name:        p.Name,
		Slug:        p.Slug,
		Description: p.Description,
		Venue:       p.Venue,
		Address:     p.Address,
		StartDate:   p.StartDate,
		EndDate:     p.EndDate,
		BannerUrl:   p.BannerURL,
		Status:      p.Status,
		Scale:       p.Scale,
	})
	if isUniqueViolation(err) {
		return EventAdminView{}, ErrSlugTaken
	}
	if err != nil {
		return EventAdminView{}, fmt.Errorf("create event: %w", err)
	}
	return toAdminView(row), nil
}

// UpdateEvent replaces an event's fields.
func (r *Repository) UpdateEvent(ctx context.Context, id uuid.UUID, p AdminEventParams) (EventAdminView, error) {
	row, err := r.queries.UpdateEvent(ctx, eventsql.UpdateEventParams{
		ID:          id,
		Name:        p.Name,
		Slug:        p.Slug,
		Description: p.Description,
		Venue:       p.Venue,
		Address:     p.Address,
		StartDate:   p.StartDate,
		EndDate:     p.EndDate,
		BannerUrl:   p.BannerURL,
		Status:      p.Status,
		Scale:       p.Scale,
	})
	if isUniqueViolation(err) {
		return EventAdminView{}, ErrSlugTaken
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return EventAdminView{}, ErrNotFound
	}
	if err != nil {
		return EventAdminView{}, fmt.Errorf("update event: %w", err)
	}
	return toAdminView(row), nil
}

// ListTicketTypeIDsByEventID returns an event's ticket type ids. Deleting an event
// resolves them here — from this domain's own table — and hands them to the
// OrderChecker, so neither domain has to read the other's tables.
func (r *Repository) ListTicketTypeIDsByEventID(ctx context.Context, tx pgx.Tx, eventID uuid.UUID) ([]uuid.UUID, error) {
	ids, err := r.withTx(tx).ListTicketTypeIDsByEventID(ctx, eventID)
	if err != nil {
		return nil, fmt.Errorf("list ticket type ids: %w", err)
	}
	return ids, nil
}

// TicketTypePurchasability is one of an event's ticket types, reduced to what
// validating a package composition asks of it: whether it belongs to the event
// (by being in the result at all), whether it may be sold, and the name a
// refusal has to quote.
type TicketTypePurchasability struct {
	ID        uuid.UUID
	Name      string
	IsVisible bool
}

// ListTicketTypePurchasabilityByEventID returns an event's ticket types with the
// two facts a composition check needs. ONE query where there used to be a list
// of ids plus a GetTicketTypeByID for every component in the request.
func (r *Repository) ListTicketTypePurchasabilityByEventID(ctx context.Context, tx pgx.Tx, eventID uuid.UUID) ([]TicketTypePurchasability, error) {
	rows, err := r.withTx(tx).ListTicketTypePurchasabilityByEventID(ctx, eventID)
	if err != nil {
		return nil, fmt.Errorf("list ticket type purchasability: %w", err)
	}
	out := make([]TicketTypePurchasability, 0, len(rows))
	for _, row := range rows {
		out = append(out, TicketTypePurchasability{ID: row.ID, Name: row.Name, IsVisible: row.IsVisible})
	}
	return out, nil
}

// EventIDsByTicketTypeIDs is the inverse of ListTicketTypeIDsByEventID: it
// resolves ticket types back to the events that own them, deduplicated.
//
// The payment domain needs this after restoring quota — it holds ticket type ids
// and must invalidate the owning events' cached ticket lists, but `orders` has no
// event_id column and reaching into this domain's tables directly would cross a
// boundary it is not allowed to cross.
func (r *Repository) EventIDsByTicketTypeIDs(ctx context.Context, ids []uuid.UUID) ([]uuid.UUID, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	eventIDs, err := r.queries.ListEventIDsByTicketTypeIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list event ids for ticket types: %w", err)
	}
	return eventIDs, nil
}

// TicketTypeNamesByIDs resolves ticket type ids to their display names in one
// query. The order domain uses it to label attendee rows without JOINing across a
// domain boundary.
func (r *Repository) TicketTypeNamesByIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error) {
	names := make(map[uuid.UUID]string, len(ids))
	if len(ids) == 0 {
		return names, nil
	}

	rows, err := r.queries.ListTicketTypeNamesByIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list ticket type names: %w", err)
	}
	for _, row := range rows {
		names[row.ID] = row.Name
	}
	return names, nil
}

// TicketTypeQuotaRecord is one ticket type's name beside how many seats it has
// left. `Remaining` is the live counter, not the original allocation.
type TicketTypeQuotaRecord struct {
	Name      string
	Remaining int32
}

// TicketTypeQuotasByIDs reports what each of the given ticket types has left.
//
// The payment domain uses it for two things a redelivered notification needs:
// sizing the shortfall when a settle cannot be honoured (FR-019c), and showing
// an operator what an order holds against what remains before they ask for a
// resend (FR-022e). Neither figure is the ticket-type editor's sold count, which
// counts released orders and therefore overstates what has actually been sold.
func (r *Repository) TicketTypeQuotasByIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]TicketTypeQuotaRecord, error) {
	quotas := make(map[uuid.UUID]TicketTypeQuotaRecord, len(ids))
	if len(ids) == 0 {
		return quotas, nil
	}

	rows, err := r.queries.ListTicketTypeQuotasByIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list ticket type quotas: %w", err)
	}
	for _, row := range rows {
		quotas[row.ID] = TicketTypeQuotaRecord{Name: row.Name, Remaining: row.Quota}
	}
	return quotas, nil
}

// TicketTypeDisplayRecord labels one ticket type with the event it belongs to.
type TicketTypeDisplayRecord struct {
	TicketTypeName string
	// Description is the admin-authored note already rendered on the booking
	// card. The receipt reuses it as the product sub-line's descriptor rather
	// than inventing product vocabulary (spec 016 research R-009).
	Description    string
	EventName      string
	EventSlug      string
	EventVenue     string
	EventAddress   string
	EventStartDate time.Time
	EventEndDate   time.Time
	// AdmissionStarts are the days this line admits on — for a ticket type,
	// exactly one: its own event_start (spec 015). Kept separate from
	// EventStartDate/EventEndDate above, which stay the parent event's dates;
	// the two are not interchangeable, and merging them would silently make a
	// field named for the event carry something else.
	//
	// A slice rather than a scalar so a ticket type and a package present the
	// same shape to the order domain, which renders both through one rule.
	AdmissionStarts []time.Time
}

// TicketTypeDisplaysByIDs resolves ticket type ids to their display labels and
// owning event in one query. The order domain uses it to title a guest's order
// page without JOINing ticket_types/events itself — tables it does not own.
func (r *Repository) TicketTypeDisplaysByIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]TicketTypeDisplayRecord, error) {
	displays := make(map[uuid.UUID]TicketTypeDisplayRecord, len(ids))
	if len(ids) == 0 {
		return displays, nil
	}

	rows, err := r.queries.ListTicketTypeDisplaysByIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list ticket type displays: %w", err)
	}
	for _, row := range rows {
		displays[row.ID] = TicketTypeDisplayRecord{
			TicketTypeName:  row.Name,
			Description:     strv(row.Description),
			EventName:       row.EventName,
			EventSlug:       row.EventSlug,
			EventVenue:      row.EventVenue,
			EventAddress:    row.EventAddress,
			EventStartDate:  row.EventStartDate,
			EventEndDate:    row.EventEndDate,
			AdmissionStarts: []time.Time{row.TicketEventStart},
		}
	}
	return displays, nil
}

// DeleteTicketTypesByEventID removes an event's ticket types inside the caller's
// transaction. ticket_types.event_id is ON DELETE RESTRICT, so this must happen
// before the event row itself can be deleted.
func (r *Repository) DeleteTicketTypesByEventID(ctx context.Context, tx pgx.Tx, eventID uuid.UUID) error {
	if _, err := r.withTx(tx).DeleteTicketTypesByEventID(ctx, eventID); err != nil {
		return fmt.Errorf("delete ticket types: %w", err)
	}
	return nil
}

// DeleteEvent removes the event row inside the caller's transaction, reporting
// whether it existed.
func (r *Repository) DeleteEvent(ctx context.Context, tx pgx.Tx, eventID uuid.UUID) (bool, error) {
	affected, err := r.withTx(tx).DeleteEvent(ctx, eventID)
	if err != nil {
		return false, fmt.Errorf("delete event: %w", err)
	}
	return affected > 0, nil
}

// --- Admin ticket-type reads and writes -----------------------------------

// ListTicketTypesAdmin returns one event's ticket types.
func (r *Repository) ListTicketTypesAdmin(ctx context.Context, eventID uuid.UUID) ([]TicketTypeRow, error) {
	rows, err := r.queries.ListTicketTypesAdmin(ctx, eventID)
	if err != nil {
		return nil, fmt.Errorf("list ticket types: %w", err)
	}

	out := make([]TicketTypeRow, 0, len(rows))
	for _, row := range rows {
		out = append(out, TicketTypeRow{
			ID: row.ID, EventID: row.EventID, Name: row.Name, Description: row.Description,
			Price: row.Price, Quota: row.Quota, SalesStart: row.SalesStart, SalesEnd: row.SalesEnd,
			EventStart: row.EventStart, EventEnd: row.EventEnd,
			IsVisible: row.IsVisible,
		})
	}
	return out, nil
}

// GetTicketTypeAdmin returns one ticket type.
func (r *Repository) GetTicketTypeAdmin(ctx context.Context, id uuid.UUID) (TicketTypeRow, error) {
	row, err := r.queries.GetTicketTypeAdmin(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return TicketTypeRow{}, ErrNotFound
	}
	if err != nil {
		return TicketTypeRow{}, fmt.Errorf("get ticket type: %w", err)
	}
	return TicketTypeRow{
		ID: row.ID, EventID: row.EventID, Name: row.Name, Description: row.Description,
		Price: row.Price, Quota: row.Quota, SalesStart: row.SalesStart, SalesEnd: row.SalesEnd,
		EventStart: row.EventStart, EventEnd: row.EventEnd,
		IsVisible: row.IsVisible,
	}, nil
}

// CreateTicketType inserts a ticket type.
func (r *Repository) CreateTicketType(ctx context.Context, p AdminTicketTypeParams) (TicketTypeRow, error) {
	row, err := r.queries.CreateTicketType(ctx, eventsql.CreateTicketTypeParams{
		EventID:     p.EventID,
		Name:        p.Name,
		Description: p.Description,
		Price:       p.Price,
		Quota:       p.Quota,
		SalesStart:  p.SalesStart,
		SalesEnd:    p.SalesEnd,
		EventStart:  p.EventStart,
		EventEnd:    p.EventEnd,

		IsVisible: p.IsVisible,
	})
	if err != nil {
		return TicketTypeRow{}, fmt.Errorf("create ticket type: %w", err)
	}
	return TicketTypeRow{
		ID: row.ID, EventID: row.EventID, Name: row.Name, Description: row.Description,
		Price: row.Price, Quota: row.Quota, SalesStart: row.SalesStart, SalesEnd: row.SalesEnd,
		EventStart: row.EventStart, EventEnd: row.EventEnd,
		IsVisible: row.IsVisible,
	}, nil
}

// UpdateTicketType replaces a ticket type's fields.
//
// Quota is set ABSOLUTELY to the submitted remaining quota — past sales are never
// re-subtracted from it. Treating this column as an original total and deriving a
// remainder would let an admin edit silently create tickets that were never
// allocated (constitution, Critical Data Flow Rules).
func (r *Repository) UpdateTicketType(ctx context.Context, id uuid.UUID, p AdminTicketTypeParams) (TicketTypeRow, error) {
	row, err := r.queries.UpdateTicketType(ctx, eventsql.UpdateTicketTypeParams{
		ID:          id,
		Name:        p.Name,
		Description: p.Description,
		Price:       p.Price,
		Quota:       p.Quota,
		SalesStart:  p.SalesStart,
		SalesEnd:    p.SalesEnd,
		EventStart:  p.EventStart,
		EventEnd:    p.EventEnd,

		IsVisible: p.IsVisible,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return TicketTypeRow{}, ErrNotFound
	}
	if err != nil {
		return TicketTypeRow{}, fmt.Errorf("update ticket type: %w", err)
	}
	return TicketTypeRow{
		ID: row.ID, EventID: row.EventID, Name: row.Name, Description: row.Description,
		Price: row.Price, Quota: row.Quota, SalesStart: row.SalesStart, SalesEnd: row.SalesEnd,
		EventStart: row.EventStart, EventEnd: row.EventEnd,
		IsVisible: row.IsVisible,
	}, nil
}

// DeleteTicketType removes one ticket type inside the caller's transaction,
// reporting whether it existed.
func (r *Repository) DeleteTicketType(ctx context.Context, tx pgx.Tx, id uuid.UUID) (bool, error) {
	affected, err := r.withTx(tx).DeleteTicketType(ctx, id)
	if err != nil {
		return false, fmt.Errorf("delete ticket type: %w", err)
	}
	return affected > 0, nil
}

func (r *Repository) withTx(tx pgx.Tx) *eventsql.Queries {
	if tx == nil {
		return r.queries
	}
	return r.queries.WithTx(tx)
}

func toAdminView(row eventsql.Event) EventAdminView {
	return EventAdminView{
		ID:          row.ID,
		Name:        row.Name,
		Slug:        row.Slug,
		Description: row.Description,
		Venue:       row.Venue,
		Address:     row.Address,
		StartDate:   row.StartDate,
		EndDate:     row.EndDate,
		BannerURL:   row.BannerUrl,
		Status:      row.Status,
		Scale:       row.Scale,
		// Nullable all the way out: NULL means "the design system's palette",
		// which is a state the console has to be able to render and to set
		// (FR-057). Substituting a default here would make "unbranded"
		// unsayable.
		BrandPrimaryColor: row.BrandPrimaryColor,
		CreatedAt:         row.CreatedAt,
		UpdatedAt:         row.UpdatedAt,
	}
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == uniqueViolation
}

// strv unwraps a nullable text column for display. A ticket type's or package's
// description is optional, and an absent one renders as no descriptor rather
// than as a placeholder.
func strv(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
