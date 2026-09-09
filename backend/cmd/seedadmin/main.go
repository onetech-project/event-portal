// Command seedadmin inserts (or updates) the local development SUPER ADMIN.
//
// It exists because there is no sign-up flow of any kind: the first account has
// to come from somewhere, and every other account is created by an operator who
// already holds one. Passwords are hashed with bcrypt here so no plaintext
// password is ever written to the database or to a SQL file.
//
// Usage:
//
//	go run ./cmd/seedadmin -email admin@example.com -password 'change-me'
//	go run ./cmd/seedadmin -email admin@example.com -password 'change-me' -username ops
//
// ─────────────────────────────────────────────────────────────────────────────
// IT SEEDS A SUPER ADMIN, WHICH IS TWO ROWS, NOT ONE.
//
// This wrote to `admins` until spec 027 replaced that table with `users` plus a
// role assignment and dropped it (migration 000019). The command then failed
// outright — `relation "admins" does not exist` — on the one path a fresh
// database has for creating its first account, and nothing noticed, because the
// acceptance suite seeds its own admin straight into `users`.
//
// A `users` row alone is not enough. Authorization matches each request against
// the permissions the actor's ROLE holds, so an account with no active
// assignment signs in successfully and is then refused everything — which looks
// like a broken deployment rather than a missing row.
// ─────────────────────────────────────────────────────────────────────────────
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"

	"github.com/manjo/ticketing/backend/pkg/config"
	"github.com/manjo/ticketing/backend/pkg/db"
)

const minPasswordLength = 12

// roleSuperAdmin is the seeded id from migration 000019, where the five roles
// are inserted with OVERRIDING SYSTEM VALUE precisely so their ids are a schema
// contract. Resolved by id rather than by name for the reason that migration
// gives: renaming a role must not change behaviour.
const roleSuperAdmin = 5

func main() {
	email := flag.String("email", "", "admin email address (required)")
	password := flag.String("password", "", "admin password (required)")
	// Spec 027 FR-007/FR-194: the Super Admin signs in by USERNAME like every
	// other role, and a username is chosen rather than generated. There is no
	// admin to choose one for the FIRST account, so this defaults to the email
	// local part — the same rule migration 000033 used to mint one for the
	// accounts that predate the change (FR-012).
	username := flag.String("username", "", "admin username (optional; defaults to the email local part)")
	flag.Parse()

	if err := run(strings.ToLower(strings.TrimSpace(*email)), *password,
		strings.ToLower(strings.TrimSpace(*username))); err != nil {
		fmt.Fprintln(os.Stderr, "seedadmin:", err)
		os.Exit(1)
	}
}

func run(email, password, username string) error {
	if email == "" || password == "" {
		return errors.New("both -email and -password are required")
	}
	if len(password) < minPasswordLength {
		return fmt.Errorf("password must be at least %d characters", minPasswordLength)
	}

	if err := config.LoadDotEnv(); err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	if username == "" {
		username = UsernameFor(email)
	}

	if err := Seed(ctx, pool, username, email, password); err != nil {
		return err
	}

	// The username is printed, not the email, because the username is what they
	// now TYPE (FR-007, FR-016). Nothing in this system emails anyone (A-17), so
	// stdout here is the only place a fresh deployment learns its credential.
	fmt.Printf("super admin %s is ready — sign in with the USERNAME %q, not the email\n", email, username)
	return nil
}

// Seed writes the Super Admin and its role assignment.
//
// Split from `run` so a test can drive it against a pool without going through
// configuration loading — the bug this replaced was a wrong TABLE NAME, which
// only a test that actually writes to the database can catch.
// `db.Beginner` rather than a concrete pool: it is the interface `db.InTx`
// already takes, and it lets a test hand in the shared test pool without this
// command depending on pgxpool at all.
func Seed(ctx context.Context, pool db.Beginner, username, email, password string) error {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("hash password: %w", err)
	}

	// Both rows or neither. An account without its role assignment is the worst
	// outcome available here: it signs in and is refused every request, which
	// reads as a broken deployment rather than as an unfinished one.
	return db.InTx(ctx, pool, func(txCtx context.Context, tx pgx.Tx) error {
		// Upsert so re-running the command rotates the password rather than
		// failing on the unique username constraint.
		//
		// ─────────────────────────────────────────────────────────────────────
		// THE CONFLICT TARGET IS `username`, AND IT HAS TO BE.
		//
		// This said `ON CONFLICT (email)` until spec 027's 2026-09-08 identity
		// change. Migration 000033 drops `users_email_key`, and `ON CONFLICT`
		// requires a unique index to arbitrate on — so the old form does not
		// merely rotate the wrong row, it fails outright with "no unique or
		// exclusion constraint matching the ON CONFLICT specification" on the
		// one command a fresh database cannot do without.
		//
		// `email` is now optional, non-unique CONTACT information (A-19) and is
		// carried on the row rather than identifying it.
		// ─────────────────────────────────────────────────────────────────────
		var id uuid.UUID
		if err := tx.QueryRow(txCtx, `
			INSERT INTO users (username, email, display_name, password_hash)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (username) DO UPDATE
			SET password_hash = EXCLUDED.password_hash,
			    email         = EXCLUDED.email,
			    updated_at    = now()
			RETURNING id`,
			username, email, displayNameFor(email), string(hash),
		).Scan(&id); err != nil {
			return fmt.Errorf("upsert user: %w", err)
		}

		// GLOBAL scope with no event: `user_roles_scope_columns_match_kind`
		// requires exactly that for a Super Admin, and the role's own scope_kind
		// must agree via user_roles_role_scope_fkey.
		//
		// Guarded by the existing ACTIVE assignment rather than upserted:
		// `user_roles_one_active_per_user` is a partial unique index, so there
		// is no constraint for ON CONFLICT to name. Re-running therefore rotates
		// the password and leaves the assignment — and its granted_at — alone.
		if _, err := tx.Exec(txCtx, `
			INSERT INTO user_roles (user_id, role_id, scope_kind)
			SELECT $1, $2, 'GLOBAL'
			WHERE NOT EXISTS (
				SELECT 1 FROM user_roles
				WHERE user_id = $1 AND revoked_at IS NULL
			)`,
			id, roleSuperAdmin,
		); err != nil {
			return fmt.Errorf("grant super admin role: %w", err)
		}
		return nil
	})
}

// displayNameFor takes the email's local part, exactly as migration 000019 did
// for the accounts it carried over. `users.display_name` is NOT NULL and the
// command takes no flag for it — a required flag for a label nobody chose would
// be friction on the one command a fresh database cannot do without.
func displayNameFor(email string) string {
	if at := strings.Index(email, "@"); at > 0 {
		return email[:at]
	}
	return email
}

// UsernameFor derives a username from an email local part, matching the rule
// migration 000033 used to mint one for every account that predated
// username-only sign-in (FR-012).
//
// Kept in step with that migration deliberately: an operator who seeds an
// account with the same address a migrated one had should land on the same
// name, and two rules that are meant to agree will not stay in agreement unless
// they are written to.
func UsernameFor(email string) string {
	local := strings.ToLower(displayNameFor(email))

	var b strings.Builder
	for _, r := range local {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
			b.WriteRune(r)
		}
	}

	// An all-punctuation local part strips to nothing, and `username` is NOT
	// NULL: an empty string would satisfy the column and be unusable.
	name := b.String()
	if name == "" {
		name = "admin"
	}
	// VARCHAR(100), with room for a caller's disambiguating suffix.
	if len(name) > 90 {
		name = name[:90]
	}
	return name
}
