-- The grants first, then the permissions: role_permissions references them.
DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE name IN ('GET admin/users/username-available', 'GET super-admin/users/username-available'));

DELETE FROM permissions
 WHERE name IN ('GET admin/users/username-available', 'GET super-admin/users/username-available');
