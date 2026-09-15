-- Grants first: role_permissions references permissions ON DELETE RESTRICT.
DELETE FROM role_permissions
 WHERE permission_id IN (
    SELECT id FROM permissions
     WHERE name = 'GET super-admin/events/:id/brand/:kind');

DELETE FROM permissions
 WHERE name = 'GET super-admin/events/:id/brand/:kind';
