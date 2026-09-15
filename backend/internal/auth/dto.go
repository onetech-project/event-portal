// Package auth owns staff identity: users, roles, permissions and sessions.
//
// It is a domain like any other and imports none of the rest. What makes it
// unusual is the direction of traffic: every other domain's routes pass through
// this one's middleware first, so its resolve path runs on every authenticated
// request in the system. That is why ResolveActor is a single query and why
// nothing on it may be cached.
package auth

import (
	"errors"
	"time"

	"github.com/google/uuid"
)

// Scope kinds. These are machine values — they appear in a credential's scope
// claim and in a database CHECK — unlike role names, which are display strings
// nothing branches on.
const (
	ScopeTenant = "TENANT"
	ScopeBooth  = "BOOTH"
	ScopeEvent  = "EVENT"
	ScopeGlobal = "GLOBAL"
)

var (
	// ErrNoSession reports that a session id resolved to nothing: revoked,
	// expired, or never issued. The three are deliberately indistinguishable
	// to a caller — a bearer that learns WHY it failed learns something.
	ErrNoSession = errors.New("auth: no live session")

	// ErrNotFound reports that no user holds the submitted identifier.
	ErrNotFound = errors.New("auth: user not found")
)

// User is a staff account as sign-in needs it.
//
// Username and Email are mutually exclusive by database constraint: a username
// for Tenant, Game Master, Admin and Gate Keeper; an email address for Super
// Admin alone. A sign-in surface presented the other kind must refuse it
// without disclosing whether the identifier exists.
type User struct {
	ID uuid.UUID
	// Username is the ONLY sign-in identifier and every role has one (spec 027
	// FR-007, 2026-09-08). Not a pointer: `users.username` is NOT NULL since
	// migration 000033.
	Username string
	// Email is optional, non-unique CONTACT information and authenticates
	// nobody (A-19).
	Email        *string
	DisplayName  string
	PasswordHash string
	IsActive     bool
}

// Actor is who the request is, and what it may do — the whole authorization
// decision in one value.
//
// It is resolved from the session on EVERY request and never cached. A
// revocation must take effect on the next request, and a cached Actor is
// precisely a revocation that did not (research.md decision 4).
type Actor struct {
	UserID      uuid.UUID
	DisplayName string
	RoleID      int16
	RoleName    string
	ScopeKind   string

	// The organisation this actor acts within. EventID is unset only for a
	// Super Admin, who is bound to no event; TenantID and BoothID are set
	// according to ScopeKind and never both.
	EventID  *uuid.UUID
	TenantID *uuid.UUID
	BoothID  *uuid.UUID

	// OrganisationName is the tenant's or booth's own name — what an operator's
	// workspace header shows, because they act AS that organisation rather than
	// as themselves. Nil for the roles scoped to none: Admin, Gate Keeper and
	// Super Admin.
	OrganisationName *string

	// UserIsActive and OrgIsActive are carried separately because they are
	// refused for different reasons and a caller may want to say which.
	// OrgIsActive is true for an actor with no organisation to deactivate.
	UserIsActive bool
	OrgIsActive  bool

	// BrandPrimaryColor is the acting event's colour, unset for a Super Admin
	// and for an event that has none. Carried on the actor so a workspace can
	// brand itself without a second round trip.
	BrandPrimaryColor *string

	SessionExpiresAt time.Time

	// granted holds "METHOD /route/pattern" for every leaf permission this
	// actor's role has. Unexported and compared only through Can, so no caller
	// can grow the habit of matching on its contents by hand.
	granted map[string]struct{}
}

// Can reports whether this actor holds the permission for a request.
//
// `path` MUST be Echo's c.Path() — the registered route PATTERN, parameters
// intact — and never a request URL. A permission row stores the pattern, so
// matching "/api/v1/tenant/scan/TIX-0001" would miss the row for
// "/api/v1/tenant/scan/:ticket_code" and refuse a request that should pass.
//
// Fails CLOSED: an actor whose grants failed to load holds nothing.
func (a Actor) Can(method, path string) bool {
	if a.granted == nil {
		return false
	}
	_, ok := a.granted[method+" "+path]
	return ok
}

// Grants returns the routes this actor holds, for tests and for the admin's
// own view of a role. Copied, so the Actor stays the only writer.
func (a Actor) Grants() []string {
	out := make([]string, 0, len(a.granted))
	for g := range a.granted {
		out = append(out, g)
	}
	return out
}

