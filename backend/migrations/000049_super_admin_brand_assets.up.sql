-- The Super Admin's banner and logo uploads (spec 027 FR-252, FR-253).
--
-- ═════════════════════════════════════════════════════════════════════════════
-- THE SUPER ADMIN COULD NOT UPLOAD EITHER KIND, AND NOTHING SAID SO.
--
-- The upload surface is `POST /admin/brand/:kind/upload` and
-- `PUT /admin/brand/:kind`, seeded in 000019 — both event-Admin scoped, taking
-- the event from the SESSION, which is what makes it impossible to address
-- another event's branding from that workspace.
--
-- The Super Admin's only brand route is `PUT /super-admin/events/:id/brand`
-- (000044), and its own description says what it does: "Set any event's brand
-- primary COLOUR". There has never been a route for the images.
--
-- So the event form's banner dropzone (FR-252) and the Others tab's logo upload
-- (FR-253) had nothing behind them on the workspace that creates events.
-- ═════════════════════════════════════════════════════════════════════════════
--
-- ONE `:kind` FOR BOTH IMAGES, matching the Admin's pair: `brand_assets.go`
-- already accepts banner or logo, and `master_upload_type` seeds both (2 and 3)
-- as a fixed schema contract. The logo therefore arrives with the banner rather
-- than needing a route of its own.
--
-- Parent 11 is 'Events', where the other `/super-admin/events/...` rows live.
--
-- SCHEMA.md IS DELIBERATELY UNTOUCHED: this writes no structure, only rows.
-- It documents the `permissions` TABLE and none of its contents.

INSERT INTO permissions (name, parent_id, method, path, description)
VALUES
    ('POST super-admin/events/:id/brand/:kind/upload', 11, 'POST', '/api/v1/super-admin/events/:id/brand/:kind/upload', 'Get a credential to upload any event''s banner or logo'),
    ('PUT super-admin/events/:id/brand/:kind', 11, 'PUT', '/api/v1/super-admin/events/:id/brand/:kind', 'Attach an uploaded banner or logo to any event');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN (
        'POST super-admin/events/:id/brand/:kind/upload',
        'PUT super-admin/events/:id/brand/:kind');
