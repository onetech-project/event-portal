package auth

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// RegisterUserRoutes mounts staff creation, reset and deactivation on the event
// Admin's surface (FR-045 to FR-053).
//
// Mount on a NAMED group — `cmd/api/permissions_test.go` derives which routes
// are permissioned from those variable names.
func (h *Handler) RegisterUserRoutes(g *echo.Group) {
	g.GET("/admin/users", h.listStaff)
	// BEFORE the `:id` routes it shares a prefix with. Echo matches static
	// segments ahead of parameters, so the order is not load-bearing here — but
	// reading it after `/:id` invites the next reader to add one that is.
	g.GET("/admin/users/username-available", h.usernameAvailable)
	g.POST("/admin/users", h.createUser)
	g.PATCH("/admin/users/:id", h.updateUser)
	g.DELETE("/admin/users/:id", h.deleteUser)
	g.POST("/admin/tenants/:id/users", h.createTenantUser)
	g.POST("/admin/booths/:id/users", h.createBoothUser)
	g.POST("/admin/gate-keepers", h.createGateKeeper)
	g.POST("/admin/users/:id/reset-password", h.resetPassword)
	g.PATCH("/admin/users/:id/deactivate", h.deactivateUser)
	// WHO could have scanned a ticket at this event (FR-268). Under /attendees
	// because that is the surface it serves; the DATA is staff, which is why it
	// is answered here rather than by the order domain — that one may not read
	// `users` (Principle II).
	g.GET("/admin/attendees/scanners", h.scannerOptions)
}

// RegisterSuperAdminUserRoutes mounts the one action reserved to a Super Admin
// (FR-042), plus their unscoped deactivation (FR-043).
func (h *Handler) RegisterSuperAdminUserRoutes(g *echo.Group) {
	g.POST("/admins", h.createAdmin)
	g.PATCH("/users/:id/deactivate", h.deactivateAnywhere)
	g.GET("/users", h.listStaffAnywhere)
	g.GET("/users/username-available", h.usernameAvailable)
	// The Super Admin's copy of the Scanner filter's options (FR-268). Requires
	// an explicit `event_id`: see scannerOptionsAnywhere.
	g.GET("/attendees/scanners", h.scannerOptionsAnywhere)
	// The organisations a Super Admin places an account on, for ONE named event
	// (FR-199). The first two routes to make true the contract's standing
	// sentence about this prefix: every /admin route, on every event, with an
	// explicit event_id where the Admin's version takes it from the credential.
	g.GET("/tenants", h.listTenantOptionsAnywhere)
	g.GET("/booths", h.listBoothOptionsAnywhere)
	g.POST("/users", h.createUserAnywhere)
	g.PATCH("/users/:id", h.updateUserAnywhere)
	g.DELETE("/users/:id", h.deleteUserAnywhere)
}

// CreateUserRequest is a new staff account.
//
// It carries NO password: the system issues one and discloses it once (FR-045).
// A creator-chosen password would be a credential the creator knows AND chose,
// and there is deliberately no field here to supply one.
type CreateUserRequest struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	// Email is optional CONTACT information and never a credential (A-19). It
	// was `contact_email` until migration 000033 merged the two address columns
	// into one — two existed only because one of them was a credential.
	Email string `json:"email"`
	// Phone is optional contact detail (FR-181), never a credential.
	Phone string `json:"phone"`
	// Password is the one the console GENERATED and showed before committing
	// (FR-045 as revised 2026-09-08). Optional: empty means "issue one".
	//
	// It is never creator-TYPED — the field that produced it is readonly and
	// offers only reroll and copy — which is what keeps FR-045's rule that a
	// credential is not something its creator chose. The service still refuses
	// one shorter than it would have issued, so this is not a way around the
	// length rule.
	Password string `json:"password"`

	// RoleID is the role the wizard picked (FR-190).
	//
	// It lives HERE rather than being read separately, because
	// `echo.Context.Bind` CONSUMES the request body: a helper that bound a second
	// time to fetch the role got an empty struct and refused every create with
	// "Choose a role for this account" — on a request that named one. Bind once,
	// read everything.
	RoleID *int16 `json:"role_id"`
}

