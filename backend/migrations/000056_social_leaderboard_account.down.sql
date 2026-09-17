DROP INDEX IF EXISTS event_social_media_one_leaderboard_account;

ALTER TABLE event_social_media
    DROP CONSTRAINT IF EXISTS event_social_media_leaderboard_needs_username,
    DROP CONSTRAINT IF EXISTS event_social_media_username_shape,
    DROP COLUMN IF EXISTS leaderboard,
    DROP COLUMN IF EXISTS username;
