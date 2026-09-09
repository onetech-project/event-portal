-- Spec 027: an event gains a brand colour and object-store keys for its logo
-- and banner, and every existing event gains a complete point configuration.
--
-- `events` is a Principle VII cached surface, so writing any of these columns
-- carries the existing invalidation duty (FR-058, spec A-27). No NEW cacheable
-- surface is created here — these are more columns on a surface already
-- enumerated.

-- ---------------------------------------------------------------------------
-- 1. Brand colour and object-store keys on `events`.
-- ---------------------------------------------------------------------------

-- NULLABLE on purpose (FR-055): the unset state is one FR-057 handles by
-- falling back to the design system's own palette, so it has to be reachable.
-- A NOT NULL default would make "this event has no brand colour" unsayable.
-- VARCHAR(9) fits '#RRGGBBAA'; the format itself is validated in the
-- application before interpolation, since a colour reaching a stylesheet is an
-- injection surface (research.md decision 5).
ALTER TABLE events ADD COLUMN brand_primary_color VARCHAR(9);

-- The object-store keys. Both nullable, and `banner_url` is RETAINED rather
-- than replaced: it is the fallback for every event that predates the object
-- store, so no event needs re-uploading and no guest page loses its banner on
-- the day this ships. `banner_object_key` wins where both are present (FR-063).
ALTER TABLE events ADD COLUMN logo_object_key TEXT;
ALTER TABLE events ADD COLUMN banner_object_key TEXT;

-- ---------------------------------------------------------------------------
-- 2. Backfill event_point_settings.
--
-- FR-074 says the configuration is seeded COMPLETE at event creation, which
-- makes "no settings row" a state the application never has to handle. That
-- promise only holds if every event that already exists gets one too — the
-- alternative is a NULL check on every read, forever, to cover events created
-- before today.
--
-- Every column takes its declared default, so this INSERT names none of them.
-- ---------------------------------------------------------------------------
INSERT INTO event_point_settings (event_id)
SELECT id FROM events
ON CONFLICT (event_id) DO NOTHING;
