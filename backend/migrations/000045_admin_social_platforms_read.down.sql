-- Reverse of 000045. Grants before permissions: role_permissions references it.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name = 'GET admin/social-platforms');

DELETE FROM permissions WHERE name = 'GET admin/social-platforms';
