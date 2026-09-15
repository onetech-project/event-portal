-- Reading any event's current banner or logo (spec 027 FR-252, FR-253).
--
-- ═════════════════════════════════════════════════════════════════════════════
-- THE WRITE ROUTES WENT IN WITHOUT THE READ, ON A REASON THAT WAS FALSE.
--
-- 000049 mounted the Super Admin's upload and attach and deliberately omitted
-- GET, on the stated grounds that "the event record the detail page already
-- loads carries `banner_object_key` and `logo_object_key`".
--
-- IT DOES NOT. Those two columns exist on `events` (000022) and are SELECTed by
-- the generated queries, but nothing writes them and nothing exposes them:
-- `EventAdminView` carries neither, and the live asset is the `uploads` row
-- `BrandAssetFor` resolves. `banner_url` on the payload is the old verbatim
-- text column, not the uploaded object.
--
-- So a Super Admin could upload a logo and had no way to see the one already
-- there — the upload control could offer no current value, and the only
-- feedback that an upload had worked was that it did not error.
--
-- The event Admin has had `GET /admin/brand/:kind` since 000019. This is its
-- counterpart, and the two now answer alike.
-- ═════════════════════════════════════════════════════════════════════════════
--
-- Parent 11 is 'Events', where the other `/super-admin/events/...` rows live.
--
-- SCHEMA.md IS DELIBERATELY UNTOUCHED: this writes no structure, only rows.

INSERT INTO permissions (name, parent_id, method, path, description)
VALUES
    ('GET super-admin/events/:id/brand/:kind', 11, 'GET', '/api/v1/super-admin/events/:id/brand/:kind', 'Read any event''s current banner or logo');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name = 'GET super-admin/events/:id/brand/:kind';
