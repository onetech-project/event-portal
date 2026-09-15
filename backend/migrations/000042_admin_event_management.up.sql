-- Schema source of truth: SCHEMA.md — UNCHANGED by this migration, which adds
-- no column and no table. Permission rows are data (D-02).
--
-- Spec 027 FR-230, FR-231, FR-232, FR-233: the event Admin's own
-- event-management surface, plus the detail page's summary read.
--
-- ---------------------------------------------------------------------------
-- WHY THIS IS A SECOND MIGRATION AND NOT PART OF 000041.
-- ---------------------------------------------------------------------------
--
-- `cmd/api/permissions_test.go` compares mounted routes against seeded
-- permissions in BOTH directions: a route without a row fails, and a row
-- without a route fails too. 000041 ships the fee model on its own, before any
-- of the routes below exist — seeding them there would have failed the build
-- the moment that wave shipped alone. The two-wave split therefore REQUIRES two
-- migrations; the plan said one, and the plan was wrong.
--
-- Each VALUES tuple stays on ONE PHYSICAL LINE: the guard reads these rows with
-- a regex whose separators do not survive a wrapped tuple.
--
-- WITHOUT THE GRANT THE ROUTE IS DEAD, NOT OPEN. `auth.Authorize` fails CLOSED,
-- so a route with no grant is refused for everyone including a Super Admin. A
-- grant is never retroactive: these folders' existing rows were granted by
-- SELECTs that ran once, and a permission added afterwards inherits nothing.
--
-- NOTE WHAT IS ABSENT: there is no POST /api/v1/admin/events and no
-- DELETE /api/v1/admin/event. Creating an event and deleting one are the Super
-- Admin's (FR-042, FR-229), and the refusal is the absence of a route rather
-- than a check inside one — which is what lets the guard above see it.
INSERT INTO permissions (name, parent_id, method, path, description) VALUES
    ('DELETE admin/event/activities/:blockId', 12, 'DELETE', '/api/v1/admin/event/activities/:blockId', 'Delete activities on the caller''s own event'),
    ('DELETE admin/event/guest-stars/:blockId', 12, 'DELETE', '/api/v1/admin/event/guest-stars/:blockId', 'Delete guest stars on the caller''s own event'),
    ('DELETE admin/event/guidelines/:blockId', 12, 'DELETE', '/api/v1/admin/event/guidelines/:blockId', 'Delete guidelines on the caller''s own event'),
    ('DELETE admin/event/social-media/:blockId', 12, 'DELETE', '/api/v1/admin/event/social-media/:blockId', 'Delete social media on the caller''s own event'),
    ('DELETE admin/packages/:id', 14, 'DELETE', '/api/v1/admin/packages/:id', 'Delete packages on the caller''s own event'),
    ('DELETE admin/ticket-types/:id', 13, 'DELETE', '/api/v1/admin/ticket-types/:id', 'Delete ticket types on the caller''s own event'),
    ('GET admin/attendees', 15, 'GET', '/api/v1/admin/attendees', 'That event''s attendees, single-event by definition'),
    ('GET admin/event', 11, 'GET', '/api/v1/admin/event', 'Read the caller''s own event'),
    ('GET admin/event/activities', 12, 'GET', '/api/v1/admin/event/activities', 'Read activities on the caller''s own event'),
    ('GET admin/event/guest-stars', 12, 'GET', '/api/v1/admin/event/guest-stars', 'Read guest stars on the caller''s own event'),
    ('GET admin/event/guidelines', 12, 'GET', '/api/v1/admin/event/guidelines', 'Read guidelines on the caller''s own event'),
    ('GET admin/event/social-media', 12, 'GET', '/api/v1/admin/event/social-media', 'Read social media on the caller''s own event'),
    ('GET admin/event/summary', 11, 'GET', '/api/v1/admin/event/summary', 'The event detail''s card row: status and both revenue figures'),
    ('GET admin/event/terms', 12, 'GET', '/api/v1/admin/event/terms', 'Read terms on the caller''s own event'),
    ('GET admin/orders', 15, 'GET', '/api/v1/admin/orders', 'That event''s orders, single-event by definition'),
    ('GET admin/packages', 14, 'GET', '/api/v1/admin/packages', 'Read packages on the caller''s own event'),
    ('GET admin/packages/:id', 14, 'GET', '/api/v1/admin/packages/:id', 'Read packages on the caller''s own event'),
    ('GET admin/ticket-types', 13, 'GET', '/api/v1/admin/ticket-types', 'Read ticket types on the caller''s own event'),
    ('GET admin/ticket-types/:id', 13, 'GET', '/api/v1/admin/ticket-types/:id', 'Read ticket types on the caller''s own event'),
    ('GET super-admin/events/:id/summary', 11, 'GET', '/api/v1/super-admin/events/:id/summary', 'Any event''s card row: status and both revenue figures'),
    ('POST admin/event/activities', 12, 'POST', '/api/v1/admin/event/activities', 'Create activities on the caller''s own event'),
    ('POST admin/event/guest-stars', 12, 'POST', '/api/v1/admin/event/guest-stars', 'Create guest stars on the caller''s own event'),
    ('POST admin/event/guidelines', 12, 'POST', '/api/v1/admin/event/guidelines', 'Create guidelines on the caller''s own event'),
    ('POST admin/event/social-media', 12, 'POST', '/api/v1/admin/event/social-media', 'Create social media on the caller''s own event'),
    ('POST admin/packages', 14, 'POST', '/api/v1/admin/packages', 'Create packages on the caller''s own event'),
    ('POST admin/ticket-types', 13, 'POST', '/api/v1/admin/ticket-types', 'Create ticket types on the caller''s own event'),
    ('PUT admin/event', 11, 'PUT', '/api/v1/admin/event', 'Update the caller''s own event'),
    ('PUT admin/event/activities/:blockId', 12, 'PUT', '/api/v1/admin/event/activities/:blockId', 'Update activities on the caller''s own event'),
    ('PUT admin/event/guest-stars/:blockId', 12, 'PUT', '/api/v1/admin/event/guest-stars/:blockId', 'Update guest stars on the caller''s own event'),
    ('PUT admin/event/guidelines/:blockId', 12, 'PUT', '/api/v1/admin/event/guidelines/:blockId', 'Update guidelines on the caller''s own event'),
    ('PUT admin/event/social-media/:blockId', 12, 'PUT', '/api/v1/admin/event/social-media/:blockId', 'Update social media on the caller''s own event'),
    ('PUT admin/event/terms', 12, 'PUT', '/api/v1/admin/event/terms', 'Update terms on the caller''s own event'),
    ('PUT admin/packages/:id', 14, 'PUT', '/api/v1/admin/packages/:id', 'Update packages on the caller''s own event'),
    ('PUT admin/ticket-types/:id', 13, 'PUT', '/api/v1/admin/ticket-types/:id', 'Update ticket types on the caller''s own event');
