-- Spec 027: event-scoped RBAC. Replaces `admins` with an ordinary
-- users/roles/permissions model plus a sessions table that is the authority for
-- a signed-in staff user.
--
-- No explicit BEGIN/COMMIT: 000013 through 000018 omit it, and golang-migrate
-- wraps each postgres migration itself (the rule 000016 records).
--
-- FORWARD REFERENCE, deliberate: `user_roles.tenant_id` and `.booth_id` point at
-- tables migration 000020 creates. The columns are declared here because the
-- assignment they qualify belongs to this table; their FOREIGN KEY constraints
-- are added by 000020, which is the first moment they can exist. Anything that
-- writes a scoped assignment lands after 000020, so the gap is never open to
-- application code.

-- ---------------------------------------------------------------------------
-- 1. ROLES (master data, seeded, closed set)
--
-- `name` is the label — human-readable, no underscores, and NOTHING branches on
-- it. Authorization matches the route (permissions.method + .path), never a
-- role's name, which is exactly what makes a display string safe here.
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1..5; the ids ARE a schema contract, like order_statuses'
    name VARCHAR(50) NOT NULL UNIQUE, -- 'Tenant', 'Game Master', 'Admin', 'Gate Keeper', 'Super Admin'
    -- Unlike `name`, this IS a machine value: it appears in the credential's
    -- scope claim and in user_roles' composite FK below. Uppercase enum on
    -- purpose — it is data that constrains, not a string that displays.
    scope_kind VARCHAR(20) NOT NULL CHECK (scope_kind IN ('TENANT', 'BOOTH', 'EVENT', 'GLOBAL')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by VARCHAR(50) NOT NULL, -- 'SYSTEM' for the seeded rows, per the genders/master_social_media shape
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by VARCHAR(50),
    -- The target of user_roles' composite FK. Redundant as a key (id is already
    -- the PK) and required anyway: a composite FK needs a matching unique
    -- constraint, and this is what lets an assignment's scope be checked
    -- declaratively against its role rather than in application code.
    CONSTRAINT roles_id_scope_kind_key UNIQUE (id, scope_kind)
);

-- The seeded ids are FIXED. Seeds and role_permissions below reference them by
-- number; renaming a role is a display change, renumbering one is a migration.
--   1 Tenant   2 Game Master   3 Admin   4 Gate Keeper   5 Super Admin
--
-- Ids are written out rather than left to insertion order, and OVERRIDING
-- SYSTEM VALUE is required because GENERATED ALWAYS rejects an explicit id in a
-- plain INSERT — the shape 000018 uses for master_social_media.
INSERT INTO roles (id, name, scope_kind, created_by) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Tenant',      'TENANT', 'SYSTEM'),
    (2, 'Game Master', 'BOOTH',  'SYSTEM'),
    (3, 'Admin',       'EVENT',  'SYSTEM'),
    (4, 'Gate Keeper', 'EVENT',  'SYSTEM'),
    (5, 'Super Admin', 'GLOBAL', 'SYSTEM');

-- Without this the identity sequence still sits at 1 and the next
-- non-overriding INSERT collides with the seeded rows. 000013 s9 hit exactly
-- this and records it.
SELECT setval(
    pg_get_serial_sequence('roles', 'id'),
    (SELECT COALESCE(MAX(id), 1) FROM roles)
);

-- ---------------------------------------------------------------------------
-- 2. PERMISSIONS (a route table with a grouping tree, seeded)
--
-- A permission IS a route. The tree exists for the admin's permission picker,
-- not for authorization: granting a folder grants NOTHING, and only leaves are
-- ever referenced by role_permissions.
--
-- `path` stores the route PATTERN as Echo reports it from c.Path()
-- ('/api/v1/tenant/scan/:ticket_code'), never a request URL. Matching URLs
-- would never hit a row containing a parameter.
--
-- A route with no row here is UNREACHABLE, not open — the middleware fails
-- closed, so a forgotten seed refuses every caller including Super Admin. That
-- is the safe direction, and it is why the seed is guarded by a test (FR-015).
-- ---------------------------------------------------------------------------
CREATE TABLE permissions (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL, -- human-readable: 'Tenant management', 'Record a sale'
    parent_id SMALLINT REFERENCES permissions(id) ON DELETE RESTRICT, -- GROUPING ONLY; NULL on a top-level folder
    method VARCHAR(10), -- NULL on a folder row
    path VARCHAR(255),  -- NULL on a folder row
    description TEXT,
    -- No is_active and no created_by/updated_by: this table is seeded by
    -- migration and never admin-edited, so it has no author to record and
    -- nothing to retire. Deleting a route's row is how a route is retired.
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    -- A row is a folder or a leaf, never both and never neither.
    CONSTRAINT permissions_folder_or_leaf CHECK ((method IS NULL) = (path IS NULL))
);

