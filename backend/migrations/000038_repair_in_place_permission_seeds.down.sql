-- The grants first, then the leaves, then the folder: role_permissions and
-- permissions.parent_id both reference what is being removed.
--
-- This reverses the REPAIR, which on a database created after 000019 was edited
-- also removes rows 000019 itself seeded. That is inherent to a repair
-- migration and matches 000029 and 000037, which delete their rows the same
-- way: down is "undo this step", not "restore what some other step would have
-- left". Re-running up puts them back.

DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE path IN ('/api/v1/gate/tickets/:code', '/api/v1/gate/tickets/:code/use',
                   '/api/v1/admin/brand/:kind', '/api/v1/admin/brand/:kind/upload'));

DELETE FROM permissions
 WHERE path IN ('/api/v1/gate/tickets/:code', '/api/v1/gate/tickets/:code/use',
                '/api/v1/admin/brand/:kind', '/api/v1/admin/brand/:kind/upload');

-- Only when nothing is left under it. The folder is exclusively the gate's
-- today, but a later migration filing a route here must not have its parent
-- deleted out from under it -- and permissions_parent_id_fkey is ON DELETE
-- RESTRICT, so that would fail loudly mid-rollback rather than quietly.
DELETE FROM permissions
 WHERE name = 'Gate admission'
   AND NOT EXISTS (SELECT 1 FROM permissions child WHERE child.parent_id = permissions.id);
