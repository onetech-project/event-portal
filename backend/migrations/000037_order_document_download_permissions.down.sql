-- The grants first, then the permissions: role_permissions references them.
DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE name IN ('GET super-admin/orders/:id/tickets', 'GET super-admin/orders/:id/receipt'));

DELETE FROM permissions
 WHERE name IN ('GET super-admin/orders/:id/tickets', 'GET super-admin/orders/:id/receipt');