-- Exactly one row may require itself of a given request, so a request resolves
-- to one permission. Partial, because every folder row has NULLs in both
-- columns and NULLs do not collide in a plain UNIQUE anyway — stating it
-- partially says the intent rather than relying on that.
CREATE UNIQUE INDEX permissions_method_path_key
    ON permissions (method, path) WHERE method IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. ROLE_PERMISSIONS
--
-- FR-013: access checks consult this table, never a role name. Moving a route
-- from Admin to Gate Keeper is a seed change, not a code change.
--
-- Every row MUST reference a LEAF; a folder is not grantable. The table is
-- seeded and closed, so that is held by the seed plus the guard test rather
-- than by a constraint. Were permissions ever to become admin-editable, the
-- Postgres way is a stored generated is_leaf column with a composite FK.
-- ---------------------------------------------------------------------------
CREATE TABLE role_permissions (
    role_id SMALLINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    permission_id SMALLINT NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT,
    PRIMARY KEY (role_id, permission_id)
);

-- ---------------------------------------------------------------------------
-- 4. USERS
--
-- One identifier per account, and exactly one: a username for Tenant, Game
-- Master, Admin and Gate Keeper; an email address for Super Admin alone.
-- Usernames are GLOBALLY unique (FR-009) because a username carries no event,
-- so sign-in has nothing to disambiguate one with.
-- ---------------------------------------------------------------------------
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    username VARCHAR(100) UNIQUE, -- NULL only for Super Admin
    email VARCHAR(255) UNIQUE,    -- Super Admin's sign-in identifier; NULL for everyone else
    contact_email VARCHAR(255),   -- optional, reachable-at address; NEVER a credential (A-19)
    display_name VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL, -- bcrypt, matching internal/admin/service.go so migrated hashes work unchanged
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT, -- NULL on the rows migrated from `admins`: they predate the concept
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT users_exactly_one_identifier CHECK ((username IS NULL) <> (email IS NULL))
);

-- ---------------------------------------------------------------------------
-- 5. USER_ROLES
--
-- One assignment binds a user to a role AND to the thing that role acts on.
-- `scope_kind` is denormalised from `roles` so the binding can be checked
-- declaratively: the composite FK forces it to agree with the role, and the
-- CHECK then forces the right scope column to be the populated one. Neither is
-- expressible as a plain table CHECK, which cannot read another table.
-- ---------------------------------------------------------------------------
CREATE TABLE user_roles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    role_id SMALLINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    scope_kind VARCHAR(20) NOT NULL,
    event_id UUID REFERENCES events(id) ON DELETE RESTRICT, -- NULL for Super Admin only
    tenant_id UUID, -- FK added by 000020; set iff scope_kind = 'TENANT'
    booth_id UUID,  -- FK added by 000020; set iff scope_kind = 'BOOTH'
    granted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    granted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    -- Revocation is a timestamp, never a delete: an assignment that granted
    -- points in the past must stay readable to explain the ledger.
    revoked_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT user_roles_role_scope_fkey
        FOREIGN KEY (role_id, scope_kind) REFERENCES roles(id, scope_kind) ON DELETE RESTRICT,
    CONSTRAINT user_roles_scope_columns_match_kind CHECK (
        CASE scope_kind
            WHEN 'TENANT' THEN tenant_id IS NOT NULL AND booth_id IS NULL     AND event_id IS NOT NULL
            WHEN 'BOOTH'  THEN booth_id  IS NOT NULL AND tenant_id IS NULL    AND event_id IS NOT NULL
            WHEN 'EVENT'  THEN event_id  IS NOT NULL AND tenant_id IS NULL    AND booth_id IS NULL
            WHEN 'GLOBAL' THEN event_id  IS NULL     AND tenant_id IS NULL    AND booth_id IS NULL
            ELSE FALSE
        END
    )
);

