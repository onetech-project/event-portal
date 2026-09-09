-- Spec 027 FR-176: the live leaderboard's stream needs a permission row, or the
-- middleware fails closed and the route is unreachable for everyone.
--
-- SEEDED DATA ONLY. No table, column or index changes, so SCHEMA.md is
-- deliberately untouched -- the standing rule is that it moves with the
-- migration that realises a table, and this realises none.

-- Folder 4 is the leaderboard. The value tuple stays on ONE LINE:
-- `cmd/api/permissions_test.go` reads these rows with a regex that has no `(?s)`
-- flag, so a wrapped VALUES matches nothing and the route reads as unseeded.
INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('GET admin/leaderboard/stream', 4, 'GET', '/api/v1/admin/leaderboard/stream', 'Watch the ranking move live');

-- Granted EXPLICITLY to the two roles that hold folder 4.
--
-- Migration 000019 granted that folder with a SELECT, and that SELECT ran once:
-- a permission added afterwards is not retroactively granted, and a route with
-- no grant is UNREACHABLE rather than open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name = 'GET admin/leaderboard/stream'
   AND r.id IN (3, 5);
