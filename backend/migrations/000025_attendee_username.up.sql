-- Schema source of truth: SCHEMA.md. Both columns are mirrored there in the
-- same commit.
--
-- Spec 027: a visitor needs a NAME that is not their email address.
--
-- The leaderboard shows a handle beside each competitor, and until now there
-- was nothing to show: `attendees` carries `name`, `email`, `phone`, `dob` and
-- a gender, while `users.username` belongs to STAFF accounts. The screen was
-- deriving one from the email's local part, which leaks the address it was
-- meant to replace and collides for two people at different domains.

-- The per-event prefix an organiser chooses. It lives beside the point rules
-- because it is the same thing: per-event configuration of the points feature,
-- seeded when the event is created (FR-074) and edited on the same screen.
--
-- 'user' as the DEFAULT rather than NULL, so every event has a working prefix
-- from the moment it exists and no code path has to handle its absence.
ALTER TABLE event_point_settings
    ADD COLUMN username_prefix VARCHAR(20) NOT NULL DEFAULT 'user'
        -- Constrained to what can appear in a handle. Without this an organiser
        -- could set a prefix containing a space or a quote and every visitor at
        -- that event would carry it.
        CHECK (username_prefix ~ '^[A-Za-z0-9_-]{1,20}$');

-- The handle itself, stamped when the slot is created and never changed.
--
-- NULLABLE, because rows created before this migration have none and inventing
-- one for a ticket already issued would change what a visitor was told. The
-- backfill below gives every existing row a handle; the column stays nullable
-- so that backfill is a fact rather than a constraint nothing can violate.
ALTER TABLE attendees ADD COLUMN username VARCHAR(64);

-- Existing attendees get one now, using their own event's prefix.
--
-- Joined through the ticket type because `attendees` deliberately carries no
-- event_id. COALESCE for the event whose settings row predates seeding.
UPDATE attendees a
   SET username = COALESCE(s.username_prefix, 'user') || '_' ||
                  lpad((floor(random() * 100000000))::bigint::text, 8, '0')
  FROM ticket_types tt
  LEFT JOIN event_point_settings s ON s.event_id = tt.event_id
 WHERE tt.id = a.ticket_type_id;

-- The leaderboard reads one handle per competitor, and reads it by email.
CREATE INDEX idx_attendees_username ON attendees (username);
