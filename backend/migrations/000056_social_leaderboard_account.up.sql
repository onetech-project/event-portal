-- Schema source of truth: SCHEMA.md, section 15 (event_social_media).
--
-- Spec 029 FR-080. The mission asks a visitor to follow two accounts, and both
-- were LITERALS in the page until now — "@jive.expo" written into a component,
-- on a product sold to more than one event.
--
-- The event's own account belongs HERE rather than on `events`, because this
-- table already holds one row per platform per event: an organiser lists their
-- accounts once, and the leaderboard is told which of them the mission means.
-- A second column on `events` would name the same account twice and let the two
-- drift.
--
-- Manjo's own account is NOT here at all. It is the same at every event and is
-- not an organiser's to change, so it comes from PLATFORM_INSTAGRAM_USERNAME.

ALTER TABLE event_social_media
    -- The handle, stored WITHOUT its '@': the sigil is punctuation the screen
    -- adds, and storing it would make "@jive.expo" and "jive.expo" two spellings
    -- of one account, with no way to tell which a row holds.
    ADD COLUMN username VARCHAR(30),
    -- Which of an event's accounts the leaderboard's mission names. FALSE for
    -- every existing row: an event that has not chosen yet has not chosen, and
    -- the mission degrades to "our Instagram" rather than guessing.
    ADD COLUMN leaderboard BOOLEAN NOT NULL DEFAULT FALSE;

-- Instagram's own shape: 1-30 of letters, digits, periods and underscores. The
-- check is here rather than in the service because a handle that reaches the
-- column malformed is printed to every visitor at the event, and there is no
-- second reader to catch it.
ALTER TABLE event_social_media
    ADD CONSTRAINT event_social_media_username_shape
    CHECK (username IS NULL OR username ~ '^[A-Za-z0-9._]{1,30}$');

-- THE FLAG EXISTS TO NAME AN ACCOUNT. A row marked for the leaderboard with no
-- username would put the mission back where it started — with nothing to print —
-- while the console showed the choice as made.
ALTER TABLE event_social_media
    ADD CONSTRAINT event_social_media_leaderboard_needs_username
    CHECK (NOT leaderboard OR username IS NOT NULL);

-- ONE PER EVENT, ENFORCED BY THE DATABASE (FR-080).
--
-- A partial unique index rather than a check-then-write in the service: two
-- admins saving two different accounts in the same second would both read "none
-- chosen" and both write, and the mission would then name whichever row a later
-- query happened to return first. Postgres refuses the second write instead.
CREATE UNIQUE INDEX event_social_media_one_leaderboard_account
    ON event_social_media (event_id)
    WHERE leaderboard;
