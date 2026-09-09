-- Reverse of 000020. The constraints on user_roles go first: they are what
-- would otherwise hold the tables being dropped.
ALTER TABLE user_roles
    DROP CONSTRAINT IF EXISTS user_roles_tenant_id_fkey,
    DROP CONSTRAINT IF EXISTS user_roles_booth_id_fkey;

DROP INDEX IF EXISTS idx_user_roles_tenant_id;
DROP INDEX IF EXISTS idx_user_roles_booth_id;

DROP TABLE IF EXISTS booths;
DROP TABLE IF EXISTS tenants;
