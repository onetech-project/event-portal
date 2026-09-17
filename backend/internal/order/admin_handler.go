package order

import (
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"

	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// Acting is who the request is, as this domain needs it.
//
// Declared here and satisfied in cmd/api, because the actor lives in the `auth`
// domain and Principle II does not let this one import it. Only the event is
// taken: the fee surfaces have no business with a display name or a role.
type Acting struct {
	EventID uuid.UUID
}

// ActorResolver reads the acting context off a request. It returns false when
// the request did not pass through authentication, which the handlers treat as
// a refusal rather than as an anonymous caller.
type ActorResolver func(c echo.Context) (Acting, bool)

// AdminHandler exposes the read-only admin views. These live in the order domain
// because it owns the orders and attendees tables (specs/002 plan.md).
type AdminHandler struct {
	svc   *AdminService
	actor ActorResolver
}

// NewAdminHandler builds the admin read handler.
func NewAdminHandler(svc *AdminService) *AdminHandler {
	return &AdminHandler{svc: svc}
}

// WithActor supplies the event-scope resolver the /admin surfaces need.
//
// A separate call rather than a constructor parameter, matching the event
// domain's WithActor: the Super Admin's routes need no resolver, and threading
// one through the constructor would make it look required for both.
func (h *AdminHandler) WithActor(actor ActorResolver) *AdminHandler {
	h.actor = actor
	return h
}

// RegisterAdminRoutes mounts the Super Admin's read-only views and the GLOBAL
// fee surface. The caller applies the JWT middleware to the group.
func (h *AdminHandler) RegisterAdminRoutes(g *echo.Group) {
	g.GET("/orders", h.listOrders)
	g.GET("/attendees", h.listAttendees)
	// The list summaries (spec 027 FR-234, FR-235). Their own routes rather than
	// fields on the list payload: the counts describe the WHOLE filtered set,
	// while the list answers one page of it, and folding them together would
	// recount on every page turn.
	g.GET("/orders/summary", h.ordersSummary)
	g.GET("/attendees/summary", h.attendeesSummary)
	// Fee CRUD (clarified 2026-08-05; SCOPED by spec 027 FR-228): what booking
	// applies to the subtotal on every new order.
	//
	// This surface is the GLOBAL fee editor. `?event_id=` widens the READ to an
	// event's union so the Super Admin can see a Fee tab, but the writes here
	// take their scope from the body.
	g.GET("/fees", h.listFees)
	g.POST("/fees", h.createFee)
	g.PUT("/fees/:id", h.updateFee)
	g.DELETE("/fees/:id", h.deleteFee)
}

// RegisterEventScopedFeeRoutes mounts /admin/fees — the event Admin's fee
// surface (spec 027 FR-228).
//
// Every route here takes its event from the SESSION. There is deliberately no
// `event_id` parameter and no path segment carrying one: an Admin holds exactly
// one event, and a scope a client can name is a scope a client can change.
func (h *AdminHandler) RegisterEventScopedFeeRoutes(g *echo.Group) {
	g.GET("/admin/fees", h.listEventFees)
	g.POST("/admin/fees", h.createEventFee)
	g.PUT("/admin/fees/:id", h.updateEventFee)
	g.DELETE("/admin/fees/:id", h.deleteEventFee)
}

// RegisterEventScopedListRoutes mounts the event Admin's orders and attendees
// (spec 027 FR-231).
//
// STANDALONE PAGES, NOT TABS on the event detail. The Admin holds exactly one
// event, so these are single-event by definition: they render no event column
// and take no event filter, and there is no parameter a caller could widen.
//
// They reuse the Super Admin's list handlers, whose optional `event_id` filter
// and `order_items -> ticket_types -> events` join already exist. `orders`
// carries no event_id column of its own, so a second join written here is how
// the two lists would come to disagree about what "an order on this event"
// means.
func (h *AdminHandler) RegisterEventScopedListRoutes(g *echo.Group) {
	g.GET("/admin/orders", h.listOrders, h.forceEventScope)
	g.GET("/admin/attendees", h.listAttendees, h.forceEventScope)
	g.GET("/admin/orders/summary", h.ordersSummary, h.forceEventScope)
	g.GET("/admin/attendees/summary", h.attendeesSummary, h.forceEventScope)
}

// forceEventScope pins `event_id` to the caller's own event before the list
// handler reads it.
//
// Overwritten rather than refused: a list that named another event is a read
// the caller was never going to be shown, and answering their own is the same
// result the unparameterised route gives. It fails CLOSED — an account with no
// event is refused here rather than falling through to the cross-event list.
func (h *AdminHandler) forceEventScope(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c echo.Context) error {
		eventID, err := h.scope(c)
		if err != nil {
			return err
		}
		req := c.Request()
		q := req.URL.Query()
		q.Set("event_id", eventID.String())
		req.URL.RawQuery = q.Encode()
		return next(c)
	}
}

