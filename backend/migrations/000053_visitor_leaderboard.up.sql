-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 029 — the visitor leaderboard, the Instagram Story mission, and chosen
-- usernames. Constitution Principles XI (the ledger's fourth source) and XII
-- (the visitor identity is an assertion, not an account).
--
-- Three new tables, all owned by internal/points, and the changes the ledger and
-- the uploads table need to admit an author who is not a member of staff.
-- specs/029-visitor-leaderboard/data-model.md is the design; this is its DDL.

-- ---------------------------------------------------------------------------
-- 1. VISITOR_USERNAMES — a visitor's CHOSEN public name (FR-032–FR-036)
--
-- A separate table rather than a flag on attendees.username, and the reason is
-- the prefix re-issue (FR-037). A default handle is copied across every attendee
-- row one email holds at an event, so a "chosen" flag there would have to agree
-- across rows; and the re-issue would have to ask, per row, whether to touch
-- it. Here the question has no answer to get wrong: every attendees.username is
-- a default by construction, and a chosen name is a row in this table.
--
-- Presentation state, not a points record: it may be updated and deleted. A
-- DELETE is the staff reset (FR-041), which returns the visitor to their own
-- default handle.
-- ---------------------------------------------------------------------------
CREATE TABLE visitor_usernames (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical: trimmed and lower-cased (spec 028 A-35)
    username VARCHAR(24) NOT NULL,
    set_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, email),
    -- FR-035. The last clause is what keeps a chosen name from ever looking like
    -- a default one under ANY prefix, so a later prefix change cannot leave a
    -- chosen `JAVER_00000042` looking like a default that failed to follow.
    CONSTRAINT visitor_usernames_shape CHECK (
        username ~ '^[A-Za-z0-9 ._-]{3,24}$'
        AND username = btrim(username)
        AND username !~ '_[0-9]{8}$'
    )
);

-- FR-036, and THIS INDEX IS THE REFUSAL: two visitors saving "Dotmod" and
-- "DOTMOD" at the same moment leave exactly one holder because this rejects the
-- second, not because a handler looked first.
CREATE UNIQUE INDEX visitor_usernames_unique_per_event
    ON visitor_usernames (event_id, lower(username));

-- ---------------------------------------------------------------------------
-- 2. STORY_SUBMISSIONS — one claim of the Instagram Story mission (FR-056)
--
-- Granted on trust (FR-050): nothing here records a verification, because none
-- happens. Its three proofs are `uploads` rows whose ref_id is this row's id;
-- its credit is the ledger entry whose story_submission_id names it; a staff
-- deletion stamps deleted_at/deleted_by and appends a compensating entry.
-- ---------------------------------------------------------------------------
CREATE TABLE story_submissions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical
    story_link TEXT, -- as typed; NULL when not given (FR-045)
    story_link_key TEXT, -- normalised (research R15); NULL exactly when story_link is
    points_awarded NUMERIC(20,2) NOT NULL CHECK (points_awarded >= 0), -- Points per Upload at submission (FR-049)
    jakarta_day DATE NOT NULL, -- the Asia/Jakarta calendar day it counted against (FR-057)
    submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT story_submissions_link_paired CHECK ((story_link IS NULL) = (story_link_key IS NULL)),
    CONSTRAINT story_submissions_deletion_paired CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);

-- FR-062, and again the index IS the refusal: two concurrent submissions of one
-- link credit exactly one. It deliberately IGNORES deleted_at — a deleted
-- submission's story stays claimed, so deleting a bogus claim cannot be followed
-- by re-claiming the same story.
CREATE UNIQUE INDEX story_submissions_one_per_link
    ON story_submissions (event_id, story_link_key)
 WHERE story_link_key IS NOT NULL;

-- Story Management's list: an event's active submissions, newest first.
CREATE INDEX idx_story_submissions_event_active
    ON story_submissions (event_id, submitted_at DESC)
 WHERE deleted_at IS NULL;

CREATE INDEX idx_story_submissions_event_email
    ON story_submissions (event_id, email);

-- ---------------------------------------------------------------------------
-- 3. VISITOR_STORY_ALLOWANCE — the daily cap counter (FR-057–FR-060)
--
-- The submissions are unverified, so this counter is the ONLY bound on how much
-- one visitor can earn from the source (Principle XII). It is claimed by a
-- conditional upsert that increments only while used < limit, the booth award
-- claim's shape: "no row returned" means the limit is reached, atomically.
--
-- Never decremented. A staff deletion does not give an allowance back (FR-060).
-- ---------------------------------------------------------------------------
CREATE TABLE visitor_story_allowance (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical
    day DATE NOT NULL, -- Asia/Jakarta calendar day, never the server's UTC day
    used INTEGER NOT NULL CHECK (used >= 1),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, email, day)
);

