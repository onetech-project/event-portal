package order

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/manjo/ticketing/backend/internal/order/ordersql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/money"
)

// TicketTypeDisplay is everything the order views need to label a line: the
// ticket type's own name plus the event it belongs to. The order domain holds
// only the ticket type id, and both other values live in tables the event domain
// owns.
type TicketTypeDisplay struct {
	TicketTypeName string
	// Description is the line's own admin-authored note, printed after the
	// admission date on the receipt's product sub-line (spec 016 FR-011).
	Description    string
	EventName      string
	EventSlug      string
	EventVenue     string
	EventAddress   string
	EventStartDate time.Time
	EventEndDate   time.Time
	// AdmissionStarts are the days this line admits on — one for a ticket type.
	// Distinct from the event's dates above: a multi-day event's Day 1 and Day 2
	// passes share an event but admit on different days, and an order line must
	// name its own (spec 015).
	AdmissionStarts []time.Time
}

// EventLookup is the contract the order read views need from the event domain,
// declared here by its consumer (ARCHITECTURE.md §3.2).
//
// It exists so these views can label and filter rows by event without JOINing
// orders/attendees against ticket_types — tables the event domain owns
// (Constitution Principle II).
type EventLookup interface {
	// TicketTypeNames resolves ticket type ids to display names, batched.
	TicketTypeNames(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error)
	// TicketTypeIDsForEvent resolves an event to its ticket type ids, which this
	// domain then matches against its own foreign keys.
	TicketTypeIDsForEvent(ctx context.Context, eventID uuid.UUID) ([]uuid.UUID, error)
	// TicketTypeDisplays resolves ticket type ids to their display labels and
	// owning event, batched — one lookup per page, never one per row.
	TicketTypeDisplays(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]TicketTypeDisplay, error)
	// PackageDisplays does the same for package ids. An order made entirely of
	// bundles has no ticket type on any of its lines, so without this those lines
	// would render nameless.
	PackageDisplays(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]PackageDisplay, error)
}

// PackageDisplay labels a package line: the package's own name plus the event it
// belongs to, mirroring TicketTypeDisplay.
type PackageDisplay struct {
	PackageName string
	// Description mirrors TicketTypeDisplay.Description for a bundle line.
	Description    string
	EventName      string
	EventSlug      string
	EventVenue     string
	EventAddress   string
	EventStartDate time.Time
	EventEndDate   time.Time
	// Every distinct day the bundle admits on, derived from its constituents
	// (spec 015 FR-021a). A single span cannot express Day 1 + Day 2.
	AdmissionStarts []time.Time
}

// OrderFilter narrows the admin order list. A nil field means "no filter".
//
// Page is the slice of the filtered result to return (spec 021). It is applied
// after the filters, so the reported total means "matching what was asked for",
// not "in the table".
type OrderFilter struct {
	Status  *string
	EventID *uuid.UUID
	// Search is a partial, case-insensitive match on order number, buyer name or
	// buyer email (spec 022 FR-053). Nil means no filter; it is NOT the same as
	// the empty string, which would match everything and is normalised away.
	Search *string
	Page   httpx.PageRequest
}

// AttendeeFilter narrows the Attendance Overview. A nil field means "no filter".
type AttendeeFilter struct {
	OrderID *uuid.UUID
	EventID *uuid.UUID
	// Search matches a PARTIAL attendee name or TICKET CODE, and nothing else
	// (spec 027 FR-270).
	//
	// IT MATCHED THE EMAIL AND THE ORDER NUMBER UNTIL 2026-09-14. Spec 022
	// FR-053 — locate a registration without knowing the exact address — now runs
	// through the ORDERS list, whose search covers `buyer_email` and whose
	// registration orders carry the registrant as buyer. Narrowing that list
	// would break FR-053 outright.
	Search *string
	// Kind partitions single tickets from package ones: "package", "single", or
	// nil for both (FR-262). The value is the schema's word even though the
	// screen reads "Bundle" — a URL is not a label.
	Kind *string
	// Status is a `master_ticket_status` NAME: USED, ACTIVE or REVOKED (FR-262).
	// It narrows the LIST and deliberately NOT the summary cards, which are
	// navigation (FR-234).
	Status *string
	// ScannedBy narrows to tickets one user admitted (FR-268). Only an admitted
	// ticket has a scanner, so this implicitly excludes every ACTIVE one.
	ScannedBy *uuid.UUID
	// ValidatedFrom and ValidatedTo bound the list by ADMISSION time (FR-264).
	// A range applied drops every unadmitted ticket, because `validated_at` is
	// NULL and NULL fails both comparisons — the requirement, not an accident.
	ValidatedFrom *time.Time
	ValidatedTo   *time.Time
	Page          httpx.PageRequest
}

