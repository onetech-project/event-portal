-- Schema source of truth: SCHEMA.md — MOVED IN THIS COMMIT, because this
-- migration adds a column (the standing rule, D-02).
--
-- Spec 027 FR-224 and FR-226: the profile page at /admin/profile and
-- /super-admin/profile. Two things land together because the page needs both —
-- a column recording when a password last changed, and the permission row for
-- the endpoint that reads the page's facts.

-- ---------------------------------------------------------------------------
-- 1. users.password_changed_at (FR-226)
-- ---------------------------------------------------------------------------
--
-- Nullable, unindexed, and NOT backfilled. It copies `last_login_at` (000033)
-- deliberately, down to what it refuses to do: every account predating the
-- column genuinely has no recorded change, and `created_at` is not a stand-in.
-- NULL renders as "Never changed", which is information rather than an absence
-- — it says the account still carries the credential its creator generated and
-- handed over (FR-043). An invented date would erase exactly that signal.
--
-- Deliberately UNINDEXED: nothing filters on it. One screen renders it.
ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMP WITH TIME ZONE;

-- ---------------------------------------------------------------------------
-- THE PROHIBITION. Read this before using the column for anything.
-- ---------------------------------------------------------------------------
COMMENT ON COLUMN users.password_changed_at IS
'When this account''s password was last written. Stamped by EVERY write to password_hash — the self-service change (FR-050) and the admin reset (FR-051) alike — in the same UPDATE as the hash. NULL means NEVER CHANGED SINCE ISSUE, not unknown, and renders as "Never changed" (FR-224, FR-226). No backfill: an account predating this column has no recorded change and created_at is not a substitute. NOTHING MAY AUTHORIZE AGAINST THIS COLUMN. No query may compare a session''s created_at to it and no middleware may refuse a session for predating it. Constitution Principle XIII admits exactly ONE mechanism for ending a credential — deleting the session row — and forbids a second by name: "No second mechanism (an epoch counter, a denylist, a version column) may be introduced." A timestamp recording password changes is a version column wearing a display label. A session created before this stamp MUST still authenticate. The tempting change is a one-line WHERE clause that looks like a security improvement and passes every existing test.';

-- ---------------------------------------------------------------------------
-- 2. GET /api/v1/auth/me (FR-224)
-- ---------------------------------------------------------------------------
--
-- Folder 9 is 'Account' — what every signed-in user may do to their own
-- account. Reading your own profile is the definition of that, which is why
-- this is one route for both workspaces rather than an /admin and a
-- /super-admin twin.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: `cmd/api/permissions_test.go`
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET auth/me', 9, 'GET', '/api/v1/auth/me', 'Read one''s own profile — username, name, email, role, scope and when the password last changed');

-- ---------------------------------------------------------------------------
-- WITHOUT THE GRANT THE ROUTE IS DEAD, NOT OPEN.
--
-- `auth.Authorize` fails CLOSED, so a route with no grant is refused for
-- everyone including a Super Admin. Folder 9 was granted to all five roles in
-- 000019 by a SELECT over the folder, but that SELECT ran once: a permission
-- added afterwards is NOT retroactively granted. 000024 hit exactly this when
-- it added sign-out, and left the same note.
--
-- Every role, explicitly — a Tenant, a Game Master and a Gate Keeper have no
-- profile PAGE yet (FR-224 scopes it to two workspaces), but the capability is
-- theirs and the folder is the all-roles one.
-- ---------------------------------------------------------------------------
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name = 'GET auth/me';