// scope reads the caller's own event off the request.
//
// It fails CLOSED: a request that did not pass authentication, or whose actor
// carries no event, is refused rather than treated as unscoped. An unscoped
// fall-through here would hand an event surface the global writer's authority.
func (h *AdminHandler) scope(c echo.Context) (uuid.UUID, error) {
	if h.actor == nil {
		return uuid.Nil, apperr.New(http.StatusForbidden, apperr.CodeForbidden,
			"This surface belongs to an event, and your account administers none.")
	}
	acting, ok := h.actor(c)
	if !ok || acting.EventID == uuid.Nil {
		return uuid.Nil, apperr.New(http.StatusForbidden, apperr.CodeForbidden,
			"This surface belongs to an event, and your account administers none.")
	}
	return acting.EventID, nil
}

// listFees serves the Super Admin's fee reads.
//
// No `event_id` -> the GLOBAL rows, which is the standalone /super-admin/fees
// page. With one -> that event's UNION, for the event detail's Fee tab. The
// global rows in that second answer come back `editable: false` even here; see
// FeeAdminView.Editable.
func (h *AdminHandler) listFees(c echo.Context) error {
	page := httpx.BindPage(c)
	if raw := strings.TrimSpace(c.QueryParam("event_id")); raw != "" {
		eventID, err := uuid.Parse(raw)
		if err != nil {
			return apperr.BadRequest(apperr.CodeValidation, "event_id must be a valid UUID.")
		}
		fees, err := h.svc.FeesForEvent(c.Request().Context(), eventID, page)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, fees)
	}
	fees, err := h.svc.GlobalFees(c.Request().Context(), page)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, fees)
}

func (h *AdminHandler) createFee(c echo.Context) error {
	var req FeeRequest
	// BindBody names the field when one value is the cause — a fee value of 1,5
	// is refused under Value, not as a malformed request (spec 026 FR-019b).
	if err := httpx.BindBody(c, &req, "Invalid request body."); err != nil {
		return err
	}
	// Scope from the BODY on this surface: absent creates a global fee, present
	// creates an event fee.
	fee, err := h.svc.CreateFee(c.Request().Context(), req, req.EventID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, fee)
}

func (h *AdminHandler) updateFee(c echo.Context) error {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "id must be a valid UUID.")
	}
	var req FeeRequest
	// BindBody names the field when one value is the cause — a fee value of 1,5
	// is refused under Value, not as a malformed request (spec 026 FR-019b).
	if err := httpx.BindBody(c, &req, "Invalid request body."); err != nil {
		return err
	}
	// The Super Admin writes a row IN ITS OWN SCOPE: `req.EventID` says which
	// scope the caller believes it is writing, and authoriseFeeScope refuses a
	// mismatch. Scope itself is immutable — see FeeRequest.EventID.
	fee, err := h.svc.UpdateFee(c.Request().Context(), id, req, req.EventID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, fee)
}

func (h *AdminHandler) deleteFee(c echo.Context) error {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "id must be a valid UUID.")
	}
	var scope *uuid.UUID
	if raw := strings.TrimSpace(c.QueryParam("event_id")); raw != "" {
		eventID, err := uuid.Parse(raw)
		if err != nil {
			return apperr.BadRequest(apperr.CodeValidation, "event_id must be a valid UUID.")
		}
		scope = &eventID
	}
	if err := h.svc.DeleteFee(c.Request().Context(), id, scope); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]string{"message": "Fee deleted."})
}

// --- /admin/fees: the event Admin's surface (spec 027 FR-228) --------------

func (h *AdminHandler) listEventFees(c echo.Context) error {
	eventID, err := h.scope(c)
	if err != nil {
		return err
	}
	fees, err := h.svc.FeesForEvent(c.Request().Context(), eventID, httpx.BindPage(c))
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, fees)
}

func (h *AdminHandler) createEventFee(c echo.Context) error {
	eventID, err := h.scope(c)
	if err != nil {
		return err
	}
	var req FeeRequest
	// BindBody names the field when one value is the cause — a fee value of 1,5
	// is refused under Value, not as a malformed request (spec 026 FR-019b).
	if err := httpx.BindBody(c, &req, "Invalid request body."); err != nil {
		return err
	}
	// REFUSED, not ignored (Principle XIII). Silently overwriting a body's
	// event_id would train a client to send one and leave the next reader
	// unsure whether it was honoured.
	if err := req.RejectScopeInBody(); err != nil {
		return err
	}
	fee, err := h.svc.CreateFee(c.Request().Context(), req, &eventID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, fee)
}

