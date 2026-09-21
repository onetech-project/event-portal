package auth

import (
	"context"
	"errors"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// invalidCredentialsMessage is deliberately identical for an unknown
// identifier, an identifier of the wrong kind, a wrong password, a deactivated
// account and a deactivated organisation. Distinguishing any of them turns
// sign-in into an enumeration oracle (FR-018).
const invalidCredentialsMessage = "Those sign-in details are incorrect."

// dummyHash is a valid bcrypt hash of a value nobody knows.
//
// When no account matches, the submitted password is compared against this
// instead of returning early, so both paths take comparable time and the
// response cannot reveal whether the account exists. Carried over from the
// admin service this replaces.
var dummyHash = []byte("$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy")

// Service performs sign-in and password changes.
type Service struct {
	// pool opens the transactions the lifecycle operations need. Creating an
	// account and granting its role are one unit, and so are resetting a
	// password and ending the sessions it protected — neither half is a state
	// this system should be able to reach on its own.
	pool     db.Beginner
	repo     *Repository
	sessions *Sessions
	tokens   *StaffTokens
	log      *logger.Logger

	// points supplies the accumulated totals the organisation screens display
	// and this domain does not own. An interface, satisfied in cmd/api, because
	// `auth` may not import `points` (Principle II). Nil is permitted and means
	// the totals show as zero — the listing is about managing organisations and
	// must not disappear because a figure is unavailable.
	points OrgPoints
}

// NewService builds the auth service.
func NewService(pool db.Beginner, repo *Repository, sessions *Sessions, tokens *StaffTokens, log *logger.Logger) *Service {
	return &Service{pool: pool, repo: repo, sessions: sessions, tokens: tokens, log: log}
}

// WithPoints attaches the point-total source.
//
// A separate call rather than a NewService parameter, deliberately: the points
// service is built from this one's own repository pool later in the composition
// root, and threading it through the constructor would force the two to be
// created in an order neither of them requires.
func (s *Service) WithPoints(p OrgPoints) *Service {
	s.points = p
	return s
}

// SignIn verifies a credential and opens a session.
//
// # ONE identifier, and it is a username
//
// Spec 027 FR-007, rewritten 2026-09-08: EVERY role signs in with a username,
// Super Admin included. The two-kinds rule — a username for four roles, an
// email address for the Super Admin — is withdrawn, and with it FR-017's email
// sign-in and the `users_exactly_one_identifier` CHECK (migration 000033).
//
// An email address presented here is refused like a wrong password (FR-018).
// It is a 401 rather than a 400 deliberately: a validation error naming the
// field would confirm that addresses are understood, and the refusal must
// disclose nothing about whether any account exists.
func (s *Service) SignIn(ctx context.Context, req SignInRequest, ip netip.Addr, userAgent string) (SignInResponse, error) {
	username := strings.TrimSpace(req.Username)

	if strings.TrimSpace(req.Email) != "" {
		// Burn the same work a real comparison would, so an address is not
		// distinguishable from a wrong password by timing either.
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(req.Password))
		s.log.WarnContext(ctx, "failed staff sign-in", "reason", "email presented as identifier")
		return SignInResponse{}, apperr.Unauthorized(apperr.CodeInvalidCredentials, invalidCredentialsMessage)
	}
	if username == "" || req.Password == "" {
		return SignInResponse{}, apperr.Unauthorized(apperr.CodeInvalidCredentials, invalidCredentialsMessage)
	}

	user, err := s.repo.GetByUsername(ctx, username)
	if errors.Is(err, ErrNotFound) {
		// Burn the same work a real comparison would, then fail identically.
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(req.Password))
		s.log.WarnContext(ctx, "failed staff sign-in", "reason", "unknown identifier")
		return SignInResponse{}, apperr.Unauthorized(apperr.CodeInvalidCredentials, invalidCredentialsMessage)
	}
	if err != nil {
		return SignInResponse{}, err
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(req.Password)); err != nil {
		s.log.WarnContext(ctx, "failed staff sign-in", "reason", "password mismatch", "user_id", user.ID.String())
		return SignInResponse{}, apperr.Unauthorized(apperr.CodeInvalidCredentials, invalidCredentialsMessage)
	}
	if !user.IsActive {
		s.log.WarnContext(ctx, "failed staff sign-in", "reason", "inactive account", "user_id", user.ID.String())
		return SignInResponse{}, apperr.Unauthorized(apperr.CodeInvalidCredentials, invalidCredentialsMessage)
	}

	session, credential, err := s.sessions.Issue(ctx, user.ID, ip, userAgent)
	if err != nil {
		return SignInResponse{}, err
	}

	// Resolved through the SAME path every subsequent request uses — with the
	// credential, exactly as a request would present it — rather than assembled
	// from what sign-in happens to know. If an account cannot resolve to an
	// actor — no active assignment, a deactivated organisation — then it cannot
	// do anything either, and letting it sign in would hand someone a session
	// that is refused by every route they try.
	actor, err := s.sessions.Resolve(ctx, credential)
	if err != nil {
		// The session was opened a moment ago; close it rather than leave a row
		// nobody will ever present.
		_ = s.sessions.End(ctx, session.ID)
		if errors.Is(err, ErrNoSession) || errors.Is(err, ErrUserInactive) || errors.Is(err, ErrOrgInactive) {
			s.log.WarnContext(ctx, "failed staff sign-in", "reason", "no active assignment", "user_id", user.ID.String())
			return SignInResponse{}, apperr.Unauthorized(apperr.CodeInvalidCredentials, invalidCredentialsMessage)
		}
		return SignInResponse{}, err
	}

	// Spec 027 FR-191: the user-management roster's LAST ACTIVE column reads
	// `users.last_login_at`, stamped here.
	//
	// It cannot read `sessions`: those rows are deleted past their expiry by the
	// sweeper, and cleared outright by a password reset (FR-051), a
	// role-and-scope move (FR-193), a delete (FR-192) and a self-service
	// password change (FR-050) — so a session-derived column is blank in normal
	// use rather than only at the edges.
	//
	// A failure here does NOT fail the sign-in. The column is a roster
	// convenience; refusing someone entry because a timestamp would not write is
	// a worse outcome than a stale timestamp.
	if err := s.repo.StampLogin(ctx, user.ID); err != nil {
		s.log.WarnContext(ctx, "could not stamp last_login_at", "user_id", user.ID.String(), "error", err.Error())
	}

	// NO TOKEN IS MINTED HERE any more (spec 030). Sign-in used to hand back a
	// JWT naming the session; it hands back the session's own credential
	// instead, and a client that wants a bearer token asks for one at
	// POST /auth/token against this live session (US4). One credential comes
	// out of proving a password, and it is the one the browser holds.
	return SignInResponse{
		SessionToken: credential,
		// As of NOW. With refresh on, the next use pushes it forward; nothing
		// but this response ever reports it, so a client that needs the current
		// end finds out by using the session.
		ExpiresAt: session.ExpiresAt,
		Actor:     actingContext(actor),
	}, nil
}

