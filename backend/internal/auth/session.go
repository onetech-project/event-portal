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

// THE `staff_session` COOKIE IS READ BY THIS PACKAGE AGAIN SINCE SPEC 030, and
// what it carries is the difference. The carrier removed earlier in this
// feature's history held the session's ROW ID — a value readable from any token
// that named the session, so anything that could read a token could authenticate
// as it, and the token's own expiry was bypassed. What the cookie holds now is
// 32 bytes from crypto/rand that exist nowhere but the browser and, hashed, in
// one row. See `session_token.go`.

// Sessions issues, resolves, refreshes and ends staff sessions.
//
// # Resolving IS refreshing
//
// Since spec 030 a session SLIDES: using it pushes its end forward, throttled
// to once per update age. That happens inside the same statement that resolves
// the actor (research R2), so the refresh costs no round trip and the database's
// clock decides both "is this live" and "has the update age passed". A refresh
// that lived in Go would compare two hosts' ideas of now and would be a second
// query on the hottest path in the system.
//
// # Why there is no cache here
//
// The data model permits Redis to cache a session. It would buy nothing.
// Resolving a request needs the ACTOR — the user's active flag, their
// organisation's, their role and its granted routes — and the actor MUST NOT be
// cached: a revocation has to take effect on the next request, and a cached
// actor is exactly the window that would not close (research.md decision 4).
// Since the resolve query fetches the session in that same statement, caching
// the session separately would remove no round trip at all. The cache is left
// out rather than added and defended.
//
// Better Auth's `cookieCache` — signing the session into the cookie so most
// requests skip the database — is the same idea and is excluded for the same
// reason: it is a window in which a revoked session keeps working, which
// Principle XIII does not admit for the browser's credential.
type Sessions struct {
	repo    *Repository
	ttl     time.Duration
	refresh RefreshPolicy
}

// RefreshPolicy is the deployment's answer to "does a sign-in slide, how long
// does it last, and how often may that be written" (spec 030).
//
// The zero value is the shipped default: no refresh, which is exactly how
// sessions behaved before this feature.
type RefreshPolicy struct {
	Enabled bool
	// TTL is how long a session lasts from its last use. It is a ROLLING
	// window, not a ceiling: there is no absolute end computed from sign-in,
	// and a session ends by going a whole TTL unused, or by being revoked.
	TTL time.Duration
	// UpdateAge is the minimum interval between two writes of the expiry. It is
	// what keeps sliding cheap: at the default, a staff member making hundreds
	// of requests an hour causes one write a day.
	//
	// ZERO IS LEGAL and means every request refreshes. It is an operator's
	// explicit choice (FR-004) and the acceptance rig's, so a scenario can
	// watch a session slide without waiting out a day.
	UpdateAge time.Duration
}

// NewSessions builds a session manager with the given session lifetime. Refresh
// is off until WithRefresh says otherwise, and with it off `ttl` is the whole
// story: a session lasts that long from sign-in and never moves.
func NewSessions(repo *Repository, ttl time.Duration) *Sessions {
	return &Sessions{repo: repo, ttl: ttl}
}

// WithRefresh attaches the deployment's refresh policy.
//
// A builder rather than a constructor parameter, like Service.WithPoints: the
// policy arrives from configuration in the composition root, and every existing
// caller that does not care about refresh keeps working unchanged.
func (s *Sessions) WithRefresh(p RefreshPolicy) *Sessions {
	s.refresh = p
	return s
}

// RefreshEnabled reports whether this deployment slides its sessions.
func (s *Sessions) RefreshEnabled() bool { return s.refresh.Enabled }

// SessionLifetime is how long a session lasts from its last use — the sliding
// TTL when refresh is on, and the fixed access TTL when it is off.
func (s *Sessions) SessionLifetime() time.Duration {
	if s.refresh.Enabled {
		return s.refresh.TTL
	}
	return s.ttl
}

// Issue opens a session for a user who has just proved their password, and
// returns the CREDENTIAL beside the row.
//
// The credential is returned here and nowhere else. It is never stored, never
// logged and cannot be read back: this is the only moment it exists outside the
// browser that is about to hold it. A caller that loses it has to sign the user
// in again.
func (s *Sessions) Issue(ctx context.Context, userID uuid.UUID, ip netip.Addr, userAgent string) (Session, string, error) {
	raw, hash, err := NewSessionCredential()
	if err != nil {
		return Session{}, "", err
	}
	session, err := s.repo.CreateSession(ctx, userID, time.Now().Add(s.SessionLifetime()), hash, ip, userAgent)
	if err != nil {
		return Session{}, "", err
	}
	return session, raw, nil
}

// Resolve turns a presented credential into the actor it names, refusing
// anything that is no longer entitled to act — and sliding the session forward
// while it is there.
//
// The policy travels into the query rather than being applied around it, so one
// statement both answers the question and does the write. See the query's own
// comment in `queries/auth.sql`.
//
// Three refusals, deliberately distinguished HERE and deliberately NOT
// distinguished to the caller of the API: a middleware turns all of them into
// one indistinguishable 401, because telling a bearer WHY it failed tells it
// something (FR-018, FR-029). They are separate errors so the server's own logs
// can say which — a deactivated operator and an expired session are very
// different support calls.
func (s *Sessions) Resolve(ctx context.Context, credential string) (Actor, error) {
	// Hashed unconditionally, including when it is empty or malformed: a bad
	// presentation takes the same path as a good one and simply matches no row,
	// so "unknown" and "malformed" cannot be told apart by timing either.
	actor, err := s.repo.ResolveActorByToken(ctx, HashSessionCredential(credential), s.refresh)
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