func (h *AdminHandler) updateEventFee(c echo.Context) error {
	eventID, err := h.scope(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "id must be a valid UUID.")
	}
	var req FeeRequest
	// BindBody names the field when one value is the cause — a fee value of 1,5
	// is refused under Value, not as a malformed request (spec 026 FR-019b).
	if err := httpx.BindBody(c, &req, "Invalid request body."); err != nil {
		return err
	}
	if err := req.RejectScopeInBody(); err != nil {
		return err
	}
	// A global fee's id lands here as a 404 from authoriseFeeScope — which is
	// the point of the Admin holding this route at all.
	fee, err := h.svc.UpdateFee(c.Request().Context(), id, req, &eventID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, fee)
}

func (h *AdminHandler) deleteEventFee(c echo.Context) error {
	eventID, err := h.scope(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "id must be a valid UUID.")
	}
	if err := h.svc.DeleteFee(c.Request().Context(), id, &eventID); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]string{"message": "Fee deleted."})
}

// ordersSummary counts orders per status for the cards above the list
// (spec 027 FR-234).
//
// It parses the SAME filters the list does, `status` included — and then the
// service ignores that one. Accepting it is what lets a client send one filter
// object to both routes; ignoring it is FR-234's rule, and doing the ignoring
// in the service keeps the two halves from drifting apart here.
func (h *AdminHandler) ordersSummary(c echo.Context) error {
	filter, err := h.orderFilterFrom(c)
	if err != nil {
		return err
	}
	summary, err := h.svc.OrdersSummary(c.Request().Context(), filter)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, summary)
}

// attendeesSummary counts ticket holders per admission state (spec 027 FR-235).
func (h *AdminHandler) attendeesSummary(c echo.Context) error {
	orderID, err := optionalUUIDParam(c, "order_id")
	if err != nil {
		return err
	}
	eventID, err := optionalUUIDParam(c, "event_id")
	if err != nil {
		return err
	}

	scannedBy, err := optionalUUIDParam(c, "scanned_by")
	if err != nil {
		return err
	}
	from, to, err := optionalValidatedRange(c)
	if err != nil {
		return err
	}

	// `status` is READ but deliberately NOT passed (FR-260). The client sends it
	// because the same query string drives the list, and the service ignores it:
	// the cards are navigation (FR-234), so selecting one status must leave the
	// other three readable rather than collapsing them to zero.
	summary, err := h.svc.AttendeesSummary(c.Request().Context(), AttendeeFilter{
		OrderID:       orderID,
		EventID:       eventID,
		Search:        optionalSearchParam(c),
		Kind:          optionalKindParam(c),
		ScannedBy:     scannedBy,
		ValidatedFrom: from,
		ValidatedTo:   to,
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, summary)
}

// orderFilterFrom parses the order list's filters.
//
// SHARED BY THE LIST AND ITS SUMMARY (spec 027 FR-234), so the two can never
// disagree about what a request asked for. The summary then IGNORES
// `filter.Status` — that is the service's rule, applied in one place, rather
// than two parsers that happen to differ.
func (h *AdminHandler) orderFilterFrom(c echo.Context) (OrderFilter, error) {
	filter := OrderFilter{}

	if status := strings.TrimSpace(c.QueryParam("status")); status != "" {
		if !isKnownOrderStatus(status) {
			return OrderFilter{}, apperr.BadRequest(apperr.CodeValidation,
				"status must be one of PENDING, PAID, CANCELLED, or EXPIRED.")
		}
		filter.Status = &status
	}

	eventID, err := optionalUUIDParam(c, "event_id")
	if err != nil {
		return OrderFilter{}, err
	}
	filter.EventID = eventID
	filter.Search = optionalSearchParam(c)
	// Paging is corrected rather than refused, unlike the filters above: a bad
	// status names something that does not exist, while a bad page names a
	// position that drifted (spec 021 research R8).
	filter.Page = httpx.BindPage(c)
	return filter, nil
}

func (h *AdminHandler) listOrders(c echo.Context) error {
	filter, err := h.orderFilterFrom(c)
	if err != nil {
		return err
	}

	orders, err := h.svc.ListOrders(c.Request().Context(), filter)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, orders)
}

func (h *AdminHandler) listAttendees(c echo.Context) error {
	orderID, err := optionalUUIDParam(c, "order_id")
	if err != nil {
		return err
	}
	eventID, err := optionalUUIDParam(c, "event_id")
	if err != nil {
		return err
	}

	scannedBy, err := optionalUUIDParam(c, "scanned_by")
	if err != nil {
		return err
	}
	from, to, err := optionalValidatedRange(c)
	if err != nil {
		return err
	}

	attendees, err := h.svc.ListAttendees(c.Request().Context(),
		AttendeeFilter{
			OrderID:       orderID,
			EventID:       eventID,
			Search:        optionalSearchParam(c),
			Kind:          optionalKindParam(c),
			Status:        optionalTicketStatusParam(c),
			ScannedBy:     scannedBy,
			ValidatedFrom: from,
			ValidatedTo:   to,
			Page:          httpx.BindPage(c),
		})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, attendees)
}

