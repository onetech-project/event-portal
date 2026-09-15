package event

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// The event Admin's own event-management surface (spec 027 FR-230, FR-232).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE SAME HANDLERS AS THE SUPER ADMIN'S, ON A SECOND MOUNT POINT.
//
// Every route below reuses the handler the Super Admin's `/super-admin/...`
// registration already mounts. What differs is only where the EVENT comes from:
// there it is named by the caller, here it is forced from the session by
// `scopeToSession` before the handler ever runs.
//
// Copying the handlers per workspace was the alternative and is rejected: two
// copies of event validation drift, and the drift is invisible until one
// workspace accepts a payload the other refuses — at which point the bug is in
// whichever copy nobody was reading.
//
// CREATE AND DELETE ARE DELIBERATELY ABSENT (FR-229, FR-042). An Admin may not
// create an event or delete the one they run: the cascade would take their own
// tenants, booths, staff, fees and point ledger, and FR-042 reserves both
// remedies to the Super Admin. The refusal is the ABSENCE OF A ROUTE rather
// than a check inside one, so `cmd/api/permissions_test.go` can see it — that
// guard compares mounted routes against seeded permissions in both directions,
// and its value depends on the route table being the honest description of who
// may do what.
// ─────────────────────────────────────────────────────────────────────────────

// RegisterAdminEventRoutes mounts the event Admin's own event surface.
//
// Mount on a NAMED group; `cmd/api/permissions_test.go` derives which routes
// are permissioned from those variable names.
func (h *Handler) RegisterAdminEventRoutes(g *echo.Group, actor BrandActor) {
	// `scoped` injects the event as `:id`, for handlers that read it as the
	// event. `scopedRecord` does not, for the routes whose `:id` is a record of
	// their own — it leaves the event under ScopedEventIDParam instead.
	scoped := scopeToSession(actor, true)
	scopedRecord := scopeToSession(actor, false)

	// The event itself. No `:id` segment anywhere below — that is the point.
	g.GET("/admin/event", h.adminGetEvent, scoped)
	g.PUT("/admin/event", h.adminUpdateEvent, scoped)
	g.GET("/admin/event/prefix", h.adminGetPrefix, scoped)
	g.PUT("/admin/event/prefix", h.adminSetPrefix, scoped)

	// Terms, activities, guest stars and guidelines — four editors the console
	// presents as ONE tab (FR-230).
	g.GET("/admin/event/terms", h.adminGetTerms, scoped)
	g.PUT("/admin/event/terms", h.adminPutTerms, scoped)

	g.GET("/admin/event/activities", h.adminListActivities, scoped)
	g.POST("/admin/event/activities", h.adminCreateActivity, scoped)
	g.PUT("/admin/event/activities/:blockId", h.adminUpdateActivity, scoped)
	g.DELETE("/admin/event/activities/:blockId", h.adminDeleteActivity, scoped)

	g.GET("/admin/event/guest-stars", h.adminListGuestStars, scoped)
	g.POST("/admin/event/guest-stars", h.adminCreateGuestStar, scoped)
	g.PUT("/admin/event/guest-stars/:blockId", h.adminUpdateGuestStar, scoped)
	g.DELETE("/admin/event/guest-stars/:blockId", h.adminDeleteGuestStar, scoped)

	g.GET("/admin/event/guidelines", h.adminListGuidelines, scoped)
	g.POST("/admin/event/guidelines", h.adminCreateGuideline, scoped)
	g.PUT("/admin/event/guidelines/:blockId", h.adminUpdateGuideline, scoped)
	g.DELETE("/admin/event/guidelines/:blockId", h.adminDeleteGuideline, scoped)

	// The PLATFORM master list, READ-ONLY. An Admin authors links against it
	// and does not own it — creating, renaming and retiring a platform stays
	// the Super Admin's at /super-admin/social-media.
	//
	// A read of its own rather than a grant on the Super Admin's route: a role
	// reaching across the `/super-admin` prefix would make that prefix stop
	// meaning "the unscoped operator's", and `cmd/api/permissions_test.go`
	// derives nothing from a path it can no longer trust.
	g.GET("/admin/social-platforms", h.adminListSocialPlatforms, scoped)

	g.GET("/admin/event/social-media", h.adminListEventSocialLinks, scoped)
	g.POST("/admin/event/social-media", h.adminCreateEventSocialLink, scoped)
	g.PUT("/admin/event/social-media/:blockId", h.adminUpdateEventSocialLink, scoped)
	g.DELETE("/admin/event/social-media/:blockId", h.adminDeleteEventSocialLink, scoped)

	// FLAT, per PRD.md §1.5 which is LOCKED: `event_id` travels in the query or
	// body, never as a path segment. `scopeToSession` forces it to the caller's
	// own event in both places, so the convention is kept without the client
	// choosing the scope.
	g.GET("/admin/ticket-types", h.adminListTicketTypes, scoped)
	g.POST("/admin/ticket-types", h.adminCreateTicketType, scoped)
	g.GET("/admin/ticket-types/:id", h.scopedAdminGetTicketType, scopedRecord)
	g.PUT("/admin/ticket-types/:id", h.scopedAdminUpdateTicketType, scopedRecord)
	g.DELETE("/admin/ticket-types/:id", h.scopedAdminDeleteTicketType, scopedRecord)

	g.GET("/admin/packages", h.adminListPackages, scoped)
	g.POST("/admin/packages", h.adminCreatePackage, scoped)
	g.GET("/admin/packages/:id", h.scopedAdminGetPackage, scopedRecord)
	g.PUT("/admin/packages/:id", h.scopedAdminUpdatePackage, scopedRecord)
	g.DELETE("/admin/packages/:id", h.scopedAdminDeletePackage, scopedRecord)
}

