package event

import (
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"

	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// RegisterAdminRoutes mounts the admin CRUD surface. The caller applies the JWT
// middleware to the group.
//
// Ticket-type routes are FLAT (/admin/ticket-types with event_id in the query or
// body), matching PRD.md §1.5, which is LOCKED. No nested
// /admin/events/:id/ticket-types route exists.
func (h *Handler) RegisterAdminRoutes(g *echo.Group) {
	g.GET("/events", h.adminListEvents)
	// Before the /:id route, or Echo matches "options" as an event id and the
	// selector read answers 400 for a malformed UUID instead of listing events.
	g.GET("/events/options", h.adminListEventOptions)
	g.POST("/events", h.adminCreateEvent)
	g.GET("/events/:id", h.adminGetEvent)
	g.PUT("/events/:id", h.adminUpdateEvent)
	g.DELETE("/events/:id", h.adminDeleteEvent)
	// The detail page's card row (spec 027 FR-233). Its own route rather than
	// fields on the event payload: the event payload is CACHED, and folding
	// aggregates over orders into it would attach Principle VII's invalidation
	// duty to every settlement.
	// Remaining quota for a page of events (FR-232). Its own route because the
	// event list is CACHED and this number moves on every booking — see
	// Service.EventQuotas.
	//
	// BEFORE the /:id routes, or Echo matches "quotas" as an event id.
	g.GET("/events/quotas", h.adminEventQuotas)
	// The visitor handle prefix (spec 028 FR-037), on its own route rather than
	// as a field on the event editor: that form saves name, dates and status
	// together, and a careless save there must not change every future
	// visitor's display name at this event.
	g.GET("/events/:id/prefix", h.adminGetPrefix)
	g.PUT("/events/:id/prefix", h.adminSetPrefix)

	g.GET("/ticket-types", h.adminListTicketTypes)
	g.POST("/ticket-types", h.adminCreateTicketType)
	g.GET("/ticket-types/:id", h.adminGetTicketType)
	g.PUT("/ticket-types/:id", h.adminUpdateTicketType)
	g.DELETE("/ticket-types/:id", h.adminDeleteTicketType)
}

// --- Events ---------------------------------------------------------------

func (h *Handler) adminListEvents(c echo.Context) error {
	filter, err := eventFilterFrom(c)
	if err != nil {
		return err
	}
	events, err := h.svc.ListEvents(c.Request().Context(), httpx.BindPage(c), filter)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, events)
}

// eventFilterFrom reads the event list's filters from the query string
// (spec 027 FR-240).
//
// A BAD STATUS IS REFUSED, NOT IGNORED, matching `orderFilterFrom`. Ignoring it
// would answer a narrower question than the one asked and look like a full list,
// which is the failure an operator cannot see. Paging is corrected rather than
// refused for the opposite reason: a bad status names something that does not
// exist, while a bad page names a position that drifted (spec 021 research R8).
func eventFilterFrom(c echo.Context) (EventFilter, error) {
	filter := EventFilter{}

	if status := strings.TrimSpace(c.QueryParam("status")); status != "" {
		// The STORED values, and only those. `events_status_chk` admits no
		// others, and nothing here derives one from a date.
		switch status {
		case "DRAFT", "PUBLISHED", "COMPLETED":
			filter.Status = &status
		default:
			return EventFilter{}, apperr.BadRequest(apperr.CodeValidation,
				"status must be one of DRAFT, PUBLISHED, or COMPLETED.")
		}
	}

	// An empty box is not a filter: a blank `search` is normalised away so it
	// cannot match every row through `ILIKE '%%'` and so it shares the
	// unfiltered cache entry rather than making a second one.
	if search := strings.TrimSpace(c.QueryParam("search")); search != "" {
		filter.Search = &search
	}
	return filter, nil
}

// adminListEventOptions answers the pickers and filter dropdowns that name an
// event.
//
// ---------------------------------------------------------------------------
// `limit` DECIDES WHETHER THIS IS A PAGE OR THE WHOLE CATALOGUE.
//
// Absent, it returns every event — which is what the admin order and attendee
// filters need, because they render it into a plain select and a truncated one
// would be a filter that quietly lies (see EventOption).
//
// Present, it returns that slice, which is what the staff pickers need: they
// load on open and fetch the next page as the reader scrolls (spec 027 FR-208).
// `query` and `page` come with it.
//
// The distinction is the RAW parameter, not `BindPage`, which cannot express it:
// it defaults a missing size, so every caller would look like it asked for one.
// ---------------------------------------------------------------------------
func (h *Handler) adminListEventOptions(c echo.Context) error {
	var offset, limit *int32
	if c.QueryParam("limit") != "" {
		page := httpx.BindPage(c)
		size := int32(page.Size)
		start := int32(page.Offset())
		offset, limit = &start, &size
	}

	var query *string
	if needle := httpx.BindSearch(c); needle != "" {
		query = &needle
	}

	options, err := h.svc.ListEventOptions(c.Request().Context(), query, offset, limit)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, options)
}