-- FR-052: an account holds exactly ONE active role in exactly ONE scope. A
-- person who administers three events holds three accounts — that is the price
-- of having removed the sign-in context chooser, and this index is where it is
-- actually paid. Partial, so revoked history accumulates freely.
CREATE UNIQUE INDEX user_roles_one_active_per_user
    ON user_roles (user_id) WHERE revoked_at IS NULL;

CREATE INDEX idx_user_roles_event_id ON user_roles (event_id) WHERE revoked_at IS NULL;

-- ---------------------------------------------------------------------------
-- 6. SESSIONS — the authority for a signed-in staff user
--
-- PostgreSQL is authoritative (FR-024). Redis MAY cache a session for speed,
-- but a cache miss falls through to here and SUCCEEDS, and flushing Redis signs
-- nobody out — it costs latency only. Every revocation deletes the row and the
-- cached entry together (FR-026); a cached session outliving its row is the one
-- failure this design must not have.
--
-- A JWT carries this id in its payload and nothing else load-bearing. It grants
-- NOTHING on its own: the session must be live, so a JWT whose session was
-- revoked is refused even though its signature verifies and its expiry has not
-- passed (FR-027). The JWT exists for a planned mobile app that wants a bearer
-- token rather than a cookie (A-36).
--
-- There is deliberately no `token_epoch` on `users`. It would exist only to
-- kill credentials on a password change while every row stayed valid; with
-- sessions that is DELETE FROM sessions WHERE user_id = $1 — the same operation
-- revocation already needs, rather than a second mechanism beside it.
-- ---------------------------------------------------------------------------
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), -- the value a cookie or a JWT payload names
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- ending a user ends their sessions
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    last_used_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    ip_address INET, -- captured at creation, for the admin's session list
    user_agent TEXT
);

-- "End this user's sessions" is one statement, and the sweeper scans by expiry.
CREATE INDEX idx_sessions_user_id ON sessions (user_id);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

-- ---------------------------------------------------------------------------
-- 7. Migrate `admins` into `users` as Super Admins, then drop it.
--
-- The bcrypt hashes carry over untouched, so every existing admin signs in with
-- the password they already have (A-14). `display_name` is seeded from the
-- email local part and `is_active` from nothing at all, because `admins` has
-- neither column (FR-012).
--
-- The id is preserved, not regenerated: it is what a JWT issued before this
-- migration names, and what any operator record refers to.
-- ---------------------------------------------------------------------------
INSERT INTO users (id, email, display_name, password_hash, is_active, created_at, updated_at)
SELECT id,
       email,
       split_part(email, '@', 1),
       password_hash,
       TRUE,
       COALESCE(created_at, now()),
       updated_at
FROM admins;

-- Every migrated row is a Super Admin: `admins` had no notion of scope, and the
-- account it described is precisely the one this feature renames Super Admin.
-- `users` holds nothing else yet, so the unqualified SELECT is exact.
INSERT INTO user_roles (user_id, role_id, scope_kind, granted_at)
SELECT id, 5, 'GLOBAL', now() FROM users;

DROP TABLE admins;

