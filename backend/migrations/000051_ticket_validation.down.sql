-- Reverses 000051.
--
-- The indexes go first: dropping a column drops its indexes anyway, but naming
-- them here keeps the down file a readable inverse of the up rather than one
-- that relies on a side effect.
--
-- THIS LOSES THE ADMISSION RECORD, AND NOTHING CAN RECONSTRUCT IT. There is no
-- other column, table or log holding who admitted a ticket or when -- that is
-- the whole reason 000051 exists. A down-then-up cycle on a live database
-- leaves every admitted ticket reading as never-scanned.

DROP INDEX IF EXISTS idx_tickets_validated_by;
DROP INDEX IF EXISTS idx_tickets_validated_at;

ALTER TABLE tickets
    DROP COLUMN IF EXISTS validated_by,
    DROP COLUMN IF EXISTS validated_at;
