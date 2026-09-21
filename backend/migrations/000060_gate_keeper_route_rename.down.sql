-- Reverses 000060, putting the Gate Keeper's API back under `/gate`.
--
-- Seeded data only; SCHEMA.md is untouched on the way up and on the way down.
-- The grants go first for the same ON DELETE RESTRICT reason.
DELETE FROM role_permissions
 WHERE permission_id IN (
   SELECT id FROM permissions
    WHERE name IN ('GET gate-keeper/tickets/:code', 'POST gate-keeper/tickets/:code/use')
 );

DELETE FROM permissions
 WHERE name IN ('GET gate-keeper/tickets/:code', 'POST gate-keeper/tickets/:code/use');

INSERT INTO permissions (name, parent_id, method, path, description)
VALUES
    ('GET gate/tickets/:code', 160, 'GET', '/api/v1/gate/tickets/:code',
     'Read a ticket''s status at this event''s gate'),
    ('POST gate/tickets/:code/use', 160, 'POST', '/api/v1/gate/tickets/:code/use',
     'Admit a ticket holder at this event''s gate');

INSERT INTO role_permissions (role_id, permission_id)
SELECT 4, id FROM permissions
 WHERE name IN ('GET gate/tickets/:code', 'POST gate/tickets/:code/use');
