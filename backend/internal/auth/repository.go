package auth

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/manjo/ticketing/backend/internal/auth/authsql"
)

// Repository is the only place that talks to the identity tables.
type Repository struct {
	queries *authsql.Queries
}

// NewRepository builds a repository over a pool or any other DBTX.
func NewRepository(dbtx authsql.DBTX) *Repository {
	return &Repository{queries: authsql.New(dbtx)}
}

// StampLogin records a successful sign-in on the account (spec 027 FR-191).
//
// The user-management roster's LAST ACTIVE column reads this rather than
// `sessions`, whose rows are swept on expiry and cleared by every password
// reset, role move and delete.
func (r *Repository) StampLogin(ctx context.Context, id uuid.UUID) error {
	if err := r.queries.StampUserLogin(ctx, id); err != nil {
		return fmt.Errorf("stamp last login: %w", err)
	}
	return nil
}

// GetByUsername looks up any staff account. Every role signs in by username
// (spec 027 FR-007, 2026-09-08).
func (r *Repository) GetByUsername(ctx context.Context, username string) (User, error) {
	row, err := r.queries.GetUserByUsername(ctx, username)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, fmt.Errorf("get user by username: %w", err)
	}
	return User{
		ID: row.ID, Username: row.Username, Email: row.Email,
		DisplayName: row.DisplayName, PasswordHash: row.PasswordHash, IsActive: row.IsActive,
	}, nil
}

