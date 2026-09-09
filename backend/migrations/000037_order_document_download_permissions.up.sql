-- Schema source of truth: SCHEMA.md — unchanged by this migration, which adds
-- no column and no table.
--
-- Spec 026 (admin document download), reaching the RBAC routes for the first
-- time. The two downloads were written before event-scoped RBAC existed and
-- arrived on `/api/v1/admin/orders/:id/{tickets,receipt}` with no permission
-- row, because none was needed then. They now sit on the super-admin group
-- beside the resend they belong with.
--
-- ---------------------------------------------------------------------------
-- WITHOUT THESE ROWS THE FEATURE IS DEAD, NOT OPEN.
--
-- `auth.Authorize` fails CLOSED: a route with no permission row is unreachable
-- for everyone, a Super Admin included. `cmd/api/permissions_test.go` is what
-- catches the omission, and it is the only thing that would have.
-- ---------------------------------------------------------------------------
--
-- Folder 15 is "Orders and attendees" — the same folder as the resend, because
-- an operator who may re-send a buyer's tickets may equally hand over the same
-- document at the door. They are GETs: they read, send no mail and write
-- nothing (spec 026 FR-010, FR-011).
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: `cmd/api/permissions_test.go`
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET super-admin/orders/:id/tickets', 15, 'GET', '/api/v1/super-admin/orders/:id/tickets', 'Download an order''s e-ticket document, without sending any mail'),
    ('GET super-admin/orders/:id/receipt', 15, 'GET', '/api/v1/super-admin/orders/:id/receipt', 'Download an order''s payment receipt, without sending any mail');

-- Granted EXPLICITLY. Migration 000019 granted folder 15 with a SELECT, and that
-- SELECT ran once: a permission added afterwards is not retroactively granted,
-- and a route with no grant is UNREACHABLE rather than open.
--
-- Role 5 alone, matching every other row in folder 15.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name IN ('GET super-admin/orders/:id/tickets', 'GET super-admin/orders/:id/receipt')
   AND r.id = 5;
