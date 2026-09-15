-- Remove the Super Admin's banner and logo uploads (spec 027 FR-252, reverted).
--
-- GRANTS FIRST: `role_permissions.permission_id` is ON DELETE RESTRICT, so
-- deleting a permission row while a grant still references it is refused.

DELETE FROM role_permissions
 WHERE permission_id IN (
        SELECT id FROM permissions
         WHERE name IN ('POST super-admin/events/:id/brand/:kind/upload',
                        'PUT super-admin/events/:id/brand/:kind'));

DELETE FROM permissions
 WHERE name IN ('POST super-admin/events/:id/brand/:kind/upload',
                'PUT super-admin/events/:id/brand/:kind');
