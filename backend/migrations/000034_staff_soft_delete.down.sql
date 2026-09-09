-- The grants first, then the permissions: role_permissions references them.
DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE name IN ('POST admin/users', 'PATCH admin/users/:id', 'DELETE admin/users/:id',
                   'GET super-admin/users', 'POST super-admin/users',
                   'PATCH super-admin/users/:id', 'DELETE super-admin/users/:id'));

DELETE FROM permissions
 WHERE name IN ('POST admin/users', 'PATCH admin/users/:id', 'DELETE admin/users/:id',
                'GET super-admin/users', 'POST super-admin/users',
                'PATCH super-admin/users/:id', 'DELETE super-admin/users/:id');

-- Rolling back RESURRECTS every soft-deleted account: the column carrying the
-- deletion is what goes, so the rows it hid become live again and can sign in.
-- That is the honest reverse of a soft delete and is stated rather than left to
-- be discovered — there is nowhere else for that state to live once the column
-- is gone.
ALTER TABLE users DROP COLUMN deleted_at;
