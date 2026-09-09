-- Reverse of 000022.
--
-- The backfilled event_point_settings rows are NOT removed. They are
-- indistinguishable from rows an admin has since edited, and deleting them
-- would silently discard a configuration someone tuned; 000021's own down
-- migration drops the table outright if that is really what is wanted.
ALTER TABLE events DROP COLUMN IF EXISTS banner_object_key;
ALTER TABLE events DROP COLUMN IF EXISTS logo_object_key;
ALTER TABLE events DROP COLUMN IF EXISTS brand_primary_color;
