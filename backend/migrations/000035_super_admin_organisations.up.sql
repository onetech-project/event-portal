-- Schema source of truth: SCHEMA.md — unchanged by this migration, which adds
-- no column and no table.
--
-- Spec 027 FR-199: a Super Admin chooses the EVENT an account belongs to, and
-- that choice scopes the tenant and booth pickers.
--
-- ---------------------------------------------------------------------------
-- TWO ROUTES THAT SHOULD HAVE EXISTED ALL ALONG.
--
-- The contract has described this prefix since spec 027 was written as holding
-- every `/admin` route, on every event, "with an explicit `event_id` where the
-- Admin's version takes it from the credential". These are the first two places
-- that sentence is made TRUE rather than quoted.
--
-- Without them a Super Admin could create an account but not place it on a
-- tenant or a booth — a surface doing LESS than an event Admin's, which is the
-- one thing FR-043's "strict superset" forbids.
-- ---------------------------------------------------------------------------
--
-- Folder 10 is Cross-event administration, held by the Super Admin alone. Each
-- VALUES tuple stays on ONE PHYSICAL LINE: `cmd/api/permissions_test.go` reads
-- these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET super-admin/tenants', 10, 'GET', '/api/v1/super-admin/tenants', 'List one named event''s tenants, for placing a staff account'),
    ('GET super-admin/booths', 10, 'GET', '/api/v1/super-admin/booths', 'List one named event''s booths, for placing a staff account');

-- Granted EXPLICITLY. Migration 000019 granted folder 10 with a SELECT, and that
-- SELECT ran once: a permission added afterwards is not retroactively granted,
-- and a route with no grant is UNREACHABLE rather than open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name IN ('GET super-admin/tenants', 'GET super-admin/booths')
   AND r.id = 5;
