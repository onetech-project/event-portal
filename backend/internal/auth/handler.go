package auth

import (
	"net/http"
	"net/netip"

	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// Handler exposes staff authentication over HTTP.
type Handler struct {
	svc *Service
}

// NewHandler builds the auth HTTP handler.
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

// RegisterPublicRoutes mounts sign-in, which is the one route in this package
// reachable without a credential — it is what issues the one every other route
// requires.
//
// The caller mounts it on a group carrying the sign-in rate limit and the
// account lockout. It is NOT seeded as a permission, and must not be: a
// permission row would put it behind the authorization middleware, which fails
// closed, and nobody could ever sign in to obtain the session that check needs.
func (h *Handler) RegisterPublicRoutes(g *echo.Group) {
	g.POST("/auth/login", h.signIn)
}

// RegisterAuthenticatedRoutes mounts what a signed-in user may do to their own
// account, whatever their role. Held by all five roles, which is why it is its
// own permission folder rather than an exemption.
func (h *Handler) RegisterAuthenticatedRoutes(g *echo.Group) {
	g.POST("/auth/password", h.changePassword)
	g.POST("/auth/logout", h.signOut)
	// Reading your own profile is the definition of this folder (FR-224). One
	// route for both the Admin's and the Super Admin's profile page, and for the
	// three workspaces that have no page yet — the capability is every role's
	// even where the screen is not.
	g.GET("/auth/me", h.profile)
	// A stateless bearer token for an API consumer (spec 030 US4).
	//
	// ON THE AUTHENTICATED GROUP, NEVER THE PUBLIC ONE, and that placement is
	// the constitution's "never self-renewing" made structural: only a cookie
	// authenticates this group, so a bearer presented here is refused before
	// this handler runs. A check inside the handler would do the same thing and
	// could be deleted by someone who did not know why it was there.
	//
	// It is a seeded permission like every other authenticated route, held by
	// all five roles — see migration 000059, and note that folder 9's original
	// grant was a one-time SELECT, so a route added later needs its own.
	g.POST("/auth/token", h.issueToken)
}

func (h *Handler) signIn(c echo.Context) error {
	var req SignInRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	// Recorded on the session for the admin's session list. Parsed leniently:
	// an address that will not parse costs a column, and must never cost a
	// sign-in.
	ip, _ := netip.ParseAddr(c.RealIP())

	resp, err := h.svc.SignIn(c.Request().Context(), req, ip, c.Request().UserAgent())
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, resp)
}

// issueToken mints a stateless bearer token against the session that
// authenticated this request.
//
// It reads the CREDENTIAL rather than the actor the middleware already
// resolved, because the service re-resolves: "minted only against a live
// session" has to be true now, not when the request arrived.
func (h *Handler) issueToken(c echo.Context) error {
	// Set before anything can fail, so a refusal is no more cacheable than a
	// success — and a token is the last thing that should sit in a cache.
	c.Response().Header().Set(echo.HeaderCacheControl, "no-store")

	credential, ok := CredentialFrom(c)
	if !ok {
		// Reachable by a BEARER-authenticated caller, which is the case this
		// route exists to refuse: the constitution's fence says a stateless
		// token must not renew itself, and here that reads as "it cannot mint
		// its successor".
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	resp, err := h.svc.IssueToken(c.Request().Context(), credential)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, resp)
}

// signOut ends the session that authenticated this request.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE CREDENTIAL STOPS WORKING HERE, NOT WHEN THE COOKIE GOES.
//
// Deleting the browser's cookie was the whole of signing out until now, and the
// gap was recorded rather than hidden: a token captured before sign-out kept
// working until it expired, because nothing told the API. The session is the
// authority, so ending it refuses the next request however valid the signature.
// ─────────────────────────────────────────────────────────────────────────────
//
// It is granted to every role through folder 9 ("Account"), because ending your
// own session is not an authorization decision — it is the one thing every
// signed-in account must always be able to do.
//
// Idempotent by construction: `SignOut` deletes by id, and deleting a session
// that is already gone affects no rows and is not an error. A caller pressing
// the button twice, or retrying, gets the same 200.
func (h *Handler) signOut(c echo.Context) error {
	sessionID, ok := SessionIDFrom(c)
	if !ok {
		// Unreachable behind Authenticate, which is exactly why it must answer
		// rather than panic: the middleware is what puts the id in the context,
		// and a future route mounted without it should fail visibly.
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	if err := h.svc.SignOut(c.Request().Context(), sessionID); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]any{"signed_out": true})
}

// profile answers the signed-in user's own account (FR-224).
//
// No path parameter and no authorization beyond being signed in: the session
// names the subject, so there is no other account this route could return.
func (h *Handler) profile(c echo.Context) error {
	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	profile, err := h.svc.Profile(c.Request().Context(), actor.UserID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, profile)
}

func (h *Handler) changePassword(c echo.Context) error {
	actor, ok := ActorFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	var req ChangePasswordRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}
	if req.NewPassword == "" {
		return apperr.BadRequest(apperr.CodeValidation, "A new password is required.")
	}

	sessionID, ok := SessionIDFrom(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	if err := h.svc.ChangePassword(c.Request().Context(), actor.UserID, sessionID, req.CurrentPassword, req.NewPassword); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]any{"changed": true})
}