// optionalKindParam reads `?type=`, the Bundle/Single partition (FR-262).
//
// THE VALUE IS `package`, THE SCREEN SAYS "Bundle". The parameter keeps the
// schema's word because `packages` is what the table and the console's Packages
// tab are called; a URL is not a label, and renaming it would break every shared
// link for a display change.
//
// An unrecognised value is treated as ABSENT rather than refused. A filter value
// is something a client put in a query string, not a resource that must exist,
// and answering 400 would turn a stale bookmark into an error page instead of an
// unfiltered list.
func optionalKindParam(c echo.Context) *string {
	switch strings.ToLower(strings.TrimSpace(c.QueryParam("type"))) {
	case "package":
		v := "package"
		return &v
	case "single":
		v := "single"
		return &v
	default:
		return nil
	}
}

// optionalTicketStatusParam reads `?status=`, a master_ticket_status NAME.
//
// Matched against the master list this domain already holds rather than passed
// through: an arbitrary string would reach the query as a predicate that matches
// nothing, and an empty list is indistinguishable from a filter that found
// nothing. Unrecognised means absent, for the same reason as above.
func optionalTicketStatusParam(c echo.Context) *string {
	raw := strings.ToUpper(strings.TrimSpace(c.QueryParam("status")))
	for _, known := range ticketStatuses {
		if raw == known {
			v := known
			return &v
		}
	}
	return nil
}

// optionalValidatedRange reads `?start_date=` and `?end_date=`, which bound the
// list by ADMISSION time (FR-264).
//
// ─────────────────────────────────────────────────────────────────────────────
// A DATE IS A DAY, AND THE END OF A DAY IS NOT ITS MIDNIGHT.
//
// The picker sends plain `YYYY-MM-DD`. Read literally, `end_date=2026-09-14`
// becomes 00:00 on the 14th and every ticket admitted DURING that day falls
// outside the range — so filtering to "today" returns nothing, which reads as a
// broken filter rather than an off-by-one. The end bound is therefore widened to
// the last instant of the named day.
//
// A full RFC3339 timestamp is accepted as-is, so a caller that means an instant
// gets one.
// ─────────────────────────────────────────────────────────────────────────────
func optionalValidatedRange(c echo.Context) (*time.Time, *time.Time, error) {
	from, err := parseBound(c.QueryParam("start_date"), false)
	if err != nil {
		return nil, nil, err
	}
	to, err := parseBound(c.QueryParam("end_date"), true)
	if err != nil {
		return nil, nil, err
	}
	// A reversed range is refused rather than silently returning nothing: it can
	// only come from a client bug or a hand-edited URL, and an empty list would
	// look like an event with no admissions.
	if from != nil && to != nil && to.Before(*from) {
		return nil, nil, apperr.BadRequest(apperr.CodeValidation,
			"The end of the range cannot fall before its start.")
	}
	return from, to, nil
}

func parseBound(raw string, endOfDay bool) (*time.Time, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return &t, nil
	}
	day, err := time.Parse("2006-01-02", raw)
	if err != nil {
		return nil, apperr.BadRequest(apperr.CodeValidation,
			"A date filter must be a calendar date (YYYY-MM-DD) or a timestamp.")
	}
	if endOfDay {
		day = day.Add(24*time.Hour - time.Nanosecond)
	}
	return &day, nil
}

// optionalSearchParam reads `?search=`, the operator's free-text lookup
// (spec 022 FR-053).
//
// Whitespace-only is treated as ABSENT, not as an empty match: `%%` would match
// every row, so a stray space in the search box would silently look like an
// unfiltered list rather than like a filter that found everything. It is not
// refused — a search term is text an operator typed, not a name of something
// that must exist, so there is nothing to report as invalid.
//
// Deliberately NOT length-capped here. The cache key hashes it (cache.optSearch),
// so a long term cannot bloat Redis, and ILIKE handles the rest.
func optionalSearchParam(c echo.Context) *string {
	raw := strings.TrimSpace(c.QueryParam("search"))
	if raw == "" {
		return nil
	}
	return &raw
}

func optionalUUIDParam(c echo.Context, name string) (*uuid.UUID, error) {
	raw := strings.TrimSpace(c.QueryParam(name))
	if raw == "" {
		return nil, nil
	}

	parsed, err := uuid.Parse(raw)
	if err != nil {
		return nil, apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			name+" must be a UUID.")
	}
	return &parsed, nil
}

func isKnownOrderStatus(status string) bool {
	switch status {
	case "PENDING", "PAID", "CANCELLED", "EXPIRED":
		return true
	default:
		return false
	}
}
