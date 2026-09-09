package auth

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// What an authorization record may carry, and what it may not (FR-118).
//
// MAY: the route, the outcome, the actor's id and role, the scope. All of that
// is what makes a refusal debuggable at 9pm during an event.
//
// MUST NOT: names, email addresses, usernames, or anything resembling a
// credential. That rules out `display_name`, which is a person's name, and the
// submitted identifier — which is especially tempting to log on a REFUSAL and
// is exactly where it must not appear, since the refused requests are the ones
// an attacker generates and a log is not the place to accumulate the usernames
// they tried.
//
// The user id is a UUID and is none of those things. It is the attributable
// identifier this system already uses for the same purpose elsewhere, and a
// record with no actor at all cannot answer "who was refused".

// actorContextKey is the Echo slot holding the resolved actor. Unexported, so
// no other package can plant a forged value and impersonate a signed-in user.
const actorContextKey = "auth.actor"

// sessionContextKey holds the id of the session that authenticated the
// request. Separate from the actor because a password change has to keep
// THIS session and end every other one, and the actor does not name it.
const sessionContextKey = "auth.session"

const bearerPrefix = "bearer "

// Resolver is what Authenticate needs. An interface rather than *Sessions so a
// test can supply a failing one and prove the middleware refuses rather than
// allows — the case that matters most and the one a real database makes
// awkward to produce on demand.
type Resolver interface {
	Resolve(ctx context.Context, sessionID uuid.UUID) (Actor, error)
}

// Authenticate resolves the request's session into an actor, before any
// business logic runs.
//
// # It fails closed, and that is not the same as failing open
//
// Principle VII's fail-OPEN rule is about Redis: when the cache is unreachable,
// serve from the database rather than refuse. It MUST NOT be borrowed here. A
// resolver that errors has not said "this request is fine"; it has said
// nothing, and treating silence as permission is how an outage becomes an
// authorization bypass. So: no session is 401, a broken resolver is 503, and
// neither is ever an allow.
//
// # Two carriers, one authority
//
// A browser presents the session cookie; a bearer token presents the same
// session id in a JWT payload, for a planned mobile app. Both end at the same
// database read, so the JWT grants nothing the cookie would not — its holder
// gains no path around revocation.
func Authenticate(sessions Resolver, tokens *TokenIssuer, log *logger.Logger) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			ctx := c.Request().Context()

			sessionID, ok := sessionIDFrom(c, tokens)
			if !ok {
				log.WarnContext(ctx, "authorization refused",
					"method", c.Request().Method, "route", c.Path(),
					"outcome", "no_credential")
				return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
			}

			actor, err := sessions.Resolve(ctx, sessionID)
			switch {
			case err == nil:
				// Fall through.
			case errors.Is(err, ErrNoSession), errors.Is(err, ErrUserInactive), errors.Is(err, ErrOrgInactive):
				// The three causes are one answer to the CALLER and three
				// separate lines in the log. A deactivated operator and an
				// expired session are very different support calls, and the
				// server is allowed to know which it was.
				log.WarnContext(ctx, "authorization refused",
					"method", c.Request().Method, "route", c.Path(),
					"outcome", refusalOutcome(err))
				// One answer for three causes. Revoked, expired, never issued,
				// account deactivated, organisation deactivated — a caller that
				// learns which has learned something it should not (FR-029).
				return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
			default:
				// The resolver broke. Say so honestly and refuse; do NOT guess.
				log.ErrorContext(ctx, "authorization unverifiable",
					"method", c.Request().Method, "route", c.Path(),
					"outcome", "resolver_error", "error", err.Error())
				return apperr.Wrap(err, http.StatusServiceUnavailable, apperr.CodeAuthUnavailable,
					"Sign-in could not be verified right now.")
			}

			c.Set(actorContextKey, actor)
			c.Set(sessionContextKey, sessionID)
			return next(c)
		}
	}
}

