-- 000039: Point Management (spec 027, FR-211 to FR-219)
--
-- Four things, and THE ORDER BELOW IS LOAD-BEARING. Steps 2 and 4 read columns
-- that step 5 drops. Reorder them, or drop the copies, and every existing event
-- silently reverts to the seeded default -- a data loss that presents as a
-- migration that ran cleanly.
--
-- What changes, and why:
--
--   * The tenant rule gains a SECOND MODE. It was `floor(amount / step) *
--     per_step` and nothing else; it is now that (MULTIPLY) or a list of
--     threshold rules resolved by highest matching reward (CONDITIONS).
--     Both live in ONE JSONB document so that switching mode cannot lose the
--     other side -- see the column comment.
--
--   * The minimum transaction amount is WITHDRAWN (FR-068). The rule set
--     already expresses any floor an organiser wants, and a separate scalar was
--     a second way to say the same thing that could disagree with the first.
--
--   * Social-media submission settings arrive (FR-216). Spec 028 owns the
--     visitor upload flow and enforces the cap; this table only configures it.
--
--   * `username_prefix` MOVES to `events`. It prefixes visitor display names,
--     which is an event's own setting rather than a point rule -- and
--     `internal/points` never actually consumed it. Its real reader generates
--     handles at ticket issue and today subqueries THIS table to do so; after
--     this migration it reads a column on the row it already relates to.
--
-- The table is deliberately NOT renamed. `event_point_settings` is what tells a
-- future maintainer the table goes when the points subsystem goes (Constitution
-- Principle XI, severability). Moving the one column that did not fit is
-- cheaper than spending that signal.

BEGIN;

-- 1. `events` gains the visitor handle prefix, with the CHECK the old column
--    carried. Without it an organiser could set a prefix containing a space or
--    a quote and every visitor at that event would carry it in their handle.
ALTER TABLE events
    ADD COLUMN username_prefix VARCHAR(20) NOT NULL DEFAULT 'user'
        CHECK (username_prefix ~ '^[A-Za-z0-9_-]{1,20}$');

-- 2. Carry each event's existing prefix across. MUST run before step 5.
UPDATE events e
   SET username_prefix = s.username_prefix
  FROM event_point_settings s
 WHERE s.event_id = e.id;

