-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only (D-02).
--
-- Spec 027 FR-234 and FR-235: the orders and attendees pages each gain a
-- summary card row.
--
-- THEIR OWN ROUTES, not fields on the list payload. The counts describe the
-- WHOLE filtered set while the list answers one page of it — folding them
-- together would recount on every page turn, and would tie a figure an operator
-- glances at to the paging they are doing.
--
-- WHAT THE TWO COUNT IS NOT THE SAME KIND OF THING, which is why they are two
-- routes rather than one:
--   orders/summary    — ORDERS per order status. A free registration counts
--                       under PAID; it is an order that settled. This diverges
--                       from the revenue cards (FR-233) on purpose.
--   attendees/summary — TICKET HOLDERS per admission state. Attendee slots are
--                       created at BOOKING, so the list legitimately holds
--                       people on orders that never settled; they are excluded
--                       here because nobody is coming on an unpaid slot.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET admin/orders/summary', 15, 'GET', '/api/v1/admin/orders/summary', 'Order counts per status for the caller''s own event. Respects every filter except status'),
    ('GET admin/attendees/summary', 15, 'GET', '/api/v1/admin/attendees/summary', 'Ticket-holder counts per admission state for the caller''s own event'),
    ('GET super-admin/orders/summary', 15, 'GET', '/api/v1/super-admin/orders/summary', 'Order counts per status across every event, or one when filtered'),
    ('GET super-admin/attendees/summary', 15, 'GET', '/api/v1/super-admin/attendees/summary', 'Ticket-holder counts per admission state across every event, or one when filtered');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name IN ('GET admin/orders/summary', 'GET admin/attendees/summary');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN ('GET super-admin/orders/summary', 'GET super-admin/attendees/summary');