// Session is a signed-in staff user, and the authority on whether they still
// are. PostgreSQL holds it; Redis may cache it, but a cache miss falls through
// and succeeds, and flushing the cache signs nobody out.
type Session struct {
	ID        uuid.UUID
	UserID    uuid.UUID
	ExpiresAt time.Time
	CreatedAt time.Time
}

// SignInRequest is the body of POST /api/v1/auth/login.
//
// Exactly one of Username and Email, mirroring the database CHECK on `users`.
type SignInRequest struct {
	Username string `json:"username"`
	// Email is NOT an identifier and never was accepted after spec 027's
	// 2026-09-08 change (FR-007, FR-016). The field is retained so a client
	// still sending one is REFUSED explicitly (FR-018) rather than silently
	// treated as having sent no identifier at all.
	Email    string `json:"email"`
	Password string `json:"password"`
}

// ActingContext is who the caller now is, returned at sign-in so the console
// can render without a second round trip — and so the client never has to
// decode the token to find out, which it must not learn to do.
type ActingContext struct {
	UserID      uuid.UUID `json:"user_id"`
	DisplayName string    `json:"display_name"`
	// OrganisationName is the tenant or booth this account acts as. Null for
	// an Admin, a Gate Keeper and a Super Admin, who act as no organisation.
	OrganisationName *string    `json:"organisation_name"`
	Role             string     `json:"role"`
	ScopeKind        string     `json:"scope_kind"`
	EventID          *uuid.UUID `json:"event_id"`
	TenantID         *uuid.UUID `json:"tenant_id"`
	BoothID          *uuid.UUID `json:"booth_id"`
	// Null for a Super Admin, and for an event with no colour set. The frontend
	// treats both the same way, which is the point.
	BrandPrimaryColor *string `json:"brand_primary_color"`
}

// SignInResponse carries the credential, when it expires, and the acting
// context.
//
// ExpiresAt is stated rather than left to be decoded from the token: a client
// that learns to open the token learns to trust its contents, and the whole
// point of this design is that the token asserts nothing.
type SignInResponse struct {
	Token     string        `json:"token"`
	ExpiresAt time.Time     `json:"expires_at"`
	Actor     ActingContext `json:"actor"`
}

// ChangePasswordRequest is the body of POST /api/v1/auth/password.
type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

// Profile is what GET /api/v1/auth/me answers: the caller's own account, as the
// profile page renders it (spec 027 FR-224).
//
// ─────────────────────────────────────────────────────────────────────────────
// BOTH NULLABLE FIELDS STAY NULLABLE ALL THE WAY TO THE WIRE.
//
// The API reports absence; the console decides how absence reads. Substituting
// a placeholder here would destroy the meaning of the second one: "never
// changed" is a FACT — the account still holds the password its creator
// generated and handed over (FR-043) — and a filled-in `created_at` would erase
// it while looking tidier.
// ─────────────────────────────────────────────────────────────────────────────
type Profile struct {
	// The ONLY sign-in identifier, held by every role (FR-007). The design this
	// page comes from draws an EMAIL in this position, because it predates
	// 2026-09-08 when the Super Admin's address was still a credential.
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	// Contact only, never a credential, and optional (A-19). Renders "Not set".
	Email *string `json:"email"`
	// The scope's NAME — the event an Admin acts on. Null for a Super Admin, who
	// acts on no single event; the page renders no sub-line rather than a blank.
	// RoleID travels alongside the name because the console's RoleBadge keys
	// colour and glyph on the ID and never on `roles.name` — renaming a role is
	// a display change and must not alter behaviour (FR-202, FR-205).
	RoleID    int16   `json:"role_id"`
	Role      string  `json:"role"`
	ScopeKind string  `json:"scope_kind"`
	EventName *string `json:"event_name"`
	// Null means NEVER CHANGED SINCE ISSUE, not unknown (FR-226).
	//
	// NOTHING MAY AUTHORIZE AGAINST THIS. It is rendered, never compared to a
	// session's age — Principle XIII admits exactly one revocation mechanism and
	// forbids a "version column" as a second one.
	PasswordChangedAt *time.Time `json:"password_changed_at"`
}
