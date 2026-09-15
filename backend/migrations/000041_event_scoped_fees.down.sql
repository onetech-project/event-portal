-- Reverse of 000041 (spec 027 FR-228).
--
-- ---------------------------------------------------------------------------
-- THIS DOWN MIGRATION CAN LEGITIMATELY FAIL, AND THE FAILURE IS INFORMATION.
-- ---------------------------------------------------------------------------
--
-- Restoring UNIQUE (name) across the whole table refuses any name held by more
-- than one row. After the up migration has been live, that is a reachable
-- state: two events may each hold a fee called 'Service', which is correct
-- under FR-228 and impossible under the constraint being restored.
--
-- The rollback therefore DROPS every event-scoped fee before restoring it.
-- That is deliberate and it is destructive: event fees are exactly the rows the
-- schema being rolled back to cannot represent. Past orders are NOT affected —
-- order_fees is a per-order snapshot and not a foreign key onto this table
-- (migration 0010), so nothing already sold reprices or loses its lines.
--
-- Global fees survive untouched, which is the pre-000041 behaviour: every
-- booking applied every active row.
DELETE FROM fees WHERE event_id IS NOT NULL;

DELETE FROM role_permissions
 WHERE permission_id IN (
       SELECT id FROM permissions
        WHERE name IN ('GET admin/fees', 'POST admin/fees', 'PUT admin/fees/:id', 'DELETE admin/fees/:id'));

DELETE FROM permissions
 WHERE name IN ('GET admin/fees', 'POST admin/fees', 'PUT admin/fees/:id', 'DELETE admin/fees/:id');

DROP INDEX IF EXISTS idx_fees_event_id;
DROP INDEX IF EXISTS fees_event_name_key;
DROP INDEX IF EXISTS fees_global_name_key;

ALTER TABLE fees DROP COLUMN event_id;

ALTER TABLE fees ADD CONSTRAINT fees_name_key UNIQUE (name);
