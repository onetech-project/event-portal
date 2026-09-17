package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"

	"github.com/manjo/ticketing/backend/internal/auth/authsql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/randcode"
)

// Staff account lifecycle (FR-041 to FR-054).
//
// ─────────────────────────────────────────────────────────────────────────────
// THERE IS NO INVITATION HERE, AND THAT IS THE DESIGN.
//
// No token, no acceptance step, no expiry, and NO EMAIL — this feature sends
// none to any staff member (FR-041, A-17). An account is created complete: the
// creator supplies the details, the system issues a password, and the creator
// reads it out once and hands it over.
//
// Two consequences follow and both are load-bearing. The password is disclosed
// EXACTLY ONCE and is never retrievable afterwards, only replaceable (FR-045) —
// which is why nothing in this file returns a stored one. And because every
// account begins with a password its creator has seen, every user must be able
// to replace it (FR-050), or no credential is ever theirs alone.
// ─────────────────────────────────────────────────────────────────────────────

// Role ids, seeded by migration 000019 and a schema contract.
//
// Resolved by id, never by name: renaming a role is a display change and must
// not alter behaviour, which is the same rule master_social_media states.
const (
	RoleTenant     int16 = 1
	RoleGameMaster int16 = 2
	RoleAdmin      int16 = 3
	RoleGateKeeper int16 = 4
	RoleSuperAdmin int16 = 5
)

// initialPasswordLength is how long an issued password is.
//
// It uses `randcode`'s unambiguous alphabet — no O/0, no I/1 — because this
// value is READ ALOUD or written on paper and handed over. A password a person
// mistypes from a slip is a support call, and the whole hand-over is out of
// band by design.
const initialPasswordLength = 12

// ErrUsernameTaken reports a username already in use. Usernames are globally
// unique (FR-009), because a username carries no event and sign-in has no way
// to disambiguate one.
var ErrUsernameTaken = errors.New("auth: username already taken")

// NewStaffUser is an account to create.
type NewStaffUser struct {
	// Username is the sign-in identifier, for EVERY role including Super Admin
	// (spec 027 FR-007, 2026-09-08). Required, and TYPED by the creating admin
	// rather than generated (FR-194).
	Username string

	// Email is optional and is NEVER a credential (A-19). It exists so an
	// organiser can reach a person, not so a person can sign in. It absorbed the
	// old `contact_email` when migration 000033 removed that column.
	Email string

	// Phone is optional contact detail, and carries the same warning for the
	// same reason: nothing authenticates on it (FR-181).
	Phone string

	// Password, when the console generated one and showed it before committing
	// (FR-045 as revised 2026-09-08, matching design node 1439-3886).
	//
	// EMPTY means "issue one here", which is what every non-wizard caller does
	// and what this always did. Supplied, it is still a SYSTEM-generated value —
	// the field that produced it is readonly and offers only reroll and copy —
	// so the rule that a creator never CHOOSES a credential is unchanged. It is
	// the same mechanism `StaffEdit.Password` already carries for FR-196; create
	// and edit now share one generator rather than having two.
	Password string

	DisplayName string

	RoleID    int16
	ScopeKind string
	EventID   *uuid.UUID
	TenantID  *uuid.UUID
	BoothID   *uuid.UUID
}

// CreatedStaffUser is what the creator is told back — INCLUDING the password,
// which is the only moment it exists outside a hash.
type CreatedStaffUser struct {
	ID          uuid.UUID
	Username    string
	Email       string
	DisplayName string
	RoleName    string

	// InitialPassword is disclosed exactly once (FR-045). It is not stored
	// anywhere in plaintext and cannot be re-read; a creator who loses it issues
	// a reset, which is a different password.
	InitialPassword string
}

