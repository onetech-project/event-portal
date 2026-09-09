-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 027 FR-192: deleting a staff account is a SOFT delete.
--
-- ---------------------------------------------------------------------------
-- WHY SOFT, WHICH IS NOT OBVIOUS FROM THE SCREEN THAT DRAWS A DELETE BUTTON.
--
-- Every column naming a user as an AUTHOR is `NOT NULL … ON DELETE RESTRICT`:
-- `tenant_transactions.recorded_by` (the cashier), `visitor_point_ledger`
-- `.created_by`, `uploads.created_by` and `user_roles.user_id`. PostgreSQL
-- REFUSES to remove a cashier who has recorded a single sale, so a hard delete
-- was never available without either nulling those columns — which contradicts
-- FR-113's "every entry names its author" and weakens Principle XI's
-- append-only ledger — or snapshotting a name onto every row they wrote.
--
-- `deleted_at` needs neither, and every foreign key stays RESTRICT.
--
-- DELETE AND DEACTIVATE ARE DIFFERENT STATES AND BOTH SURVIVE. `is_active =
-- false` is reversible and keeps the account on the roster, greyed;
-- `deleted_at` removes it from every roster permanently and refuses its
-- sign-in. Deactivating does NOT end sessions (the middleware re-resolves
-- `UserIsActive` on each request, so the next one is refused anyway); deleting
-- DOES, in the transaction that sets this column.
-- ---------------------------------------------------------------------------
--
-- NO INDEX. The only predicate is `deleted_at IS NULL`, which every user read
-- gains and which no read filters on by value. An index kept "in case" is write
-- amplification on account creation.
ALTER TABLE users ADD COLUMN deleted_at TIMESTAMP WITH TIME ZONE;

-- ---------------------------------------------------------------------------
-- The routes `/admin/user-management` and its Super Admin twin need (FR-190 to
-- FR-197). FR-015 makes this a build gate rather than a runtime concern: a
-- route with no permission row is UNREACHABLE for everyone, Super Admin
-- included, because the middleware fails closed — and `permissions_test.go`
-- catches it before it can be debugged at runtime.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE. `cmd/api/permissions_test.go`
-- reads these rows with a regex whose `\('` and `, ` separators do not survive a
-- wrapped tuple, so a wrapped row reads as unseeded.
-- ---------------------------------------------------------------------------

-- Folder 7 is Staff management, held by the event Admin and the Super Admin.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('POST admin/users', 7, 'POST', '/api/v1/admin/users', 'Create a staff account of any role this event admits'),
    ('PATCH admin/users/:id', 7, 'PATCH', '/api/v1/admin/users/:id', 'Edit a staff account, including moving it between a tenant and a booth'),
    ('DELETE admin/users/:id', 7, 'DELETE', '/api/v1/admin/users/:id', 'Soft-delete a staff account at this event');

-- Folder 10 is Cross-event administration, held by the Super Admin alone.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET super-admin/users', 10, 'GET', '/api/v1/super-admin/users', 'List staff across every event, with the event named on each row'),
    ('POST super-admin/users', 10, 'POST', '/api/v1/super-admin/users', 'Create a staff account on any event, including an Admin'),
    ('PATCH super-admin/users/:id', 10, 'PATCH', '/api/v1/super-admin/users/:id', 'Edit any staff account on any event'),
    ('DELETE super-admin/users/:id', 10, 'DELETE', '/api/v1/super-admin/users/:id', 'Soft-delete any staff account on any event');

-- Granted EXPLICITLY. Migration 000019 granted folders 7 and 10 with a SELECT,
-- and that SELECT ran once: a permission added afterwards is not retroactively
-- granted, and a route with no grant is UNREACHABLE rather than open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name IN ('POST admin/users', 'PATCH admin/users/:id', 'DELETE admin/users/:id')
   AND r.id IN (3, 5);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name IN ('GET super-admin/users', 'POST super-admin/users', 'PATCH super-admin/users/:id', 'DELETE super-admin/users/:id')
   AND r.id = 5;
