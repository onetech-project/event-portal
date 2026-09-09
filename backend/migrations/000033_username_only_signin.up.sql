-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 027, clarification of 2026-09-08: FR-007 rewritten, FR-010 and FR-017
-- withdrawn, FR-016 widened, FR-018 narrowed, FR-012 revised, A-19 revised.
--
-- EVERY role now signs in with a USERNAME, Super Admin included. There is one
-- kind of sign-in identifier in the system and no account carries a second.
-- `contact_email` is removed and its data merges into `email`, which stops
-- being a credential and becomes optional, non-unique contact information.
--
-- ---------------------------------------------------------------------------
-- THE STATEMENT ORDER BELOW IS LOAD-BEARING. An earlier draft of this had it
-- wrong in two ways, each of which aborts the migration:
--
--   * Backfilling a username BEFORE dropping the CHECK violates it on the
--     first row. `users_exactly_one_identifier` reads
--     `CHECK ((username IS NULL) <> (email IS NULL))`, so writing a username
--     onto a Super Admin that already has an email makes both non-NULL.
--   * Merging `contact_email` into `email` BEFORE dropping `users_email_key`
--     collides for two staff who legitimately share a contact address — which
--     is the exact case FR-010 gives as the reason for dropping uniqueness.
--
-- Both constraints therefore go first, before any data moves.
-- ---------------------------------------------------------------------------

-- 1. The CHECK, first, or nothing else runs.
ALTER TABLE users DROP CONSTRAINT users_exactly_one_identifier;

-- 2. The email UNIQUE, before the merge rather than after.
ALTER TABLE users DROP CONSTRAINT users_email_key;

-- 3. Mint a username for every account that has none — in practice the Super
--    Admins migrated from `admins` by 000019, who have only an email (FR-012).
--
--    Derived from the EMAIL LOCAL PART, uniquified on collision. Written as a
--    loop rather than a windowed UPDATE because the collision check must see
--    usernames minted earlier in this same run, not only those already
--    committed.
--
--    DETERMINISTIC and RE-RUNNABLE, both deliberate: the ordering is fixed, and
--    the WHERE only touches rows that still have no username, so a second run
--    mints nothing and cannot hand one person a second name.
DO $$
DECLARE
    r         RECORD;
    base      TEXT;
    candidate TEXT;
    n         INT;
BEGIN
    FOR r IN
        SELECT id, email FROM users WHERE username IS NULL ORDER BY created_at, id
    LOOP
        -- Strip anything a username should not carry. An address like
        -- "Ops.Team+jive@manjo.co.id" yields "ops.team".
        base := regexp_replace(lower(split_part(coalesce(r.email, ''), '@', 1)),
                               '[^a-z0-9._-]', '', 'g');

        -- An all-punctuation or empty local part slugs to nothing. Fall back
        -- rather than write an empty username: the column is about to become
        -- NOT NULL and '' would satisfy it while being unusable.
        IF base = '' THEN
            base := 'admin';
        END IF;

        -- VARCHAR(100), and the suffix needs room.
        base      := left(base, 90);
        candidate := base;
        n         := 1;

        WHILE EXISTS (SELECT 1 FROM users WHERE username = candidate) LOOP
            n         := n + 1;
            candidate := base || '-' || n::TEXT;
        END LOOP;

        UPDATE users SET username = candidate WHERE id = r.id;
    END LOOP;
END $$;

-- 4. Now it can be required of everyone (FR-007).
ALTER TABLE users ALTER COLUMN username SET NOT NULL;

-- 5. Merge the reachable-at address into the freed column.
--
--    ACCEPTED DATA LOSS, recorded rather than discovered later: an account
--    holding BOTH a sign-in `email` and a `contact_email` keeps the former and
--    loses the latter. Only Super Admins can be in that state, and their
--    sign-in address was always a reachable one, so the survivor is the right
--    one — but it is a loss and this comment is where it is stated.
UPDATE users SET email = contact_email WHERE email IS NULL AND contact_email IS NOT NULL;

-- 6. Two address columns existed only because one was a credential.
ALTER TABLE users DROP COLUMN contact_email;

-- 7. Spec 027 FR-191: the user-management roster shows LAST ACTIVE.
--
--    It reads THIS column, stamped at sign-in — never `sessions`. Session rows
--    are deleted past their expiry by the sweeper
--    (`internal/auth/sweeper.go`) and cleared outright by a password reset
--    (FR-051), a role-and-scope move (FR-193), a delete (FR-192) and a
--    self-service password change (FR-050). A session-derived column is blank
--    in normal use, not merely at the edges.
--
--    Nullable with NO backfill: nobody's past sign-ins were recorded, and an
--    invented timestamp is worse than an absent one. It renders as absent,
--    which is also the state of every freshly created account.
ALTER TABLE users ADD COLUMN last_login_at TIMESTAMP WITH TIME ZONE;