// paging renders a filter's page as the cache-key component. Kept here so the
// two admin lists cannot drift apart on how they build it.
func paging(p httpx.PageRequest) cache.Paging {
	return cache.Paging{Page: p.Page, Size: p.Size}
}

// AdminService serves the read-only admin views over orders and attendees.
type AdminService struct {
	repo   *Repository
	events EventLookup
	cache  cache.Lists
}

// NewAdminService builds the admin read service. The cache starts as a no-op so
// a service built without WithCache reads the database on every call, exactly as
// it did before the cache existed.
func NewAdminService(repo *Repository, events EventLookup) *AdminService {
	return &AdminService{repo: repo, events: events, cache: cache.NoOp{}}
}

// WithCache installs the list cache (Constitution Principle VII).
func (s *AdminService) WithCache(c cache.Lists) *AdminService {
	if c != nil {
		s.cache = c
	}
	return s
}

// ListOrders returns one page of orders matching the filter, newest first.
//
// Cached per filter combination AND per page, all sharing the single orders
// scope — so one order changing status invalidates every variant that could
// contain it with one INCR, rather than requiring the writer to know which
// filters or which pages are warm (FR-010, spec 021).
//
// The whole page is cached, count included, so a hit reports the same total the
// database would have rather than pairing this page's rows with some other
// read's count.
func (s *AdminService) ListOrders(ctx context.Context, filter OrderFilter) (httpx.Page[OrderSummary], error) {
	filter.Page = filter.Page.Normalize()
	key := cache.OrdersAdminKey(filter.Status, filter.EventID, filter.Search, paging(filter.Page))
	return cache.Through(ctx, s.cache, key,
		func(ctx context.Context) (httpx.Page[OrderSummary], error) {
			return s.listOrders(ctx, filter)
		})
}

func (s *AdminService) listOrders(ctx context.Context, filter OrderFilter) (httpx.Page[OrderSummary], error) {
	ticketTypeIDs, scoped, err := s.ticketTypeScope(ctx, filter.EventID)
	if err != nil {
		return httpx.Page[OrderSummary]{}, err
	}
	if scoped && len(ticketTypeIDs) == 0 {
		// The event has no ticket types, so no order can reference it. An empty
		// page with total 0 — never an unfiltered count.
		return httpx.EmptyPage[OrderSummary](filter.Page), nil
	}

	// Count first: an out-of-range page must resolve to the last one, and a page
	// read past the end comes back empty with nothing to clamp against.
	total, err := s.repo.queries.CountOrdersAdmin(ctx, ordersql.CountOrdersAdminParams{
		Status:        filter.Status,
		TicketTypeIds: ticketTypeIDs,
		Search:        filter.Search,
	})
	if err != nil {
		return httpx.Page[OrderSummary]{}, fmt.Errorf("count orders: %w", err)
	}
	page := filter.Page.ClampTo(total)
	if total == 0 {
		return httpx.EmptyPage[OrderSummary](filter.Page), nil
	}

	rows, err := s.repo.queries.ListOrdersAdmin(ctx, ordersql.ListOrdersAdminParams{
		Status:        filter.Status,
		TicketTypeIds: ticketTypeIDs,
		Search:        filter.Search,
		RowLimit:      int32(page.Limit()),
		RowOffset:     int32(page.Offset()),
	})
	if err != nil {
		return httpx.Page[OrderSummary]{}, fmt.Errorf("list orders: %w", err)
	}

	out := make([]OrderSummary, 0, len(rows))
	for _, row := range rows {
		out = append(out, OrderSummary{
			ID:             row.ID,
			OrderNumber:    row.OrderNumber,
			BuyerName:      strv(row.BuyerName),
			BuyerEmail:     strv(row.BuyerEmail),
			Status:         row.Status,
			TotalAmount:    money.From(row.TotalAmount),
			IsRegistration: row.IsRegistration,
			CreatedAt:      row.CreatedAt,
		})
	}
	return httpx.NewPage(out, page, total), nil
}

