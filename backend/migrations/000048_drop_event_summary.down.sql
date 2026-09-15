-- Restore the event detail's summary read (spec 027 FR-241, reverted).
--
-- The rows are re-inserted under parent 11 ('Events'), exactly as
-- 000042_admin_event_management.up.sql seeded them — same names, same paths,
-- same descriptions. `permissions.id` is an identity column, so the restored
-- rows take NEW ids; nothing keys on the id but `role_permissions`, which is
-- rebuilt below from the names.

INSERT INTO permissions (name, parent_id, method, path, description)
VALUES
    ('GET admin/event/summary', 11, 'GET', '/api/v1/admin/event/summary', 'The event detail''s card row: status and both revenue figures'),
    ('GET super-admin/events/:id/summary', 11, 'GET', '/api/v1/super-admin/events/:id/summary', 'Any event''s card row: status and both revenue figures');

-- The event Admin (role 3) held the scoped read.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name IN ('GET admin/event/summary');

-- The Super Admin (role 5) held the cross-event read.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN ('GET super-admin/events/:id/summary');
