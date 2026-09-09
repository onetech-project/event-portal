-- Schema source of truth: SCHEMA.md — unchanged by this migration, which adds
-- no column and no table.
--
-- Spec 027 FR-194, FR-204: the username is TYPED by the creating admin and is
-- globally unique (FR-009), so the console checks it on blur rather than letting
-- the admin discover the collision by filling four more fields and being
-- refused at submit.
--
-- ---------------------------------------------------------------------------
-- A COURTESY, NOT AN ENFORCEMENT.
--
-- `POST /admin/users` still refuses a taken username with a 409, and the UNIQUE
-- index behind it still refuses two concurrent creations. This route only lets
-- the console SAY SO EARLIER — nothing is gated on its answer, because a check
-- that is a round trip old is a check that can be wrong by the time it matters
-- (Principle X: hiding the control is not enforcement).
--
-- It answers about RESERVED names, not live rows: a soft-deleted account keeps
-- its username (FR-192), so a name freed by deletion is not free.
-- ---------------------------------------------------------------------------
--
-- Folder 7 is Staff administration (roles 3 and 5); folder 10 is Cross-event
-- administration (role 5 alone). Each VALUES tuple stays on ONE PHYSICAL LINE:
-- `cmd/api/permissions_test.go` reads these rows with a regex whose separators
-- do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET admin/users/username-available', 7, 'GET', '/api/v1/admin/users/username-available', 'Check whether a username is still free, before creating an account'),
    ('GET super-admin/users/username-available', 10, 'GET', '/api/v1/super-admin/users/username-available', 'Check whether a username is still free, across every event');

-- Granted EXPLICITLY. Migration 000019 granted folders 7 and 10 with a SELECT,
-- and that SELECT ran once: a permission added afterwards is not retroactively
-- granted, and a route with no grant is UNREACHABLE rather than open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name = 'GET admin/users/username-available'
   AND r.id IN (3, 5);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name = 'GET super-admin/users/username-available'
   AND r.id = 5;
