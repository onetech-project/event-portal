-- Reverse of 000019. `admins` comes back with its rows before anything is
-- dropped, because the rows it is rebuilt from live in `users`.
--
-- The step is reversible in BOTH directions (D-02): an admin who signed in
-- before 000019 can sign in after this runs, with the same id and the same
-- bcrypt hash.

CREATE TABLE admins (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Only the email-identified users are restorable: `admins` has no column that
-- could hold a username, so a Tenant or Game Master account created after 000019
-- has nowhere to go. That is data loss on a down migration and it is stated
-- rather than hidden — the WHERE clause is the honest form of it, since without
-- it the NOT NULL on `email` would fail the migration outright and leave the
-- database in the state neither direction wanted.
INSERT INTO admins (id, email, password_hash, created_at, updated_at)
SELECT id, email, password_hash, created_at, COALESCE(updated_at, created_at)
FROM users
WHERE email IS NOT NULL;

-- Child before parent throughout: sessions and user_roles reference users,
-- role_permissions references both masters, permissions references itself.
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS user_roles;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS role_permissions;
DROP TABLE IF EXISTS permissions;
DROP TABLE IF EXISTS roles;