// ListAttendees returns one page of attendees matching the filter, with their
// ticket type names resolved through the event domain in one batched lookup.
//
// Paging makes that lookup strictly cheaper than it was: it now resolves the
// names on one page rather than on every attendee in the system.
func (s *AdminService) ListAttendees(ctx context.Context, filter AttendeeFilter) (httpx.Page[AttendeeSummary], error) {
	filter.Page = filter.Page.Normalize()
	// Every filter dimension reaches the key. One left out is one whose rows get
	// served under another filter's name (FR-262, FR-010).
	key := cache.AttendeesAdminKey(cache.AttendeesAdminFilter{
		OrderID:       filter.OrderID,
		EventID:       filter.EventID,
		Search:        filter.Search,
		Kind:          filter.Kind,
		Status:        filter.Status,
		ScannedBy:     filter.ScannedBy,
		ValidatedFrom: filter.ValidatedFrom,
		ValidatedTo:   filter.ValidatedTo,
	}, paging(filter.Page))
	return cache.Through(ctx, s.cache, key,
		func(ctx context.Context) (httpx.Page[AttendeeSummary], error) {
			return s.listAttendees(ctx, filter)
		})
}

func (s *AdminService) listAttendees(ctx context.Context, filter AttendeeFilter) (httpx.Page[AttendeeSummary], error) {
	ticketTypeIDs, scoped, err := s.ticketTypeScope(ctx, filter.EventID)
	if err != nil {
		return httpx.Page[AttendeeSummary]{}, err
	}
	if scoped && len(ticketTypeIDs) == 0 {
		return httpx.EmptyPage[AttendeeSummary](filter.Page), nil
	}

	total, err := s.repo.queries.CountAttendeesAdmin(ctx, ordersql.CountAttendeesAdminParams{
		OrderID:       toNullUUID(filter.OrderID),
		TicketTypeIds: ticketTypeIDs,
		Search:        filter.Search,
		Kind:          filter.Kind,
		Status:        filter.Status,
		ScannedBy:     toNullUUID(filter.ScannedBy),
		ValidatedFrom: toTimestamptz(filter.ValidatedFrom),
		ValidatedTo:   toTimestamptz(filter.ValidatedTo),
	})
	if err != nil {
		return httpx.Page[AttendeeSummary]{}, fmt.Errorf("count attendees: %w", err)
	}
	page := filter.Page.ClampTo(total)
	if total == 0 {
		return httpx.EmptyPage[AttendeeSummary](filter.Page), nil
	}

	rows, err := s.repo.queries.ListAttendeesAdmin(ctx, ordersql.ListAttendeesAdminParams{
		OrderID:       toNullUUID(filter.OrderID),
		TicketTypeIds: ticketTypeIDs,
		Search:        filter.Search,
		Kind:          filter.Kind,
		Status:        filter.Status,
		ScannedBy:     toNullUUID(filter.ScannedBy),
		ValidatedFrom: toTimestamptz(filter.ValidatedFrom),
		ValidatedTo:   toTimestamptz(filter.ValidatedTo),
		RowLimit:      int32(page.Limit()),
		RowOffset:     int32(page.Offset()),
	})
	if err != nil {
		return httpx.Page[AttendeeSummary]{}, fmt.Errorf("list attendees: %w", err)
	}

	out := make([]AttendeeSummary, 0, len(rows))
	for _, row := range rows {
		out = append(out, AttendeeSummary{
			Name:       strv(row.Name),
			Email:      strv(row.Email),
			TicketCode: row.TicketCode,
			// The KIND, not the product (FR-267). No ticket-type name lookup
			// happens for this list any more — the partition is a plain
			// `package_id IS NOT NULL` test, so the batched name query the old
			// Ticket type column needed is gone.
			IsPackage: row.IsPackage,
			// NIL until the holder is admitted, and also nil for a ticket
			// admitted before migration 000051 — the migration backfills nothing.
			// Both render a hyphen (FR-267).
			ValidatedAt: timePtr(row.ValidatedAt),
			Scanner:     strv(row.ScannerName),
			// NEVER nil now: every row is an issued ticket (FR-266), so the
			// "No ticket yet" case this field used to carry no longer exists.
			TicketStatus: row.TicketStatus,
		})
	}
	return httpx.NewPage(out, page, total), nil
}