// CreateStaffUser creates an account and its role assignment in ONE transaction.
//
// Both or neither. A user row with no assignment is an account that can sign in
// and reach nothing — the middleware fails closed, so it would resolve to an
// actor with no permissions and every request would be refused with no
// explanation. That is a worse state than the creation having failed.
func (s *Service) CreateStaffUser(ctx context.Context, author uuid.UUID, u NewStaffUser) (CreatedStaffUser, error) {
	if err := validateNewUser(u); err != nil {
		return CreatedStaffUser{}, err
	}

	// The console's password when it sent one, ours otherwise. Both paths end at
	// the same hash and the same disclosure — what differs is only WHERE the
	// value was generated, and the caller is refused below if theirs is too weak
	// to be one we would have issued.
	password := u.Password
	if password == "" {
		issued, err := randcode.New(initialPasswordLength)
		if err != nil {
			return CreatedStaffUser{}, fmt.Errorf("issue initial password: %w", err)
		}
		password = issued
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return CreatedStaffUser{}, fmt.Errorf("hash initial password: %w", err)
	}

	// A friendly refusal before the UNIQUE index produces an unfriendly one.
	// NOT the enforcement: two concurrent creations both pass this and one loses
	// at the index, which is why the violation is still handled below.
	if u.Username != "" {
		taken, err := s.repo.queries.CountLiveUsername(ctx, u.Username)
		if err != nil {
			return CreatedStaffUser{}, fmt.Errorf("check username: %w", err)
		}
		if taken > 0 {
			return CreatedStaffUser{}, usernameTaken(u.Username)
		}
	}

	var created CreatedStaffUser
	err = db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		q := s.repo.queries.WithTx(tx)

		row, err := q.CreateStaffUser(txCtx, authsql.CreateStaffUserParams{
			Username:     u.Username,
			Email:        optional(u.Email),
			Phone:        optional(u.Phone),
			DisplayName:  u.DisplayName,
			PasswordHash: string(hash),
			CreatedBy:    uuid.NullUUID{UUID: author, Valid: true},
		})
		if isUniqueViolation(err) {
			return usernameTaken(u.Username)
		}
		if err != nil {
			return fmt.Errorf("create staff user: %w", err)
		}

		if _, err := q.GrantRole(txCtx, authsql.GrantRoleParams{
			UserID:    row.ID,
			RoleID:    u.RoleID,
			ScopeKind: u.ScopeKind,
			EventID:   nullableUUID(u.EventID),
			TenantID:  nullableUUID(u.TenantID),
			BoothID:   nullableUUID(u.BoothID),
			GrantedBy: uuid.NullUUID{UUID: author, Valid: true},
		}); err != nil {
			return fmt.Errorf("grant role: %w", err)
		}

		created = CreatedStaffUser{
			ID:              row.ID,
			Username:        row.Username,
			Email:           strv(row.Email),
			DisplayName:     row.DisplayName,
			InitialPassword: password,
		}
		return nil
	})
	if err != nil {
		return CreatedStaffUser{}, err
	}
	return created, nil
}

// ResetPassword issues a new password and ENDS EVERY SESSION that user holds.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE SESSION DELETION IS THE REQUIREMENT, NOT A COURTESY (FR-051).
//
// "Invalidate the previous password" is not achieved by changing a hash: a
// signed-in workspace holds a session and never presents the password again, so
// without this the person whose credential was just reset carries on working
// indefinitely. Ending the sessions is what makes the reset take effect, and it
// takes effect on their NEXT REQUEST because the session is checked every time.
//
// Both in one transaction. A new hash with the old sessions alive is the state
// an admin resetting a compromised credential is specifically trying to leave.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) ResetPassword(ctx context.Context, target uuid.UUID) (string, error) {
	password, err := randcode.New(initialPasswordLength)
	if err != nil {
		return "", fmt.Errorf("issue password: %w", err)
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}

	err = db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		q := s.repo.queries.WithTx(tx)
		if err := q.SetUserPassword(txCtx, authsql.SetUserPasswordParams{
			UserID:       target,
			PasswordHash: string(hash),
		}); err != nil {
			return fmt.Errorf("set password: %w", err)
		}
		if _, err := q.DeleteUserSessions(txCtx, target); err != nil {
			return fmt.Errorf("end sessions: %w", err)
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return password, nil
}