-- The event Admin (role 3) holds its own event's surface.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Admin'
   AND p.name IN (
        'DELETE admin/event/activities/:blockId',
        'DELETE admin/event/guest-stars/:blockId',
        'DELETE admin/event/guidelines/:blockId',
        'DELETE admin/event/social-media/:blockId',
        'DELETE admin/packages/:id',
        'DELETE admin/ticket-types/:id',
        'GET admin/attendees',
        'GET admin/event',
        'GET admin/event/activities',
        'GET admin/event/guest-stars',
        'GET admin/event/guidelines',
        'GET admin/event/social-media',
        'GET admin/event/summary',
        'GET admin/event/terms',
        'GET admin/orders',
        'GET admin/packages',
        'GET admin/packages/:id',
        'GET admin/ticket-types',
        'GET admin/ticket-types/:id',
        'POST admin/event/activities',
        'POST admin/event/guest-stars',
        'POST admin/event/guidelines',
        'POST admin/event/social-media',
        'POST admin/packages',
        'POST admin/ticket-types',
        'PUT admin/event',
        'PUT admin/event/activities/:blockId',
        'PUT admin/event/guest-stars/:blockId',
        'PUT admin/event/guidelines/:blockId',
        'PUT admin/event/social-media/:blockId',
        'PUT admin/event/terms',
        'PUT admin/packages/:id',
        'PUT admin/ticket-types/:id');

-- The Super Admin (role 5) holds the cross-event summary read.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.name = 'Super Admin'
   AND p.name IN (
        'GET super-admin/events/:id/summary');
