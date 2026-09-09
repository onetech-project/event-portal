package auth

import (
	"context"
	"errors"
	"net/netip"
	"time"

	"github.com/google/uuid"
)

var (
	// ErrUserInactive reports a live session belonging to a deactivated account.
	ErrUserInactive = errors.New("auth: user is inactive")

	// ErrOrgInactive reports a live session whose tenant or booth was
	// deactivated. FR-054: deactivating an organisation refuses its users while
	// keeping its history.
	ErrOrgInactive = errors.New("auth: organisation is inactive")
)

// SessionCookieName is the cookie a browser presents. Script-unreadable and
// same-site; the frontend sets it and this package only ever reads it.
const SessionCookieName = "staff_session"

// Sessions issues, resolves and ends staff sessions.
//
// # Why there is no cache here
//
// The data model permits Redis to cache a session. It would buy nothing.
// Resolving a request needs the ACTOR — the user's active flag, their
// organisation's, their role and its granted routes — and the actor MUST NOT be
// cached: a revocation has to take effect on the next request, and a cached
// actor is exactly the window that would not close (research.md decision 4).
// Since ResolveActor fetches the session in that same query, caching the
// session separately would remove no round trip at all. The cache is left out
// rather than added and defended.
type Sessions struct {
	repo *Repository
	ttl  time.Duration
}

// NewSessions builds a session manager with the given session lifetime.
func NewSessions(repo *Repository, ttl time.Duration) *Sessions {
	return &Sessions{repo: repo, ttl: ttl}
}

// Issue opens a session for a user who has just proved their password.
func (s *Sessions) Issue(ctx context.Context, userID uuid.UUID, ip netip.Addr, userAgent string) (Session, error) {
	return s.repo.CreateSession(ctx, userID, time.Now().Add(s.ttl), ip, userAgent)
}

// Resolve turns a session id into the actor it names, refusing anything that is
// no longer entitled to act.
//
// Three refusals, deliberately distinguished HERE and deliberately NOT
// distinguished to the caller of the API: a middleware turns all of them into
// one indistinguishable 401, because telling a bearer WHY it failed tells it
// something (FR-018, FR-029). They are separate errors so the server's own logs
// can say which — a deactivated operator and an expired session are very
// different support calls.
func (s *Sessions) Resolve(ctx context.Context, sessionID uuid.UUID) (Actor, error) {
	actor, err := s.repo.ResolveActor(ctx, sessionID)
	if err != nil {
		return Actor{}, err
	}
	if !actor.UserIsActive {
		return Actor{}, ErrUserInactive
	}
	if !actor.OrgIsActive {
		return Actor{}, ErrOrgInactive
	}
	return actor, nil
}

// Touch records that a session was used. BEST EFFORT: it is called after the
// authorization decision has already been made, and a failure here must never
// turn an allowed request into a refused one. The caller ignores the error on
// purpose; this signature keeps it available to anyone who wants it.
func (s *Sessions) Touch(ctx context.Context, sessionID uuid.UUID) error {
	return s.repo.Touch(ctx, sessionID)
}

// End signs one session out.
func (s *Sessions) End(ctx context.Context, sessionID uuid.UUID) error {
	return s.repo.EndSession(ctx, sessionID)
}

// EndAllFor ends every session a user holds.
//
// This single operation covers revocation, deactivation and a password reset.
// It is what replaced `token_epoch`: that column existed to kill credentials
// while every row they named stayed valid, and with sessions there is no such
// state to be in.
func (s *Sessions) EndAllFor(ctx context.Context, userID uuid.UUID) ([]uuid.UUID, error) {
	return s.repo.EndUserSessions(ctx, userID)
}

// EndOthersFor ends every session a user holds except the one given, which is
// what a self-service password change does (FR-050).
func (s *Sessions) EndOthersFor(ctx context.Context, userID, keep uuid.UUID) ([]uuid.UUID, error) {
	return s.repo.EndOtherUserSessions(ctx, userID, keep)
}

// Sweep deletes expired rows. Expired sessions already fail to resolve, so this
// reclaims space and does not enforce anything — which is why it is safe to run
// on a ticker and safe to skip.
func (s *Sessions) Sweep(ctx context.Context) (int64, error) {
	return s.repo.SweepExpiredSessions(ctx)
}
