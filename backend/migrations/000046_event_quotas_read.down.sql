-- Reverse of 000046. Grants before permissions: role_permissions references it.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name = 'GET super-admin/events/quotas');

DELETE FROM permissions WHERE name = 'GET super-admin/events/quotas';
