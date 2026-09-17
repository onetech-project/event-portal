package auth

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// RegisterAdminRoutes mounts tenant and booth management (FR-121, FR-123).
//
// The caller supplies a group already carrying authentication and
// authorization; the permissions are seeded by migration 000021's predecessor
// and checked by the middleware, so nothing here re-checks a role.
//
// MOUNT ON A NAMED GROUP. `cmd/api/permissions_test.go` derives which routes are
// permissioned from the variable NAMES of the groups in main.go, so routes hung
// on an inline `e.Group(...)` are invisible to it — it reports green while they
// go unchecked.
func (h *Handler) RegisterAdminRoutes(g *echo.Group) {
	g.GET("/admin/tenants", h.listTenants)
	g.POST("/admin/tenants", h.createTenant)
	g.GET("/admin/tenants/:id", h.getTenant)
	g.PATCH("/admin/tenants/:id", h.updateTenant)

	g.GET("/admin/booths", h.listBooths)
	g.POST("/admin/booths", h.createBooth)
	g.GET("/admin/booths/:id", h.getBooth)
	g.PATCH("/admin/booths/:id", h.updateBooth)
}

// actingEvent is the event this admin administers.
//
// A Super Admin reaching an `/admin` route has no event and is refused here
// rather than silently acting on some default. Their equivalent surface is
// `/super-admin`, which is unscoped by design.
func actingEvent(c echo.Context) (Actor, uuid.UUID, error) {
	actor, ok := ActorFrom(c)
	if !ok {
		return Actor{}, uuid.Nil, apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	if actor.EventID == nil {
		return Actor{}, uuid.Nil, apperr.New(http.StatusForbidden, apperr.CodeForbidden,
			"This surface belongs to an event, and your account administers none.")
	}
	return actor, *actor.EventID, nil
}

// TenantResponse is one tenant as a management screen shows it.
//
// Note the absence, which is the requirement rather than an omission: there is
// no revenue, no transaction total and no average. FR-122 is enforced by
// storage — no amount exists to serialise (FR-090) — so no future field here
// could surface one by accident.
type TenantResponse struct {
	ID         uuid.UUID       `json:"id"`
	Name       string          `json:"name"`
	Code       string          `json:"code"`
	IsActive   bool            `json:"is_active"`
	StaffCount int64           `json:"staff_count"`
	Points     decimal.Decimal `json:"points"`
}

// BoothResponse is one booth, with the award in force and the limit as it is.
type BoothResponse struct {
	ID         uuid.UUID `json:"id"`
	Name       string    `json:"name"`
	Code       string    `json:"code"`
	IsActive   bool      `json:"is_active"`
	StaffCount int64     `json:"staff_count"`

	// NO `points`. FR-124 (revised 2026-09-07) withdrew the awarded-point total
	// from every booth surface, and nothing computes one any more — the field is
	// absent rather than zeroed, so a client cannot read a total that is really
	// "not measured".

	// Award is the value in force; AwardOverride distinguishes "set here" from
	// "inherited", which an editor needs and a reader does not.
	Award         decimal.Decimal  `json:"award"`
	AwardOverride *decimal.Decimal `json:"award_override"`

	// AwardLimit null means UNLIMITED, serialised as JSON null rather than as a
	// zero or a large number — one reads as "none allowed" and the other is a
	// lie a client would have to special-case.
	AwardLimit *int32 `json:"award_limit"`
	// AwardLimitMode says whether the number above is inherited, unlimited or
	// set on this booth — the state an editor needs and a reader does not.
	AwardLimitMode string `json:"award_limit_mode"`
	// AwardPeriod is what the limit is counted within, and what a refusal names.
	AwardPeriod string `json:"award_period"`
}

// bindStatus reads the `?status` filter, where ABSENT means all.
//
// Three states, and the distinction is the point: no parameter and an
// unrecognised one both mean "no filter", while `active` and `inactive` each
// mean one. A bare `bool` could not express the first, and its zero value would
// silently read as "inactive only" — hiding every active tenant on a screen
// nobody had filtered (spec 027 FR-183).
//
// An unrecognised value is IGNORED rather than refused. A filter is a view, not
// a command: answering `?status=nonsense` with an error would turn a mistyped or
// stale bookmark into a broken page instead of an unfiltered one.
func bindStatus(raw string) *bool {
	active := true
	inactive := false
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "active":
		return &active
	case "inactive":
		return &inactive
	default:
		return nil
	}
}

func (h *Handler) listTenants(c echo.Context) error {
	_, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	return h.respondTenantPage(c, eventID)
}

// OrgOptionResponse is one tenant or booth as a picker offers it (FR-198).
type OrgOptionResponse struct {
	ID   uuid.UUID `json:"id"`
	Name string    `json:"name"`
	// Code is shown under the name in the picker's list rows.
	Code string `json:"code"`
	// EventName qualifies the row when the list spans events (FR-203). The
	// caller drops it once an event is chosen, where it is redundant.
	EventName string `json:"event_name"`
}

