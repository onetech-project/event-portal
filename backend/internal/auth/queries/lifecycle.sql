-- Staff account lifecycle (spec 027 FR-041 to FR-054).
--
-- There is NO invitation, no acceptance token and no expiry in this file, and
-- that absence is the requirement rather than an omission (FR-041, A-17). An
-- account is created complete, with a password its creator sees exactly once and
-- hands over out of band. Nothing here sends email; nothing here can.

-- name: CreateStaffUser :one
-- One account, ONE identifier: the username, held by every role including Super
-- Admin (spec 027 FR-007, rewritten 2026-09-08) and TYPED by the creating admin
-- rather than generated (FR-194). It is REQUIRED, not one of two shapes -- the
-- `users_exactly_one_identifier` CHECK that admitted the other shape is dropped
-- by migration 000033.
--
-- `email` is optional contact detail and NEVER a credential (A-19). It absorbed
-- the old `contact_email`, which 000033 removed: two address columns existed
-- only because one of them was a credential.
--
-- `phone` is optional contact detail (FR-181), NULL when nobody recorded one.
INSERT INTO users (username, email, phone, display_name, password_hash, created_by)
VALUES (sqlc.arg('username')::varchar, sqlc.narg('email')::varchar,
        sqlc.narg('phone')::varchar, $1, $2, $3)
RETURNING id, username, email, display_name, is_active, created_at;

-- name: GrantRole :one
-- The assignment that makes an account mean something.
--
-- `scope_kind` is denormalised from `roles` and the composite FK forces the two
-- to agree, so a caller cannot bind a Tenant role to a booth. The CHECK then
-- forces the right scope column to be the populated one. Neither is expressible
-- as a plain table CHECK, which is why both exist.
INSERT INTO user_roles (user_id, role_id, scope_kind, event_id, tenant_id, booth_id, granted_by)
VALUES ($1, $2, $3,
        sqlc.narg('event_id')::uuid,
        sqlc.narg('tenant_id')::uuid,
        sqlc.narg('booth_id')::uuid,
        $4)
RETURNING id, granted_at;

