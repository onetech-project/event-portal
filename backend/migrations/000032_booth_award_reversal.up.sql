-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 027 FR-186 and FR-188, Constitution Principle XI: an Admin may REMOVE a
-- booth award from a booth's Activity list.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY THIS IS NOT SHAPED LIKE THE TENANT VOID (migration 000031).
--
-- Both solve the same problem: reversing a credit, and being able to refuse a
-- SECOND reversal of the same thing. Migration 000031 could put `voided_at` on
-- the row being reversed, because a tenant sale IS a row -- `tenant_transactions`.
--
-- A booth award is not. It exists as a `visitor_point_ledger` entry, which is
-- append-only and cannot be stamped, plus a counter in `booth_ticket_awards`
-- whose key is (booth_id, ticket_id, period_start) -- five awards in one day are
-- ONE row with awarded_count = 5, so there is no per-award identity to mark.
--
-- So the marker moves onto the CORRECTION instead: the compensating entry names
-- the entry it cancels. That keeps 000031's argument intact -- "has an
-- adjustment that happens to cancel this award" is still not a decidable
-- question -- while adding no second record of an award beside the ledger entry
-- that already is one.
--
-- The alternative was a `booth_awards` table mirroring `tenant_transactions`.
-- Rejected: two rows per award that must agree, and nothing making them.
-- See specs/027-event-rbac-visitor-points/research.md, decision 6.
--
-- NOTHING IS BACKFILLED, and nothing can be. Principle XI forbids a migration
-- editing history in place, and `visitor_point_ledger_no_update_or_delete`
-- would refuse the UPDATE anyway. The column is written on INSERT and never
-- again. History predating this migration has no reversals, which is the
-- correct answer rather than a gap.
ALTER TABLE visitor_point_ledger
    ADD COLUMN reverses_ledger_entry_id UUID REFERENCES visitor_point_ledger(id) ON DELETE RESTRICT;

-- THIS INDEX IS THE REFUSAL, not an optimisation.
--
-- Principle XI: "a configured award limit MUST NOT be exceeded by concurrent
-- attempts ... enforced by the database, never by a read-then-write in
-- application code." FR-186 applies the same rule to removal: the second one is
-- refused because this index rejects it, not because a handler remembered to
-- look first. One entry may be reversed at most once.
--
-- PARTIAL, deliberately. PostgreSQL defaults to NULLS DISTINCT, so a bare
-- UNIQUE would already admit the many NULLs -- almost every entry reverses
-- nothing. Stating the predicate says the intent instead of relying on that,
-- which is the argument migrations 000019 (permissions_method_path_key,
-- user_roles_one_active_per_user) and 000021 (uploads_one_live_brand_asset)
-- each make in their own comments.
CREATE UNIQUE INDEX visitor_point_ledger_one_reversal_per_entry
    ON visitor_point_ledger (reverses_ledger_entry_id)
 WHERE reverses_ledger_entry_id IS NOT NULL;

-- Spec 027 FR-186 and FR-188: two routes, two permission rows. Without them the
-- middleware fails closed and both are unreachable for everyone.
--
-- Folder 6 is booths. The value tuple stays on ONE LINE, and the reason is not
-- the one migration 000031's comment gives. `cmd/api/permissions_test.go` reads
-- these rows with `\('[^']*', \d+, '([A-Z]+)', '([^']+)'` -- a pattern with no
-- `.` in it at all, so Go's `s` flag is irrelevant and `[^']*` matches newlines
-- happily. What actually fails on a wrapped VALUES is the literal `\('` and the
-- literal `, ` separators. Same conclusion, different mechanism.
INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('GET admin/booths/:id/awards', 6, 'GET', '/api/v1/admin/booths/:id/awards', 'Read one booth''s awards, one row per award, excluding any already reversed');

INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('POST admin/booths/:id/awards/:entry_id/reverse', 6, 'POST', '/api/v1/admin/booths/:id/awards/:entry_id/reverse', 'Reverse one booth award by appending a compensating adjustment');

-- Granted EXPLICITLY to the two roles that hold folder 6. Migration 000019
-- granted that folder with a SELECT, and that SELECT ran once: a permission
-- added afterwards is not retroactively granted, and a route with no grant is
-- UNREACHABLE rather than open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name IN (
         'GET admin/booths/:id/awards',
         'POST admin/booths/:id/awards/:entry_id/reverse'
       )
   AND r.id IN (3, 5);
