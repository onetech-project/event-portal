-- Spec 024: event social media links.
--
-- Two tables, each taking an EXISTING shape from this schema rather than
-- inventing a third:
--
--   master_social_media  -- the `genders` master shape, post-000013
--   event_social_media   -- the `event_activities` event-child shape
--
-- No explicit BEGIN/COMMIT: 000013 through 000017 omit it, and golang-migrate
-- wraps each postgres migration itself (the rule 000016 records).

-- 4e. MASTER_SOCIAL_MEDIA (master data)
-- The shared platform list every event draws its channels from. Seeded here;
-- spec 024 admits NO application write path, which is what puts this surface
-- under Principle VII's service-start refresh rather than the commit rule.
--
-- Born in the post-000013 master shape — `smallint GENERATED ALWAYS AS IDENTITY`,
-- not `uuid DEFAULT gen_random_uuid()` — so migration 000013's 40 lines of
-- uuid->smallint surgery are never repeated for this table.
CREATE TABLE master_social_media (
    id smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1..9; the ids are a schema contract, see below
    name varchar(100) NOT NULL UNIQUE, -- display name ONLY; nothing resolves a platform by it
    icon varchar(100) NOT NULL, -- catalog-qualified: '<catalog>:<key>', bare key means lucide
    is_active boolean NOT NULL DEFAULT true, -- retire a platform by clearing this, never by deleting the row
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by varchar(50) NOT NULL, -- 'SYSTEM' for the seeded rows: a reserved literal, not an account
    updated_at timestamptz, -- nullable, NO default — the master shape, unlike the event-child one
    updated_by varchar(50) -- NULL on every seeded row; spec 024 admits no updater
);

-- The seeded ids are FIXED and part of the schema contract, exactly as
-- order_statuses' are (SCHEMA.md §4a). The header's Help-link override resolves
-- the WhatsApp platform by id = 1, NEVER by name, so that renaming the row
-- cannot break the Help link on every event (spec 024 FR-003, FR-020).
--
-- OVERRIDING SYSTEM VALUE is required: GENERATED ALWAYS rejects an explicit id
-- in a plain INSERT.
INSERT INTO master_social_media (id, name, icon, created_by) OVERRIDING SYSTEM VALUE VALUES
    (1, 'WhatsApp',  'brand:whatsapp',  'SYSTEM'),
    (2, 'Instagram', 'brand:instagram', 'SYSTEM'),
    (3, 'Twitter/X', 'brand:x-twitter', 'SYSTEM'),
    (4, 'YouTube',   'brand:youtube',   'SYSTEM'),
    (5, 'TikTok',    'brand:tiktok',    'SYSTEM'),
    (6, 'Facebook',  'brand:facebook',  'SYSTEM'),
    (7, 'LinkedIn',  'brand:linkedin',  'SYSTEM'),
    (8, 'GitHub',    'brand:github',    'SYSTEM'),
    (9, 'Other',     'lucide:link-2',     'SYSTEM');

-- Without this the identity sequence still sits at 1 and the next non-overriding
-- INSERT collides with the seeded rows. 000013 §9 hit exactly this and records it.
SELECT setval(
    pg_get_serial_sequence('master_social_media', 'id'),
    (SELECT COALESCE(MAX(id), 1) FROM master_social_media)
);

-- 15. EVENT_SOCIAL_MEDIA (spec 024 — one event's presence on one platform)
-- CASCADE, like every other event-owned content table: social links must never
-- block an event delete, and must never outlive the event.
--
-- created_by/updated_by are carried here at the request's explicit direction.
-- Noted because it DIVERGES from the other event-child tables (event_activities,
-- event_guest_stars, event_guidelines), none of which carry audit-user columns.
CREATE TABLE event_social_media (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    -- smallint, NOT integer: the FK column and master_social_media.id must be
    -- the same type (the rule 000013 records for orders.status_id).
    -- RESTRICT, not CASCADE: a platform in use is retired via is_active, never
    -- deleted, so a delete that would orphan live links must fail loudly.
    platform_id smallint NOT NULL REFERENCES master_social_media(id) ON DELETE RESTRICT,
    url TEXT NOT NULL, -- validated structurally on write; never fetched
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    created_by varchar(50),
    updated_by varchar(50),
    -- THIS CONSTRAINT IS the one-link-per-platform rule (FR-014). Two links for
    -- one platform would render two identical marks a guest cannot tell apart.
    -- It surfaces as pgconn 23505 and the repository maps it to a domain
    -- sentinel; without that mapping a raw constraint violation reaches the API.
    CONSTRAINT event_social_media_unique_platform UNIQUE (event_id, platform_id)
);

CREATE INDEX idx_event_social_media_event_id ON event_social_media(event_id);
