-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only (D-02).
--
-- Spec 027 FR-230: the event detail's Brand tab exists for BOTH roles, and the
-- Super Admin needs a route with an explicit event id.
--
-- `PUT /api/v1/admin/brand` takes its event FROM THE SESSION — that is what
-- makes it impossible to address another event's branding, and exactly why a
-- Super Admin, who administers no single event, cannot use it. Same handler,
-- same validation, same cache invalidation after commit (FR-058); only the
-- scope's source differs.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('PUT super-admin/events/:id/brand', 11, 'PUT', '/api/v1/super-admin/events/:id/brand', 'Set any event''s brand primary colour. NULL restores the design system palette');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name = 'PUT super-admin/events/:id/brand';
