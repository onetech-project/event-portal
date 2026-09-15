-- The Attendance Overview's Scanner filter options (spec 027 FR-268,
-- research Decision 25).
--
-- ═════════════════════════════════════════════════════════════════════════════
-- A DEDICATED ROUTE, BECAUSE THE OBVIOUS REUSE IS A PRIVILEGE ESCALATION.
--
-- `GET /super-admin/users?role_id=4&event_id=…` already answers "gate keepers at
-- event Y, searched and paged". It is granted to the Super Admin ALONE
-- (migration 000034), and granting it to an event Admin so their own page could
-- fill a filter would hand a single-event operator a cross-event roster of every
-- account in the system.
--
-- The event-scoped twin cannot answer the other half either: FR-268's options
-- include every Super Admin, whose assignment is GLOBAL with a NULL event_id, so
-- an event-scoped staff query excludes them by construction.
-- ═════════════════════════════════════════════════════════════════════════════
--
-- SCHEMA.md IS DELIBERATELY UNTOUCHED: this writes rows, not structure.
--
-- Parent 15 is the group the orders and attendees lists already sit under.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET admin/attendees/scanners', 15, 'GET', '/api/v1/admin/attendees/scanners', 'The staff a Scanner filter may offer for the caller''s own event: everyone on it, plus every super admin, who is bound to no event'),
    ('GET super-admin/attendees/scanners', 15, 'GET', '/api/v1/super-admin/attendees/scanners', 'The same, across every event or narrowed to one. event_id is OPTIONAL and narrows rather than gates, matching the rest of this workspace where an absent filter means all');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name = 'GET admin/attendees/scanners';

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN ('GET admin/attendees/scanners', 'GET super-admin/attendees/scanners');