// listTenantOptionsAnywhere feeds the Super Admin's tenant picker and filter.
//
// ─────────────────────────────────────────────────────────────────────────────
// `event_id` IS OPTIONAL HERE, AND WAS REQUIRED UNTIL FR-203.
//
// It was required when this route existed only to scope a PLACEMENT picker
// (FR-199): an unscoped list would have let an admin put a cashier on another
// event's tenant, which is the cross-event write FR-030 forbids.
//
// It now also backs a cross-event FILTER, and a filter WRITES NOTHING — so the
// guard buys nothing there and costs the ability to answer "where does this
// person work" without already knowing. The requirement moved to where the write
// happens: `POST /super-admin/users` still refuses without an event.
// ─────────────────────────────────────────────────────────────────────────────
func (h *Handler) listTenantOptionsAnywhere(c echo.Context) error {
	return h.respondOrgOptions(c, "tenants")
}

// listBoothOptionsAnywhere is the booth half. See above for the optional event.
func (h *Handler) listBoothOptionsAnywhere(c echo.Context) error {
	return h.respondOrgOptions(c, "booths")
}

func (h *Handler) respondOrgOptions(c echo.Context, kind string) error {
	page := httpx.BindPage(c)
	options, err := h.svc.ListOrgOptions(c.Request().Context(), kind,
		optionalUUIDParam(c, "event_id"), httpx.BindSearch(c), page.Offset(), page.Limit())
	if err != nil {
		return err
	}

	out := make([]OrgOptionResponse, 0, len(options))
	for _, o := range options {
		out = append(out, OrgOptionResponse{ID: o.ID, Name: o.Name, Code: o.Code, EventName: o.EventName})
	}
	// A picker reads a LIST, not a page: it has a limit and a search, and no
	// reader of a dropdown asks for its second page.
	return httpx.Respond(c, http.StatusOK, out)
}

func (h *Handler) respondTenantPage(c echo.Context, eventID uuid.UUID) error {
	page := httpx.BindPage(c)
	tenants, matched, err := h.svc.ListTenants(c.Request().Context(), eventID, ListQuery{
		Query:    httpx.BindSearch(c),
		IsActive: bindStatus(c.QueryParam("status")),
		Limit:    page.Limit(),
		Offset:   page.Offset(),
	})
	if err != nil {
		return err
	}

	out := make([]TenantResponse, 0, len(tenants))
	for _, t := range tenants {
		out = append(out, TenantResponse{
			ID: t.ID, Name: t.Name, Code: t.Code, IsActive: t.IsActive,
			StaffCount: t.StaffCount, Points: t.Points,
		})
	}
	// Clamped AFTER the read, against what the FILTER matched: a stale bookmark
	// on page 9 of a search with two results should report the page it was
	// served, not the one it asked for (spec 021 FR-013).
	return httpx.Respond(c, http.StatusOK, httpx.NewPage(out, page.ClampTo(matched), matched))
}

// TenantRequest is a create or a partial update. Every field is optional on
// update; name and code are required on create, which the service enforces.
type TenantRequest struct {
	Name     *string `json:"name"`
	Code     *string `json:"code"`
	IsActive *bool   `json:"is_active"`
}

func (h *Handler) createTenant(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	var req TenantRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	tenant, err := h.svc.CreateTenant(c.Request().Context(), eventID, actor.UserID,
		TenantWrite{Name: req.Name, Code: req.Code, IsActive: req.IsActive})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, TenantResponse{
		ID: tenant.ID, Name: tenant.Name, Code: tenant.Code, IsActive: tenant.IsActive,
	})
}

func (h *Handler) updateTenant(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		// A malformed id is refused the same way a foreign one is. Answering
		// "that is not a UUID" and "that is not yours" differently tells a
		// caller which ids are real.
		return notInYourEvent("tenant")
	}

	var req TenantRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	tenant, err := h.svc.UpdateTenant(c.Request().Context(), eventID, id, actor.UserID,
		TenantWrite{Name: req.Name, Code: req.Code, IsActive: req.IsActive})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, TenantResponse{
		ID: tenant.ID, Name: tenant.Name, Code: tenant.Code, IsActive: tenant.IsActive,
	})
}

func (h *Handler) listBooths(c echo.Context) error {
	_, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	return h.respondBoothPage(c, eventID)
}

