-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only (D-02).
--
-- Spec 027 FR-232: the Super Admin's event table carries a quota column.
--
-- ITS OWN ROUTE, NOT A FIELD ON THE EVENT LIST. `ListEvents` goes through the
-- read cache; remaining quota moves on EVERY booking, so folding it into that
-- payload would attach Principle VII's invalidation duty to the event list on
-- every purchase — turning a cache that exists because events rarely change
-- into one invalidated constantly.
--
-- The number it reports is `ticket_types.quota` summed: REMAINING quota, the
-- live counter checkout decrements, never an original allocation.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET super-admin/events/quotas', 11, 'GET', '/api/v1/super-admin/events/quotas', 'Remaining quota per event for a page of the event table. Uncached; absent means the event has no ticket types');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name = 'GET super-admin/events/quotas';