-- ---------------------------------------------------------------------------
-- 8. Seed the permission tree and the role grants.
--
-- FOLDERS FIRST, at fixed ids, because every leaf names its parent. Grouping
-- grants NOTHING, and that is structural rather than a promise: the grants at
-- the bottom all select `method IS NOT NULL`, so a folder id cannot reach
-- role_permissions at all.
--
-- This block is GENERATED from contracts/http-api.md and from the router
-- itself, not typed. The relocated console alone is 51 routes, and a permission
-- whose path has one character wrong does not fail loudly -- it makes exactly
-- one route unreachable, forever, for everyone. cmd/api/permissions_test.go is
-- the standing guard; this note is why it exists.
-- ---------------------------------------------------------------------------
INSERT INTO permissions (id, name, parent_id, description) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Tenant point capture', NULL, 'Scanning a ticket and recording a sale at a merchant.'),
    (2, 'Booth awards', NULL, 'Scanning a ticket and awarding points at an activity booth.'),
    (3, 'Point ledger', NULL, 'Reading point history and making manual adjustments.'),
    (4, 'Leaderboard', NULL, 'The ranking, and the window it is computed over.'),
    (5, 'Tenant management', NULL, 'Creating and editing the merchants at an event.'),
    (6, 'Booth management', NULL, 'Creating and editing the activity booths at an event.'),
    (7, 'Staff management', NULL, 'Creating staff accounts, and resetting or ending their access.'),
    (8, 'Event configuration', NULL, 'The point rules and the brand of one event.'),
    (9, 'Account', NULL, 'What every signed-in user may do to their own account.'),
    (10, 'Cross-event administration', NULL, 'Actions that span every event. Super Admin only.'),
    (11, 'Events', NULL, 'The event records themselves.'),
    (12, 'Event content', NULL, 'Terms, activities, guest stars, guidelines and links on an event page.'),
    (13, 'Ticket types', NULL, 'Ticket type records and their sale windows.'),
    (14, 'Packages', NULL, 'Bundle offers and their composition.'),
    (15, 'Orders and attendees', NULL, 'Reading orders, attendees and payment history, and resending mail.'),
    (16, 'Fees', NULL, 'The booking fees applied to an order subtotal.'),
    (17, 'Social media', NULL, 'The master list of platforms an event may link to.'),
    (18, 'Ticket validation', NULL, 'Door-side ticket checking, and marking a pass used.'),
    (19, 'System', NULL, 'Operational actions belonging to no one event.'),
    -- Separate from folder 18 DELIBERATELY (spec 027 FR-142). Folder 18 is the
    -- Super Admin's cross-event console; granting it to a Gate Keeper to reach
    -- one route would hand them the other two as well. A gate keeper admits
    -- only at their own event, so their authority is its own folder.
    (20, 'Gate admission', NULL, 'Admitting a ticket holder at the gate of one event.');

-- Leaf ids are auto-assigned from here; nothing references them by number.
SELECT setval(pg_get_serial_sequence('permissions', 'id'), (SELECT MAX(id) FROM permissions));

