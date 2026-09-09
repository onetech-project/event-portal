-- One statement, and it drops the index with the columns it indexes.
--
-- Written as a single ALTER rather than four, and WITHOUT a separate DROP INDEX:
-- dropping `scan_state` takes `idx_uploads_pending_scan` with it, and a
-- DROP INDEX line after that would fail on an index that no longer exists.
-- A down file runs atomically, so that failure would roll the whole thing back
-- and leave the database dirty -- exactly what happened to 000021 on 2026-09-02.
ALTER TABLE uploads
    DROP COLUMN IF EXISTS landed_at,
    DROP COLUMN IF EXISTS scan_state,
    DROP COLUMN IF EXISTS scanned_at,
    DROP COLUMN IF EXISTS scan_failure;
