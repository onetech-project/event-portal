-- Schema source of truth: SCHEMA.md. These columns are mirrored into section
-- 29a and the index into the performance block in the same commit.
--
-- Spec 027 FR-156 / FR-157: an object that has landed must have its REAL type
-- verified from its leading bytes.
--
-- Why this is needed at all: the upload policy pins `Content-Type` to a value
-- the CLIENT supplied when it asked for a credential. A browser tells the
-- truth; a script does not have to. So `content_type` records what was
-- DECLARED, and nothing until now has ever checked it against the bytes.
--
-- THE QUEUE IS THIS TABLE. There is no jobs table and no broker, which is
-- Principle VI applied rather than a shortcut: the work item is a row that
-- already exists, the backlog is `scan_state = 1`, and the worker is the same
-- ticker shape the three existing sweepers use.

ALTER TABLE uploads
    -- When the STORE said the object exists. NULL means the credential was
    -- minted and nothing was ever uploaded with it -- which is the ordinary
    -- state of an abandoned till session, not an error.
    ADD COLUMN landed_at TIMESTAMP WITH TIME ZONE,
    -- 0 AWAITING  -- no object yet; nothing to scan
    -- 1 PENDING   -- object landed, not yet verified. THE QUEUE.
    -- 2 VERIFIED  -- leading bytes match an allowed type
    -- 3 REJECTED  -- they did not; the object has been removed
    --
    -- A CHECK rather than a master_* lookup table deliberately. The other
    -- lookups exist because a human picks from them or a surface renders them;
    -- these four are internal machinery for one worker, and a joined table
    -- would buy a join on every sweep and nothing else.
    ADD COLUMN scan_state SMALLINT NOT NULL DEFAULT 0 CHECK (scan_state BETWEEN 0 AND 3),
    ADD COLUMN scanned_at TIMESTAMP WITH TIME ZONE,
    -- Why it was rejected, in the worker's own words. Kept after the object is
    -- deleted, because the row is then the only remaining evidence that
    -- something was uploaded and refused.
    ADD COLUMN scan_failure TEXT;

-- The worker's only query, and the reason it stays cheap as the table grows.
-- Partial, so the scan is the size of the unverified backlog rather than of
-- every upload ever made -- the same shape as idx_uploads_orphans.
CREATE INDEX idx_uploads_pending_scan ON uploads (landed_at) WHERE scan_state = 1;
