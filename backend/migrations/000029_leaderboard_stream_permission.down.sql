-- The grants first, then the permission: role_permissions references it.
DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions WHERE name = 'GET admin/leaderboard/stream');
DELETE FROM permissions WHERE name = 'GET admin/leaderboard/stream';
