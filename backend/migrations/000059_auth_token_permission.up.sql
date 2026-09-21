-- Spec 030 US4: a stateless bearer token for an API consumer, minted against a
-- live session at POST /api/v1/auth/token (constitution 10.0.0).
--
-- SEEDED DATA ONLY. No table, column or index changes, so SCHEMA.md is
-- deliberately untouched -- the standing rule is that it moves with the
-- migration that realises a table, and this realises none.

-- Folder 9 is 'Account' -- what every signed-in user may do to their own
-- account. Asking for a token against your own live session belongs there: it
-- grants nothing the session does not already have, and it is reached only by
-- the session itself.
INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('POST auth/token', 9, 'POST', '/api/v1/auth/token',
        'Mint a stateless bearer token against one''s own live session. The token is accepted on its signature and expiry alone and CANNOT be revoked -- STAFF_JWT_TTL is the only bound on it (constitution 10.0.0)');

-- Every role, explicitly.
--
-- Folder 9 was granted to all five in 000019 by a SELECT over the folder, but
-- that SELECT ran once. A permission added afterwards is NOT retroactively
-- granted, and a route with no grant is UNREACHABLE rather than open -- so
-- without this insert the route would 403 for everyone, Super Admin included.
-- The same trap 000024 documented; it is worth writing down twice because the
-- failure looks like a broken endpoint rather than a missing row.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name = 'POST auth/token';