// SetUserActive deactivates or reinstates a staff account (FR-053).
//
// Deactivation, never deletion: a user who awarded points must stay in the table
// or the ledger entries naming them stop resolving, and an audit trail with a
// missing author is not one.
//
// Deactivating does NOT end their sessions here, and that is deliberate rather
// than an oversight: the actor is resolved on every request and carries
// `UserIsActive`, so the middleware refuses them on their next request anyway.
// One mechanism, checked in one place.
func (s *Service) SetUserActive(ctx context.Context, author, target uuid.UUID, active bool) error {
	_, err := s.repo.queries.SetUserActive(ctx, authsql.SetUserActiveParams{
		ID:        target,
		IsActive:  active,
		UpdatedBy: uuid.NullUUID{UUID: author, Valid: true},
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.NotFound(apperr.CodeNotFound, "That user was not found.")
	}
	if err != nil {
		return fmt.Errorf("set user active: %w", err)
	}
	return nil
}

// StaffMember is one account as a roster shows it.
type StaffMember struct {
	ID       uuid.UUID
	Username string
	// Email and Phone are CONTACT DETAIL, never credentials (A-19, FR-181). Both
	// are optional and empty when nobody recorded one — a roster shows them as
	// absent rather than as blank cells. `Email` absorbed the old ContactEmail
	// when migration 000033 removed that column.
	Email       string
	Phone       string
	DisplayName string
	// RoleID is the SEEDED role id (SCHEMA.md §16), carried alongside the name
	// because the roster colours and icons each row by role (FR-205) and must
	// resolve it by ID. Migration 000019 gives the reason: renaming a role is a
	// display change and must not alter behaviour — a surface keyed on the NAME
	// would silently lose its colour the day someone edits `roles.name`.
	RoleID   int16
	RoleName string
	IsActive bool
	TenantID *uuid.UUID
	BoothID  *uuid.UUID
	// Assignment is the Tenant or Booth NAME (FR-191), empty for an Admin or a
	// Super Admin — neither is bound to one (FR-005), so the roster renders it
	// as absent rather than as a blank cell.
	Assignment string
	// LastLoginAt is `users.last_login_at`, NOT derived from `sessions`
	// (FR-191). nil until the account first signs in, which every freshly
	// created account is.
	LastLoginAt *time.Time
	// EventID and EventName are the Super Admin's cross-event column (FR-191).
	// nil for a Super Admin's own row: that role is bound to no event.
	EventID   *uuid.UUID
	EventName string
}

// ListStaff returns staff, optionally narrowed to one event and organisation.
//
// `eventID` is a POINTER because the two callers differ on exactly this: an
// Admin passes their own event and sees only it (FR-044); a Super Admin passes
// nil and sees every event (FR-043). That is the one structural difference
// between the two renderings of this surface, and making it a parameter rather
// than two queries is what keeps them from drifting.
func (s *Service) ListStaff(ctx context.Context, eventID, tenantID, boothID *uuid.UUID, roleID *int16, q ListQuery) ([]StaffMember, int64, error) {
	rows, err := s.repo.queries.ListStaff(ctx, authsql.ListStaffParams{
		EventID:   nullableUUID(eventID),
		TenantID:  nullableUUID(tenantID),
		BoothID:   nullableUUID(boothID),
		RoleID:    roleID,
		IsActive:  q.IsActive,
		Query:     searchNeedle(q.Query),
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list staff: %w", err)
	}

	out := make([]StaffMember, 0, len(rows))
	var matched int64
	for _, row := range rows {
		matched = row.Matched
		out = append(out, StaffMember{
			ID: row.ID, Username: row.Username, Email: strv(row.Email),
			Phone:       strv(row.Phone),
			DisplayName: row.DisplayName, RoleID: row.RoleID, RoleName: row.RoleName,
			IsActive: row.IsActive,
			TenantID: nullUUID(row.TenantID), BoothID: nullUUID(row.BoothID),
			Assignment:  row.AssignmentName,
			LastLoginAt: row.LastLoginAt,
			EventID:     nullUUID(row.EventID), EventName: strv(row.EventName),
		})
	}
	return out, matched, nil
}

// RoleCount is one card above the roster: a role and how many ACTIVE accounts
// hold it (FR-191).
type RoleCount struct {
	RoleID   int16
	RoleName string
	Active   int64
}

// CountStaffByRole backs the cards above the roster (FR-191).
//
// `eventID` nil spans every event, exactly as ListStaff's does — and a nil here
// is also what admits the Super Admin card, since that role is bound to no event
// and any per-event grouping returns zero for it (FR-005).
func (s *Service) CountStaffByRole(ctx context.Context, eventID *uuid.UUID) ([]RoleCount, error) {
	rows, err := s.repo.queries.CountStaffByRole(ctx, nullableUUID(eventID))
	if err != nil {
		return nil, fmt.Errorf("count staff by role: %w", err)
	}
	out := make([]RoleCount, 0, len(rows))
	for _, row := range rows {
		out = append(out, RoleCount{RoleID: row.RoleID, RoleName: row.RoleName, Active: row.ActiveAccounts})
	}
	return out, nil
}

// RequireStaffInEvent resolves a user an Admin is entitled to act on.
//
// The event scope is a WHERE clause, not a check the caller remembers. A user
// belonging to another event returns no row and is refused identically to one
// that does not exist — distinguishing them would make the refusal an existence
// oracle (FR-030).
func (s *Service) RequireStaffInEvent(ctx context.Context, eventID, target uuid.UUID) (StaffMember, error) {
	row, err := s.repo.queries.GetStaffUserInEvent(ctx, authsql.GetStaffUserInEventParams{
		ID: target, EventID: nullableUUID(&eventID),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return StaffMember{}, notInYourEvent("user")
	}
	if err != nil {
		return StaffMember{}, fmt.Errorf("get staff user: %w", err)
	}
	return StaffMember{
		ID: row.ID, Username: row.Username, Email: strv(row.Email),
		DisplayName: row.DisplayName, RoleName: row.RoleName, IsActive: row.IsActive,
	}, nil
}

// RequireStaffAnywhere is the Super Admin's unscoped resolution (FR-043).
//
// A separate method rather than an optional argument on the one above: an
// optional scope is one forgotten parameter away from letting an Admin address
// any user in the system, and this way the unscoped read has to be asked for by
// name.
func (s *Service) RequireStaffAnywhere(ctx context.Context, target uuid.UUID) (StaffMember, error) {
	row, err := s.repo.queries.GetStaffUserAnywhere(ctx, target)
	if errors.Is(err, pgx.ErrNoRows) {
		return StaffMember{}, apperr.NotFound(apperr.CodeNotFound, "That user was not found.")
	}
	if err != nil {
		return StaffMember{}, fmt.Errorf("get staff user: %w", err)
	}
	return StaffMember{
		ID: row.ID, Username: row.Username, Email: strv(row.Email),
		DisplayName: row.DisplayName, RoleName: row.RoleName, IsActive: row.IsActive,
	}, nil
}

// --- Validation ------------------------------------------------------------

func validateNewUser(u NewStaffUser) error {
	if strings.TrimSpace(u.DisplayName) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "A name is required.").
			WithData(map[string]string{"display_name": "A name is required."})
	}

	// ONE identifier, and it is the username — for every role including Super
	// Admin (spec 027 FR-007, rewritten 2026-09-08).
	//
	// This enforced `hasUsername == hasEmail` until then, mirroring the
	// `users_exactly_one_identifier` CHECK that migration 000033 drops. That
	// rule now REFUSES the ordinary case: `email` is optional contact
	// information (A-19), so an account supplying both a username and a
	// reachable-at address is correct and was being rejected with
	// `{"username":"required"}` — a message naming the field that WAS supplied.
	if strings.TrimSpace(u.Username) == "" {
		return apperr.BadRequest(apperr.CodeValidation,
			"A username is required.").
			WithData(map[string]string{"username": "A username is required."})
	}

	// A supplied password is optional, but if it comes it must be at least as
	// long as one we would have issued. The console generates exactly that
	// length; anything shorter arrived from something other than the wizard, and
	// accepting it would let this endpoint be the way around the length rule.
	if u.Password != "" && len(u.Password) < initialPasswordLength {
		tooShort := fmt.Sprintf("A password must be at least %d characters.", initialPasswordLength)
		return apperr.BadRequest(apperr.CodeValidation, tooShort).
			WithData(map[string]string{"password": tooShort})
	}
	return nil
}

// UsernameTaken reports whether a username is already claimed (spec 027 FR-204).
//
// Counts SOFT-DELETED accounts too, deliberately: a deleted account keeps its
// username (FR-192) because the ledger still names it, so handing that sign-in
// name to a different person would make the audit trail read as one person. The
// unique index is full rather than partial for the same reason, and this must
// agree with it.
func (s *Service) UsernameTaken(ctx context.Context, username string) (bool, error) {
	count, err := s.repo.queries.CountLiveUsername(ctx, username)
	if err != nil {
		return false, fmt.Errorf("check username: %w", err)
	}
	return count > 0, nil
}

func usernameTaken(username string) error {
	return apperr.Conflict(apperr.CodeValidation,
		fmt.Sprintf("The username %q is already taken. Usernames are unique across every event.", username)).
		// The sentence the console's username field already uses, so an
		// availability check and a refused create read the same.
		WithData(map[string]string{"username": "That username is already taken. Usernames are unique across every event."})
}

// forbidden is the refusal for an action a role may not take, worded so it does
// not disclose whether the subject exists.
func forbidden(message string) error {
	return apperr.New(http.StatusForbidden, apperr.CodeForbidden, message)
}

func strv(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// nullableUUID wraps an optional id for a query argument.
//
// The MIRROR of `nullUUID` in repository.go, which unwraps. Both directions are
// needed and their names say which is which — a single helper doing "whichever
// way round the caller meant" is how one of them silently becomes the other.
func nullableUUID(v *uuid.UUID) uuid.NullUUID {
	if v == nil {
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: *v, Valid: true}
}

// optional turns an empty string into SQL NULL. Empty and absent are the same
// thing for every column this file writes: a blank username is not a username.
func optional(s string) *string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	trimmed := strings.TrimSpace(s)
	return &trimmed
}

// StaffEdit is what the edit dialog can change (spec 027 FR-195).
//
// Full name and email are absent deliberately: that form carries the username,
// the phone, the role and the password control, and nothing else. The accepted
// consequence is that a display name mistyped at creation is corrected by
// deleting the account and making another (FR-195).
type StaffEdit struct {
	Username string
	Email    string
	Phone    string

	// Password, when the admin generated one in the dialog (FR-196).
	//
	// EMPTY leaves the credential alone. The value is a PROPOSAL until the
	// dialog commits — the screen shows it with a regenerate control and does
	// not apply it — so it arrives here with the rest of the edit rather than
	// through the reset endpoint, which applies immediately by design (FR-051).
	Password string

	// Role and scope, when the admin is MOVING the account (FR-193). RoleID nil
	// leaves the assignment alone; set, it revokes the live one and grants a new
	// one. TenantID or BoothID must accompany a tenant-or-booth role and must be
	// absent for an event-scoped one — the caller validates that, because it is
	// the same rule the wizard enforces and it belongs in one place.
	RoleID   *int16
	TenantID *uuid.UUID
	BoothID  *uuid.UUID
	EventID  *uuid.UUID
	Scope    string
}

// UpdateStaff edits an account and, when asked, MOVES it (FR-193, FR-195).
//
// ─────────────────────────────────────────────────────────────────────────────
// A MOVE RE-BINDS THE SAME ACCOUNT AND ENDS EVERY SESSION IT HOLDS.
//
// The username does NOT change with the move: the person signs in as before and
// the history they authored keeps pointing at them. This does not breach FR-052
// — that requirement bars one account HOLDING a role in a second scope, and
// after a move the account still carries exactly one role in exactly one scope.
// What FR-052 rules out is a move that ADDS.
//
// Ending the sessions is not optional. The credential names the OLD scope until
// it is replaced, so a cashier moved off a tenant whose open till keeps working
// is precisely the window FR-031 forbids.
//
// The revoke and the grant are one transaction with the session delete. The
// partial unique index `user_roles_one_active_per_user` is what makes a
// concurrent double-move safe; there is deliberately no read-then-write check in
// front of it.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) UpdateStaff(ctx context.Context, author, target uuid.UUID, edit StaffEdit) error {
	username := strings.TrimSpace(edit.Username)
	if username == "" {
		return apperr.BadRequest(apperr.CodeValidation, "A username is required.")
	}

	return db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		q := s.repo.queries.WithTx(tx)

		affected, err := q.UpdateStaffIdentity(txCtx, authsql.UpdateStaffIdentityParams{
			ID:        target,
			Username:  username,
			Email:     optional(edit.Email),
			Phone:     optional(edit.Phone),
			UpdatedBy: uuid.NullUUID{UUID: author, Valid: true},
		})
		if err != nil {
			if isUniqueViolation(err) {
				return usernameTaken(username)
			}
			return fmt.Errorf("update staff identity: %w", err)
		}
		if affected == 0 {
			return apperr.NotFound(apperr.CodeNotFound, "That user was not found.")
		}

		// FR-196: committing a proposed password replaces the old one and ends
		// every session it protected, exactly as a reset does — the difference is
		// only WHEN, not what.
		if edit.Password != "" {
			hash, err := bcrypt.GenerateFromPassword([]byte(edit.Password), bcrypt.DefaultCost)
			if err != nil {
				return fmt.Errorf("hash password: %w", err)
			}
			if err := q.SetUserPassword(txCtx, authsql.SetUserPasswordParams{
				UserID: target, PasswordHash: string(hash),
			}); err != nil {
				return fmt.Errorf("set password: %w", err)
			}
			if _, err := q.DeleteUserSessions(txCtx, target); err != nil {
				return fmt.Errorf("end sessions: %w", err)
			}
		}

		if edit.RoleID == nil {
			return nil
		}

		if err := q.RevokeUserRoles(txCtx, target); err != nil {
			return fmt.Errorf("revoke roles: %w", err)
		}
		if _, err := q.GrantRole(txCtx, authsql.GrantRoleParams{
			UserID:    target,
			RoleID:    *edit.RoleID,
			ScopeKind: edit.Scope,
			EventID:   nullableUUID(edit.EventID),
			TenantID:  nullableUUID(edit.TenantID),
			BoothID:   nullableUUID(edit.BoothID),
			GrantedBy: uuid.NullUUID{UUID: author, Valid: true},
		}); err != nil {
			return fmt.Errorf("grant role: %w", err)
		}

		// The old scope must stop working NOW, not at expiry (FR-031).
		if _, err := q.DeleteUserSessions(txCtx, target); err != nil {
			return fmt.Errorf("end sessions: %w", err)
		}
		return nil
	})
}

