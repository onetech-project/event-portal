-- Rebuilt in the reverse order, and the VARCHAR comes back with its CHECK.
ALTER TABLE tickets ADD COLUMN status VARCHAR(50);

UPDATE tickets t SET status = s.name
  FROM master_ticket_status s WHERE s.id = t.status_id;

ALTER TABLE tickets ALTER COLUMN status SET NOT NULL;
ALTER TABLE tickets ADD CONSTRAINT tickets_status_check
    CHECK (status IN ('ACTIVE', 'USED', 'REVOKED'));

-- The index goes with the column it indexes, so no separate DROP INDEX: a down
-- file runs atomically and a DROP INDEX after the column was already dropped
-- would fail and leave the database dirty.
ALTER TABLE tickets DROP COLUMN status_id;
DROP TABLE master_ticket_status;
