-- The Gate Keeper's API takes the name its screens already have.
--
-- Its routes were `/api/v1/gate/...` while its workspace is `/gate-keeper` --
-- the ONE workspace of five whose API prefix did not match its URL. Spec 030
-- FR-037 existed entirely to warn about it: a path built by interpolating a
-- workspace worked in four places and 404'd in the fifth, which is the kind of
-- bug that ships because the four that work are the ones anybody tests by hand.
--
-- Making them match deletes the exception instead of documenting it.
--
-- SEEDED DATA ONLY. No table, column or index changes, so SCHEMA.md is
-- deliberately untouched -- the standing rule is that it moves with the
-- migration that realises a table, and this realises none.
--
-- DELETE-AND-INSERT RATHER THAN UPDATE, and that is not a style choice.
-- `cmd/api/permissions_test.go` replays these migrations to model what the seed
-- leaves behind, and it parses INSERT and `DELETE FROM permissions` and nothing
-- else. An UPDATE would change the database and leave that guard believing the
-- old paths were still seeded -- so it would report the new routes as
-- unpermissioned and the old ones as naming no route, both wrongly.

-- The grants go first: `role_permissions.permission_id` is ON DELETE RESTRICT,
-- so the rows below cannot go while a grant points at them.
DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE name IN ('GET gate/tickets/:code', 'POST gate/tickets/:code/use')
 );

DELETE FROM permissions
 WHERE name IN ('GET gate/tickets/:code', 'POST gate/tickets/:code/use');

-- Folder 160 is the Gate Keeper's, unchanged -- only the leaves move.
INSERT INTO permissions (name, parent_id, method, path, description)
VALUES
    ('GET gate-keeper/tickets/:code', 160, 'GET', '/api/v1/gate-keeper/tickets/:code',
     'Read a ticket''s status at this event''s gate'),
    ('POST gate-keeper/tickets/:code/use', 160, 'POST', '/api/v1/gate-keeper/tickets/:code/use',
     'Admit a ticket holder at this event''s gate');

-- Back to the Gate Keeper, and to that role alone -- which is who held the old
-- pair. Named explicitly rather than copied from the deleted rows, because
-- those rows are gone by now.
INSERT INTO role_permissions (role_id, permission_id)
SELECT 4, id FROM permissions
 WHERE name IN ('GET gate-keeper/tickets/:code', 'POST gate-keeper/tickets/:code/use');