-- 3. The new point settings columns.
--
--    `NOT NULL` WITH A DEFAULT backfills every existing row in one statement,
--    which is what keeps "every event has a complete configuration from the
--    moment it exists" (FR-074) true for events that already exist. A nullable
--    column plus a later UPDATE would leave a window in which an event has no
--    configuration -- the state FR-074 exists to forbid.
ALTER TABLE event_point_settings
    -- What one validated social-media submission awards (FR-216). May be zero:
    -- an event that awards nothing for a post is a legitimate configuration.
    ADD COLUMN social_points_per_upload NUMERIC(20, 2) NOT NULL DEFAULT 10.00
        CHECK (social_points_per_upload >= 0),

    -- How many submissions one visitor may make PER DAY, refilling at midnight
    -- Asia/Jakarta (FR-216, settled 2026-09-09).
    --
    -- The period is FIXED, so there is no period column: the design states "per
    -- day" and draws no selector beside the number. `PeriodStart(PeriodDay, ...)`
    -- in internal/points/period.go supplies the boundary, and it is Jakarta
    -- rather than the server's UTC for the reason FR-071 already gives -- a UTC
    -- boundary lands at 07:00 local and would refill allowances mid-event.
    --
    -- NOT NULL with no "unlimited" state, unlike default_award_limit: Principle
    -- XII makes this cap the ONLY control on an unverified point source, so "no
    -- cap" is deliberately not a configuration this column offers. Zero means
    -- submissions are switched off, which is a setting rather than an error.
    ADD COLUMN social_upload_limit INTEGER NOT NULL DEFAULT 1
        CHECK (social_upload_limit >= 0),

    -- THE WHOLE TENANT RULE, IN ONE DOCUMENT (FR-211 to FR-214).
    --
    --   {
    --     "mode": "MULTIPLY",                                  -- or "CONDITIONS"
    --     "multiply":   {"amount": "10000.00", "point": "10.00"},
    --     "conditions": [{"operator": ">", "amount": "20000.00", "point": "20.00"}]
    --   }
    --
    -- BOTH BRANCHES ARE ALWAYS PRESENT, AND THAT IS THE POINT. `mode` selects
    -- which one prices a sale; the other is retained, not applied. Holding them
    -- in one document is what makes "switching mode preserves what the other
    -- mode held" (FR-211) structural: there is no payload that can omit a
    -- branch and no code path that can forget to write it. The alternative --
    -- two columns per mode plus a mode column -- kept the inactive side alive
    -- only by requiring every write to send fields it was not using, a
    -- discipline enforced by nobody whose failure surfaced one mode switch later
    -- as a step amount mysteriously back at its default.
    --
    -- STORED AS STRINGS, not JSON numbers. This is the project's wire rule for
    -- money and points applied to storage: one representation everywhere, so no
    -- reader has to know which form a given document used.
    --
    -- OPERATORS ARE ASCII: > < >= <= = . The screen renders the glyphs >= and
    -- <= as their Unicode equivalents; those never reach this column, because a
    -- confusable character inside a stored operator is invisible in a diff and
    -- in a log.
    --
    -- A rule has NO id and NO position. Resolution is by highest matching
    -- reward (FR-213), so order carries no meaning -- persisting one would be
    -- storing a fact the resolution promises to ignore. Nothing outside this
    -- document references a rule: a sale's award is a number priced when it was
    -- recorded (FR-072), never a pointer into a configuration a later save
    -- rewrote.
    --
    -- The DEFAULT is what seeds a new event (FR-074), so there is exactly one
    -- definition of the seeded rule and Go does not compose a second.
    ADD COLUMN tenant_rule JSONB NOT NULL
        DEFAULT '{"mode":"MULTIPLY","multiply":{"amount":"10000.00","point":"10.00"},"conditions":[]}'::jsonb,

    -- Two cheap structural CHECKs. They keep a malformed document out at the
    -- boundary; they are NOT the user-facing validation. FR-214 requires a
    -- refusal naming WHICH rule was wrong -- `tenant_rule.conditions[1].operator`
    -- -- and a constraint violation yields a constraint name, not a row index.
    -- That validation lives in Go, and would have had to whether the rules were
    -- a document or a child table.
    ADD CONSTRAINT event_point_settings_tenant_rule_mode
        CHECK (tenant_rule->>'mode' IN ('MULTIPLY', 'CONDITIONS')),
    ADD CONSTRAINT event_point_settings_tenant_rule_conditions_array
        CHECK (jsonb_typeof(tenant_rule->'conditions') = 'array');

-- 4. Carry each event's existing MULTIPLY rule INTO the document. MUST run
--    before step 5, and MUST NOT be skipped: without it every event reverts to
--    the Rp10.000 -> 10 default above, and the migration still reports success.
--
--    `::text` on the numerics is deliberate -- it produces "25000.00", matching
--    the string representation the document uses everywhere else.
UPDATE event_point_settings
   SET tenant_rule = jsonb_build_object(
           'mode', 'MULTIPLY',
           'multiply', jsonb_build_object(
               'amount', step_amount::text,
               'point', points_per_step::text
           ),
           'conditions', '[]'::jsonb
       );

-- 5. Drop what has been superseded or moved. Everything above has already read
--    these columns.
ALTER TABLE event_point_settings
    DROP COLUMN step_amount,
    DROP COLUMN points_per_step,
    DROP COLUMN min_transaction_amount,
    DROP COLUMN username_prefix;

-- NO PERMISSION ROWS, in either direction.
--
-- The rule and the social settings ride on GET/PUT /api/v1/admin/point-settings,
-- whose two permissions were seeded by 000019. Event Management re-parents a
-- PAGE over the existing admin/brand permissions. Nothing here adds an API
-- route, so nothing here adds a grant -- which is the only reason this migration
-- needs none of the role_permissions-before-permissions down ordering the three
-- before it did. A table rename would not have needed one either: permissions
-- name routes, not tables.

COMMIT;