// CreateUserResponse discloses the credential EXACTLY ONCE.
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS IS THE ONLY TIME THE PASSWORD EXISTS OUTSIDE A HASH (FR-045).
//
// It is not stored in plaintext, not logged, and not retrievable afterwards —
// only replaceable. A creator who loses it issues a reset, which produces a
// DIFFERENT password and ends every session the old one protected.
// ─────────────────────────────────────────────────────────────────────────────
type CreateUserResponse struct {
	ID          uuid.UUID `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	RoleName    string    `json:"role_name"`

	// InitialPassword: show it, hand it over, and do not expect it again.
	InitialPassword string `json:"initial_password"`
}

// UsernameAvailableResponse answers whether a username may still be claimed.
type UsernameAvailableResponse struct {
	Username  string `json:"username"`
	Available bool   `json:"available"`
}

// usernameAvailable reports whether a username is still free (spec 027 FR-204).
//
// ─────────────────────────────────────────────────────────────────────────────
// A COURTESY, AND NEVER THE ENFORCEMENT.
//
// `POST /admin/users` still refuses a taken name with a 409 and the UNIQUE index
// still refuses two concurrent creations. This exists so the console can say so
// while the admin is still on the field rather than after they have filled four
// more — nothing is gated on the answer, because a check one round trip old can
// be wrong by the time it matters (Principle X).
//
// It answers about RESERVED names, not live rows: `CountLiveUsername` counts
// soft-deleted accounts too, because a deleted account keeps its username
// (FR-192) and the unique index behind it is full rather than partial. A
// friendlier answer here than the index gives would promise a name the INSERT
// then refuses.
//
// The SAME handler serves both surfaces. Uniqueness is global (FR-009) — a
// username carries no event — so there is nothing for a Super Admin's version to
// do differently, and two handlers would only create somewhere for them to
// disagree.
func (h *Handler) usernameAvailable(c echo.Context) error {
	username := strings.TrimSpace(c.QueryParam("username"))
	if username == "" {
		return apperr.BadRequest(apperr.CodeValidation, "A username is required.").
			WithData(map[string]string{"username": "A username is required."})
	}

	taken, err := h.svc.UsernameTaken(c.Request().Context(), username)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, UsernameAvailableResponse{
		Username: username, Available: !taken,
	})
}

func (h *Handler) createTenantUser(c echo.Context) error {
	return h.createOrganisationUser(c, ScopeTenant, RoleTenant, "Tenant")
}

func (h *Handler) createBoothUser(c echo.Context) error {
	return h.createOrganisationUser(c, ScopeBooth, RoleGameMaster, "Game Master")
}

// createOrganisationUser creates a Tenant or Game Master user under one
// organisation of the caller's event.
//
// The organisation is resolved through the event-scoped read, so naming another
// event's tenant or booth is refused before an account exists — and refused
// identically to naming one that does not exist (FR-030).
func (h *Handler) createOrganisationUser(c echo.Context, scope string, roleID int16, roleName string) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	orgID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("organisation")
	}

	var req CreateUserRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	user := NewStaffUser{
		Username:    req.Username,
		Email:       req.Email,
		Phone:       req.Phone,
		DisplayName: req.DisplayName,
		RoleID:      roleID,
		ScopeKind:   scope,
		EventID:     &eventID,
	}

	// The organisation must belong to the caller's event, checked by reading it
	// through the event-scoped statement rather than by trusting the id.
	switch scope {
	case ScopeTenant:
		if _, err := h.svc.Tenant(c.Request().Context(), eventID, orgID); err != nil {
			return err
		}
		user.TenantID = &orgID
	case ScopeBooth:
		if _, err := h.svc.Booth(c.Request().Context(), eventID, orgID); err != nil {
			return err
		}
		user.BoothID = &orgID
	}

	created, err := h.svc.CreateStaffUser(c.Request().Context(), actor.UserID, user)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, createdResponse(created, roleName))
}

// createGateKeeper creates a Gate Keeper on the caller's event (FR-049).
//
// Without a creation route the role would be unreachable — seeded, permissioned,
// and impossible to fill.
func (h *Handler) createGateKeeper(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}

	var req CreateUserRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	created, err := h.svc.CreateStaffUser(c.Request().Context(), actor.UserID, NewStaffUser{
		Username:    req.Username,
		Email:       req.Email,
		Phone:       req.Phone,
		DisplayName: req.DisplayName,
		RoleID:      RoleGateKeeper,
		ScopeKind:   ScopeEvent,
		EventID:     &eventID,
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, createdResponse(created, "Gate Keeper"))
}

// CreateAdminRequest names the event the Admin will administer.
type CreateAdminRequest struct {
	CreateUserRequest
	EventID uuid.UUID `json:"event_id"`
}

// createAdmin is the ONE user-management action reserved to a Super Admin
// (FR-042).
//
// It is mounted on the Super Admin group and nowhere else, so the reservation is
// the permission tree's rather than a role check written here — which is what
// keeps it from drifting out of step with what the middleware actually enforces.
// An Admin creating another Admin would be an event-scoped role granting itself
// peers (FR-044).
func (h *Handler) createAdmin(c echo.Context) error {
	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	var req CreateAdminRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}
	if req.EventID == uuid.Nil {
		// A Super Admin is bound to no event, so the event must be NAMED here
		// (FR-043). There is nothing to fall back to, and defaulting to some
		// event would be creating an administrator for a body nobody chose.
		return apperr.BadRequest(apperr.CodeValidation, "Name the event this admin will administer.").
			WithData(map[string]string{"event_id": "Name the event this admin will administer."})
	}

	created, err := h.svc.CreateStaffUser(c.Request().Context(), actor.UserID, NewStaffUser{
		Username:    req.Username,
		Email:       req.Email,
		Phone:       req.Phone,
		DisplayName: req.DisplayName,
		RoleID:      RoleAdmin,
		ScopeKind:   ScopeEvent,
		EventID:     &req.EventID,
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, createdResponse(created, "Admin"))
}

// ResetPasswordResponse discloses the new credential once, like creation does.
type ResetPasswordResponse struct {
	Password string `json:"password"`
}

// resetPassword issues a new password for a user of the caller's event (FR-051).
func (h *Handler) resetPassword(c echo.Context) error {
	_, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	target, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("user")
	}

	// Resolved through the event-scoped read FIRST. An Admin resetting another
	// event's user is refused before a password is issued, not after.
	subject, err := h.svc.RequireStaffInEvent(c.Request().Context(), eventID, target)
	if err != nil {
		return err
	}
	// An Admin may not reset another Admin's credential (FR-044). Both are
	// event-scoped, so the event check above does not separate them.
	if subject.RoleName == "Admin" {
		return forbidden("An administrator's password is reset by a Super Admin.")
	}

	password, err := h.svc.ResetPassword(c.Request().Context(), target)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, ResetPasswordResponse{Password: password})
}

// deactivateUser retires a user of the caller's event (FR-053).
func (h *Handler) deactivateUser(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	target, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("user")
	}

	subject, err := h.svc.RequireStaffInEvent(c.Request().Context(), eventID, target)
	if err != nil {
		return err
	}
	if subject.RoleName == "Admin" {
		return forbidden("An administrator is deactivated by a Super Admin.")
	}
	// Refused rather than silently ignored: an admin who deactivates themselves
	// and is then locked out has no way back without another admin.
	if target == actor.UserID {
		return forbidden("You cannot deactivate your own account.")
	}

	if err := h.svc.SetUserActive(c.Request().Context(), actor.UserID, target, false); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]any{"is_active": false})
}

// deactivateAnywhere is the Super Admin's unscoped deactivation (FR-043).
func (h *Handler) deactivateAnywhere(c echo.Context) error {
	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	target, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.NotFound(apperr.CodeNotFound, "That user was not found.")
	}
	if target == actor.UserID {
		return forbidden("You cannot deactivate your own account.")
	}
	if _, err := h.svc.RequireStaffAnywhere(c.Request().Context(), target); err != nil {
		return err
	}

	if err := h.svc.SetUserActive(c.Request().Context(), actor.UserID, target, false); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]any{"is_active": false})
}

// StaffResponse is one account on a roster. It carries no credential of any
// kind — there is none to carry after creation.
type StaffResponse struct {
	ID       uuid.UUID `json:"id"`
	Username string    `json:"username"`
	// ContactEmail and Phone are CONTACT DETAIL, never credentials (A-19,
	// FR-181). Empty means nobody recorded one, which a roster shows as absent
	// rather than as a blank cell.
	Email       string `json:"email"`
	Phone       string `json:"phone"`
	DisplayName string `json:"display_name"`
	// RoleID is the seeded role id (SCHEMA.md §16). The roster colours and icons
	// each row by role (FR-205) and resolves it by ID, never by name: renaming a
	// role is a display change and must not alter behaviour (migration 000019).
	RoleID   int16      `json:"role_id"`
	RoleName string     `json:"role_name"`
	IsActive bool       `json:"is_active"`
	TenantID *uuid.UUID `json:"tenant_id"`
	BoothID  *uuid.UUID `json:"booth_id"`
	// Assignment is the Tenant or Booth NAME (FR-191). Empty for an Admin or a
	// Super Admin, which the roster renders as absent — neither role is bound to
	// one (FR-005), so it is a fact about the role rather than a missing value.
	Assignment string `json:"assignment"`
	// LastLoginAt is `users.last_login_at` and NOT derived from `sessions`
	// (FR-191). null until the account first signs in.
	LastLoginAt *time.Time `json:"last_login_at"`
	// Event names the event this role is held on, for the Super Admin's
	// cross-event list (FR-191). null on a Super Admin's own row.
	EventID   *uuid.UUID `json:"event_id"`
	EventName string     `json:"event_name"`

	// What the CALLER may do to this row (FR-189, FR-197).
	//
	// Computed by the server, from the same actor that enforces the refusal —
	// so the screen and the enforcement cannot drift. The browser has no
	// business re-deriving "an Admin may edit their own row but not another's":
	// it does not know who is signed in, and a second copy of the rule is how
	// the two end up disagreeing.
	//
	// These are a COURTESY, not the guard. The API refuses the write regardless
	// of what the screen drew (Principle X), and FR-189 says so in its own text.
	CanEdit   bool `json:"can_edit"`
	CanDelete bool `json:"can_delete"`
}

// RoleCountResponse is one card above the roster (FR-191).
type RoleCountResponse struct {
	RoleID   int16  `json:"role_id"`
	RoleName string `json:"role_name"`
	Active   int64  `json:"active_accounts"`
}

// staffPage is the roster plus its cards.
//
// `role_counts` rides along with the page rather than sitting behind a second
// endpoint: the cards are read with the table every time, and a separate call
// would double the round trips for a figure that must agree with the rows
// beside it.
type staffPage struct {
	httpx.Page[StaffResponse]
	RoleCounts []RoleCountResponse `json:"role_counts"`
}

func (h *Handler) listStaff(c echo.Context) error {
	_, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	return h.respondStaffPage(c, &eventID)
}

// listStaffAnywhere is the Super Admin's roster: every event at once (FR-043).
//
// It differs from listStaff by ONE thing — the event scope is nil rather than
// the caller's own — which is exactly what FR-191 says the difference between
// the two surfaces is. An `event_id` query parameter narrows it back down.
func (h *Handler) listStaffAnywhere(c echo.Context) error {
	return h.respondStaffPage(c, optionalUUIDParam(c, "event_id"))
}

// respondStaffPage is the roster both surfaces render, under two scopes.
//
// One function rather than two: FR-191 requires one shared surface, and two
// copies would drift on the parts that must not — the search set, the status
// semantics and the card scoping.
func (h *Handler) respondStaffPage(c echo.Context, eventID *uuid.UUID) error {
	ctx := c.Request().Context()

	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	// A Super Admin's authority is a strict superset (FR-043): they may edit and
	// delete Admins and other Super Admins, where an event Admin may touch no
	// Admin but their own row.
	superAdmin := actor.RoleID == RoleSuperAdmin

	tenantID := optionalUUIDParam(c, "tenant_id")
	boothID := optionalUUIDParam(c, "booth_id")
	roleID := optionalRoleParam(c)

	page := httpx.BindPage(c)
	staff, matched, err := h.svc.ListStaff(ctx, eventID, tenantID, boothID, roleID, ListQuery{
		Query:    httpx.BindSearch(c),
		IsActive: bindStatus(c.QueryParam("status")),
		Limit:    page.Limit(), Offset: page.Offset(),
	})
	if err != nil {
		return err
	}

	counts, err := h.svc.CountStaffByRole(ctx, eventID)
	if err != nil {
		return err
	}

	out := make([]StaffResponse, 0, len(staff))
	for _, member := range staff {
		out = append(out, StaffResponse{
			ID: member.ID, Username: member.Username,
			Email: member.Email, Phone: member.Phone,
			DisplayName: member.DisplayName,
			RoleID:      member.RoleID,
			RoleName:    member.RoleName, IsActive: member.IsActive,
			TenantID: member.TenantID, BoothID: member.BoothID,
			Assignment:  member.Assignment,
			LastLoginAt: member.LastLoginAt,
			EventID:     member.EventID, EventName: member.EventName,
			CanEdit:   canEdit(superAdmin, actor.UserID, member),
			CanDelete: canDelete(superAdmin, actor.UserID, member),
		})
	}

	cards := make([]RoleCountResponse, 0, len(counts))
	for _, rc := range counts {
		cards = append(cards, RoleCountResponse{RoleID: rc.RoleID, RoleName: rc.RoleName, Active: rc.Active})
	}

	return httpx.Respond(c, http.StatusOK, staffPage{
		Page:       httpx.NewPage(out, page.ClampTo(matched), matched),
		RoleCounts: cards,
	})
}

// canEdit answers FR-189's bar and its ONE exception.
//
// An event Admin may edit their OWN account — otherwise correcting their own
// phone number would need a Super Admin — but no other Admin's. A Super Admin
// may edit anyone, Admins and other Super Admins included (FR-197).
func canEdit(superAdmin bool, self uuid.UUID, member StaffMember) bool {
	if superAdmin {
		return true
	}
	return member.RoleName != "Admin" || member.ID == self
}

// canDelete is canEdit MINUS the self exception, which covers editing only.
//
// An Admin who is the only Admin on their event would otherwise be one click
// from locking the event's administration out of itself, from the same row they
// use to fix a typo. A Super Admin cannot delete themselves either: no console
// surface creates one (FR-190), so it is not recoverable from inside the
// product (FR-197).
func canDelete(superAdmin bool, self uuid.UUID, member StaffMember) bool {
	if member.ID == self {
		return false
	}
	return canEdit(superAdmin, self, member)
}

// optionalRoleParam reads the role filter. Like every other filter on these
// lists, an unrecognised value is treated as ABSENT rather than refused: a
// filter is a view, and answering a stale bookmark with an error turns it into
// a broken page.
func optionalRoleParam(c echo.Context) *int16 {
	raw := c.QueryParam("role_id")
	if raw == "" {
		return nil
	}
	n, err := strconv.ParseInt(raw, 10, 16)
	if err != nil {
		return nil
	}
	id := int16(n)
	return &id
}

// optionalUUIDParam reads a filter. An unparseable value is treated as ABSENT
// rather than refused: a filter is a narrowing, and the event scope — which is
// not optional — still applies.
func optionalUUIDParam(c echo.Context, name string) *uuid.UUID {
	raw := c.QueryParam(name)
	if raw == "" {
		return nil
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return nil
	}
	return &id
}

func createdResponse(created CreatedStaffUser, roleName string) CreateUserResponse {
	return CreateUserResponse{
		ID:              created.ID,
		Username:        created.Username,
		DisplayName:     created.DisplayName,
		RoleName:        roleName,
		InitialPassword: created.InitialPassword,
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// The user-management surface (spec 027 FR-189 to FR-197).
//
// TWO REFUSALS HERE CANNOT BE EXPRESSED AS PERMISSIONS, and that is why they are
// written in handlers rather than seeded.
//
// A permission is a route (FR-014). These depend on the SUBJECT's role and on
// whether the subject is the caller, which a route cannot say:
//
//   * an event Admin may edit their own account but neither edit, deactivate nor
//     delete any other Admin (FR-189);
//   * a Super Admin may do both to Admins and to other Super Admins, but may not
//     delete THEMSELVES (FR-197) — no console surface creates a Super Admin
//     (FR-190), so that is not recoverable from inside the product.
//
// The screen draws those controls unavailable. This is what enforces them:
// hiding a button is not enforcement (Principle X), and FR-189 says so in its
// own text.
// ─────────────────────────────────────────────────────────────────────────────

// EditUserRequest is what the edit dialog sends (FR-195).
type EditUserRequest struct {
	Username string `json:"username"`
	Email    string `json:"email"`
	Phone    string `json:"phone"`

	// A password the dialog PROPOSED (FR-196). Absent leaves the credential
	// alone; present, it replaces the old one and ends every session it
	// protected, in the same transaction as the rest of the edit.
	Password string `json:"password"`

	// The MOVE (FR-193). Absent leaves the assignment alone.
	RoleID   *int16     `json:"role_id"`
	TenantID *uuid.UUID `json:"tenant_id"`
	BoothID  *uuid.UUID `json:"booth_id"`
}

// createUser is the ONE create the wizard calls (FR-190).
//
// It replaces choosing between three URLs from a dropdown value, which would put
// the routing in the browser and leave the two event-scoped roles with no scope
// segment to fill.
func (h *Handler) createUser(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	var req CreateUserRequest
	if err := c.Bind(&req); err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "That request could not be read.")
	}
	role, scope, err := roleAndScope(c, req.RoleID)
	if err != nil {
		return err
	}
	// FR-047: an event Admin can never create an Admin, and nobody creates a
	// Super Admin from any console surface (FR-190).
	if role == RoleAdmin || role == RoleSuperAdmin {
		return forbidden("An administrator is created by a Super Admin.")
	}
	return h.createScopedUser(c, actor.UserID, &eventID, req, role, scope)
}

// createUserAnywhere is the Super Admin's create: any event, and the only one
// that accepts the Admin role (FR-042).
func (h *Handler) createUserAnywhere(c echo.Context) error {
	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	var req CreateUserRequest
	if err := c.Bind(&req); err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "That request could not be read.")
	}
	role, scope, err := roleAndScope(c, req.RoleID)
	if err != nil {
		return err
	}
	// FR-190: no console surface creates a Super Admin, not even this one.
	if role == RoleSuperAdmin {
		return forbidden("A Super Admin account is not created from the console.")
	}
	eventID := optionalUUIDParam(c, "event_id")
	if eventID == nil && role != RoleSuperAdmin {
		return apperr.BadRequest(apperr.CodeValidation, "Name the event this account belongs to.")
	}
	return h.createScopedUser(c, actor.UserID, eventID, req, role, scope)
}

func (h *Handler) createScopedUser(c echo.Context, author uuid.UUID, eventID *uuid.UUID, req CreateUserRequest, role int16, scope string) error {
	created, err := h.svc.CreateStaffUser(c.Request().Context(), author, NewStaffUser{
		Username:    req.Username,
		Email:       req.Email,
		Phone:       req.Phone,
		Password:    req.Password,
		DisplayName: req.DisplayName,
		RoleID:      role,
		ScopeKind:   scope,
		EventID:     eventID,
		TenantID:    optionalUUIDParam(c, "tenant_id"),
		BoothID:     optionalUUIDParam(c, "booth_id"),
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, createdResponse(created, roleNameFor(role)))
}

// updateUser edits an account on the acting Admin's own event (FR-195).
func (h *Handler) updateUser(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	target, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("user")
	}
	subject, err := h.svc.RequireStaffInEvent(c.Request().Context(), eventID, target)
	if err != nil {
		return err
	}
	// FR-189: another Admin is off limits; your own account is not.
	if subject.RoleName == "Admin" && target != actor.UserID {
		return forbidden("An administrator is edited by a Super Admin.")
	}
	return h.applyEdit(c, actor.UserID, target, &eventID)
}

// updateUserAnywhere is the Super Admin's edit: any account on any event,
// including Admins and other Super Admins (FR-197).
func (h *Handler) updateUserAnywhere(c echo.Context) error {
	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	target, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.NotFound(apperr.CodeNotFound, "That user was not found.")
	}
	return h.applyEdit(c, actor.UserID, target, optionalUUIDParam(c, "event_id"))
}

func (h *Handler) applyEdit(c echo.Context, author, target uuid.UUID, eventID *uuid.UUID) error {
	var req EditUserRequest
	if err := c.Bind(&req); err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "That request could not be read.")
	}

	edit := StaffEdit{
		Username: req.Username,
		Email:    req.Email,
		Phone:    req.Phone,
		Password: req.Password,
		EventID:  eventID,
	}

	// A move names a role AND, for a tenant-or-booth role, where it now sits.
	// FR-195: the dialog cannot be submitted with a tenant-or-booth role and no
	// assignment, and the API refuses the same shape regardless of what the
	// screen drew.
	if req.RoleID != nil {
		scope, err := scopeForRole(*req.RoleID)
		if err != nil {
			return err
		}
		switch scope {
		case ScopeTenant:
			if req.TenantID == nil {
				return apperr.BadRequest(apperr.CodeValidation, "Name the tenant this account moves to.")
			}
		case ScopeBooth:
			if req.BoothID == nil {
				return apperr.BadRequest(apperr.CodeValidation, "Name the booth this account moves to.")
			}
		}
		edit.RoleID, edit.Scope = req.RoleID, scope
		edit.TenantID, edit.BoothID = req.TenantID, req.BoothID
	}

	if err := h.svc.UpdateStaff(c.Request().Context(), author, target, edit); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]any{"id": target})
}

// deleteUser soft-deletes an account on the acting Admin's own event (FR-192).
func (h *Handler) deleteUser(c echo.Context) error {
	actor, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	target, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return notInYourEvent("user")
	}
	subject, err := h.svc.RequireStaffInEvent(c.Request().Context(), eventID, target)
	if err != nil {
		return err
	}
	if subject.RoleName == "Admin" && target != actor.UserID {
		return forbidden("An administrator is deleted by a Super Admin.")
	}
	// FR-189, refined: the self exception covers EDITING only. An Admin who is
	// the only Admin on their event would otherwise be one click from locking the
	// event's administration out of itself.
	if target == actor.UserID {
		return forbidden("You cannot delete your own account.")
	}
	return h.finishDelete(c, actor.UserID, target)
}

// deleteUserAnywhere is the Super Admin's delete: Admins and other Super Admins
// included (FR-197). The one refusal is their own account.
func (h *Handler) deleteUserAnywhere(c echo.Context) error {
	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	target, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.NotFound(apperr.CodeNotFound, "That user was not found.")
	}
	if target == actor.UserID {
		return forbidden("You cannot delete your own account.")
	}
	return h.finishDelete(c, actor.UserID, target)
}

func (h *Handler) finishDelete(c echo.Context, author, target uuid.UUID) error {
	if err := h.svc.DeleteStaff(c.Request().Context(), author, target); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}

// scopeForRole answers what a role is held ON (FR-005).
//
// The pairing is a schema contract — `user_roles_scope_columns_match_kind`
// enforces it and `roles.scope_kind` carries it — so resolving it here from the
// role id keeps one rule in one place rather than asking every caller to send a
// scope that must agree with the role they already sent.
func scopeForRole(role int16) (string, error) {
	switch role {
	case RoleTenant:
		return ScopeTenant, nil
	case RoleGameMaster:
		return ScopeBooth, nil
	case RoleAdmin, RoleGateKeeper:
		return ScopeEvent, nil
	case RoleSuperAdmin:
		return ScopeGlobal, nil
	default:
		return "", apperr.BadRequest(apperr.CodeValidation, "That is not a role this system has.")
	}
}

// roleAndScope resolves the role the wizard picked and the scope it implies.
//
// The role comes from the ALREADY-BOUND body, never from a second `c.Bind` —
// Echo consumes the request body on the first one, so a helper that re-bound
// read an empty struct and refused every create with "Choose a role for this
// account" on a request that named one. A query parameter still overrides, for
// a caller that finds it easier to send.
func roleAndScope(c echo.Context, fromBody *int16) (int16, string, error) {
	if raw := c.QueryParam("role_id"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 16)
		if err != nil {
			return 0, "", apperr.BadRequest(apperr.CodeValidation, "Choose a role for this account.")
		}
		role := int16(n)
		scope, scopeErr := scopeForRole(role)
		return role, scope, scopeErr
	}
	if fromBody == nil {
		return 0, "", apperr.BadRequest(apperr.CodeValidation, "Choose a role for this account.")
	}
	scope, err := scopeForRole(*fromBody)
	return *fromBody, scope, err
}

// roleNameFor is the CANONICAL role name, which is what every surface renders
// (FR-191): the design's "Booth Op." denotes Game Master and is not a fifth name
// for it. FR-039 already makes surface naming normative.
func roleNameFor(role int16) string {
	switch role {
	case RoleTenant:
		return "Tenant"
	case RoleGameMaster:
		return "Game Master"
	case RoleAdmin:
		return "Admin"
	case RoleGateKeeper:
		return "Gate Keeper"
	case RoleSuperAdmin:
		return "Super Admin"
	default:
		return ""
	}
}

// scannerOptions answers the Attendance Overview's Scanner filter for the
// caller's OWN event (spec 027 FR-268).
//
// `actingEvent` is what scopes it, so an event Admin and a Gate Keeper both get
// their own event and neither can name another — there is no parameter to try.
func (h *Handler) scannerOptions(c echo.Context) error {
	_, eventID, err := actingEvent(c)
	if err != nil {
		return err
	}
	return h.respondScannerOptions(c, &eventID)
}

// scannerOptionsAnywhere is the Super Admin's copy.
//
// `event_id` NARROWS and is OPTIONAL, exactly like their other lists: absent
// means every event. An earlier draft required one and refused without it, on
// the grounds that the column names who admitted on ONE event — but a Super
// Admin arriving on an unfiltered list has chosen no event yet, and a filter
// that refuses to open until another filter is set reads as broken (decided
// 2026-09-14).
func (h *Handler) scannerOptionsAnywhere(c echo.Context) error {
	return h.respondScannerOptions(c, optionalUUIDParam(c, "event_id"))
}

func (h *Handler) respondScannerOptions(c echo.Context, eventID *uuid.UUID) error {
	page := httpx.BindPage(c)
	options, matched, err := h.svc.ListScannerOptions(c.Request().Context(), eventID, ListQuery{
		Query:  httpx.BindSearch(c),
		Limit:  page.Size,
		Offset: page.Offset(),
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, httpx.NewPage(options, page, matched))
}