// ticketTypeScope translates an optional event filter into the ticket type ids
// this domain can match against its own columns. The bool reports whether an
// event filter was requested at all, so "no filter" stays distinct from "an event
// with no ticket types".
func (s *AdminService) ticketTypeScope(ctx context.Context, eventID *uuid.UUID) ([]uuid.UUID, bool, error) {
	if eventID == nil {
		return nil, false, nil
	}

	ids, err := s.events.TicketTypeIDsForEvent(ctx, *eventID)
	if err != nil {
		return nil, true, err
	}
	return ids, true, nil
}

func (s *AdminService) ticketTypeNames(ctx context.Context, rows []ordersql.ListAttendeesAdminRow) (map[uuid.UUID]string, error) {
	if len(rows) == 0 {
		return map[uuid.UUID]string{}, nil
	}

	// One lookup for the whole page, deduplicated — never one per row.
	seen := make(map[uuid.UUID]struct{}, len(rows))
	ids := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		if _, ok := seen[row.TicketTypeID]; ok {
			continue
		}
		seen[row.TicketTypeID] = struct{}{}
		ids = append(ids, row.TicketTypeID)
	}

	return s.events.TicketTypeNames(ctx, ids)
}

func toNullUUID(id *uuid.UUID) uuid.NullUUID {
	if id == nil {
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: *id, Valid: true}
}

// toTimestamptz widens an optional instant into the nullable type the generated
// parameters take. An absent bound means "no bound", never the zero time.
func toTimestamptz(t *time.Time) pgtype.Timestamptz {
	if t == nil {
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: *t, Valid: true}
}

// timePtr narrows a nullable timestamp back to the pointer the DTOs carry.
//
// Principle III applied to a scalar: `pgtype` is the storage library's way of
// saying "absent", and the wire contract says it with nil.
func timePtr(ts pgtype.Timestamptz) *time.Time {
	if !ts.Valid {
		return nil
	}
	t := ts.Time
	return &t
}

// --- Fee master administration (clarified 2026-08-05) -----------------------

// GlobalFees returns one page of the GLOBAL fee rows — the /super-admin/fees
// page, which is the only surface that edits them (spec 027 FR-228).
//
// Deliberately uncached, and it must stay that way: `fees` is not in the cache's
// closed family registry, and Constitution Principle VII's surface list would
// need amending before it could be (spec 021 research R5).
func (s *AdminService) GlobalFees(ctx context.Context, page httpx.PageRequest) (httpx.Page[FeeAdminView], error) {
	page = page.Normalize()
	total, err := s.repo.CountGlobalFees(ctx)
	if err != nil {
		return httpx.Page[FeeAdminView]{}, err
	}
	if total == 0 {
		return httpx.EmptyPage[FeeAdminView](page), nil
	}
	page = page.ClampTo(total)

	rows, err := s.repo.ListGlobalFees(ctx, page)
	if err != nil {
		return httpx.Page[FeeAdminView]{}, err
	}
	out := make([]FeeAdminView, 0, len(rows))
	for _, row := range rows {
		// editable: a Super Admin reaching this surface may write every row on
		// it, because every row on it is global and this is where globals are
		// edited.
		out = append(out, toFeeAdminView(row, true))
	}
	return httpx.NewPage(out, page, total), nil
}