// IssueToken mints a stateless bearer token for a live session (spec 030 US4,
// constitution 10.0.0).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE SESSION IS RE-RESOLVED HERE, and that is the amendment's condition rather
// than caution.
//
// "Minted only against a LIVE session" has to be true at the moment of minting,
// not at the moment the request was authenticated. The two differ whenever a
// revocation lands in between — which is precisely the case this endpoint would
// otherwise turn into a fresh credential with a full lifetime ahead of it.
//
// Re-resolving also RENEWS the session, because resolving is refreshing. That is
// correct: asking for a token is using the session.
//
// The caller is the AUTHENTICATED group, so only a cookie reaches this. A
// bearer presented here is refused before it arrives, which is what makes "it
// MUST NOT refresh itself" structural rather than a check someone could delete.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) IssueToken(ctx context.Context, credential string) (TokenResponse, error) {
	actor, err := s.sessions.Resolve(ctx, credential)
	switch {
	case err == nil:
		// Fall through.
	case errors.Is(err, ErrNoSession), errors.Is(err, ErrUserInactive), errors.Is(err, ErrOrgInactive):
		// One answer for three causes, as everywhere else (FR-029).
		s.log.InfoContext(ctx, "staff token refused",
			"outcome", "no_live_session")
		return TokenResponse{}, apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	default:
		// The question could not be answered, so nothing is minted. Failing
		// closed here matters more than usual: what is being handed out is a
		// credential nothing can revoke.
		s.log.ErrorContext(ctx, "staff token unverifiable",
			"outcome", "resolver_error", "error", err.Error())
		return TokenResponse{}, apperr.Wrap(err, http.StatusServiceUnavailable,
			apperr.CodeAuthUnavailable, "Sign-in could not be verified right now.")
	}

	token, expiresAt, err := s.tokens.Mint(actor)
	if err != nil {
		return TokenResponse{}, err
	}

	// Recorded because it is the one credential this system cannot take back:
	// when a revoked staff member turns out to have kept access, this line is
	// what says for how long and to whom. The TOKEN itself never appears.
	s.log.InfoContext(ctx, "staff token issued",
		"user_id", actor.UserID.String(), "role", actor.RoleName,
		"expires_at", expiresAt.Format(time.RFC3339))

	return TokenResponse{Token: token, ExpiresAt: expiresAt}, nil
}

