-- Reverse of 000054. Permission rows only; no schema.
--
-- Grants go BEFORE permissions: role_permissions references permissions. The
-- folder goes last, because its leaves reference it.
DELETE FROM role_permissions
 WHERE permission_id IN (SELECT id FROM permissions WHERE name IN (
    'GET admin/story-submissions',
    'GET admin/story-submissions/:id/proofs',
    'POST admin/story-submissions/:id/reverse',
    'GET super-admin/story-submissions',
    'GET super-admin/story-submissions/:id/proofs',
    'POST super-admin/story-submissions/:id/reverse'
));

DELETE FROM permissions WHERE name IN (
    'GET admin/story-submissions',
    'GET admin/story-submissions/:id/proofs',
    'POST admin/story-submissions/:id/reverse',
    'GET super-admin/story-submissions',
    'GET super-admin/story-submissions/:id/proofs',
    'POST super-admin/story-submissions/:id/reverse'
);

DELETE FROM permissions WHERE name = 'Story Management';
