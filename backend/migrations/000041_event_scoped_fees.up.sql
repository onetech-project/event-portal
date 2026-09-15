-- Schema source of truth: SCHEMA.md — MOVED IN THIS COMMIT, because this
-- migration adds a column (the standing rule, D-02).
--
-- Spec 027 FR-228: a fee carries a SCOPE. Global fees are the Super Admin's and
-- reach every booking on every event; event fees are the Admin's own. The two
-- apply as a UNION — there is no inheritance step, no override, and no way for
-- an event to opt out of a global fee. That last property is what makes it safe
-- to hand an event Admin the Fee tab at all (FR-230).

-- ---------------------------------------------------------------------------
-- 1. fees.event_id — NULL is a VALUE here, not an absence
-- ---------------------------------------------------------------------------
--
-- NULL means "this fee applies to every event". It is the state the two seeded
-- rows (PPN 11%, Admin Fee Rp1200) land in for free the moment the column
-- exists without a default — which is why this migration writes NO data
-- statement at all. The superseded per-event-only model would have copied both
-- rows onto every event, 2xN rows, and left every future event's tax line to
-- human memory.
ALTER TABLE fees
    ADD COLUMN event_id UUID NULL REFERENCES events(id) ON DELETE CASCADE;

COMMENT ON COLUMN fees.event_id IS
'Fee scope (spec 027 FR-228). NULL means GLOBAL — the fee is applied to every booking on every event, and only a Super Admin may write it. A value means EVENT-scoped: applied only to bookings on that event, and writable by that event''s Admin. Booking applies the UNION of both — every active global row PLUS every active row of the booking''s event — so an event can never opt out of a global fee. There is no inheritance layer and no override; an event is never "using the defaults" as opposed to its own. ON DELETE CASCADE removes an event''s own fee rows with the event; it does NOT reach order_fees, which is deliberately not a foreign key onto this table (migration 0010), so past orders keep their frozen lines through an event delete.';

-- ---------------------------------------------------------------------------
-- 2. THE INDEX SWAP. Order matters, and the obvious single index is WRONG.
-- ---------------------------------------------------------------------------
--
-- The old constraint must go first: while UNIQUE (name) stands, no event may
-- hold a fee named for a global one, and the first attempt fails.
ALTER TABLE fees DROP CONSTRAINT fees_name_key;

-- TWO PARTIAL INDEXES, NOT ONE COMPOSITE. This is not a style preference.
--
-- A single UNIQUE (event_id, name) does not constrain the global rows AT ALL:
-- PostgreSQL treats NULL as distinct from NULL, so (NULL, 'PPN') is insertable
-- any number of times — and every copy is then applied to every booking on
-- every event. The product silently double-charges from the second row on, and
-- nothing in a passing test suite reveals it until that row exists.
--
-- Collapsing these two into one composite index looks tidier and is the change
-- a later reader is most likely to make. Do not.
CREATE UNIQUE INDEX fees_global_name_key
    ON fees (name) WHERE event_id IS NULL;

CREATE UNIQUE INDEX fees_event_name_key
    ON fees (event_id, name) WHERE event_id IS NOT NULL;

-- The scope lookup on the booking path: one predicate,
-- `WHERE is_active AND (event_id IS NULL OR event_id = $1)`, on the booking
-- transaction. It must never become two round trips — the quota UPDATE holds a
-- row lock and a second pool connection taken inside it starves the pool.
CREATE INDEX idx_fees_event_id ON fees (event_id);

-- ---------------------------------------------------------------------------
-- 3. The Admin's fee surface — folder 16 ('Fees'), granted to Admin only
-- ---------------------------------------------------------------------------
--
-- WITHOUT THE GRANT THE ROUTE IS DEAD, NOT OPEN. `auth.Authorize` fails CLOSED,
-- so a route with no grant is refused for everyone including a Super Admin. A
-- grant is never retroactive either: folder 16's existing rows were granted to
-- role 5 individually, and adding a permission does not inherit that.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
--
-- The Super Admin's /super-admin/fees routes are NOT re-seeded — they already
-- exist and are unchanged on the wire. What changed there is behaviour inside
-- the handler (global-only by default, `?event_id=` for the union read), which
-- needs no permission row.
--
-- ONLY the Admin (role 3) is granted these. The Super Admin reaches every fee
-- through /super-admin/fees; giving them an event-scoped twin would put the
-- same capability behind two routes and leave permissions_test.go unable to say
-- which one authorises what.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET admin/fees', 16, 'GET', '/api/v1/admin/fees', 'List the caller''s own event fees plus the active global fees, each marked with its scope and whether the caller may edit it'),
    ('POST admin/fees', 16, 'POST', '/api/v1/admin/fees', 'Create a fee on the caller''s own event. Refuses a body carrying event_id, and refuses a name held by an active global fee'),
    ('PUT admin/fees/:id', 16, 'PUT', '/api/v1/admin/fees/:id', 'Update a fee on the caller''s own event. Refuses a global fee''s id'),
    ('DELETE admin/fees/:id', 16, 'DELETE', '/api/v1/admin/fees/:id', 'Delete a fee on the caller''s own event. Refuses a global fee''s id');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name IN ('GET admin/fees', 'POST admin/fees', 'PUT admin/fees/:id', 'DELETE admin/fees/:id');
