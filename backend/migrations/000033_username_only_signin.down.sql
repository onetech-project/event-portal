-- Reverses 000033. See that file for why the up's order is what it is.
--
-- ---------------------------------------------------------------------------
-- "RESTORE contact_email, THE UNIQUE AND THE CHECK" IS NOT ENOUGH ON ITS OWN,
-- AND DONE NAIVELY CANNOT EXECUTE.
--
-- After the up every account has an `email` and the addresses are no longer
-- distinct, so re-adding a bare UNIQUE fails; and every account has BOTH a
-- username and an email, so re-adding `users_exactly_one_identifier` fails on
-- every row. The down therefore has to UNDO THE MERGE before it restores
-- anything — and it can, because ROLE tells the two populations apart:
--
--   * a Super Admin (role 5) held the `email` as their sign-in identifier and
--     had no username before the up, so their email stays and their minted
--     username goes;
--   * everyone else had a username already and their `email` arrived from
--     `contact_email` at step 5 of the up, so it goes back where it came from.
--
-- Both constraints then hold: only Super Admins carry an email, and only they
-- lack a username.
--
-- Verify with `up -> down -> up` against a seeded database. A rollback nobody
-- executed is not a rollback.
-- ---------------------------------------------------------------------------

-- 1. The column the merge consumed.
ALTER TABLE users ADD COLUMN contact_email VARCHAR(255);

-- 2. Before any username can go back to NULL.
ALTER TABLE users ALTER COLUMN username DROP NOT NULL;

-- 3. Everyone who is NOT a Super Admin: the address returns to `contact_email`.
UPDATE users u
   SET contact_email = u.email,
       email         = NULL
 WHERE u.email IS NOT NULL
   AND NOT EXISTS (
       SELECT 1
         FROM user_roles ur
        WHERE ur.user_id = u.id
          AND ur.role_id = 5
          AND ur.revoked_at IS NULL);

-- 4. Super Admins: the username was minted by the up and has no pre-migration
--    meaning, so it goes rather than being preserved as a second identifier.
UPDATE users u
   SET username = NULL
 WHERE EXISTS (
       SELECT 1
         FROM user_roles ur
        WHERE ur.user_id = u.id
          AND ur.role_id = 5
          AND ur.revoked_at IS NULL);

-- 5. Now that only Super Admins carry an email, uniqueness holds again.
ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE (email);

-- 6. And now that the two populations are disjoint, so does the CHECK.
ALTER TABLE users
    ADD CONSTRAINT users_exactly_one_identifier
    CHECK ((username IS NULL) <> (email IS NULL));

-- 7. FR-191's column goes with the feature that reads it.
ALTER TABLE users DROP COLUMN last_login_at;