// FeesForEvent returns the UNION an event's Fee tab shows: the active and
// inactive GLOBAL rows, plus that event's own (spec 027 FR-228).
//
// THE GLOBAL ROWS COME BACK `editable: false` FOR EVERY CALLER, the Super Admin
// included. See FeeAdminView.Editable for why that is not an oversight.
func (s *AdminService) FeesForEvent(ctx context.Context, eventID uuid.UUID, page httpx.PageRequest) (httpx.Page[FeeAdminView], error) {
	page = page.Normalize()
	total, err := s.repo.CountFeesForEvent(ctx, eventID)
	if err != nil {
		return httpx.Page[FeeAdminView]{}, err
	}
	if total == 0 {
		return httpx.EmptyPage[FeeAdminView](page), nil
	}
	page = page.ClampTo(total)

	rows, err := s.repo.ListFeesForEvent(ctx, eventID, page)
	if err != nil {
		return httpx.Page[FeeAdminView]{}, err
	}
	out := make([]FeeAdminView, 0, len(rows))
	for _, row := range rows {
		out = append(out, toFeeAdminView(row, row.EventID != nil))
	}
	return httpx.NewPage(out, page, total), nil
}

// CreateFee adds a fee row. It affects only future bookings — existing orders
// keep the lines frozen at their booking time.
//
// `scope` is the event the fee belongs to, or nil for a global fee. The CALLER
// supplies it: /super-admin/fees takes it from the body, /admin/fees from the
// session, and neither reads it from the other's source.
func (s *AdminService) CreateFee(ctx context.Context, req FeeRequest, scope *uuid.UUID) (FeeAdminView, error) {
	if err := req.Validate(); err != nil {
		return FeeAdminView{}, err
	}
	name := strings.TrimSpace(req.Name)

	if err := s.refuseGlobalNameClash(ctx, name, scope, uuid.Nil); err != nil {
		return FeeAdminView{}, err
	}

	row, err := s.repo.CreateFee(ctx, name, req.FeeType, req.Value.Decimal(), req.Position, req.IsActive, scope)
	if errors.Is(err, ErrFeeNameTaken) {
		return FeeAdminView{}, apperr.Conflict(apperr.CodeValidation, "A fee with this name already exists.")
	}
	if err != nil {
		return FeeAdminView{}, err
	}
	return toFeeAdminView(row, row.EventID != nil || scope == nil), nil
}

// UpdateFee rewrites a fee row; future bookings pick the change up.
//
// `scope` is the event the CALLER may write, or nil for a caller writing global
// rows. A mismatch is a 404 rather than a 403: an Admin has no business
// learning that another event's fee exists.
func (s *AdminService) UpdateFee(ctx context.Context, id uuid.UUID, req FeeRequest, scope *uuid.UUID) (FeeAdminView, error) {
	if err := req.Validate(); err != nil {
		return FeeAdminView{}, err
	}
	if err := s.authoriseFeeScope(ctx, id, scope); err != nil {
		return FeeAdminView{}, err
	}
	name := strings.TrimSpace(req.Name)
	if err := s.refuseGlobalNameClash(ctx, name, scope, id); err != nil {
		return FeeAdminView{}, err
	}

	row, err := s.repo.UpdateFee(ctx, id, name, req.FeeType, req.Value.Decimal(), req.Position, req.IsActive)
	if errors.Is(err, ErrNotFound) {
		return FeeAdminView{}, apperr.NotFound(apperr.CodeValidation, "Fee not found.")
	}
	if errors.Is(err, ErrFeeNameTaken) {
		return FeeAdminView{}, apperr.Conflict(apperr.CodeValidation, "A fee with this name already exists.")
	}
	if err != nil {
		return FeeAdminView{}, err
	}
	return toFeeAdminView(row, row.EventID != nil || scope == nil), nil
}

// DeleteFee removes a fee row; orders keep their frozen snapshots.
func (s *AdminService) DeleteFee(ctx context.Context, id uuid.UUID, scope *uuid.UUID) error {
	if err := s.authoriseFeeScope(ctx, id, scope); err != nil {
		return err
	}
	err := s.repo.DeleteFee(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return apperr.NotFound(apperr.CodeValidation, "Fee not found.")
	}
	return err
}

