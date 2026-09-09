-- Reverse of 000021. Child before parent: the ledger references
-- tenant_transactions, tenants and booths.
--
-- `uploads` is dropped FIRST even though it no longer has a foreign key to
-- tenant_transactions. Its ordering is no longer forced by the database, so it
-- is kept by convention: the table that references others by convention alone is
-- exactly the one whose ordering nothing will complain about if it is wrong.
--
-- The append-only trigger goes with its table. Dropping the table would take
-- the trigger too, but not the function, which is why the function is named.
DROP TABLE IF EXISTS uploads;
-- TRANSITIONAL, and it earns its place rather than being defensive noise.
--
-- `uploads` was called `proof_uploads` in the first version of this migration,
-- which several development databases have already applied. Their old table
-- still holds a foreign key to tenant_transactions, so without this line the
-- drop below fails with "cannot drop table tenant_transactions because other
-- objects depend on it" — and because a down file runs atomically, the WHOLE
-- migration rolls back and the database is left dirty. That is not a
-- hypothetical: it happened on 2026-09-02 and this line is the fix.
--
-- Remove it once this branch has merged and no database can hold the old name.
DROP TABLE IF EXISTS proof_uploads;
DROP TABLE IF EXISTS master_upload_type;
DROP TABLE IF EXISTS booth_ticket_awards;
DROP TABLE IF EXISTS visitor_point_ledger;
DROP FUNCTION IF EXISTS visitor_point_ledger_append_only();
DROP TABLE IF EXISTS tenant_transactions;
DROP TABLE IF EXISTS visitor_point_balances;
DROP TABLE IF EXISTS event_point_settings;