// scopeToSession forces every event reference on the request to the caller's
// own event, before the handler reads any of them.
//
// It rewrites THREE places, because the surface it wraps carries the event in
// three shapes:
//
//  1. the `id` PATH parameter, which the nested content handlers read;
//  2. the `event_id` QUERY parameter, which the flat list handlers read;
//  3. `event_id` in a JSON BODY, which the flat create handlers bind.
//
// A body that names a DIFFERENT event is REFUSED rather than silently
// overwritten (Principle XIII). Overwriting would make the API answer 201 to a
// request it did not honour, which is worse than refusing: the client would
// have no way to learn its event id was ignored.
//
// Note what this does NOT do: it never widens. A route reached without a
// session, or by an account with no event, is refused here rather than falling
// through unscoped — the failure is CLOSED.
// scopeToSession forces the caller's event onto the request.
//
// ═════════════════════════════════════════════════════════════════════════════
// `pathID` EXISTS BECAUSE `id` MEANS TWO DIFFERENT THINGS ON THIS GROUP.
//
// The `/admin/event*` handlers are shared with `/super-admin/events/:id`, where
// `:id` IS the event — they read it with `pathUUID(c, "id")`, so the scope has
// to be injected there. The six `/admin/{ticket-types,packages}/:id` routes bind
// `:id` as the RECORD, and overwriting it made every one of them look up the
// event id and answer "not found". Reading, editing and deleting a ticket type
// from the Admin workspace never worked.
//
// So the injection is a CHOICE the mount makes, not a blanket rule. Query and
// body scoping still apply to both — those never collided.
// ═════════════════════════════════════════════════════════════════════════════
func scopeToSession(actor BrandActor, pathID bool) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			eventID, _, ok := actor(c)
			if !ok || eventID == uuid.Nil {
				return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
					"This surface belongs to an event, and your account administers none.")
			}
			scope := eventID.String()

			// ALWAYS available, under a name no route binds, for the handlers
			// whose own `:id` must survive (see ScopedEventIDParam).
			setScopedEventID(c, scope)

			if pathID {
				forcePathEventID(c, scope)
			}
			forceQueryEventID(c, scope)
			if err := forceBodyEventID(c, scope); err != nil {
				return err
			}
			return next(c)
		}
	}
}

// setScopedEventID stores the caller's event under a parameter name no route
// binds, so it is reachable without colliding with a route's own `:id`.
func setScopedEventID(c echo.Context, scope string) {
	names := append([]string{}, c.ParamNames()...)
	values := append([]string{}, c.ParamValues()[:len(names)]...)
	for i, name := range names {
		if name == ScopedEventIDParam {
			values[i] = scope
			c.SetParamNames(names...)
			c.SetParamValues(values...)
			return
		}
	}
	names = append(names, ScopedEventIDParam)
	values = append(values, scope)
	c.SetParamNames(names...)
	c.SetParamValues(values...)
}

