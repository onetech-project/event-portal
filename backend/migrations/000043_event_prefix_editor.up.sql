-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only (D-02).
--
-- Spec 027 FR-230 and spec 028 FR-037: the event detail's Prefix tab. This
-- CLOSES the gap FR-219 recorded on 2026-09-09 — "the visitor handle prefix has
-- NO console editor, and the seeded value stands" — which was accepted at the
-- time rather than papered over.
--
-- ITS OWN ROUTES, not a field on the event editor. That form saves name, dates,
-- venue and status together; folding the prefix into it would let a careless
-- save of unrelated fields change every FUTURE visitor's display name at this
-- event. Existing handles are never restamped — `attendees.username` is a
-- literal stamped at slot creation — so the blast radius of an accidental edit
-- is invisible until the next ticket is issued.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET admin/event/prefix', 11, 'GET', '/api/v1/admin/event/prefix', 'Read the caller''s own event visitor handle prefix'),
    ('PUT admin/event/prefix', 11, 'PUT', '/api/v1/admin/event/prefix', 'Set the caller''s own event visitor handle prefix. Existing handles are NOT restamped'),
    ('GET super-admin/events/:id/prefix', 11, 'GET', '/api/v1/super-admin/events/:id/prefix', 'Read any event''s visitor handle prefix'),
    ('PUT super-admin/events/:id/prefix', 11, 'PUT', '/api/v1/super-admin/events/:id/prefix', 'Set any event''s visitor handle prefix. Existing handles are NOT restamped');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name IN ('GET admin/event/prefix', 'PUT admin/event/prefix');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN ('GET super-admin/events/:id/prefix', 'PUT super-admin/events/:id/prefix');
