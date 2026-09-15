-- Remove the event detail's summary read (spec 027 FR-241).
--
-- ═════════════════════════════════════════════════════════════════════════════
-- THE CARD ROW IS GONE, SO THE PERMISSION MUST GO WITH IT.
--
-- FR-241 deletes `EventSummaryCards`: the event's status becomes a badge beside
-- its name, taken from the event record the page already loads, and its revenue
-- moves to the orders page, where the orders behind the figure actually live.
--
-- `cmd/api/permissions_test.go` compares mounted routes to seeded permissions in
-- BOTH directions, so the route and its seed have to die in the same change. A
-- permission left behind is not inert: it is a grant that names a path nothing
-- serves, and the next reader cannot tell whether the route was lost by accident.
-- ═════════════════════════════════════════════════════════════════════════════
--
-- SCHEMA.md IS DELIBERATELY UNTOUCHED, and that is not the usual oversight.
-- The repository rule pairs SCHEMA.md with any migration that moves structure.
-- This one writes no structure — it deletes two rows from `permissions` and the
-- grants pointing at them. SCHEMA.md documents the `permissions` TABLE and none
-- of its rows, so there is nothing here for it to say.
--
-- Seeded by 000042_admin_event_management.up.sql. The down file restores both
-- rows and both grants, so 000042 remains readable as the thing that created
-- them rather than being edited after the fact.

-- GRANTS FIRST. `role_permissions.permission_id` is ON DELETE RESTRICT, so
-- deleting the permission row while a grant still references it is refused.
DELETE FROM role_permissions
 WHERE permission_id IN (
        SELECT id FROM permissions
         WHERE name IN ('GET admin/event/summary',
                        'GET super-admin/events/:id/summary'));

DELETE FROM permissions
 WHERE name IN ('GET admin/event/summary',
                'GET super-admin/events/:id/summary');