// actingContext projects the resolved actor onto the wire shape. Shared by
// sign-in and refresh so the two can never describe the same person
// differently.
func actingContext(actor Actor) ActingContext {
	return ActingContext{
		UserID:      actor.UserID,
		DisplayName: actor.DisplayName,
		Role:        actor.RoleName,
		ScopeKind:   actor.ScopeKind,
		EventID:     actor.EventID,
		TenantID:    actor.TenantID,
		BoothID:     actor.BoothID,

		OrganisationName: actor.OrganisationName,

		BrandPrimaryColor: actor.BrandPrimaryColor,
	}
}

// ChangePassword sets a new password for the signed-in user and ends every
// OTHER session they hold (FR-050).
//
// Every other session, not every session: signing someone out of the browser
// they are currently typing in would be a strange reward for good hygiene. The
// session doing the changing survives; the ones a shoulder-surfer might hold do
// not.
func (s *Service) ChangePassword(ctx context.Context, userID, sessionID uuid.UUID, current, next string) error {
	user, err := s.repo.GetByID(ctx, userID)
	if err != nil {
		return err
	}
	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(current)); err != nil {
		return apperr.Unauthorized(apperr.CodeInvalidCredentials, "Your current password is incorrect.")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(next), bcrypt.DefaultCost)
	if err != nil {
		return apperr.Internal(apperr.CodeInternal, "The password could not be changed.")
	}
	if err := s.repo.SetPassword(ctx, userID, string(hash)); err != nil {
		return err
	}

	ended, err := s.sessions.EndOthersFor(ctx, userID, sessionID)
	if err != nil {
		// The password IS changed at this point. Reporting failure would send
		// the user to change it again with a credential that no longer works,
		// so this is logged and the change stands — the old sessions remain,
		// which is the smaller of the two wrongs and is visible in the log.
		s.log.ErrorContext(ctx, "password changed but other sessions could not be ended",
			"user_id", userID.String(), "error", err.Error())
		return nil
	}
	s.log.InfoContext(ctx, "password changed", "user_id", userID.String(), "sessions_ended", len(ended))
	return nil
}

// Profile reads the signed-in user's own account for the profile page
// (FR-224).
//
// It takes the id from the caller rather than from a path parameter, because
// the session already names the subject — there is nothing to address and
// nothing to authorize beyond being signed in, which is why the route sits in
// the folder every role holds rather than under /admin or /super-admin.
//
// DELIBERATELY UNCACHED. Principle XIII permits caching a session's existence
// and expiry and nothing else, and `password_changed_at` changes DURING a
// session: a cached copy would render the old date immediately after the change
// that produced it, on the very screen that made it.
func (s *Service) Profile(ctx context.Context, userID uuid.UUID) (Profile, error) {
	return s.repo.GetProfile(ctx, userID)
}

// SignOut ends one session.
func (s *Service) SignOut(ctx context.Context, sessionID uuid.UUID) error {
	return s.sessions.End(ctx, sessionID)
}

// SessionTTL is how long a session lasts, so a caller setting a cookie can
// match its lifetime to the session's rather than guessing.
func (s *Service) SessionTTL() time.Duration { return s.sessions.ttl }
