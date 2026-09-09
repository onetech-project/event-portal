-- One statement per table. The index goes with the column it indexes, so no
-- separate DROP INDEX: a down file runs atomically and a DROP INDEX after the
-- column was already dropped would fail and roll the whole thing back dirty.
ALTER TABLE attendees DROP COLUMN IF EXISTS username;
ALTER TABLE event_point_settings DROP COLUMN IF EXISTS username_prefix;
