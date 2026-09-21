-- Reverses 000059. Seeded data only; SCHEMA.md is untouched on the way up and
-- on the way down.
--
-- The grants go first: `role_permissions.permission_id` references the row
-- below, so deleting the permission while grants point at it would be refused.
--
-- TOKENS ALREADY ISSUED ARE NOT AFFECTED, and cannot be. They are accepted on
-- their signature alone, with no row consulted -- which is the exposure the
-- amendment admits. Rotating JWT_SECRET is what invalidates them.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name = 'POST auth/token');

DELETE FROM permissions WHERE name = 'POST auth/token';
