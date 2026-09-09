-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 027 FR-169, amended: ONE ADDRESS AT ONE EVENT HAS ONE HANDLE.
--
-- Migration 000025 stamped a fresh `{prefix}_{8 digits}` per attendee ROW. A
-- balance is keyed on the ADDRESS, though, so someone holding three tickets is
-- ONE competitor whose points merge into one leaderboard row — and that row
-- arrived wearing whichever of three names the query happened to reach.
--
-- Checkout reconciles new rows from here on (UpdateAttendeeDetails). This
-- collapses the ones 000025's backfill already stamped, which is every attendee
-- that existed before today.

-- DISTINCT ON picks one row per (event, address); the ORDER BY decides which.
-- Ordered by the ORDER's creation, because `attendees` carries no timestamp of
-- its own — the earliest booking's handle is the one the visitor has had
-- longest, and `a.id` breaks a tie so the choice is total rather than left to
-- whatever the planner returns.
WITH canonical AS (
    SELECT DISTINCT ON (tt.event_id, lower(a.email))
           tt.event_id    AS event_id,
           lower(a.email) AS email_key,
           a.username     AS username
      FROM attendees a
      JOIN ticket_types tt ON tt.id = a.ticket_type_id
      JOIN orders o        ON o.id = a.order_id
     WHERE a.email IS NOT NULL
       AND btrim(a.email) <> ''
     ORDER BY tt.event_id, lower(a.email), o.created_at, a.id
)
UPDATE attendees a
   SET username = c.username
  FROM ticket_types tt, canonical c
 WHERE tt.id = a.ticket_type_id
   AND c.event_id  = tt.event_id
   AND c.email_key = lower(a.email)
   -- Attendees with NO address keep their own handles and are NOT merged. They
   -- are not one person: `PlaceholderEmail` already refuses to merge them in
   -- the ledger, and merging them here would put every anonymous holder at an
   -- event under a single name.
   AND a.email IS NOT NULL
   AND btrim(a.email) <> ''
   -- Only rows that actually disagree, so a re-run writes nothing.
   AND a.username IS DISTINCT FROM c.username;