func (h *Handler) respondBoothPage(c echo.Context, eventID uuid.UUID) error {
	page := httpx.BindPage(c)
	booths, matched, err := h.svc.ListBooths(c.Request().Context(), eventID, ListQuery{
		Query: httpx.BindSearch(c), IsActive: bindStatus(c.QueryParam("status")),
		Limit: page.Limit(), Offset: page.Offset(),
	})
	if err != nil {
		return err
	}

	out := make([]BoothResponse, 0, len(booths))
	for _, b := range booths {
		out = append(out, BoothResponse{
			ID: b.ID, Name: b.Name, Code: b.Code, IsActive: b.IsActive,
			StaffCount: b.StaffCount,
			Award:      b.Award, AwardOverride: b.AwardOverride, AwardLimit: b.AwardLimit,
			AwardLimitMode: b.AwardLimitMode, AwardPeriod: b.AwardPeriod,
		})
	}
	return httpx.Respond(c, http.StatusOK, httpx.NewPage(out, page.ClampTo(matched), matched))
}

// BoothRequest is a create or a partial update.
//
// The two award fields use POINTER-TO-POINTER semantics through explicit
// presence flags, because their NULLs are meaningful: `award_override` null
// means inherit the event default, `award_limit` null means unlimited. A plain
// optional cannot distinguish "not supplied" from "set to null", and without
// that distinction a booth could never be returned to either state.
//
// Presence is read from the raw body rather than from the decoded struct, since
// Go's decoder leaves both cases as a nil pointer.
type BoothRequest struct {
	Name           *string          `json:"name"`
	Code           *string          `json:"code"`
	IsActive       *bool            `json:"is_active"`
	AwardOverride  *decimal.Decimal `json:"award_override"`
	AwardLimitMode *string          `json:"award_limit_mode"`
	AwardLimit     *int32           `json:"award_limit"`
	AwardPeriod    *string          `json:"award_period"`
}

func (h *Handler) createBooth(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	req, present, err := bindBooth(c)
	if err != nil {
		return err
	}

	// No default is copied: a new booth INHERITS until it overrides (FR-070).
	booth, err := h.svc.CreateBooth(c.Request().Context(), eventID, actor.UserID, BoothWrite{
		Name: req.Name, Code: req.Code, IsActive: req.IsActive,
		SetAward: present["award_override"], Award: req.AwardOverride,
		LimitMode: req.AwardLimitMode,
		SetLimit:  present["award_limit"], Limit: req.AwardLimit,
		SetPeriod: present["award_period"], Period: req.AwardPeriod,
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, boothResponse(booth))
}

func (h *Handler) updateBooth(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("booth")
	}
	req, present, err := bindBooth(c)
	if err != nil {
		return err
	}

	booth, err := h.svc.UpdateBooth(c.Request().Context(), eventID, id, actor.UserID, BoothWrite{
		Name: req.Name, Code: req.Code, IsActive: req.IsActive,
		SetAward: present["award_override"], Award: req.AwardOverride,
		LimitMode: req.AwardLimitMode,
		SetLimit:  present["award_limit"], Limit: req.AwardLimit,
		SetPeriod: present["award_period"], Period: req.AwardPeriod,
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, boothResponse(booth))
}

// bindBooth decodes the body AND reports which award keys were actually present.
//
// Both are needed and neither substitutes for the other: the struct carries the
// values, the presence map carries the difference between "not supplied" and
// "explicitly null" that the values cannot express.
func bindBooth(c echo.Context) (BoothRequest, map[string]bool, error) {
	var raw map[string]json.RawMessage
	if err := json.NewDecoder(c.Request().Body).Decode(&raw); err != nil {
		return BoothRequest{}, nil, apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	var req BoothRequest
	body, _ := json.Marshal(raw)
	if err := json.Unmarshal(body, &req); err != nil {
		// One value is almost always the cause — "Use Special Points" switched on
		// with the box left empty sends `award_override: ""` — so name it, and
		// the dialog puts the refusal under that box (spec 026 FR-019b).
		if refusal := httpx.FieldDecodeRefusal(body, &req, err); refusal != nil {
			return BoothRequest{}, nil, refusal
		}
		return BoothRequest{}, nil, apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	present := map[string]bool{}
	for _, key := range []string{"award_override", "award_limit", "award_period"} {
		_, present[key] = raw[key]
	}
	return req, present, nil
}

func boothResponse(b Booth) BoothResponse {
	return BoothResponse{
		ID: b.ID, Name: b.Name, Code: b.Code, IsActive: b.IsActive,
		Award: b.Award, AwardOverride: b.AwardOverride, AwardLimit: b.AwardLimit,
		AwardLimitMode: b.AwardLimitMode, AwardPeriod: b.AwardPeriod,
	}
}

func (h *Handler) getTenant(c echo.Context) error {
	_, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("tenant")
	}

	tenant, err := h.svc.Tenant(c.Request().Context(), eventID, id)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, TenantResponse{
		ID: tenant.ID, Name: tenant.Name, Code: tenant.Code, IsActive: tenant.IsActive,
	})
}

func (h *Handler) getBooth(c echo.Context) error {
	_, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("booth")
	}

	booth, err := h.svc.Booth(c.Request().Context(), eventID, id)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, boothResponse(booth))
}