// Authorize refuses a request whose actor does not hold the route.
//
// It matches on c.Path() — Echo's REGISTERED PATTERN, parameters intact — and
// never on the request URL. A permission row stores the pattern, so matching
// "/api/v1/tenant/scan/TIX-0001" would find no row for
// ".../scan/:ticket_code" and refuse a request that should have passed. This is
// the single easiest thing to get wrong in this file.
//
// A route with no seeded permission is therefore UNREACHABLE rather than open,
// for everyone including a Super Admin. That is the safe direction, and it is
// why cmd/api/permissions_test.go compares the router against the seed: the
// failure is otherwise a runtime mystery instead of a build error.
//
// Authorize MUST be mounted after Authenticate. Reached without one, there is
// no actor, and it refuses — again, closed.
func Authorize(log *logger.Logger) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			actor, ok := ActorFrom(c)
			if !ok || !actor.Can(c.Request().Method, c.Path()) {
				log.WarnContext(c.Request().Context(), "authorization refused",
					"method", c.Request().Method, "route", c.Path(),
					"outcome", "route_not_granted",
					"user_id", actorID(actor, ok), "role", actorRole(actor, ok))
				// Indistinguishable from a 403 for a resource that does not
				// exist: a tenant probing another tenant's data must not be
				// able to tell "forbidden" from "no such thing" (FR-029).
				return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
					"You do not have access to this.")
			}

			log.InfoContext(c.Request().Context(), "authorization allowed",
				"method", c.Request().Method, "route", c.Path(),
				"outcome", "allowed",
				"user_id", actor.UserID.String(), "role", actor.RoleName,
				"scope", actor.ScopeKind)
			return next(c)
		}
	}
}

// refusalOutcome names which of the three indistinguishable refusals happened.
// The caller is told none of this; the log is told all of it.
func refusalOutcome(err error) string {
	switch {
	case errors.Is(err, ErrUserInactive):
		return "user_inactive"
	case errors.Is(err, ErrOrgInactive):
		return "organisation_inactive"
	default:
		return "no_live_session"
	}
}

// actorID and actorRole report an actor that may not exist — Authorize can be
// reached without Authenticate, and a wiring mistake should produce a legible
// log line rather than a nil dereference.
func actorID(a Actor, ok bool) string {
	if !ok {
		return "none"
	}
	return a.UserID.String()
}

func actorRole(a Actor, ok bool) string {
	if !ok {
		return "none"
	}
	return a.RoleName
}

// SessionIDFrom returns the id of the session that authenticated the request.
func SessionIDFrom(c echo.Context) (uuid.UUID, bool) {
	id, ok := c.Get(sessionContextKey).(uuid.UUID)
	return id, ok
}

// ActorFrom returns the resolved actor, and false if the request did not pass
// through Authenticate.
func ActorFrom(c echo.Context) (Actor, bool) {
	actor, ok := c.Get(actorContextKey).(Actor)
	return actor, ok
}

// sessionIDFrom reads the session id from the cookie, or failing that from a
// bearer token.
//
// The cookie is tried FIRST. A browser that holds both should be governed by
// the credential it cannot read from script, not by one that script could have
// planted in a header.
func sessionIDFrom(c echo.Context, tokens *TokenIssuer) (uuid.UUID, bool) {
	if cookie, err := c.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
		if id, err := uuid.Parse(cookie.Value); err == nil {
			return id, true
		}
		// A malformed cookie is not a reason to fall through to a header: it is
		// a browser presenting a broken credential, and pretending it presented
		// none would make the failure harder to explain than it needs to be.
		return uuid.Nil, false
	}

	if tokens == nil {
		return uuid.Nil, false
	}
	header := c.Request().Header.Get(echo.HeaderAuthorization)
	if len(header) < len(bearerPrefix) || !strings.EqualFold(header[:len(bearerPrefix)], bearerPrefix) {
		return uuid.Nil, false
	}
	id, err := tokens.Verify(strings.TrimSpace(header[len(bearerPrefix):]))
	if err != nil {
		return uuid.Nil, false
	}
	return id, true
}
