-- Schema source of truth: SCHEMA.md — UNCHANGED. Permission rows only (D-02).
--
-- Spec 027 FR-230: an event Admin authors social links on their event's Social
-- media tab, and the form offers the platforms from the PLATFORM MASTER LIST.
--
-- Without this read the tab renders with an empty platform dropdown and no
-- error — the master list is loaded with a `catch` that falls back to [], on
-- purpose, so that a list which will not load cannot put a red banner over the
-- whole content surface. The failure is therefore SILENT, which is why the
-- route exists rather than the Admin being granted the Super Admin's.
--
-- READ ONLY. Creating, renaming and retiring a platform stays the Super
-- Admin's: the list is the platform's, not the event's.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: cmd/api/permissions_test.go
-- reads these rows with a regex whose separators do not survive a wrapped tuple.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('GET admin/social-platforms', 17, 'GET', '/api/v1/admin/social-platforms', 'Read the platform social-media master list, to author event links against. Read only');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name = 'GET admin/social-platforms';
