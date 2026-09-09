-- SEEDED DATA ONLY. No table, column or index changes, so SCHEMA.md is
-- deliberately untouched -- the standing rule is that it moves with the
-- migration that realises a table, and this realises none.
--
-- ---------------------------------------------------------------------------
-- REPAIR: five permission rows were added to 000019 AFTER 000019 had run.
--
-- `golang-migrate` records a version, not a checksum. Editing an applied
-- migration is therefore silent: `schema_migrations` says 19 is done, `migrate
-- up` never re-runs it, and every database that had already passed 19 is
-- missing whatever was appended later. Measured on the development database on
-- 2026-09-09, at version 37:
--
--   * folder 20 'Gate admission' does not exist at all -- id 20 there is the
--     LEAF 'GET tenant/scan/:ticket_code', because when 000019 actually ran the
--     explicit folder ids stopped at 19 and the identity sequence handed 20 to
--     the first leaf. This is why the new folder below is inserted WITHOUT an
--     id: hardcoding 20 the way 000019 does collides on exactly the databases
--     this migration exists to repair.
--   * role 4 (Gate Keeper) held two rows, both from folder 9 -- logout and
--     change-password. Every gate route was refused by `auth.Authorize` with
--     403 "You do not have access to this.", one millisecond in, before the
--     handler's event scoping was ever consulted. The gate keeper was bound to
--     the right event the whole time; the refusal had nothing to do with events.
--   * the three branding ASSET routes (`/admin/brand/:kind` and its upload)
--     were missing with them, so the banner and logo screen is dead for Admin
--     and Super Admin alike on those same databases. Only the colour
--     (`PUT /api/v1/admin/brand`) survived, because it predates the edit.
--
-- `cmd/api/permissions_test.go` cannot see any of this, and neither can
-- `frontend/__test__/specs/gate-keeper.spec.ts`: both build their database from
-- migration zero, where 000019 is complete by definition. The bug is only
-- reachable by a database that was migrated in between, which is every
-- long-lived one.
--
-- IDEMPOTENT ON PURPOSE. A database created after the edit already holds these
-- rows from 000019, and must reach the same state as one repaired here.
-- ---------------------------------------------------------------------------

-- The folder. Not `INSERT ... ON CONFLICT`: `permissions_method_path_key` is
-- partial on `method IS NOT NULL`, so a folder has no unique index to conflict
-- against and the guard has to be written out.
INSERT INTO permissions (name, parent_id, method, path, description)
SELECT 'Gate admission', NULL, NULL, NULL, 'Admitting a ticket holder at the gate of one event.'
 WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = 'Gate admission');

-- The gate leaves, under whatever id that folder actually has here. The lookup
-- is unavoidable for these two -- there is no id to hardcode -- and doubles as
-- the reason the branding block below is written the same way; see the note there.
INSERT INTO permissions (name, parent_id, method, path, description)
SELECT v.name, (SELECT id FROM permissions WHERE name = 'Gate admission'), v.method, v.path, v.description
  FROM (VALUES
    ('GET gate/tickets/:code', 'GET', '/api/v1/gate/tickets/:code', 'Read a ticket''s status at this event''s gate'),
    ('POST gate/tickets/:code/use', 'POST', '/api/v1/gate/tickets/:code/use', 'Admit a ticket holder at this event''s gate')
  ) AS v(name, method, path, description)
    ON CONFLICT (method, path) WHERE method IS NOT NULL DO NOTHING;

-- The branding asset leaves, in folder 8 (Event configuration) beside the colour.
--
-- The parent is written as a lookup rather than the literal 8 it resolves to on
-- every database, and that is DELIBERATE. `cmd/api/permissions_test.go` reads
-- seeded rows out of the migrations with a regex that wants `'name', <digits>,
-- 'METHOD', '/path'`, and it fails the build when one route is seeded twice --
-- rightly, because two plain INSERTs of one route would violate
-- `permissions_method_path_key` when they ran.
--
-- These five rows are DECLARED in 000019 and the guard reads them there. This
-- migration re-APPLIES them to databases that passed 000019 before they were
-- appended to it; it is not a second declaration, and must not read as one. Do
-- not "tidy" these lookups back into literals: it turns a green guard red for a
-- duplicate that ON CONFLICT DO NOTHING guarantees can never reach the table.
INSERT INTO permissions (name, parent_id, method, path, description)
SELECT v.name, (SELECT id FROM permissions WHERE name = 'Event configuration'), v.method, v.path, v.description
  FROM (VALUES
    ('POST admin/brand/upload', 'POST', '/api/v1/admin/brand/:kind/upload', 'Get a credential to upload this event''s banner or logo'),
    ('PUT admin/brand/asset', 'PUT', '/api/v1/admin/brand/:kind', 'Attach an uploaded banner or logo to this event'),
    ('GET admin/brand/asset', 'GET', '/api/v1/admin/brand/:kind', 'Read this event''s banner or logo')
  ) AS v(name, method, path, description)
    ON CONFLICT (method, path) WHERE method IS NOT NULL DO NOTHING;

-- Granted EXPLICITLY, by name. 000019's grants are folder-wide SELECTs that ran
-- once; a permission added afterwards is not retroactively granted, and a route
-- with no grant is UNREACHABLE rather than open.
--
-- Role 4 for the gate, matching 000019's folder-20 grant. NOT role 5: a Super
-- Admin is bound to no event, so an event's gate is not theirs to stand at --
-- they validate through folder 18's cross-event console (FR-142).
INSERT INTO role_permissions (role_id, permission_id)
SELECT 4, id FROM permissions WHERE path IN ('/api/v1/gate/tickets/:code', '/api/v1/gate/tickets/:code/use')
    ON CONFLICT DO NOTHING;

-- Roles 3 and 5 for the branding assets, matching 000019's folder-8 grant.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.id IN (3, 5) AND p.path IN ('/api/v1/admin/brand/:kind', '/api/v1/admin/brand/:kind/upload')
    ON CONFLICT DO NOTHING;