// forcePathEventID injects `id` alongside whatever the route already binds.
//
// Names are set before values as a matter of habit rather than necessity.
// VERIFIED AGAINST echo v4.15.4: `SetParamValues` GROWS `c.pvalues` when given
// more values than the slice holds (`if limit > len(c.pvalues) { … make(…) }`),
// so injecting a second parameter into a one-parameter route works in either
// order. Older Echo truncated to the router's `maxParam` instead, where the
// order WAS load-bearing — which is why the ordering is kept and why this note
// names the version it was checked against rather than asserting a rule.
//
// `TestScopeInjectionSurvivesARouteThatAlreadyBindsAParameter` covers the
// property that matters — that a route already binding `:blockId` still sees
// the injected event — and it passes under either order on this version.
func forcePathEventID(c echo.Context, scope string) {
	names := append([]string{}, c.ParamNames()...)
	values := append([]string{}, c.ParamValues()[:len(names)]...)

	for i, name := range names {
		if name == "id" {
			values[i] = scope
			c.SetParamNames(names...)
			c.SetParamValues(values...)
			return
		}
	}
	names = append(names, "id")
	values = append(values, scope)
	c.SetParamNames(names...)
	c.SetParamValues(values...)
}

// forceQueryEventID overwrites any `event_id` the caller sent.
//
// Overwritten rather than refused, unlike the body: a LIST that named another
// event is a read the caller was never going to be shown, and rewriting it to
// their own is the same answer they would get from the unparameterised route.
func forceQueryEventID(c echo.Context, scope string) {
	req := c.Request()
	q := req.URL.Query()
	if q.Get("event_id") == scope {
		return
	}
	q.Set("event_id", scope)
	req.URL.RawQuery = q.Encode()
}

// forceBodyEventID fills in `event_id` on a JSON body, or refuses one that
// names another event.
//
// The body is fully read and REPLACED, because `c.Bind` consumes the reader and
// a handler downstream must still see a complete payload.
func forceBodyEventID(c echo.Context, scope string) error {
	req := c.Request()
	if req.Body == nil || req.ContentLength == 0 {
		return nil
	}
	if ct := req.Header.Get(echo.HeaderContentType); ct != "" &&
		!bytes.HasPrefix([]byte(ct), []byte(echo.MIMEApplicationJSON)) {
		return nil
	}

	raw, err := io.ReadAll(req.Body)
	_ = req.Body.Close()
	if err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "Invalid request body.")
	}
	// Restored on EVERY path below, including the refusals: an error handler
	// that logs the request must not find the body already drained.
	restore := func() { req.Body = io.NopCloser(bytes.NewReader(raw)) }

	var body map[string]json.RawMessage
	if err := json.Unmarshal(raw, &body); err != nil {
		// Not an object — a handler that wanted one will refuse it itself, with
		// its own message. Nothing here to scope.
		restore()
		return nil
	}

	if current, present := body["event_id"]; present {
		var named string
		if err := json.Unmarshal(current, &named); err == nil && named != "" && named != scope {
			restore()
			return apperr.BadRequest(apperr.CodeValidation,
				"Some fields are missing or invalid.").WithData(map[string]string{
				"event_id": "This surface manages your own event, and that is not it.",
			})
		}
	}

	scoped, err := json.Marshal(scope)
	if err != nil {
		restore()
		return apperr.Internal(apperr.CodeInternal, "Could not scope the request.")
	}
	body["event_id"] = scoped

	rewritten, err := json.Marshal(body)
	if err != nil {
		restore()
		return apperr.Internal(apperr.CodeInternal, "Could not scope the request.")
	}
	req.Body = io.NopCloser(bytes.NewReader(rewritten))
	req.ContentLength = int64(len(rewritten))
	return nil
}

// --- Ownership, for the routes that name a RECORD rather than the event -------

// ScopedEventIDParam is where `scopeToSession` leaves the caller's event for the
// handlers that need it but must NOT have their own `:id` rewritten.
//
// A name no route binds, deliberately. The previous approach overwrote any
// parameter called `id`, which is right for the `/admin/event*` handlers shared
// with `/super-admin/events/:id` — and wrong for the six routes whose `:id` is a
// ticket type or a package.
const ScopedEventIDParam = "scopedEventId"

