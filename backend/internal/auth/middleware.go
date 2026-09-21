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

// bearerPrefix is compared case-insensitively: the scheme in an Authorization
// header is not case-sensitive, and a client sending "bearer" is not wrong.
const bearerPrefix = "bearer "

// SessionCookie is the name of the cookie carrying the session credential. The
// frontend writes it; this middleware reads it; nothing in between opens it,
// because there is nothing inside to open.
const SessionCookie = "staff_session"

// Resolver is what Authenticate needs. An interface rather than *Sessions so a
// test can supply a failing one and prove the middleware refuses rather than
// allows — the case that matters most and the one a real database makes
// awkward to produce on demand.
//
// It takes the credential AS PRESENTED. Hashing it is the implementation's job,
// so no caller — and no test double — is in a position to compare the wrong
// thing.
type Resolver interface {
	Resolve(ctx context.Context, credential string) (Actor, error)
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
// # One carrier: the cookie, and what it carries is a secret
//
// A session reaches this middleware as the `staff_session` cookie, holding the
// opaque credential sign-in handed out. The application server attaches it
// upstream; a browser never addresses this API directly.
//
// A `staff_session` cookie holding the session's ROW ID used to be accepted,
// and spec 030 deleted that path before rebuilding this one. The difference is
// the whole of why this is safe and that was not: the row id is in the payload
// of every token naming the session, so anyone holding a token could read it
// and authenticate as that session, bypassing the token's own expiry. What the
// cookie holds now exists in exactly two places — the browser, and, hashed, one
// row — and cannot be derived from anything else.
//
// # Resolving refreshes
//
// The resolver slides the session forward as it answers, throttled by the
// update age (spec 030). That is invisible here on purpose: this middleware
// asks who the caller is, and the refresh is a property of having asked.
//
// # The second carrier, and its fence
//
// A BEARER JWT is accepted on its SIGNATURE AND EXPIRY ALONE — no row is read,
// nothing is refreshed, and the actor is built from the claims (US4, amendment
// 10.0.0). A revoked, deactivated or signed-out staff member therefore keeps
// API access until it expires, which JWT_TTL bounds and nothing else
// does.
//
// THE COOKIE WINS WHEN BOTH ARE PRESENT, and the JWT is not examined at all. A
// request carrying a cookie is a browser, and the amendment says the stateless
// carrier is "never the browser's credential" — a browser must keep
// next-request revocation. It also means a stale bearer in a console's headers
// can never quietly downgrade a session that would otherwise have been refused.
func Authenticate(sessions Resolver, tokens *StaffTokens, routes *RouteMap, log *logger.Logger) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			ctx := c.Request().Context()

			credential, ok := CredentialFrom(c)
			if !ok {
				// No cookie. The stateless carrier is the only other way in,
				// and it is decided without touching the database.
				actor, verified := statelessActor(c, tokens, routes)
				if !verified {
					log.WarnContext(ctx, "authorization refused",
						"method", c.Request().Method, "route", c.Path(),
						"outcome", "no_credential")
					return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
				}
				c.Set(actorContextKey, actor)
				// No session context key: there is no session to name, so the
				// routes that address one refuse rather than guess.
				return next(c)
			}

			actor, err := sessions.Resolve(ctx, credential)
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
			// The id comes from the ANSWER now: the request presented a
			// credential, and this is the session it resolved to.
			c.Set(sessionContextKey, actor.SessionID)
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

// statelessActor builds an actor from a bearer token, or reports that there was
// no usable one.
//
// EVERY FAILURE IS THE SAME "no": missing, malformed, wrongly signed, expired,
// wrong `typ`. A caller told which learns what this server accepts.
//
// It reads NO ROW, which is the whole of this path. The grants come from the
// startup route map (research R4) rather than from the token, because a role
// holds dozens of routes and freezing them into a credential would refuse
// routes added afterwards.
func statelessActor(c echo.Context, tokens *StaffTokens, routes *RouteMap) (Actor, bool) {
	if tokens == nil || routes == nil {
		// Not configured. Refusing rather than improvising keeps a
		// half-assembled deployment closed.
		return Actor{}, false
	}

	header := c.Request().Header.Get(echo.HeaderAuthorization)
	if len(header) < len(bearerPrefix) ||
		!strings.EqualFold(header[:len(bearerPrefix)], bearerPrefix) {
		return Actor{}, false
	}

	claims, err := tokens.Verify(strings.TrimSpace(header[len(bearerPrefix):]))
	if err != nil {
		return Actor{}, false
	}
	return ActorFromClaims(claims, routes), true
}

// CredentialFrom reads the presented credential out of the session cookie.
//
// Exported because the leaderboard stream re-asks whether its session is still
// live on every heartbeat, and it lives in a package that may not import this
// one — so the check arrives as a closure and needs the same reader.
//
// It does not validate its shape, and that is deliberate: a credential is
// opaque, so there is nothing to check but whether it matches a row, and
// refusing a malformed one early would let a caller tell "malformed" from
// "unknown" by how fast it was refused. An empty cookie is the one case
// distinguished, as "no credential" rather than a failed lookup, because a
// request carrying nothing is not a failed authentication attempt.
func CredentialFrom(c echo.Context) (string, bool) {
	cookie, err := c.Request().Cookie(SessionCookie)
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		return "", false
	}
	return cookie.Value, true
}