// ResolveActorByToken answers "who is this request, and what may it do" in one
// query — and, since spec 030, refreshes the session in the same one.
//
// It runs on every authenticated request, so its cost is the cost of the whole
// authorization layer — hence one round trip rather than an actor query plus a
// permissions query, and hence refresh folded in rather than added beside it.
// Its result MUST NOT be cached: a revoked session has to stop working on the
// very next request, and a cached actor is exactly the window that would not
// close.
//
// It is keyed on the HASH of what the client presented. The caller hashes the
// presentation; nothing here ever sees the credential, and nothing anywhere
// stores it.
//
// The policy travels INTO the statement rather than being applied around it, so
// the database's clock decides both "is this live" and "has the update age
// passed". Refresh cannot therefore resurrect an expired session, and no clock
// skew between this process and PostgreSQL can put them on opposite sides of a
// boundary.
//
// A missing row is ErrNoSession and nothing more specific. Revoked, expired,
// unknown and malformed are the same answer on purpose.
func (r *Repository) ResolveActorByToken(ctx context.Context, hash []byte, policy RefreshPolicy) (Actor, error) {
	row, err := r.queries.ResolveActor(ctx, authsql.ResolveActorParams{
		TokenHash:      hash,
		RefreshEnabled: policy.Enabled,
		// Seconds, because a Go duration has no PostgreSQL equivalent sqlc can
		// infer; `make_interval` turns them back into intervals in the query.
		LifetimeSeconds:  policy.TTL.Seconds(),
		UpdateAgeSeconds: policy.UpdateAge.Seconds(),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return Actor{}, ErrNoSession
	}
	if err != nil {
		return Actor{}, fmt.Errorf("resolve actor: %w", err)
	}

	granted := make(map[string]struct{}, len(row.GrantedRoutes))
	for _, g := range row.GrantedRoutes {
		granted[g] = struct{}{}
	}

	return Actor{
		SessionID:    row.SessionID,
		UserID:       row.UserID,
		DisplayName:  row.DisplayName,
		RoleID:       row.RoleID,
		RoleName:     row.RoleName,
		ScopeKind:    row.ScopeKind,
		EventID:      nullUUID(row.EventID),
		TenantID:     nullUUID(row.TenantID),
		BoothID:      nullUUID(row.BoothID),
		UserIsActive: row.UserIsActive,
		OrgIsActive:  row.OrgIsActive,
		// Exactly one can be set — scope_kind decides, and the CHECK on
		// user_roles enforces it — so the first non-nil is the answer.
		OrganisationName:  firstNonNil(row.TenantName, row.BoothName),
		BrandPrimaryColor: row.BrandPrimaryColor,
		SessionExpiresAt:  row.ExpiresAt,
		granted:           granted,
	}, nil
}

// CreateSession opens a session against the hash of a credential the caller has
// already minted.
//
// The HASH is the parameter, never the credential: this layer cannot leak what
// it is not given, and the mint-and-hash pair stays in one place
// (NewSessionCredential) so the two halves cannot come from different values.
//
// `expiresAt` arrives computed because which lifetime applies is a
// configuration question — the sliding TTL when refresh is on, the access TTL
// when it is off — and that belongs with the policy rather than here or in SQL.
func (r *Repository) CreateSession(ctx context.Context, userID uuid.UUID, expiresAt time.Time, hash []byte, ip netip.Addr, userAgent string) (Session, error) {
	var addr *netip.Addr
	if ip.IsValid() {
		addr = &ip
	}
	row, err := r.queries.CreateSession(ctx, authsql.CreateSessionParams{
		UserID:    userID,
		ExpiresAt: expiresAt,
		TokenHash: hash,
		IpAddress: addr,
		UserAgent: &userAgent,
	})
	if err != nil {
		return Session{}, fmt.Errorf("create session: %w", err)
	}
	return Session{
		ID: row.ID, UserID: row.UserID, ExpiresAt: row.ExpiresAt, CreatedAt: row.CreatedAt,
	}, nil
}

// Touch records that a session was used. Best-effort by design: a failure here
// costs an accurate "last seen" column and must never refuse a request that the
// authorization decision already allowed.
func (r *Repository) Touch(ctx context.Context, sessionID uuid.UUID) error {
	if err := r.queries.TouchSession(ctx, sessionID); err != nil {
		return fmt.Errorf("touch session: %w", err)
	}
	return nil
}

// EndSession signs one session out.
func (r *Repository) EndSession(ctx context.Context, sessionID uuid.UUID) error {
	if err := r.queries.DeleteSession(ctx, sessionID); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// EndUserSessions ends every session a user holds and returns their ids so the
// caller can evict each cached copy. This one operation covers revocation,
// deactivation and a password change — it is what replaced `token_epoch`.
func (r *Repository) EndUserSessions(ctx context.Context, userID uuid.UUID) ([]uuid.UUID, error) {
	ids, err := r.queries.DeleteUserSessions(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("delete user sessions: %w", err)
	}
	return ids, nil
}

// EndOtherUserSessions ends every session a user holds EXCEPT the one given.
// A self-service password change uses this: signing someone out of the browser
// they are currently typing in would be a strange reward for good hygiene.
func (r *Repository) EndOtherUserSessions(ctx context.Context, userID, keep uuid.UUID) ([]uuid.UUID, error) {
	ids, err := r.queries.DeleteUserSessionsExcept(ctx, authsql.DeleteUserSessionsExceptParams{UserID: userID, ID: keep})
	if err != nil {
		return nil, fmt.Errorf("delete other user sessions: %w", err)
	}
	return ids, nil
}

// SweepExpiredSessions removes sessions past their expiry, on the pattern of
// internal/payment/sweeper.go. Expired sessions already fail to resolve, so
// this reclaims space rather than enforcing anything.
func (r *Repository) SweepExpiredSessions(ctx context.Context) (int64, error) {
	n, err := r.queries.DeleteExpiredSessions(ctx)
	if err != nil {
		return 0, fmt.Errorf("sweep expired sessions: %w", err)
	}
	return n, nil
}

func nullUUID(v uuid.NullUUID) *uuid.UUID {
	if !v.Valid {
		return nil
	}
	id := v.UUID
	return &id
}

// GetByID looks up an account by its id, for a caller that already knows who
// the request is.
func (r *Repository) GetByID(ctx context.Context, id uuid.UUID) (User, error) {
	row, err := r.queries.GetUserByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, fmt.Errorf("get user by id: %w", err)
	}
	return User{
		ID: row.ID, Username: row.Username, Email: row.Email,
		DisplayName: row.DisplayName, PasswordHash: row.PasswordHash, IsActive: row.IsActive,
	}, nil
}

// GetProfile reads everything the profile page renders, for one account
// (spec 027 FR-224).
//
// Separate from GetByID rather than an extension of it: that one exists to
// authenticate — it carries the password hash and nothing about scope — and
// widening it would put a credential hash on the path of a read that renders a
// screen.
func (r *Repository) GetProfile(ctx context.Context, id uuid.UUID) (Profile, error) {
	row, err := r.queries.GetProfile(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Profile{}, ErrNotFound
	}
	if err != nil {
		return Profile{}, fmt.Errorf("get profile: %w", err)
	}
	return Profile{
		Username:          row.Username,
		DisplayName:       row.DisplayName,
		Email:             row.Email,
		RoleID:            row.RoleID,
		Role:              row.RoleName,
		ScopeKind:         row.ScopeKind,
		EventName:         row.EventName,
		PasswordChangedAt: row.PasswordChangedAt,
	}, nil
}

// SetPassword replaces a user's password hash. The caller is responsible for
// ending the sessions that should not survive it.
//
// It also stamps `password_changed_at` — in the query, not here, so that every
// caller gets it (FR-226). See queries/auth.sql.
func (r *Repository) SetPassword(ctx context.Context, id uuid.UUID, hash string) error {
	if err := r.queries.SetUserPassword(ctx, authsql.SetUserPasswordParams{UserID: id, PasswordHash: hash}); err != nil {
		return fmt.Errorf("set password: %w", err)
	}
	return nil
}

// firstNonNil returns the first pointer that is set, or nil.
//
// Exactly one of a user_roles row's organisation columns can be populated —
// `user_roles_scope_columns_match_kind` enforces it — so "first set" is "the
// one", not a guess about precedence.
func firstNonNil(values ...*string) *string {
	for _, v := range values {
		if v != nil {
			return v
		}
	}
	return nil
}