-- ---------------------------------------------------------------------------
-- 4. VISITOR_POINT_LEDGER — the fourth source (research R13)
--
-- Principle XI admits exactly four things that move points, and the fourth is
-- a visitor's own submission. Its attribution rule is what the CHECKs below make
-- structural: a staff source MUST name its user, and a visitor source MUST NOT —
-- an entry attributing a visitor's action to a member of staff is worse than
-- none. The visitor it names is the entry's own (event_id, email) plus the
-- submission it came from.
--
-- NOTHING IS BACKFILLED. Every existing row is a staff source with created_by
-- set, so each new CHECK already holds for history; the append-only trigger is
-- untouched and would refuse an UPDATE anyway.
-- ---------------------------------------------------------------------------
ALTER TABLE visitor_point_ledger DROP CONSTRAINT visitor_point_ledger_source_check;
ALTER TABLE visitor_point_ledger ADD CONSTRAINT visitor_point_ledger_source_check
    CHECK (source IN ('TENANT_SALE', 'BOOTH_AWARD', 'ADMIN_ADJUSTMENT', 'VISITOR_SUBMISSION'));

ALTER TABLE visitor_point_ledger ALTER COLUMN created_by DROP NOT NULL;

ALTER TABLE visitor_point_ledger
    ADD COLUMN story_submission_id UUID REFERENCES story_submissions(id) ON DELETE RESTRICT;

ALTER TABLE visitor_point_ledger ADD CONSTRAINT visitor_point_ledger_author
    CHECK ((source = 'VISITOR_SUBMISSION') = (created_by IS NULL));

ALTER TABLE visitor_point_ledger DROP CONSTRAINT visitor_point_ledger_source_scope;
ALTER TABLE visitor_point_ledger ADD CONSTRAINT visitor_point_ledger_source_scope CHECK (CASE source
    WHEN 'TENANT_SALE'        THEN tenant_id IS NOT NULL AND booth_id IS NULL AND story_submission_id IS NULL
    WHEN 'BOOTH_AWARD'        THEN booth_id IS NOT NULL AND tenant_id IS NULL AND story_submission_id IS NULL
    WHEN 'ADMIN_ADJUSTMENT'   THEN tenant_id IS NULL AND booth_id IS NULL AND story_submission_id IS NULL
    WHEN 'VISITOR_SUBMISSION' THEN tenant_id IS NULL AND booth_id IS NULL AND story_submission_id IS NOT NULL
    ELSE FALSE END);

CREATE INDEX idx_visitor_point_ledger_story
    ON visitor_point_ledger (story_submission_id)
 WHERE story_submission_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. UPLOADS — a visitor uploader (research R14)
--
-- The same attribution shape as the ledger: a staff upload names its user, a
-- visitor upload names the email that minted it. Nullability admits neither an
-- unattributed row nor a doubly attributed one, because the CHECK requires
-- exactly one.
-- ---------------------------------------------------------------------------
ALTER TABLE uploads ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE uploads ADD COLUMN uploaded_by_email VARCHAR(255); -- canonical
ALTER TABLE uploads ADD CONSTRAINT uploads_one_uploader
    CHECK ((created_by IS NULL) <> (uploaded_by_email IS NULL));

-- ---------------------------------------------------------------------------
-- 6. MASTER_UPLOAD_TYPE — the three story proofs
--
-- Three types rather than a role column, so FR-091's (type_id, ref_id)
-- addressing still says what an upload is. All three live under the private
-- `stories/` prefix in application code; the type classifies, it configures
-- nothing (000021's header).
-- ---------------------------------------------------------------------------
INSERT INTO master_upload_type (id, code, name, created_by) OVERRIDING SYSTEM VALUE VALUES
    (4, 'STORY_FOLLOW_JIVE',  'Proof of following @jive.expo',       'SYSTEM'),
    (5, 'STORY_FOLLOW_MANJO', 'Proof of following @manjoindonesia',  'SYSTEM'),
    (6, 'STORY_PROOF',        'Proof of uploading story',            'SYSTEM');
SELECT setval(pg_get_serial_sequence('master_upload_type', 'id'),
              (SELECT max(id) FROM master_upload_type));
