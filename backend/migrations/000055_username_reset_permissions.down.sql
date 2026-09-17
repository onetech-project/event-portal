-- Reverse of 000055. Permission rows only; no schema.
--
-- Grants go BEFORE permissions: role_permissions references permissions.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name IN (
    'POST admin/leaderboard/username-reset',
    'POST super-admin/events/:id/username-reset'
));

DELETE FROM permissions WHERE name IN (
    'POST admin/leaderboard/username-reset',
    'POST super-admin/events/:id/username-reset'
);
