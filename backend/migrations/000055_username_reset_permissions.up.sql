-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only.
--
-- Spec 029 FR-041: staff return a visitor to their own automatic handle. This
-- is the REMEDY for the exposure Constitution Principle XII accepts — anyone
-- who knows an attendee's address can identify as them and rename them — so the
-- route existing and being reachable is what makes that acceptance honest.
--
-- NO NEW FOLDER. The Admin's reset is an action on the leaderboard they already
-- administer (folder 4, 'Leaderboard'); the Super Admin's belongs with the rest
-- of their cross-event event configuration (folder 11, 'Events'). A third
-- folder would split one capability across two grants for no gain.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.

INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('POST admin/leaderboard/username-reset', 4, 'POST', '/api/v1/admin/leaderboard/username-reset', 'Return a visitor at this event to their automatic display name'),
    ('POST super-admin/events/:id/username-reset', 11, 'POST', '/api/v1/super-admin/events/:id/username-reset', 'Return a visitor at any event to their automatic display name');

-- Granted explicitly: a folder grant made in 000019 does not reach a row added
-- afterwards, and an ungranted route is unreachable for everyone.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name IN ('Admin', 'Super Admin')
   AND p.name = 'POST admin/leaderboard/username-reset';

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name = 'POST super-admin/events/:id/username-reset';
