-- Reverse of 000061. Permission rows only; SCHEMA.md is untouched both ways.
--
-- Grants go BEFORE permissions: role_permissions references permissions.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name IN (
    'GET super-admin/events/:id/leaderboard',
    'PUT super-admin/events/:id/leaderboard',
    'GET super-admin/events/:id/leaderboard/stream',
    'POST super-admin/events/:id/points/adjust'
));

DELETE FROM permissions WHERE name IN (
    'GET super-admin/events/:id/leaderboard',
    'PUT super-admin/events/:id/leaderboard',
    'GET super-admin/events/:id/leaderboard/stream',
    'POST super-admin/events/:id/points/adjust'
);
