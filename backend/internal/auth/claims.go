package auth

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// ErrInvalidToken reports a token that did not verify, whatever the reason.
//
// ONE ERROR FOR EVERY CAUSE, deliberately. A caller that learns whether its
// token was expired, forged, or of the wrong kind learns something about what
// this server accepts (FR-029).
var ErrInvalidToken = errors.New("auth: invalid token")

// staffTokenType is the `typ` every staff access token carries, and the value
// verification REQUIRES.
//
// It exists because this process signs more than one kind of token with the
// same secret — the visitor identity is another — and a token is otherwise just
// a signed blob of claims. Without it, a token minted for one purpose would
// verify for another, and the only thing standing between them would be which
// claims each side happened to read.
const staffTokenType = "staff_access"

// StaffClaims is what a stateless bearer token asserts (spec 030 US4,
// data-model §4).
//
// ─────────────────────────────────────────────────────────────────────────────
// IT IS A SNAPSHOT, AND NOTHING REVOKES IT.
//
// Constitution 10.0.0 admits exactly one stateless carrier, and this is it.
// Every value here was true at the moment the token was minted against a LIVE
// session; by its expiry it may be stale. A staff member signed out,
// deactivated, moved or deleted in between keeps API access until then.
// JWT_TTL is the only bound on that window, which is why it is short by
// default and why it is deployment configuration.
//
// There is no denylist and there will not be one: a record of issued tokens is
// the second revocation mechanism Principle XIII forbids by name.
//
// IT CARRIES NO SESSION ID. Nothing resolves one on this path, so including it
// would invite a future reader to "just check" — and a check would make the
// stateless path the slow path while leaving the window exactly where it is.
// ─────────────────────────────────────────────────────────────────────────────
type StaffClaims struct {
	UserID    uuid.UUID
	RoleID    int16
	ScopeKind string
	EventID   *uuid.UUID
	TenantID  *uuid.UUID
	BoothID   *uuid.UUID
	ExpiresAt time.Time
}

// StaffTokens mints and verifies the stateless carrier.
//
// Separate from the session credential in every way that matters: this is
// SIGNED and self-describing, that one is random and means nothing without the
// row it matches. Rotating JWT_SECRET invalidates every token here at once and
// does not touch a single session.
type StaffTokens struct {
	secret []byte
	ttl    time.Duration
}

// NewStaffTokens builds the issuer. `ttl` is JWT_TTL, and it is the whole
// of the revocation window this carrier opens.
func NewStaffTokens(secret string, ttl time.Duration) *StaffTokens {
	return &StaffTokens{secret: []byte(secret), ttl: ttl}
}

// TTL is how long a token this issuer mints will last.
func (t *StaffTokens) TTL() time.Duration { return t.ttl }

// Mint issues a token for an actor that has JUST been resolved.
//
// The caller is responsible for that "just": the constitution admits this
// carrier only when it is minted against a live session, and the route that
// does it re-resolves rather than trusting the actor the request arrived with
// (FR-009b).
//
// The expiry is `iat + ttl` and NOTHING ELSE bounds it — in particular not the
// session's own end. A token outliving its session is precisely what amendment
// 10.0.0 admits; clamping it here would quietly withdraw the feature, and the
// startup validation deliberately does not refuse the combination either.
func (t *StaffTokens) Mint(actor Actor) (string, time.Time, error) {
	now := time.Now()
	expiresAt := now.Add(t.ttl)

	claims := jwt.MapClaims{
		"sub":   actor.UserID.String(),
		"typ":   staffTokenType,
		"rid":   actor.RoleID,
		"scope": actor.ScopeKind,
		"iat":   now.Unix(),
		"exp":   expiresAt.Unix(),
	}
	// Omitted rather than sent as null: a Super Admin is scoped to no event,
	// and an absent claim says that more plainly than a present empty one.
	putUUID(claims, "eid", actor.EventID)
	putUUID(claims, "tid", actor.TenantID)
	putUUID(claims, "bid", actor.BoothID)

	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.secret)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("sign staff token: %w", err)
	}
	return signed, expiresAt, nil
}

// Verify parses a presented token, on its SIGNATURE AND EXPIRY ALONE.
//
// No row is read. That is the point of the carrier and the exposure the
// amendment admits — see StaffClaims.
//
// Only HS256 is accepted, and an expiry is required. Letting the token's own
// header choose the algorithm is what makes algorithm-confusion forgeries
// possible, and a token with no `exp` is one that never stops being
// presentable; with nothing else bounding this carrier, a missing expiry would
// be a permanent credential.
//
// `typ` is required too, and checked after the signature: a token this process
// signed for another purpose must not authenticate a staff request.
func (t *StaffTokens) Verify(raw string) (StaffClaims, error) {
	parsed, err := jwt.Parse(raw, func(token *jwt.Token) (any, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method %q", token.Header["alg"])
		}
		return t.secret, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithExpirationRequired())
	if err != nil {
		return StaffClaims{}, fmt.Errorf("%w: %s", ErrInvalidToken, err)
	}

	claims, ok := parsed.Claims.(jwt.MapClaims)
	if !ok {
		return StaffClaims{}, fmt.Errorf("%w: unexpected claims type", ErrInvalidToken)
	}
	if typ, _ := claims["typ"].(string); typ != staffTokenType {
		return StaffClaims{}, fmt.Errorf("%w: not a staff access token", ErrInvalidToken)
	}

	userID, err := uuid.Parse(stringClaim(claims, "sub"))
	if err != nil {
		return StaffClaims{}, fmt.Errorf("%w: sub is not a UUID", ErrInvalidToken)
	}
	role, ok := claims["rid"].(float64) // every JSON number decodes as float64
	if !ok {
		return StaffClaims{}, fmt.Errorf("%w: rid is missing", ErrInvalidToken)
	}
	scope := stringClaim(claims, "scope")
	if scope == "" {
		return StaffClaims{}, fmt.Errorf("%w: scope is missing", ErrInvalidToken)
	}

	expiry, err := claims.GetExpirationTime()
	if err != nil || expiry == nil {
		return StaffClaims{}, fmt.Errorf("%w: exp is unreadable", ErrInvalidToken)
	}

	out := StaffClaims{
		UserID: userID, RoleID: int16(role), ScopeKind: scope, ExpiresAt: expiry.Time,
	}
	if out.EventID, err = readUUID(claims, "eid"); err != nil {
		return StaffClaims{}, err
	}
	if out.TenantID, err = readUUID(claims, "tid"); err != nil {
		return StaffClaims{}, err
	}
	if out.BoothID, err = readUUID(claims, "bid"); err != nil {
		return StaffClaims{}, err
	}
	return out, nil
}

