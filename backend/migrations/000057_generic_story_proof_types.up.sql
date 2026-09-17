-- Schema source of truth: SCHEMA.md, section 31 (master_upload_type).
--
-- Spec 029 FR-080, continued. The two follow proofs were named after the
-- accounts of the day — STORY_FOLLOW_JIVE and STORY_FOLLOW_MANJO, labelled
-- "@jive.expo" and "@manjoindonesia" — on a product sold to more than one
-- event. The accounts themselves became configuration in 000056; these are the
-- last brand literals left behind them.
--
-- THE IDS DO NOT MOVE. `master_upload_type`'s seeded ids are a schema contract
-- (section 31): the stored `uploads` rows point at them and the object keys
-- already written carry their prefix. This renames rows; it re-keys nothing.
--
-- `code` is the identifier application code resolves; `name` is the label a
-- human reads. Both carried the brand, so both change.
UPDATE master_upload_type
   SET code = 'STORY_FOLLOW_EVENT',
       name = 'Proof of following the event''s account'
 WHERE id = 4;

UPDATE master_upload_type
   SET code = 'STORY_FOLLOW_PLATFORM',
       name = 'Proof of following the platform''s account'
 WHERE id = 5;
