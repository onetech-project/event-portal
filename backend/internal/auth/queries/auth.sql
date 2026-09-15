-- name: GetUserByUsername :one
-- Sign-in for EVERY role, Super Admin included (spec 027 FR-007, 2026-09-08).
-- GetUserByEmail was deleted with the email sign-in it served. Usernames are
-- globally unique, so this needs no event to disambiguate.
SELECT id, username, email, display_name, password_hash, is_active
FROM users
-- `deleted_at IS NULL` is what makes FR-192's delete stick. Without it a
-- soft-deleted account still signs in, which is the exact failure the column
-- exists to prevent and the one no screen would reveal.
WHERE username = $1 AND deleted_at IS NULL;

-- name: StampUserLogin :exec
-- Spec 027 FR-191: the roster's LAST ACTIVE column. Stamped at sign-in, because
-- `sessions` rows are swept on expiry and cleared by every reset, move and
-- delete, so a session-derived column is blank in normal use.
UPDATE users SET last_login_at = now() WHERE id = $1;

-- name: ResolveActor :one
-- ONE round trip per request. The middleware runs this before any business
-- logic, so a second query here would be a second round trip on every
-- authenticated request in the system -- which is why the granted routes come
-- back as an aggregated array rather than from a companion query.
--
-- Everything the authorization decision needs is in this row: whether the user
-- is active, whether their organisation is, what they are scoped to, and the
-- exact set of (method, path) pairs their role holds. Nothing here may be
-- cached (research.md decision 4): a revocation must take effect on the NEXT
-- request, and a cached actor is precisely a revocation that did not.
--
-- The session must be live AND unexpired. A JWT bearing this id grants nothing
-- on its own -- if this returns no row, the request is refused however valid
-- the signature was.
SELECT
    u.id            AS user_id,
    u.display_name,
    u.is_active     AS user_is_active,
    ur.role_id,
    r.name          AS role_name,
    ur.scope_kind,
    ur.event_id,
    ur.tenant_id,
    ur.booth_id,
    -- TRUE when the actor is not scoped to an organisation at all: an Admin,
    -- a Gate Keeper and a Super Admin have none to be deactivated.
    COALESCE(t.is_active, b.is_active, TRUE) AS org_is_active,
    -- The organisation the operator acts AS, which is what their workspace
    -- header names — "Booth Vape Saber", not the person (spec 027 FR-150).
    -- A projection of joins this query already makes, exactly like the brand
    -- colour below: no second round trip.
    --
    -- TWO nullable columns rather than one COALESCE, and that is a sqlc
    -- constraint rather than a style choice: `COALESCE(t.name, b.name)` has no
    -- non-null fallback, so it CAN be null — for an Admin, a Gate Keeper and a
    -- Super Admin, none of whom is scoped to an organisation — but sqlc infers
    -- COALESCE as non-nullable and generates a plain `string`. The scan then
    -- fails at runtime for exactly those three roles. A LEFT JOIN's own column
    -- is inferred nullable correctly, so the combining happens in Go.
    t.name AS tenant_name,
    b.name AS booth_name,
    s.expires_at,
    -- The acting event's brand colour, so a workspace can be branded without a
    -- second round trip. NULL for a Super Admin, who acts on no single event and
    -- therefore has no colour to wear — the same NULL an unbranded event gives,
    -- which is what keeps FR-057's unset case and A-29's Super Admin case one
    -- code path instead of two.
    e.brand_primary_color,
    -- 'METHOD path', the exact shape the middleware compares a request to.
    -- Folders are excluded here as well as by the seed, so a grouping row can
    -- never authorise anything even if one somehow reached role_permissions.
    ARRAY(
        SELECT p.method || ' ' || p.path
        FROM role_permissions rp
        JOIN permissions p ON p.id = rp.permission_id
        WHERE rp.role_id = ur.role_id AND p.method IS NOT NULL
    )::text[] AS granted_routes
FROM sessions s
-- A deleted account resolves to no actor, so its NEXT request is refused even
-- if a session outlived the delete (FR-031, FR-192).
JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
JOIN roles r ON r.id = ur.role_id
LEFT JOIN tenants t ON t.id = ur.tenant_id
LEFT JOIN booths b ON b.id = ur.booth_id
LEFT JOIN events e ON e.id = ur.event_id
WHERE s.id = $1 AND s.expires_at > now();

-- name: CreateSession :one
INSERT INTO sessions (user_id, expires_at, ip_address, user_agent)
VALUES ($1, $2, $3, $4)
RETURNING id, user_id, expires_at, created_at;

-- name: TouchSession :exec
UPDATE sessions SET last_used_at = now() WHERE id = $1;

-- name: DeleteSession :exec
-- Sign-out, and the row half of a revocation. The cached copy is deleted in the
-- same operation; a cached session outliving its row is the one failure this
-- design must not have.
DELETE FROM sessions WHERE id = $1;