-- name: ListStaff :many
-- The staff of one organisation, or of one event.
--
-- Filters are optional so one query serves the tenant roster, the booth roster
-- and the event-wide list rather than three near-identical siblings that could
-- drift on the event scope -- which is the one filter that is NOT optional.
--
-- Revoked assignments are excluded, not deleted: an assignment that granted
-- points in the past stays readable to explain the ledger (FR-054).
--
-- Searched and paged by the server (FR-174). `query` covers this list's own
-- searchable columns: the DISPLAY NAME and the EMAIL.
--
-- REVERSED 2026-09-08 by spec 027 FR-191, which declares this list's search set
-- as full name and email, and NOT the username. This comment argued the exact
-- opposite — username and display name, "deliberately not the email" — and the
-- direction of 2026-09-08 overrides it. FR-174 requires every admin list to
-- declare which of its own columns it searches; FR-191 is that declaration.
--
-- ONE query serves THREE rosters (user management, a tenant's Team & Access, a
-- booth's staff list) through the tenant_id/booth_id filters, so this search set
-- is all three of theirs and they cannot drift apart.
-- ASSIGNMENT is the Tenant or the Booth NAME, not its id (FR-191): the roster
-- renders a name and resolving ids client-side would be a second round trip per
-- row. It is absent for an Admin or a Super Admin, neither of which is bound to
-- one -- that is FR-005, not a missing join.
--
-- LAST ACTIVE reads `users.last_login_at`, never `sessions` (FR-191): session
-- rows are swept on expiry and cleared by every reset, move and delete, so a
-- session-derived column is blank in normal use.
--
-- The EVENT is named for the Super Admin's cross-event list, which is the one
-- structural difference between the two renderings of this surface (FR-191).
-- The Admin's list passes its own event and ignores the column.
SELECT u.id, u.username, u.email, u.phone,
       u.display_name, u.is_active, u.created_at, u.last_login_at,
       r.id AS role_id, r.name AS role_name, ur.scope_kind, ur.tenant_id, ur.booth_id,
       -- COALESCE to '' rather than leaving it NULL: sqlc types a bare
       -- COALESCE as NOT NULL, which would scan a NULL into a Go string and
       -- fail at runtime for every Admin and Gate Keeper row -- the two roles
       -- that are bound to no tenant or booth. Empty means "no assignment" and
       -- the roster renders it as absent (FR-191).
       COALESCE(t.name, b.name, '')::text AS assignment_name,
       ur.event_id, e.name AS event_name,
       count(*) OVER ()::bigint AS matched
FROM users u
JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
JOIN roles r ON r.id = ur.role_id
LEFT JOIN tenants t ON t.id = ur.tenant_id
LEFT JOIN booths b ON b.id = ur.booth_id
LEFT JOIN events e ON e.id = ur.event_id
-- FR-192: a soft-deleted account appears on NO roster, and under none of the
-- All / Active / Inactive tabs. Deleted is not Inactive.
WHERE u.deleted_at IS NULL
  -- The event scope is optional HERE and only here: the Super Admin's list
  -- spans every event (FR-043) while an Admin's is confined to their own
  -- (FR-044). The handler decides which by passing an event or NULL; a caller
  -- that forgets is the one mistake this cannot catch, so the two handlers are
  -- the only callers and both are explicit.
  AND (sqlc.narg('event_id')::uuid IS NULL OR ur.event_id = sqlc.narg('event_id')::uuid)
  AND (sqlc.narg('tenant_id')::uuid IS NULL OR ur.tenant_id = sqlc.narg('tenant_id')::uuid)
  AND (sqlc.narg('booth_id')::uuid IS NULL OR ur.booth_id = sqlc.narg('booth_id')::uuid)
  -- Status: absent means ALL. An unrecognised value is ignored rather than
  -- refused, exactly as the tenant and booth lists do -- a filter is a view, and
  -- answering a stale bookmark with an error turns it into a broken page.
  AND (sqlc.narg('is_active')::bool IS NULL OR u.is_active = sqlc.narg('is_active')::bool)
  AND (sqlc.narg('role_id')::smallint IS NULL OR ur.role_id = sqlc.narg('role_id')::smallint)
  AND (sqlc.narg('query')::text IS NULL
       OR u.display_name ILIKE '%' || sqlc.narg('query')::text || '%'
       OR u.email ILIKE '%' || sqlc.narg('query')::text || '%')
ORDER BY u.display_name
LIMIT sqlc.arg('row_limit')::int OFFSET sqlc.arg('row_offset')::int;

-- name: CountStaffByRole :many
-- The per-role ACTIVE-ACCOUNT cards above the roster (FR-191).
--
-- `is_active = true AND deleted_at IS NULL`: a deactivated account is excluded
-- and a deleted one is counted nowhere. The two states are easy to conflate and
-- this is the assertion worth writing.
--
-- Scoped like the list above: an event for the Admin's three cards, NULL for the
-- Super Admin's, whose fourth card counts Super Admins -- who belong to no event
-- at all (FR-005) and would return zero under any per-event grouping.
SELECT r.id AS role_id, r.name AS role_name, count(*)::bigint AS active_accounts
FROM users u
JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
JOIN roles r ON r.id = ur.role_id
WHERE u.deleted_at IS NULL
  AND u.is_active = TRUE
  -- NO escape for GLOBAL-scoped roles here, deliberately. A Super Admin's
  -- assignment carries no event, so passing an event excludes them by itself --
  -- which is exactly right: the Admin's workspace shows THREE cards and no
  -- Super Admin card (FR-191). An `OR scope_kind = 'GLOBAL'` would hand an event
  -- Admin a count of accounts they can neither see nor act on.
  AND (sqlc.narg('event_id')::uuid IS NULL OR ur.event_id = sqlc.narg('event_id')::uuid)
GROUP BY r.id, r.name
ORDER BY r.id;

-- name: GetStaffUserInEvent :one
-- One staff user, addressed by (id, event_id).
--
-- Never by id alone. An Admin acts on their own event (FR-044), and naming
-- another event's user must be refused (FR-030) -- so the unsafe version does
-- not exist in this file to be called by accident.
SELECT u.id, u.username, u.email, u.display_name, u.is_active,
       r.name AS role_name, ur.event_id
FROM users u
JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
JOIN roles r ON r.id = ur.role_id
WHERE u.id = $1 AND u.deleted_at IS NULL AND ur.event_id = $2;

-- name: GetStaffUserAnywhere :one
-- The Super Admin's unscoped read (FR-043).
--
-- Deliberately a SEPARATE statement rather than a nullable event filter on the
-- one above. A filter that disappears when NULL is one forgotten argument away
-- from letting an Admin address any user in the system; two statements make the
-- unscoped read something a caller has to ask for by name.
SELECT u.id, u.username, u.email, u.display_name, u.is_active,
       r.name AS role_name, ur.event_id
FROM users u
JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
JOIN roles r ON r.id = ur.role_id
WHERE u.id = $1 AND u.deleted_at IS NULL;

-- name: SetUserActive :one
-- Deactivation, never deletion. A user who awarded points stays in the table so
-- the ledger entries naming them still resolve (FR-053, FR-054).
UPDATE users
   SET is_active = $2, updated_at = now(), updated_by = $3
 WHERE id = $1
RETURNING id, is_active;

-- name: CountLiveUsername :one
-- Whether a username is taken, for a friendly refusal before the UNIQUE
-- constraint produces an unfriendly one.
--
-- It is NOT the enforcement: two concurrent creations both pass this and one
-- loses at the index, which is correct and is why the caller must still handle
-- the violation. Globally scoped, because a username carries no event (FR-009).
--
-- DELIBERATELY COUNTS SOFT-DELETED ROWS TOO (FR-192). A deleted account keeps
-- its username: the ledger still names it, so handing that sign-in name to a
-- different person would make the audit trail read as one person. The unique
-- index is FULL rather than partial for the same reason, and this pre-check
-- must agree with it — a friendlier answer here than the index gives would
-- promise a name the INSERT then refuses.
SELECT count(*)::bigint FROM users WHERE username = $1;

-- name: SoftDeleteUser :execrows
-- Spec 027 FR-192. The row SURVIVES: every column naming a user as an author is
-- `NOT NULL ... ON DELETE RESTRICT`, so a hard delete of anyone who recorded a
-- sale is refused by the database, and nulling those authors would contradict
-- FR-113 and weaken Principle XI.
--
-- Idempotent by the `deleted_at IS NULL` guard, which also makes the affected-row
-- count meaningful: 0 means "already gone or never here", and the caller answers
-- both the same way rather than distinguishing them into an existence oracle.
UPDATE users
   SET deleted_at = now(), updated_at = now(), updated_by = sqlc.narg('updated_by')::uuid
 WHERE id = $1 AND deleted_at IS NULL;

-- name: UpdateStaffIdentity :execrows
-- Spec 027 FR-194/FR-195: the username and the contact details an admin edits.
--
-- The username is TYPED, so it can collide -- with an account on another event
-- the acting admin cannot see, and with a SOFT-DELETED one whose name stays
-- reserved (FR-192). Both surface as `users_username_key`, which the caller
-- translates; there is no pre-check that can close the race.
--
-- Full name and email are not editable from that form, but `email` is written
-- here because the CREATE path and this one share the column and a later
-- direction may open it; passing the existing value is a no-op.
UPDATE users
   SET username   = sqlc.arg('username')::varchar,
       email      = sqlc.narg('email')::varchar,
       phone      = sqlc.narg('phone')::varchar,
       updated_at = now(),
       updated_by = sqlc.narg('updated_by')::uuid
 WHERE id = $1 AND deleted_at IS NULL;

-- name: RevokeUserRoles :exec
-- Half of FR-193's move. Revocation is a TIMESTAMP, not a delete: the row saying
-- this person was a Game Master at Booth X survives the move and keeps
-- explaining the awards they granted (FR-054).
UPDATE user_roles
   SET revoked_at = now()
 WHERE user_id = $1 AND revoked_at IS NULL;

-- name: CountActiveSuperAdmins :one
-- Guards FR-197's self-delete bar at the population level. No console surface
-- creates a Super Admin (FR-190), so emptying the role is not recoverable from
-- inside the product.
SELECT count(*)::bigint
  FROM users u
  JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
 WHERE u.deleted_at IS NULL AND u.is_active = TRUE AND ur.role_id = 5;

-- name: ListScannerOptions :many
-- WHO could appear in the Attendance Overview's Scanner column (spec 027
-- FR-268, research Decision 25).
--
-- THE EVENT IS OPTIONAL, AND NARROWS RATHER THAN GATES (decided 2026-09-14).
-- With none, this answers every event-scoped scanner on every event plus every
-- super admin — matching the rest of the Super Admin's workspace, where an
-- absent filter means "all". The event Admin's copy always passes their own, so
-- theirs is narrowed by the session rather than by a choice they could change.
--
-- EVERY STAFF ACCOUNT, NOT A ROLE LIST (simplified 2026-09-14).
--
-- It filtered on roles twice before settling here: first Gate Keeper alone, then
-- Gate Keeper + Admin + Super Admin. Both were attempts to predict who CAN reach
-- an admission control, and the prediction is the fragile part — a role gaining
-- the gate route, or an account moving roles, silently leaves rows whose scanner
-- the filter cannot name. The set is now "staff on this event", which cannot go
-- out of date that way.
--
-- The cost is accepted: the list offers people who will never appear in the
-- Scanner column. Choosing one returns an empty list, which is a true answer —
-- the same answer a keeper who has not scanned yet gives.
--
-- ═════════════════════════════════════════════════════════════════════════════
-- WHY THIS IS NOT `ListStaff` WITH A ROLE FILTER.
--
-- It looks like one, and the obvious reuse is a PRIVILEGE ESCALATION.
--
-- `ListStaff` already answers "gate keepers at event Y, searched and paged"
-- through `GET /super-admin/users?role_id=4&event_id=…`. That route is granted
-- to the Super Admin ALONE (migration 000034). Granting it to an event Admin so
-- their own page could populate a filter would hand a single-event operator a
-- cross-event roster of every account in the system.
--
-- And the event-scoped twin cannot answer the other half. FR-268's options are
-- the event's Gate Keepers AND every Super Admin — whose assignment is GLOBAL
-- with a NULL event_id, so `ur.event_id = $1` excludes them by construction.
--
-- So: two roles, one of them event-scoped and one of them not, in a payload
-- shaped for a picker rather than a roster. That is this query.
-- ═════════════════════════════════════════════════════════════════════════════
--
-- ORDERED BY NAME, because a picker is read alphabetically rather than by
-- whenever an account happened to be created.
--
-- NO `is_active` FILTER, and that is deliberate: a deactivated keeper who
-- admitted tickets last week still has rows on this list, and dropping them from
-- the options would make those rows unfilterable. FR-192 retires an account; it
-- does not erase what it did.
SELECT u.id, u.display_name,
       count(*) OVER ()::bigint AS matched
FROM users u
JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
WHERE u.deleted_at IS NULL
  AND (
        -- EVERY STAFF ACCOUNT, narrowed by EVENT and not by role.
        --
        -- An account bound to this event...
        sqlc.narg('event_id')::uuid IS NULL
        OR ur.event_id = sqlc.narg('event_id')::uuid
        -- ...or bound to no event at all, which is the Super Admin: they admit
        -- from a cross-event console (FR-142) and belong to every event's list.
        OR ur.event_id IS NULL
      )
  AND (sqlc.narg('query')::text IS NULL
       OR u.display_name ILIKE '%' || sqlc.narg('query')::text || '%')
GROUP BY u.id, u.display_name
ORDER BY u.display_name
LIMIT sqlc.arg('row_limit')::int OFFSET sqlc.arg('row_offset')::int;