// AssertTicketTypeInEvent refuses a ticket type that belongs to another event.
//
// ═════════════════════════════════════════════════════════════════════════════
// THIS IS THE AUTHORIZATION THAT WAS MISSING, AND ITS ABSENCE WAS HIDDEN.
//
// `GetTicketType`, `UpdateTicketType` and `DeleteTicketType` take an id and no
// event: nothing in them has ever checked which event the record belongs to.
// That was survivable only by accident — `scopeToSession` overwrote the path's
// `id` with the caller's event, so the lookup could never match a real ticket
// type and every one of these routes answered "not found". The feature was
// broken, which is what kept it safe.
//
// Removing the overwrite without adding this would have turned six broken routes
// into six routes an Admin could point at any event's records by id.
// ═════════════════════════════════════════════════════════════════════════════
//
// It reuses the existing read rather than adding SQL: both admin views already
// carry `event_id`, so a second query would be a second place for the two to
// disagree about what "belongs to" means.
//
// The refusal is NOT FOUND rather than FORBIDDEN, matching how the rest of this
// surface answers: a scoped caller must not be able to discover that a record
// exists on an event they do not hold.
func (s *Service) AssertTicketTypeInEvent(ctx context.Context, eventID, id uuid.UUID) error {
	view, err := s.GetTicketType(ctx, id)
	if err != nil {
		return err
	}
	if view.EventID != eventID {
		return ticketTypeNotFound()
	}
	return nil
}

// AssertPackageInEvent is the package half. See above.
func (s *Service) AssertPackageInEvent(ctx context.Context, eventID, id uuid.UUID) error {
	pkg, err := s.GetPackageAdmin(ctx, id)
	if err != nil {
		return err
	}
	if pkg.EventID != eventID.String() {
		return apperr.NotFound(apperr.CodeNotFound, "Package not found.")
	}
	return nil
}

// --- Scoped by-id handlers ----------------------------------------------------

// Six thin wrappers: assert the record belongs to the caller's event, then run
// the Super Admin's handler unchanged.
//
// ─────────────────────────────────────────────────────────────────────────────
// WRAPPERS RATHER THAN A SIXTH ARGUMENT ON EACH SERVICE METHOD.
//
// The Super Admin operates ACROSS events and has no event to pass. Widening
// `DeleteTicketType(ctx, id)` to take one would mean handing it `uuid.Nil` from
// that path — a sentinel meaning "unscoped", in the argument that decides
// authorization. That is the shape of parameter that eventually gets passed by
// accident.
//
// Here the scoped mount is the only thing that asserts, the unscoped mount does
// not, and neither can be mistaken for the other.
// ─────────────────────────────────────────────────────────────────────────────

func (h *Handler) scopedEventID(c echo.Context) (uuid.UUID, error) {
	return pathUUID(c, ScopedEventIDParam)
}

// assertRecordInScope resolves both ids and runs the ownership check, so no
// wrapper below repeats the three-step dance.
func (h *Handler) assertRecordInScope(
	c echo.Context,
	check func(ctx context.Context, eventID, id uuid.UUID) error,
) (uuid.UUID, error) {
	id, err := pathUUID(c, "id")
	if err != nil {
		return uuid.Nil, err
	}
	eventID, err := h.scopedEventID(c)
	if err != nil {
		return uuid.Nil, err
	}
	if err := check(c.Request().Context(), eventID, id); err != nil {
		return uuid.Nil, err
	}
	return id, nil
}

func (h *Handler) scopedAdminGetTicketType(c echo.Context) error {
	if _, err := h.assertRecordInScope(c, h.svc.AssertTicketTypeInEvent); err != nil {
		return err
	}
	return h.adminGetTicketType(c)
}

func (h *Handler) scopedAdminUpdateTicketType(c echo.Context) error {
	if _, err := h.assertRecordInScope(c, h.svc.AssertTicketTypeInEvent); err != nil {
		return err
	}
	return h.adminUpdateTicketType(c)
}

func (h *Handler) scopedAdminDeleteTicketType(c echo.Context) error {
	if _, err := h.assertRecordInScope(c, h.svc.AssertTicketTypeInEvent); err != nil {
		return err
	}
	return h.adminDeleteTicketType(c)
}

func (h *Handler) scopedAdminGetPackage(c echo.Context) error {
	if _, err := h.assertRecordInScope(c, h.svc.AssertPackageInEvent); err != nil {
		return err
	}
	return h.adminGetPackage(c)
}

func (h *Handler) scopedAdminUpdatePackage(c echo.Context) error {
	if _, err := h.assertRecordInScope(c, h.svc.AssertPackageInEvent); err != nil {
		return err
	}
	return h.adminUpdatePackage(c)
}

func (h *Handler) scopedAdminDeletePackage(c echo.Context) error {
	if _, err := h.assertRecordInScope(c, h.svc.AssertPackageInEvent); err != nil {
		return err
	}
	return h.adminDeletePackage(c)
}