// DeleteStaff soft-deletes an account and ends its access (FR-192).
//
// SOFT, and not by preference: `tenant_transactions.recorded_by`,
// `visitor_point_ledger.created_by`, `uploads.created_by` and
// `user_roles.user_id` are all `NOT NULL … ON DELETE RESTRICT`, so PostgreSQL
// refuses to remove a cashier who has recorded one sale.
//
// Unlike DEACTIVATION, this ends sessions here. Deactivation does not need to —
// the middleware re-resolves `UserIsActive` on every request — but no flag the
// middleware already reads says "deleted", so the sessions go with the column.
func (s *Service) DeleteStaff(ctx context.Context, author, target uuid.UUID) error {
	return db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		q := s.repo.queries.WithTx(tx)

		affected, err := q.SoftDeleteUser(txCtx, authsql.SoftDeleteUserParams{ID: target, UpdatedBy: uuid.NullUUID{UUID: author, Valid: true}})
		if err != nil {
			return fmt.Errorf("soft delete user: %w", err)
		}
		if affected == 0 {
			// Already deleted and never existed answer identically: telling them
			// apart would make this an existence oracle (FR-029).
			return apperr.NotFound(apperr.CodeNotFound, "That user was not found.")
		}

		if _, err := q.DeleteUserSessions(txCtx, target); err != nil {
			return fmt.Errorf("end sessions: %w", err)
		}
		return nil
	})
}

