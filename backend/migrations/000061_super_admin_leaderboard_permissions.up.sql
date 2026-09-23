-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only.
--
-- The Super Admin's leaderboard: the Admin's ranking, duration, live stream and
-- correction, on ONE event named in the PATH. The role already holds the
-- Admin's four routes, and they reach nothing for it: they take the event from
-- the credential, and a GLOBAL Super Admin's credential names none. The reset
-- is not here because it already exists (000055,
-- 'POST super-admin/events/:id/username-reset').
--
-- Folder 4 'Leaderboard' and folder 3 'Point ledger', beside the Admin rows
-- these mirror (000019, 000029). Both ids are the same on every database,
-- unlike the folder 000060 names.
--
-- SUPER ADMIN ONLY, and never the Admin: these routes read the event from the
-- URL, so an Admin holding them could address every event there is.
--
-- Each VALUES tuple keeps name, parent, method and path on ONE PHYSICAL LINE:
-- cmd/api/permissions_test.go reads them with a regex whose separators do not
-- survive a wrapped tuple.

INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET super-admin/events/:id/leaderboard', 4, 'GET', '/api/v1/super-admin/events/:id/leaderboard', 'Read any event''s ranking'),
    ('PUT super-admin/events/:id/leaderboard', 4, 'PUT', '/api/v1/super-admin/events/:id/leaderboard', 'Set the window any event''s ranking is computed over'),
    ('GET super-admin/events/:id/leaderboard/stream', 4, 'GET', '/api/v1/super-admin/events/:id/leaderboard/stream', 'Watch any event''s ranking move live'),
    ('POST super-admin/events/:id/points/adjust', 3, 'POST', '/api/v1/super-admin/events/:id/points/adjust', 'Append a manual adjustment to a visitor''s balance at any event');

-- Granted EXPLICITLY: 000019's folder grants ran once, and a permission added
-- afterwards is granted to nobody — an ungranted route is unreachable, not open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN (
       'GET super-admin/events/:id/leaderboard',
       'PUT super-admin/events/:id/leaderboard',
       'GET super-admin/events/:id/leaderboard/stream',
       'POST super-admin/events/:id/points/adjust'
   );
