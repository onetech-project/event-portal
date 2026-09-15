-- Reverse of 000043. Permission rows only; no schema.
--
-- Grants go BEFORE permissions: role_permissions references permissions.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name IN (
    'GET admin/event/prefix',
    'PUT admin/event/prefix',
    'GET super-admin/events/:id/prefix',
    'PUT super-admin/events/:id/prefix'
));

DELETE FROM permissions WHERE name IN (
    'GET admin/event/prefix',
    'PUT admin/event/prefix',
    'GET super-admin/events/:id/prefix',
    'PUT super-admin/events/:id/prefix'
);
