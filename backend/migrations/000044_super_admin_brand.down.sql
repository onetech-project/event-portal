-- Reverse of 000044. Grants before permissions: role_permissions references it.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name = 'PUT super-admin/events/:id/brand');

DELETE FROM permissions WHERE name = 'PUT super-admin/events/:id/brand';