-- LEAVES: one row per route registered behind the authorization middleware.
-- `path` is the route PATTERN, matched against Echo's c.Path() -- never a URL.
--
-- The relocated console's leaves carry no description: their meaning is their
-- folder's, and 51 restatements of "list the events" would be noise in the
-- picker rather than help.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET tenant/scan/:ticket_code', 1, 'GET', '/api/v1/tenant/scan/:ticket_code', 'Resolve a scanned ticket to its holder and balance'),
    ('POST tenant/upload-credential', 1, 'POST', '/api/v1/tenant/upload-credential', 'Mint a bounded credential for one payment-proof upload'),
    ('POST tenant/transaction', 1, 'POST', '/api/v1/tenant/transaction', 'Record a sale and credit the points it earns'),
    ('GET game-master/scan/:ticket_code', 2, 'GET', '/api/v1/game-master/scan/:ticket_code', 'Resolve a scanned ticket and report its remaining allowance'),
    ('POST game-master/award', 2, 'POST', '/api/v1/game-master/award', 'Award this booth''s points to a scanned ticket'),
    ('GET admin/ledger', 3, 'GET', '/api/v1/admin/ledger', 'Read point history, filtered by visitor, tenant or booth'),
    -- The proof behind one movement, read through a short-lived credential.
    -- Its OWN permission rather than folding into the ledger read: seeing that a
    -- sale happened and seeing the customer's payment screenshot are different
    -- disclosures, and a deployment may want to grant one without the other.
    ('GET admin/ledger/:id/proofs', 3, 'GET', '/api/v1/admin/ledger/:id/proofs', 'Open the payment proof behind one movement'),
    ('POST admin/points/adjust', 3, 'POST', '/api/v1/admin/points/adjust', 'Append a manual adjustment to a visitor''s balance'),
    ('GET admin/leaderboard', 4, 'GET', '/api/v1/admin/leaderboard', 'Read the ranking'),
    ('PUT admin/leaderboard', 4, 'PUT', '/api/v1/admin/leaderboard', 'Set the window the ranking is computed over'),
    ('GET admin/tenants', 5, 'GET', '/api/v1/admin/tenants', 'List the merchants at this event'),
    ('POST admin/tenants', 5, 'POST', '/api/v1/admin/tenants', 'Create a merchant'),
    ('GET admin/tenants/:id', 5, 'GET', '/api/v1/admin/tenants/:id', 'Read one merchant'),
    ('PATCH admin/tenants/:id', 5, 'PATCH', '/api/v1/admin/tenants/:id', 'Edit a merchant, including deactivating it'),
    ('GET admin/booths', 6, 'GET', '/api/v1/admin/booths', 'List the activity booths at this event'),
    ('POST admin/booths', 6, 'POST', '/api/v1/admin/booths', 'Create a booth, copying the event''s default award limit'),
    ('GET admin/booths/:id', 6, 'GET', '/api/v1/admin/booths/:id', 'Read one booth'),
    ('PATCH admin/booths/:id', 6, 'PATCH', '/api/v1/admin/booths/:id', 'Edit a booth''s award, limit or active state'),
    -- The roster the management screens read. Added when the routes were built:
    -- the seeder guard refused a registered route with no permission, which is
    -- exactly the failure it exists to catch -- the middleware fails closed, so
    -- an unseeded route is unreachable for everyone including a Super Admin.
    ('GET admin/users', 7, 'GET', '/api/v1/admin/users', 'List the staff of this event, or of one organisation'),
    ('POST admin/tenants/:id/users', 7, 'POST', '/api/v1/admin/tenants/:id/users', 'Create a cashier account at a merchant'),
    ('POST admin/booths/:id/users', 7, 'POST', '/api/v1/admin/booths/:id/users', 'Create a game master account at a booth'),
    ('POST admin/gate-keepers', 7, 'POST', '/api/v1/admin/gate-keepers', 'Create a gate keeper account at this event'),
    ('GET gate/tickets/:code', 20, 'GET', '/api/v1/gate/tickets/:code', 'Read a ticket''s status at this event''s gate'),
    ('POST gate/tickets/:code/use', 20, 'POST', '/api/v1/gate/tickets/:code/use', 'Admit a ticket holder at this event''s gate'),
    ('POST admin/users/:id/reset-password', 7, 'POST', '/api/v1/admin/users/:id/reset-password', 'Issue a new initial password, shown once'),
    ('PATCH admin/users/:id/deactivate', 7, 'PATCH', '/api/v1/admin/users/:id/deactivate', 'End an account''s access at this event'),
    ('GET admin/point-settings', 8, 'GET', '/api/v1/admin/point-settings', 'Read this event''s point rules'),
    ('PUT admin/point-settings', 8, 'PUT', '/api/v1/admin/point-settings', 'Set this event''s point rules'),
    ('PUT admin/brand', 8, 'PUT', '/api/v1/admin/brand', 'Set this event''s brand colour, logo and banner'),
    -- The banner and the logo are FILES and take three routes of their own: mint
    -- a credential, attach the uploaded object, read back what is attached. They
    -- share the colour's resource group because they are one screen and one
    -- decision -- an Admin who may brand their event may set all three.
    ('POST admin/brand/upload', 8, 'POST', '/api/v1/admin/brand/:kind/upload', 'Get a credential to upload this event''s banner or logo'),
    ('PUT admin/brand/asset', 8, 'PUT', '/api/v1/admin/brand/:kind', 'Attach an uploaded banner or logo to this event'),
    ('GET admin/brand/asset', 8, 'GET', '/api/v1/admin/brand/:kind', 'Read this event''s banner or logo'),
    ('POST auth/password', 9, 'POST', '/api/v1/auth/password', 'Change one''s own password, ending every other session'),
    ('POST super-admin/admins', 10, 'POST', '/api/v1/super-admin/admins', 'Create an Admin bound to a named event'),
    ('PATCH super-admin/users/:id/deactivate', 10, 'PATCH', '/api/v1/super-admin/users/:id/deactivate', 'End any account''s access, at any event'),
    ('POST super-admin/points/reconcile', 10, 'POST', '/api/v1/super-admin/points/reconcile', 'Recompute cached totals from the ledger and report drift'),
    ('GET super-admin/events', 11, 'GET', '/api/v1/super-admin/events', NULL),
    ('POST super-admin/events', 11, 'POST', '/api/v1/super-admin/events', NULL),
    ('DELETE super-admin/events/:id', 11, 'DELETE', '/api/v1/super-admin/events/:id', NULL),
    ('GET super-admin/events/:id', 11, 'GET', '/api/v1/super-admin/events/:id', NULL),
    ('PUT super-admin/events/:id', 11, 'PUT', '/api/v1/super-admin/events/:id', NULL),
    ('GET super-admin/events/options', 11, 'GET', '/api/v1/super-admin/events/options', NULL),
    ('GET super-admin/events/:id/activities', 12, 'GET', '/api/v1/super-admin/events/:id/activities', NULL),
    ('POST super-admin/events/:id/activities', 12, 'POST', '/api/v1/super-admin/events/:id/activities', NULL),
    ('DELETE super-admin/events/:id/activities/:blockId', 12, 'DELETE', '/api/v1/super-admin/events/:id/activities/:blockId', NULL),
    ('PUT super-admin/events/:id/activities/:blockId', 12, 'PUT', '/api/v1/super-admin/events/:id/activities/:blockId', NULL),
    ('GET super-admin/events/:id/guest-stars', 12, 'GET', '/api/v1/super-admin/events/:id/guest-stars', NULL),
    ('POST super-admin/events/:id/guest-stars', 12, 'POST', '/api/v1/super-admin/events/:id/guest-stars', NULL),
    ('DELETE super-admin/events/:id/guest-stars/:blockId', 12, 'DELETE', '/api/v1/super-admin/events/:id/guest-stars/:blockId', NULL),
    ('PUT super-admin/events/:id/guest-stars/:blockId', 12, 'PUT', '/api/v1/super-admin/events/:id/guest-stars/:blockId', NULL),
    ('GET super-admin/events/:id/guidelines', 12, 'GET', '/api/v1/super-admin/events/:id/guidelines', NULL),
    ('POST super-admin/events/:id/guidelines', 12, 'POST', '/api/v1/super-admin/events/:id/guidelines', NULL),
    ('DELETE super-admin/events/:id/guidelines/:blockId', 12, 'DELETE', '/api/v1/super-admin/events/:id/guidelines/:blockId', NULL),
    ('PUT super-admin/events/:id/guidelines/:blockId', 12, 'PUT', '/api/v1/super-admin/events/:id/guidelines/:blockId', NULL),
    ('GET super-admin/events/:id/social-media', 12, 'GET', '/api/v1/super-admin/events/:id/social-media', NULL),
    ('POST super-admin/events/:id/social-media', 12, 'POST', '/api/v1/super-admin/events/:id/social-media', NULL),
    ('DELETE super-admin/events/:id/social-media/:blockId', 12, 'DELETE', '/api/v1/super-admin/events/:id/social-media/:blockId', NULL),
    ('PUT super-admin/events/:id/social-media/:blockId', 12, 'PUT', '/api/v1/super-admin/events/:id/social-media/:blockId', NULL),
    ('GET super-admin/events/:id/terms', 12, 'GET', '/api/v1/super-admin/events/:id/terms', NULL),
    ('PUT super-admin/events/:id/terms', 12, 'PUT', '/api/v1/super-admin/events/:id/terms', NULL),
    ('GET super-admin/ticket-types', 13, 'GET', '/api/v1/super-admin/ticket-types', NULL),
    ('POST super-admin/ticket-types', 13, 'POST', '/api/v1/super-admin/ticket-types', NULL),
    ('DELETE super-admin/ticket-types/:id', 13, 'DELETE', '/api/v1/super-admin/ticket-types/:id', NULL),
    ('GET super-admin/ticket-types/:id', 13, 'GET', '/api/v1/super-admin/ticket-types/:id', NULL),
    ('PUT super-admin/ticket-types/:id', 13, 'PUT', '/api/v1/super-admin/ticket-types/:id', NULL),
    ('GET super-admin/packages', 14, 'GET', '/api/v1/super-admin/packages', NULL),
    ('POST super-admin/packages', 14, 'POST', '/api/v1/super-admin/packages', NULL),
    ('DELETE super-admin/packages/:id', 14, 'DELETE', '/api/v1/super-admin/packages/:id', NULL),
    ('GET super-admin/packages/:id', 14, 'GET', '/api/v1/super-admin/packages/:id', NULL),
    ('PUT super-admin/packages/:id', 14, 'PUT', '/api/v1/super-admin/packages/:id', NULL),
    ('GET super-admin/packages/:id/availability', 14, 'GET', '/api/v1/super-admin/packages/:id/availability', NULL),
    ('GET super-admin/attendees', 15, 'GET', '/api/v1/super-admin/attendees', NULL),
    ('GET super-admin/orders', 15, 'GET', '/api/v1/super-admin/orders', NULL),
    ('POST super-admin/orders/:id/resend-email', 15, 'POST', '/api/v1/super-admin/orders/:id/resend-email', NULL),
    ('GET super-admin/payment/order/:order_id/holds', 15, 'GET', '/api/v1/super-admin/payment/order/:order_id/holds', NULL),
    ('GET super-admin/payment/order/:order_id/notifications', 15, 'GET', '/api/v1/super-admin/payment/order/:order_id/notifications', NULL),
    ('GET super-admin/fees', 16, 'GET', '/api/v1/super-admin/fees', NULL),
    ('POST super-admin/fees', 16, 'POST', '/api/v1/super-admin/fees', NULL),
    ('DELETE super-admin/fees/:id', 16, 'DELETE', '/api/v1/super-admin/fees/:id', NULL),
    ('PUT super-admin/fees/:id', 16, 'PUT', '/api/v1/super-admin/fees/:id', NULL),
    ('GET super-admin/social-media', 17, 'GET', '/api/v1/super-admin/social-media', NULL),
    ('POST super-admin/social-media', 17, 'POST', '/api/v1/super-admin/social-media', NULL),
    ('PUT super-admin/social-media/:platformId', 17, 'PUT', '/api/v1/super-admin/social-media/:platformId', NULL),
    ('PUT super-admin/social-media/:platformId/active', 17, 'PUT', '/api/v1/super-admin/social-media/:platformId/active', NULL),
    ('POST super-admin/tickets/:code/use', 18, 'POST', '/api/v1/super-admin/tickets/:code/use', NULL),
    ('POST super-admin/tickets/validate', 18, 'POST', '/api/v1/super-admin/tickets/validate', NULL),
    ('POST super-admin/cache/refresh', 19, 'POST', '/api/v1/super-admin/cache/refresh', NULL);

