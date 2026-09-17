-- Reverses 000053. REFUSES rather than destroys when visitor history exists.
--
-- A VISITOR_SUBMISSION ledger entry cannot be deleted — the append-only trigger
-- refuses it and Principle XI forbids it — and re-imposing created_by NOT NULL
-- over one would fail halfway. Stopping here, naming the reason, is the only
-- honest down for a database that has recorded visitor earnings.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM visitor_point_ledger WHERE source = 'VISITOR_SUBMISSION') THEN
        RAISE EXCEPTION '000053 down refused: visitor_point_ledger holds VISITOR_SUBMISSION entries, which are append-only history';
    END IF;
    IF EXISTS (SELECT 1 FROM uploads WHERE uploaded_by_email IS NOT NULL) THEN
        RAISE EXCEPTION '000053 down refused: uploads holds visitor-attributed rows';
    END IF;
END $$;

DELETE FROM master_upload_type WHERE id IN (4, 5, 6);
SELECT setval(pg_get_serial_sequence('master_upload_type', 'id'),
              (SELECT max(id) FROM master_upload_type));

ALTER TABLE uploads DROP CONSTRAINT IF EXISTS uploads_one_uploader;
ALTER TABLE uploads DROP COLUMN IF EXISTS uploaded_by_email;
ALTER TABLE uploads ALTER COLUMN created_by SET NOT NULL;

DROP INDEX IF EXISTS idx_visitor_point_ledger_story;

ALTER TABLE visitor_point_ledger DROP CONSTRAINT visitor_point_ledger_source_scope;
ALTER TABLE visitor_point_ledger ADD CONSTRAINT visitor_point_ledger_source_scope CHECK (CASE source
    WHEN 'TENANT_SALE'      THEN tenant_id IS NOT NULL AND booth_id IS NULL
    WHEN 'BOOTH_AWARD'      THEN booth_id IS NOT NULL AND tenant_id IS NULL
    WHEN 'ADMIN_ADJUSTMENT' THEN tenant_id IS NULL AND booth_id IS NULL
    ELSE FALSE END);

ALTER TABLE visitor_point_ledger DROP CONSTRAINT IF EXISTS visitor_point_ledger_author;
ALTER TABLE visitor_point_ledger DROP COLUMN IF EXISTS story_submission_id;
ALTER TABLE visitor_point_ledger ALTER COLUMN created_by SET NOT NULL;

ALTER TABLE visitor_point_ledger DROP CONSTRAINT visitor_point_ledger_source_check;
ALTER TABLE visitor_point_ledger ADD CONSTRAINT visitor_point_ledger_source_check
    CHECK (source IN ('TENANT_SALE', 'BOOTH_AWARD', 'ADMIN_ADJUSTMENT'));

DROP TABLE IF EXISTS visitor_story_allowance;
DROP TABLE IF EXISTS story_submissions;
DROP TABLE IF EXISTS visitor_usernames;
