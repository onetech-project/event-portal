-- Reverse of 000047. Grants before permissions: role_permissions references it.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name IN (
    'GET admin/orders/summary',
    'GET admin/attendees/summary',
    'GET super-admin/orders/summary',
    'GET super-admin/attendees/summary'
));

DELETE FROM permissions WHERE name IN (
    'GET admin/orders/summary',
    'GET admin/attendees/summary',
    'GET super-admin/orders/summary',
    'GET super-admin/attendees/summary'
);
