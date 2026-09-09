-- Spec 027: signing out must END the session, not merely drop the cookie.
--
-- Until now there was no endpoint to call. `endSession` deleted the browser's
-- cookies and said so plainly in its own doc comment: a copy of the token taken
-- before sign-out kept working until it expired, because nothing told the API
-- the session was over.
--
-- SEEDED DATA ONLY. No table, column or index changes, so SCHEMA.md is
-- deliberately untouched -- the standing rule is that it moves with the
-- migration that realises a table, and this realises none.

-- Folder 9 is 'Account' -- what every signed-in user may do to their own
-- account. Ending your own session is the definition of that.
INSERT INTO permissions (name, parent_id, method, path, description)
VALUES ('POST auth/logout', 9, 'POST', '/api/v1/auth/logout',
        'End one''s own session, so the credential stops working immediately');

-- Every role, explicitly.
--
-- Folder 9 was granted to all five in 000019 by a SELECT over the folder, but
-- that SELECT ran once. A permission added afterwards is NOT retroactively
-- granted, and a route with no grant is UNREACHABLE rather than open -- so
-- without this insert sign-out would 403 for everyone, including Super Admin.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE p.name = 'POST auth/logout';
