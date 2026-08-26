-- Reverse of 000018. Child before parent: event_social_media references
-- master_social_media, so dropping the master first fails on the FK.
DROP TABLE IF EXISTS event_social_media;
DROP TABLE IF EXISTS master_social_media;