// authoriseFeeScope refuses a write whose target is outside the caller's scope
// (spec 027 FR-228).
//
// `scope == nil` is the global-fee writer (/super-admin/fees) and may touch
// only GLOBAL rows — it is not an "everything" pass. A scoped caller may touch
// only rows carrying their own event, and NEVER a global row: that is the whole
// point of giving an event Admin the Fee tab at all.
//
// Both refusals are 404, not 403. An Admin must not learn from an error message
// that another event's fee exists, and a "you may not edit PPN here" 403 would
// invite a client to try the other surface.
func (s *AdminService) authoriseFeeScope(ctx context.Context, id uuid.UUID, scope *uuid.UUID) error {
	row, err := s.repo.GetFee(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return apperr.NotFound(apperr.CodeValidation, "Fee not found.")
	}
	if err != nil {
		return err
	}
	switch {
	case scope == nil:
		if row.EventID != nil {
			return apperr.NotFound(apperr.CodeValidation, "Fee not found.")
		}
	default:
		if row.EventID == nil || *row.EventID != *scope {
			return apperr.NotFound(apperr.CodeValidation, "Fee not found.")
		}
	}
	return nil
}

// refuseGlobalNameClash refuses an EVENT fee that takes the name of an active
// GLOBAL fee (spec 027 FR-228).
//
// NO INDEX CAN DO THIS. The two rows differ in event_id, so they are
// legitimately distinct and the partial unique indexes accept both — and then
// booking applies both, putting two "PPN" lines on one order and charging
// twice. `order_fees` freezes whatever was computed, so nothing downstream can
// catch it afterwards. This check is the only thing standing between a typo and
// a double charge.
//
// It does not apply to a global fee being written: two global rows of one name
// are refused by `fees_global_name_key` in the database.
func (s *AdminService) refuseGlobalNameClash(ctx context.Context, name string, scope *uuid.UUID, excludeID uuid.UUID) error {
	if scope == nil {
		return nil
	}
	taken, err := s.repo.ActiveGlobalFeeNameTaken(ctx, name, excludeID)
	if err != nil {
		return err
	}
	if !taken {
		return nil
	}
	return apperr.Conflict(apperr.CodeValidation,
		"A platform-wide fee already uses this name, and it is applied to every event. Choose another name.")
}

// toFeeAdminView projects a row for the wire. `scope` and `editable` are
// COMPUTED HERE and stored nowhere (Principle III): scope from `event_id`,
// editable from the caller's authority over that scope.
func toFeeAdminView(row FeeRow, editable bool) FeeAdminView {
	scope := FeeScopeGlobal
	if row.EventID != nil {
		scope = FeeScopeEvent
	}
	return FeeAdminView{
		ID: row.ID, Name: row.Name, FeeType: row.FeeType,
		Value: money.From(row.Value), Position: row.Position, IsActive: row.IsActive,
		Scope: scope, EventID: row.EventID, Editable: editable,
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
	}
}

// orderStatuses and ticketStatuses are the master lists the summaries zero-fill
// from, in the order an operator reads them.
//
// Literal rather than read from the tables: the ids are a schema contract
// (migration 0013 for orders, 000026 for tickets) and these names travel on the
// wire already. A status added to either table without touching this list would
// be missing from a card, which is why `isKnownOrderStatus` keeps the same four.
var (
	orderStatuses  = []string{"PENDING", "PAID", "CANCELLED", "EXPIRED"}
	ticketStatuses = []string{"ACTIVE", "USED", "REVOKED"}
)

