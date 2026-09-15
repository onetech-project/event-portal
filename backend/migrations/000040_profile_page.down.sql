-- The grants first, then the permission: role_permissions references it, and
-- dropping the parent while children remain would fail. A down file runs
-- atomically, so that failure would roll the whole thing back and leave the
-- database dirty.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name = 'GET auth/me');

DELETE FROM permissions WHERE name = 'GET auth/me';

-- The column last. Dropping it loses every recorded change date, and there is
-- no way back: the fact "this password was changed on that day" exists nowhere
-- else. Going down then up leaves every account reading "Never changed", which
-- is the same state a fresh account is in and is honest about what was lost —
-- rather than wrong, which an invented backfill on the way up would be.
ALTER TABLE users DROP COLUMN password_changed_at;
