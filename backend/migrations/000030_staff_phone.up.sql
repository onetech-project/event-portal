-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 027 FR-181: a staff account may carry a phone number.
--
-- A tenant's Team & Access tab lists its staff by display name, contact email
-- and phone. The first two existed; this is the third.
--
-- OPTIONAL, and that is forced rather than chosen: every account that exists
-- today has none, so a NOT NULL column could not be added without inventing a
-- value for a real person. An unset phone is therefore NULL and renders as
-- absent — "nobody recorded one" and "the system cannot hold one" are different
-- facts and a blank cell conflates them.
--
-- It is CONTACT DETAIL, never a credential, and sits beside `contact_email`
-- which carries the same warning for the same reason. Nothing authenticates on
-- it, nothing looks an account up by it, and it is deliberately UNINDEXED: no
-- read filters on it, and an index kept "in case" is write amplification on
-- account creation.
ALTER TABLE users ADD COLUMN phone VARCHAR(30);

-- Spec 027 FR-180: a tenant's Overview tab needs its own permission row, or the
-- middleware fails closed and the route is unreachable for everyone.
--
-- Folder 5 is tenants. The value tuple stays on ONE LINE:
-- `cmd/api/permissions_test.go` reads these rows with a regex that has no `(?s)`
-- flag, so a wrapped VALUES matches nothing and the route reads as unseeded.
INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('GET admin/tenants/:id/visitors', 5, 'GET', '/api/v1/admin/tenants/:id/visitors', 'Read the visitors who earned points at one merchant');

-- Granted EXPLICITLY to the two roles that hold folder 5. Migration 000019
-- granted that folder with a SELECT, and that SELECT ran once: a permission
-- added afterwards is not retroactively granted, and a route with no grant is
-- UNREACHABLE rather than open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name = 'GET admin/tenants/:id/visitors'
   AND r.id IN (3, 5);