// OrdersSummary reports the orders page's card row: one count per status, and
// the two revenue figures (spec 027 FR-234, FR-242).
//
// ═════════════════════════════════════════════════════════════════════════════
// TWO READS, TWO FILTER SETS, ONE RESPONSE — AND THAT IS THE REQUIREMENT.
//
// The COUNTS ignore `filter.Status`: the cards must narrow with the search and
// the event filter so they agree with the rows beneath them, and NOT with the
// status filter, which is how an operator switches between statuses. Narrowing
// them would make the other three read zero.
//
// The REVENUE respects it, because it is a sum of money and a status-blind
// total would contradict the rows printed underneath it. Filtering to PENDING
// yields Rp0, correctly — those orders exist and none of them has paid.
//
// Passing `filter.Status` to both, or to neither, breaks one of the two
// silently. There is no version of this where they take the same arguments.
// ═════════════════════════════════════════════════════════════════════════════
func (s *AdminService) OrdersSummary(ctx context.Context, filter OrderFilter) (OrderListSummary, error) {
	ticketTypeIDs, scoped, err := s.ticketTypeScope(ctx, filter.EventID)
	if err != nil {
		return OrderListSummary{}, err
	}
	if scoped && len(ticketTypeIDs) == 0 {
		// The event has no ticket types, so no order can reference it. All
		// zeroes — never an unfiltered count, and never unfiltered revenue.
		return OrderListSummary{Statuses: zeroFill(orderStatuses, nil)}, nil
	}

	rows, err := s.repo.queries.CountOrdersByStatusAdmin(ctx, ordersql.CountOrdersByStatusAdminParams{
		TicketTypeIds: ticketTypeIDs,
		Search:        filter.Search,
	})
	if err != nil {
		return OrderListSummary{}, fmt.Errorf("count orders by status: %w", err)
	}

	// The status filter IS passed here. See the block above.
	revenue, err := s.repo.queries.OrdersRevenueAdmin(ctx, ordersql.OrdersRevenueAdminParams{
		Status:        filter.Status,
		TicketTypeIds: ticketTypeIDs,
		Search:        filter.Search,
	})
	if err != nil {
		return OrderListSummary{}, fmt.Errorf("orders revenue: %w", err)
	}

	counts := make(map[string]int64, len(rows))
	for _, row := range rows {
		counts[row.Status] = row.Total
	}
	return OrderListSummary{
		Statuses:      zeroFill(orderStatuses, counts),
		GrossRevenue:  money.From(revenue.Gross),
		NetRevenue:    money.From(revenue.Net),
		SettledOrders: revenue.SettledOrders,
	}, nil
}

// AttendeesSummary counts ticket holders per admission state (spec 027 FR-235).
//
// The total is the SUM OF THE BUCKETS rather than a separate count, so the card
// can never report a figure its own breakdown does not add up to.
func (s *AdminService) AttendeesSummary(ctx context.Context, filter AttendeeFilter) (AttendeeListSummary, error) {
	ticketTypeIDs, scoped, err := s.ticketTypeScope(ctx, filter.EventID)
	if err != nil {
		return AttendeeListSummary{}, err
	}
	if scoped && len(ticketTypeIDs) == 0 {
		return AttendeeListSummary{Statuses: zeroFill(ticketStatuses, nil)}, nil
	}

	// EVERY filter narrows these counts EXCEPT `Status`, and its absence is the
	// requirement (FR-260). The cards are navigation (FR-234): picking one status
	// must leave the other three readable, so an operator can see what they would
	// be switching TO. Narrowing on status would collapse them to zero, which
	// reads as missing data rather than as a filter's effect.
	rows, err := s.repo.queries.CountAttendeesByTicketStatusAdmin(ctx,
		ordersql.CountAttendeesByTicketStatusAdminParams{
			TicketTypeIds: ticketTypeIDs,
			Search:        filter.Search,
			Kind:          filter.Kind,
			ScannedBy:     toNullUUID(filter.ScannedBy),
			ValidatedFrom: toTimestamptz(filter.ValidatedFrom),
			ValidatedTo:   toTimestamptz(filter.ValidatedTo),
		})
	if err != nil {
		return AttendeeListSummary{}, fmt.Errorf("count attendees by ticket status: %w", err)
	}

	counts := make(map[string]int64, len(rows))
	var holders int64
	for _, row := range rows {
		counts[row.Status] = row.Total
		holders += row.Total
	}
	return AttendeeListSummary{
		TicketHolders: holders,
		Statuses:      zeroFill(ticketStatuses, counts),
	}, nil
}

// zeroFill projects a master list against the counts a GROUP BY returned.
//
// A status with no rows is absent from that result, and rendering only what
// came back would make it vanish from the card row — which reads as a broken
// card rather than an empty bucket (FR-234, and FR-009 says the same for the
// sold breakdown).
func zeroFill(statuses []string, counts map[string]int64) []StatusCount {
	out := make([]StatusCount, 0, len(statuses))
	for _, status := range statuses {
		out = append(out, StatusCount{Status: status, Total: counts[status]})
	}
	return out
}
