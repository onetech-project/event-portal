-- The grants first, then the permission: role_permissions references it, and
-- dropping the parent while children remain would fail. A down file runs
-- atomically, so that failure would roll the whole thing back and leave the
-- database dirty.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name = 'POST auth/logout');

DELETE FROM permissions WHERE name = 'POST auth/logout';
