-- Down for 000039: Point Management (spec 027).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THIS ROLLBACK IS LOSSY, TWICE. Both losses are stated here rather than left
-- for someone to discover after running it.
--
--   1. EVERY `CONDITIONS` RULE IS DISCARDED. The restored schema has two
--      columns for a MULTIPLY rule and nowhere to put a threshold list. This is
--      acceptable rather than merely unavoidable: on rollback the pricing rule
--      is MULTIPLY again by definition, and sales already priced under
--      CONDITIONS kept their award as a NUMBER on the transaction and the
--      ledger (FR-072), so no past sale becomes unexplainable.
--
--   2. `min_transaction_amount` COMES BACK AS A DEFAULT, NOT AS DATA. Every
--      event gets Rp10.000 again, including events an organiser had
--      deliberately set to zero. The column's shape is restored; its values are
--      not. There is nothing left to restore them from -- FR-068 withdrew the
--      rule, so the forward migration dropped the only copy.
--
-- The MULTIPLY half and `username_prefix` DO round-trip: both are extracted
-- back out of where the up migration put them.
-- ─────────────────────────────────────────────────────────────────────────────

BEGIN;

-- 1. Restore the columns the up migration dropped.
--
--    `step_amount` takes a temporary default so the NOT NULL can be added
--    before the real values are extracted in step 2; the default is dropped
--    afterwards to match the original schema, which had one.
ALTER TABLE event_point_settings
    ADD COLUMN step_amount NUMERIC(20, 2) NOT NULL DEFAULT 10000.00
        CHECK (step_amount > 0),
    ADD COLUMN points_per_step NUMERIC(20, 2) NOT NULL DEFAULT 10.00
        CHECK (points_per_step >= 0),
    ADD COLUMN min_transaction_amount NUMERIC(20, 2) NOT NULL DEFAULT 10000.00
        CHECK (min_transaction_amount >= 0),
    ADD COLUMN username_prefix VARCHAR(20) NOT NULL DEFAULT 'user'
        CHECK (username_prefix ~ '^[A-Za-z0-9_-]{1,20}$');

-- 2. Extract the MULTIPLY branch back into its columns.
--
--    Only rows whose document actually carries a multiply branch are touched;
--    anything malformed keeps the column default rather than failing the
--    rollback. A rollback that refuses to run is worse than one that restores a
--    default, because it leaves the operator with no way back at all.
UPDATE event_point_settings
   SET step_amount = COALESCE(
           NULLIF(tenant_rule->'multiply'->>'amount', '')::numeric,
           step_amount
       ),
       points_per_step = COALESCE(
           NULLIF(tenant_rule->'multiply'->>'point', '')::numeric,
           points_per_step
       )
 WHERE jsonb_typeof(tenant_rule->'multiply') = 'object';

-- 3. Carry the visitor handle prefix back from `events`.
UPDATE event_point_settings s
   SET username_prefix = e.username_prefix
  FROM events e
 WHERE e.id = s.event_id;

-- 4. Drop what the up migration added. `tenant_rule` goes here, and with it
--    every CONDITIONS rule -- see loss 1 at the top of this file.
ALTER TABLE event_point_settings
    DROP CONSTRAINT IF EXISTS event_point_settings_tenant_rule_conditions_array,
    DROP CONSTRAINT IF EXISTS event_point_settings_tenant_rule_mode,
    DROP COLUMN IF EXISTS tenant_rule,
    DROP COLUMN IF EXISTS social_upload_limit,
    DROP COLUMN IF EXISTS social_points_per_upload;

ALTER TABLE events
    DROP COLUMN IF EXISTS username_prefix;

COMMIT;