-- ROLE GRANTS, by folder. `method IS NOT NULL` is what keeps a folder out.

-- Tenant: A cashier scans and sells, and may change their own password.
INSERT INTO role_permissions (role_id, permission_id)
SELECT 1, id FROM permissions WHERE parent_id IN (1, 9) AND method IS NOT NULL;

-- Game Master: A game master scans and awards, and may change their own password.
INSERT INTO role_permissions (role_id, permission_id)
SELECT 2, id FROM permissions WHERE parent_id IN (2, 9) AND method IS NOT NULL;

-- Admin: An Admin runs ONE event: its organisations, its staff, its rules and its points. The
-- event is taken from the credential, never from the request, so these same routes
-- confine an Admin while letting a Super Admin name any event.
INSERT INTO role_permissions (role_id, permission_id)
SELECT 3, id FROM permissions WHERE parent_id IN (3, 4, 5, 6, 7, 8, 9) AND method IS NOT NULL;

-- Gate Keeper: signs in, changes its password, and admits ticket holders at its own
-- event's gate (spec 027 FR-141 to FR-143; supersedes A-02, which deferred the console).
--
-- Folder 20 and NOT folder 18. Folder 18 is the Super Admin's cross-event validation
-- console, which stays exactly as it is (FR-142) -- a gate keeper granted it could mark
-- any event's ticket used.
INSERT INTO role_permissions (role_id, permission_id)
SELECT 4, id FROM permissions WHERE parent_id IN (9, 20) AND method IS NOT NULL;

-- Super Admin: A strict SUPERSET of an Admin's authority, plus the relocated console and the
-- cross-event actions. Folders 1, 2 and 20 are excluded DELIBERATELY: recording a sale,
-- awarding at a booth or admitting at a gate is done AS a tenant, a booth or an event's
-- gate keeper, and a Super Admin is bound to none of them -- there is no organisation or
-- event for the row to name. The Super Admin validates through folder 18's cross-event
-- console instead, which is the surface built for having no event.
INSERT INTO role_permissions (role_id, permission_id)
SELECT 5, id FROM permissions WHERE parent_id IN (3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19) AND method IS NOT NULL;
