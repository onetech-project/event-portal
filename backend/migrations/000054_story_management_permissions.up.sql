-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only.
--
-- Spec 029 US4: Story Management. The Instagram Story mission grants points on
-- TRUST (FR-050), so a staff surface that can look at the proofs and take the
-- points back is the only control over an abusive claim — and a route with no
-- permission row is unreachable rather than open (RBAC fails closed).
--
-- ITS OWN FOLDER, not a corner of 'Leaderboard' (folder 4). That folder is the
-- ranking an Admin reads and adjusts; this is reviewing evidence and reversing
-- a credit, which is a different authority and must be grantable on its own.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.

-- THE FOLDER TAKES AN EXPLICIT, HIGH ID, and that is not arbitrary.
--
-- 000019's folders are 1..20 and every LEAF since has been auto-assigned from
-- the same sequence — so the ids just above 20 belong to leaves, and 21 is
-- taken. The number has to be a literal anyway: permissions_test.go reads the
-- leaves below with a regex that requires a numeric `parent_id` in each tuple,
-- so a subselect is not available. 300 is clear of every assigned id, and the
-- setval that follows keeps the sequence ahead of it.
INSERT INTO permissions (id, name, parent_id, method, path, description) OVERRIDING SYSTEM VALUE VALUES
    (300, 'Story Management', NULL, NULL, NULL, 'Reviewing Instagram Story submissions and removing abusive ones.');
SELECT setval(pg_get_serial_sequence('permissions', 'id'), (SELECT MAX(id) FROM permissions));

INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET admin/story-submissions', 300, 'GET', '/api/v1/admin/story-submissions', 'List this event''s Instagram Story submissions'),
    ('GET admin/story-submissions/:id/proofs', 300, 'GET', '/api/v1/admin/story-submissions/:id/proofs', 'Open the three proofs behind one of this event''s submissions'),
    ('POST admin/story-submissions/:id/reverse', 300, 'POST', '/api/v1/admin/story-submissions/:id/reverse', 'Remove one of this event''s submissions and deduct the points it granted'),
    ('GET super-admin/story-submissions', 300, 'GET', '/api/v1/super-admin/story-submissions', 'List Instagram Story submissions across every event'),
    ('GET super-admin/story-submissions/:id/proofs', 300, 'GET', '/api/v1/super-admin/story-submissions/:id/proofs', 'Open the three proofs behind any event''s submission'),
    ('POST super-admin/story-submissions/:id/reverse', 300, 'POST', '/api/v1/super-admin/story-submissions/:id/reverse', 'Remove any event''s submission and deduct the points it granted');

-- Granted EXPLICITLY, per role.
--
-- The folder grants in 000019 ran once over the folders that existed then; a
-- permission added afterwards is never retroactively granted. Without these two
-- statements every route above would 403 for everyone, Super Admin included.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name IN ('GET admin/story-submissions',
                  'GET admin/story-submissions/:id/proofs',
                  'POST admin/story-submissions/:id/reverse');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN ('GET admin/story-submissions',
                  'GET admin/story-submissions/:id/proofs',
                  'POST admin/story-submissions/:id/reverse',
                  'GET super-admin/story-submissions',
                  'GET super-admin/story-submissions/:id/proofs',
                  'POST super-admin/story-submissions/:id/reverse');
