-- Reverses 000058. Schema source of truth: SCHEMA.md, section 23 (sessions).
--
-- The sessions go again, and for the mirror of the reason they went on the way
-- up: a row created under the sliding model is identified by the hash of a
-- secret this column set is about to lose, so after the drop nothing could
-- authenticate it. Deleting is what makes the rollback honest; leaving the rows
-- would leave sessions no request could ever match.
DELETE FROM sessions;

DROP INDEX IF EXISTS idx_sessions_token_hash;

ALTER TABLE sessions
    DROP COLUMN IF EXISTS last_renewed_at,
    DROP COLUMN IF EXISTS token_hash;