// ActiveSuperAdmins counts the accounts that can still administer everything.
func (s *Service) ActiveSuperAdmins(ctx context.Context) (int64, error) {
	n, err := s.repo.queries.CountActiveSuperAdmins(ctx)
	if err != nil {
		return 0, fmt.Errorf("count super admins: %w", err)
	}
	return n, nil
}

// ScannerOption is one entry in the Attendance Overview's Scanner filter
// (spec 027 FR-268).
//
// AN ID AND A NAME, AND NOTHING ELSE. `StaffMember` carries a role, an
// assignment, `can_edit`, `can_delete` and a last-login time — a roster row,
// none of which a picker renders. Reusing it would put an account's editability
// on the wire for a control that only needs to name people.
type ScannerOption struct {
	ID   uuid.UUID `json:"id"`
	Name string    `json:"name"`
}

// ListScannerOptions returns the staff accounts a Scanner filter may offer:
// everyone on this event, plus every Super Admin, who is bound to no event and
// admits from a cross-event console (FR-268, FR-142).
//
// NOT A ROLE LIST, and that is the simplification. Predicting who CAN reach an
// admission control is the fragile part — a role gaining the gate route, or an
// account moving roles, silently leaves rows whose scanner the filter cannot
// name. "Staff on this event" cannot go out of date that way. The cost is that
// the list offers people who will never appear in the column, and choosing one
// returns an empty list — a true answer, and the same one a keeper who has not
// scanned yet gives.
//
// `eventID` NARROWS rather than gates. Nil answers every event, which is what
// the Super Admin's unfiltered list shows; the event Admin's copy always passes
// their own, so theirs is scoped by the session rather than by a choice.
//
// It lists them whether or not they have ever scanned. An operator filtering by
// a keeper who has admitted nobody should find that keeper and see an empty
// list — deriving the options from the tickets already scanned would hide
// exactly the person being checked on, which was offered and declined on
// 2026-09-14.
func (s *Service) ListScannerOptions(ctx context.Context, eventID *uuid.UUID, q ListQuery) ([]ScannerOption, int64, error) {
	rows, err := s.repo.queries.ListScannerOptions(ctx, authsql.ListScannerOptionsParams{
		EventID:   nullableUUID(eventID),
		Query:     searchNeedle(q.Query),
		RowLimit:  int32(q.Limit),
		RowOffset: int32(q.Offset),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list scanner options: %w", err)
	}

	out := make([]ScannerOption, 0, len(rows))
	var matched int64
	for _, row := range rows {
		matched = row.Matched
		out = append(out, ScannerOption{ID: row.ID, Name: row.DisplayName})
	}
	return out, matched, nil
}