-- name: DeleteUserSessions :many
-- Every session a user holds, ended at once. This is what a password change and
-- a deactivation both do -- the single mechanism that replaced `token_epoch`.
-- Returns the ids so the caller can evict each cached copy.
DELETE FROM sessions WHERE user_id = $1 RETURNING id;

-- name: DeleteUserSessionsExcept :many
-- A self-service password change keeps the session doing the changing and ends
-- every other one (FR-050): signing the user out of the browser they are
-- currently typing in would be a strange way to reward good hygiene.
DELETE FROM sessions WHERE user_id = $1 AND id <> $2 RETURNING id;

-- name: DeleteExpiredSessions :execrows
-- The sweeper, on the pattern of internal/payment/sweeper.go.
DELETE FROM sessions WHERE expires_at <= now();

-- name: GetUserByID :one
SELECT id, username, email, display_name, password_hash, is_active
FROM users
WHERE id = $1 AND deleted_at IS NULL;

-- name: SetUserPassword :exec
-- Named parameters, not positional: with $1 used in both SET and WHERE, sqlc
-- collapses them into one field and names it after the FIRST binding site —
-- producing a params struct with an `UpdatedBy` where the caller means an id.
UPDATE users
   SET password_hash = sqlc.arg(password_hash),
       -- Spec 027 FR-226. THE SAME STATEMENT as the hash, never a second one:
       -- two statements can diverge under failure and leave a stamp with no
       -- matching hash change, or the reverse.
       --
       -- STAMPING IT HERE COVERS EVERY PASSWORD WRITE IN THE SYSTEM, and that
       -- is why it is here rather than in the three callers. All three funnel
       -- through this query: the self-service change (repository.SetPassword,
       -- FR-050), the admin reset (lifecycle.ResetPassword, FR-051) and the
       -- edit dialog's proposed password (lifecycle's edit path, FR-196). A
       -- caller added later gets the stamp for free, which a per-caller
       -- approach could not promise.
       --
       -- NOTHING MAY AUTHORIZE AGAINST THIS COLUMN -- see its comment in
       -- SCHEMA.md and migration 000040. It renders one row on one screen.
       password_changed_at = now(),
       updated_at = now(),
       -- Self-service, so the user IS the updater. That is why this is the same
       -- id the WHERE names rather than a second parameter.
       -- Cast, because `updated_by` is nullable and sqlc would otherwise
       -- type this shared parameter as a NullUUID that the WHERE cannot take.
       updated_by = sqlc.arg(user_id)::uuid
 WHERE id = sqlc.arg(user_id);

-- name: GetProfile :one
-- Spec 027 FR-224: everything the profile page renders, for the caller's own
-- account. One round trip, no parameters but the user id -- the session names
-- the subject, so there is nothing to address.
--
-- FOUR OF THESE SIX FACTS ARE CARRIED BY NOTHING ELSE. `ActingContext` has the
-- display name, the role and the scope KIND; it does not have the username, the
-- email, the event's NAME or `password_changed_at`, and the console's cookies
-- have none of them either. That is why this query exists rather than the page
-- rendering from what the session already holds (research Decision 20).
--
-- It is deliberately NOT cached, and that is Principle XIII rather than a
-- preference: only a session's existence and expiry may be cached, and
-- `password_changed_at` changes DURING a session -- a cached copy would show
-- the old date immediately after the change that produced it.
SELECT
    u.username,
    u.display_name,
    -- Nullable, and stays nullable all the way to the wire: contact only, never
    -- a credential (A-19), so an account without one is ordinary rather than
    -- broken. The console renders the absence as "Not set".
    u.email,
    -- NULL means NEVER CHANGED SINCE ISSUE, not unknown (FR-226). The console
    -- renders it as "Never changed", which says the account still holds the
    -- password its creator generated and handed over.
    u.password_changed_at,
    -- The ID, not only the name, and the console's RoleBadge is why: it keys
    -- colour and glyph on `role_id` and never on `roles.name`, because renaming
    -- a role is a display change that must not alter behaviour. A badge keyed on
    -- the name loses its colour the day someone edits the row (FR-202, FR-205).
    ur.role_id,
    -- The name comes too, as the label fallback for a role outside the seeded
    -- five: the page shows what the server sent rather than nothing.
    r.name AS role_name,
    ur.scope_kind,
    -- The event's NAME, for the profile's scope sub-line. NULL for a Super
    -- Admin, who acts on no single event -- the same shape `brand_primary_color`
    -- takes in ResolveActor, and for the same reason. A LEFT JOIN's own column
    -- is inferred nullable correctly by sqlc; a COALESCE here would be inferred
    -- NOT NULL and fail the scan for exactly the role that has no event.
    e.name AS event_name
FROM users u
JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
JOIN roles r ON r.id = ur.role_id
LEFT JOIN events e ON e.id = ur.event_id
-- A deleted account has no profile, consistent with every other user read.
WHERE u.id = $1 AND u.deleted_at IS NULL;
