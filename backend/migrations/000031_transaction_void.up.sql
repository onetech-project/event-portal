-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 027 FR-184, Constitution Principle XI: an Admin may VOID a tenant sale.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- NOTHING IS DELETED. THIS MARKS, IT DOES NOT REMOVE.
--
-- Principle XI is explicit that ledger entries are never updated and never
-- deleted, and that a correction MUST be a new compensating entry. Voiding a
-- sale therefore APPENDS an ADMIN_ADJUSTMENT entry for minus the points that
-- sale awarded — one of the four sources the principle already permits, so no
-- fifth is introduced — and stamps the transaction with who did it and when.
--
-- The original sale row and its original ledger entry both stay. The balance
-- falls because the two entries sum, which is the only mechanism a balance is
-- ever allowed to change by.
--
-- WHY A COLUMN AT ALL, rather than inferring a void from the compensating
-- entry: voiding twice must be refusable, and "has an adjustment that happens
-- to cancel this sale" is not a decidable question — an admin may legitimately
-- adjust a balance by the same figure for an unrelated reason. A marker on the
-- row makes the second attempt a lookup rather than a guess.
ALTER TABLE tenant_transactions
    ADD COLUMN voided_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN voided_by UUID REFERENCES users(id) ON DELETE RESTRICT;

-- Both or neither. A void with no author is not an audit trail, and an author
-- with no time is not a record — the same standard Principle XI sets for a
-- ledger entry, applied to the marker that produces one.
ALTER TABLE tenant_transactions
    ADD CONSTRAINT tenant_transactions_void_is_attributed
    CHECK ((voided_at IS NULL) = (voided_by IS NULL));

-- The Overview list reads one tenant's LIVE sales, newest first, and a voided
-- row is excluded. Partial, because voided rows are never the ones being
-- listed: the index carries only what the query returns.
CREATE INDEX idx_tenant_transactions_live
    ON tenant_transactions (tenant_id, created_at DESC)
    WHERE voided_at IS NULL;

-- Spec 027 FR-180 and FR-184: two routes, two permission rows. Without them the
-- middleware fails closed and both are unreachable for everyone.
--
-- Folder 5 is tenants. The value tuple stays on ONE LINE:
-- `cmd/api/permissions_test.go` reads these rows with
-- `\('[^']*', \d+, '([A-Z]+)', '([^']+)'`, and a wrapped VALUES matches nothing,
-- so the route reads as unseeded.
--
-- (Corrected 2026-09-07: this said the cause was a missing `(?s)` flag. That
-- pattern contains no `.` at all, so the flag is irrelevant to it and `[^']*`
-- matches newlines happily. What actually fails on a wrapped tuple is the
-- literal `\('` and the literal `, ` separators. Same conclusion, different
-- mechanism -- and the wrong one was being copied into new migrations.)
INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('GET admin/tenants/:id/transactions', 5, 'GET', '/api/v1/admin/tenants/:id/transactions', 'Read one merchant''s sales, with the amount and points of each');

INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('POST admin/tenants/:id/transactions/:transaction_id/void', 5, 'POST', '/api/v1/admin/tenants/:id/transactions/:transaction_id/void', 'Void one sale and reverse the points it awarded');

-- Granted EXPLICITLY to the two roles that hold folder 5. Migration 000019
-- granted that folder with a SELECT, and that SELECT ran once: a permission
-- added afterwards is not retroactively granted, and a route with no grant is
-- UNREACHABLE rather than open.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name IN (
         'GET admin/tenants/:id/transactions',
         'POST admin/tenants/:id/transactions/:transaction_id/void'
       )
   AND r.id IN (3, 5);