func (h *Handler) adminCreateEvent(c echo.Context) error {
	req, err := bindEventRequest(c)
	if err != nil {
		return err
	}

	created, err := h.svc.CreateEvent(c.Request().Context(), req)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, created)
}

func (h *Handler) adminGetEvent(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}

	detail, err := h.svc.GetEventDetail(c.Request().Context(), id)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, detail)
}

func (h *Handler) adminUpdateEvent(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}
	req, err := bindEventRequest(c)
	if err != nil {
		return err
	}

	updated, err := h.svc.UpdateEvent(c.Request().Context(), id, req)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, updated)
}

func (h *Handler) adminDeleteEvent(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}

	if err := h.svc.DeleteEvent(c.Request().Context(), id); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}

// --- Ticket types ---------------------------------------------------------

// adminEventQuotas answers the event table's uncached numbers: remaining quota
// for the ids given (absent means the event has no ticket types), and the count
// of events per STORED status.
func (h *Handler) adminEventQuotas(c echo.Context) error {
	raw := strings.Split(c.QueryParam("ids"), ",")
	ids := make([]uuid.UUID, 0, len(raw))
	for _, part := range raw {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		id, err := uuid.Parse(part)
		if err != nil {
			return apperr.BadRequest(apperr.CodeValidation, "ids must be valid UUIDs.")
		}
		ids = append(ids, id)
	}

	stats, err := h.svc.EventTableStats(c.Request().Context(), ids)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, stats)
}

func (h *Handler) adminGetPrefix(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}
	view, err := h.svc.EventPrefix(c.Request().Context(), id)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, view)
}

func (h *Handler) adminSetPrefix(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}
	var req PrefixRequest
	if err := c.Bind(&req); err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "Invalid request body.")
	}
	view, err := h.svc.SetEventPrefix(c.Request().Context(), id, req)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, view)
}

func (h *Handler) adminListTicketTypes(c echo.Context) error {
	raw := c.QueryParam("event_id")
	if raw == "" {
		return apperr.BadRequest(apperr.CodeValidation, "event_id is required.")
	}
	eventID, err := uuid.Parse(raw)
	if err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"event_id must be a UUID.")
	}

	types, err := h.svc.ListTicketTypes(c.Request().Context(), eventID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, types)
}

func (h *Handler) adminCreateTicketType(c echo.Context) error {
	req, err := bindTicketTypeRequest(c)
	if err != nil {
		return err
	}

	created, err := h.svc.CreateTicketType(c.Request().Context(), req)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, created)
}

func (h *Handler) adminGetTicketType(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}

	got, err := h.svc.GetTicketType(c.Request().Context(), id)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, got)
}

func (h *Handler) adminUpdateTicketType(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}
	req, err := bindTicketTypeRequest(c)
	if err != nil {
		return err
	}

	updated, err := h.svc.UpdateTicketType(c.Request().Context(), id, req)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, updated)
}

func (h *Handler) adminDeleteTicketType(c echo.Context) error {
	id, err := pathUUID(c, "id")
	if err != nil {
		return err
	}

	if err := h.svc.DeleteTicketType(c.Request().Context(), id); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}

// --- Binding helpers ------------------------------------------------------

func pathUUID(c echo.Context, name string) (uuid.UUID, error) {
	id, err := uuid.Parse(c.Param(name))
	if err != nil {
		return uuid.Nil, apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			name+" must be a UUID.")
	}
	return id, nil
}

func bindEventRequest(c echo.Context) (EventRequest, error) {
	var req EventRequest
	if err := c.Bind(&req); err != nil {
		return EventRequest{}, apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}
	return req, nil
}

func bindTicketTypeRequest(c echo.Context) (TicketTypeRequest, error) {
	var req TicketTypeRequest
	if err := c.Bind(&req); err != nil {
		return TicketTypeRequest{}, apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}
	return req, nil
}
