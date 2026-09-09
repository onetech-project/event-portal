package event

import (
	"net/http"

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

	g.GET("/ticket-types", h.adminListTicketTypes)
	g.POST("/ticket-types", h.adminCreateTicketType)
	g.GET("/ticket-types/:id", h.adminGetTicketType)
	g.PUT("/ticket-types/:id", h.adminUpdateTicketType)
	g.DELETE("/ticket-types/:id", h.adminDeleteTicketType)
}

// --- Events ---------------------------------------------------------------

func (h *Handler) adminListEvents(c echo.Context) error {
	events, err := h.svc.ListEvents(c.Request().Context(), httpx.BindPage(c))
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, events)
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
