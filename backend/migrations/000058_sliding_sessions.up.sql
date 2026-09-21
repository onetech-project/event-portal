-- Schema source of truth: SCHEMA.md, section 23 (sessions).
--
-- Spec 030: a staff sign-in becomes a SLIDING session, on Better Auth's model.
-- Using it pushes its end forward; there is no second credential to exchange
-- and nothing to rotate. Two columns carry that, and neither is a credential.
--
-- EVERY EXISTING SESSION IS DELETED, FIRST AND DELIBERATELY.
--
-- A session created before this migration has no credential in the new shape —
-- the browser holds a signed token, and what this table now needs is the hash
-- of a random secret nobody has. It cannot be derived, invented or migrated, so
-- the honest outcome is that everyone signs in once. That is the same one-off
-- cost the `admin_session` -> `staff_session` rename paid, and it is cheaper
-- than a nullable column that would let a credential-less row look valid.
DELETE FROM sessions;

ALTER TABLE sessions
    -- SHA-256 of the credential the client presents. The credential ITSELF is
    -- never stored: a leaked backup must not be a bag of working sessions.
    --
    -- A plain hash rather than a password KDF, on purpose. The input is 32
    -- bytes of uniform randomness, not something a person chose, so there is no
    -- dictionary to resist and no reason to pay a work factor on the path every
    -- authenticated request takes.
    ADD COLUMN token_hash BYTEA NOT NULL,
    -- When `expires_at` last moved. The update age is measured from here, which
    -- is what keeps a busy staff member to one write per interval rather than
    -- one per request.
    ADD COLUMN last_renewed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();

-- The lookup every authenticated request makes, so it is not optional. UNIQUE
-- because two sessions sharing a credential would make "which session is this?"
-- unanswerable, and the answer decides who the caller is.
CREATE UNIQUE INDEX idx_sessions_token_hash ON sessions (token_hash);

-- `id` REMAINS A ROW IDENTIFIER AND IS NOT A CREDENTIAL. It used to be
-- presentable in a cookie; spec 030 removed that carrier because the id is
-- readable from any token naming the session, and resolving by it ignored the
-- token's own expiry. The cookie carries the secret above instead.