func putUUID(claims jwt.MapClaims, name string, id *uuid.UUID) {
	if id != nil {
		claims[name] = id.String()
	}
}

func stringClaim(claims jwt.MapClaims, name string) string {
	v, _ := claims[name].(string)
	return v
}

// readUUID reads an optional id claim. Absent is fine and means the actor is
// not scoped that way; present-but-unparseable is a refusal, because a claim
// that cannot be read is a claim that would otherwise be silently dropped and
// turn a booth operator into an unscoped one.
func readUUID(claims jwt.MapClaims, name string) (*uuid.UUID, error) {
	raw, present := claims[name]
	if !present {
		return nil, nil
	}
	s, _ := raw.(string)
	id, err := uuid.Parse(s)
	if err != nil {
		return nil, fmt.Errorf("%w: %s is not a UUID", ErrInvalidToken, name)
	}
	return &id, nil
}

// RouteMap is which routes each role holds, read ONCE at startup.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THE GRANTS ARE NOT IN THE TOKEN.
//
// A role holds dozens of routes, and freezing that list into a credential would
// make it stale in the direction that hurts most: a route added next week would
// be refused for every token minted before it, and the only fix would be
// re-issuing credentials the holder cannot be asked to re-issue.
//
// WHY A STARTUP MAP IS SOUND. `role_permissions` is SEED DATA — it is written
// by migrations and by nothing else, which was checked rather than assumed
// (research R4). A table no request writes cannot drift within a process's
// life, so reading it once is reading it as often as it changes.
//
// WHAT THAT GIVES UP, stated because it is real: a permission added by a
// migration reaches this path only after a restart. The cookie path re-reads
// the grants on every request and is unaffected (research R11, item 4).
// ─────────────────────────────────────────────────────────────────────────────
type RouteMap struct {
	byRole map[int16]map[string]struct{}
}

// LoadRouteMap reads every role's granted routes.
//
// A failure here MUST fail startup. A map that silently loaded nothing would
// authorize nothing on the stateless path, and the symptom — every bearer
// request 403 — reads as a permissions bug rather than a boot problem.
func LoadRouteMap(ctx context.Context, repo *Repository) (*RouteMap, error) {
	rows, err := repo.queries.ListRoleRoutes(ctx)
	if err != nil {
		return nil, fmt.Errorf("load route map: %w", err)
	}

	byRole := make(map[int16]map[string]struct{}, len(rows))
	for _, row := range rows {
		if byRole[row.RoleID] == nil {
			byRole[row.RoleID] = make(map[string]struct{})
		}
		byRole[row.RoleID][row.Route] = struct{}{}
	}
	return &RouteMap{byRole: byRole}, nil
}

// Size reports how many routes are mapped in total, for the startup log — a
// number an operator can compare against the seed when something is missing.
func (m *RouteMap) Size() int {
	var n int
	for _, routes := range m.byRole {
		n += len(routes)
	}
	return n
}

// Grants returns the "METHOD /pattern" set a role holds.
//
// An UNKNOWN role gets an empty set and therefore holds nothing, which is the
// safe direction: a role added by a migration after this process started is
// refused on this path rather than waved through.
func (m *RouteMap) Grants(roleID int16) map[string]struct{} {
	if m == nil {
		return nil
	}
	return m.byRole[roleID]
}

// ActorFromClaims builds the authorization decision from a verified token.
//
// NO ROW IS READ, so `UserIsActive` and `OrgIsActive` are true by construction
// rather than by lookup: whether they were true was settled when the token was
// minted, and asking now would be the session check this carrier exists to skip.
// `SessionID` stays unset — there is no session to name, and the two routes that
// address one (sign-out, keeping this session through a password change) are
// therefore unreachable with a bearer, which is correct.
//
// `DisplayName`, `OrganisationName` and `BrandPrimaryColor` are absent for the
// same reason and are not missed: they render a console, and the console uses
// the cookie.
func ActorFromClaims(claims StaffClaims, routes *RouteMap) Actor {
	return Actor{
		UserID:       claims.UserID,
		RoleID:       claims.RoleID,
		ScopeKind:    claims.ScopeKind,
		EventID:      claims.EventID,
		TenantID:     claims.TenantID,
		BoothID:      claims.BoothID,
		UserIsActive: true,
		OrgIsActive:  true,
		granted:      routes.Grants(claims.RoleID),
	}
}
