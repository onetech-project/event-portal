-- Reverses 000052.
--
-- GRANTS FIRST: role_permissions references permissions ON DELETE RESTRICT, so
-- deleting the permission row while a grant still points at it is refused.

DELETE FROM role_permissions
 WHERE permission_id IN (
    SELECT id FROM permissions
     WHERE name IN ('GET admin/attendees/scanners', 'GET super-admin/attendees/scanners'));

DELETE FROM permissions
 WHERE name IN ('GET admin/attendees/scanners', 'GET super-admin/attendees/scanners');
