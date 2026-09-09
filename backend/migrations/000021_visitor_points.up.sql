-- Spec 027: visitor points. The ledger is the record; everything else here is
-- either configuration, a derived convenience, or a claim table that makes a
-- limit enforceable by the database rather than by application code.
--
-- Constitution Principle XI binds this whole migration. Two of its rules are
-- realised as schema rather than as discipline, and are marked below:
-- append-only (trigger, section 5) and "the transaction amount MUST NOT be
-- persisted" (the absence of a column, section 3).

-- ---------------------------------------------------------------------------
-- 1. EVENT_POINT_SETTINGS
--
-- One row per event, seeded COMPLETE at event creation (FR-074) — there is no
-- unconfigured state to handle, which is why every column is NOT NULL with a
-- default and why FR-073's refusals can be CHECK constraints.
--
-- Everything here is an event-wide value or a per-booth DEFAULT. A booth's own
-- award and limit live on `booths`; that split is what makes "Ring Toss awards
-- 10, Photo Booth awards 25" expressible at all.
-- ---------------------------------------------------------------------------
CREATE TABLE event_point_settings (
    event_id UUID PRIMARY KEY REFERENCES events(id) ON DELETE RESTRICT, -- FR-065
    -- The multiple rule, and the only rule: floor(amount / step) * per_step
    -- (FR-066). Rp 10.000 buys 10 points by default.
    step_amount NUMERIC(20, 2) NOT NULL DEFAULT 10000.00 CHECK (step_amount > 0),
    points_per_step NUMERIC(20, 2) NOT NULL DEFAULT 10.00 CHECK (points_per_step >= 0),
    -- FR-068: a sale below this is refused by the API, independently of any
    -- disabled control in a browser (FR-080).
    min_transaction_amount NUMERIC(20, 2) NOT NULL DEFAULT 10000.00 CHECK (min_transaction_amount >= 0),
    -- FR-069: what a booth awards when its own award_override is NULL.
    default_booth_award NUMERIC(20, 2) NOT NULL DEFAULT 10.00 CHECK (default_booth_award >= 0),
    -- FR-071: what a NEW booth copies into booths.award_limit. NULL here means
    -- new booths are created unlimited. Nullable, unlike its neighbours, because
    -- "unlimited" is a real setting rather than a missing one.
    default_award_limit INTEGER DEFAULT 1 CHECK (default_award_limit IS NULL OR default_award_limit >= 1),
    -- FR-071: over what period that limit is counted, and the GLOBAL every
    -- booth follows until it overrides it. LIFETIME never resets and is the
    -- behaviour that existed before this column, so a seeded event behaves
    -- exactly as it did. NOT NULL, unlike its neighbour: the event inherits
    -- from nobody, so it has no "inherit" state to express.
    default_award_period VARCHAR(10) NOT NULL DEFAULT 'LIFETIME'
        CHECK (default_award_period IN ('LIFETIME', 'DAY', 'WEEK', 'MONTH')),

    -- FR-126: the leaderboard's duration, set by the event admin.
    --
    -- Both nullable, and NULL means UNBOUNDED on that side -- the default is an
    -- all-time ranking, which is the sensible thing for an event that has not
    -- thought about it yet. Neither is "unset": an all-time leaderboard is a
    -- real configuration.
    --
    -- Half-open [from, to) wherever it is applied, so two adjacent windows
    -- cannot double-count the instant they share. That rule lives with the
    -- window type in pkg/cache, not here, because a CHECK cannot express it.
    leaderboard_from TIMESTAMP WITH TIME ZONE,
    leaderboard_to TIMESTAMP WITH TIME ZONE,
    CONSTRAINT event_point_settings_leaderboard_order CHECK (
        leaderboard_from IS NULL OR leaderboard_to IS NULL
        OR leaderboard_from < leaderboard_to
    ),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- 2. VISITOR_POINT_BALANCES — derived, reconcilable
--
-- Keyed on (event, EMAIL), not on a ticket: several tickets sharing a holder
-- address form ONE balance and ONE competitor (FR-102, A-34).
--
-- This table is a convenience, NOT an authority (Principle XI). It must always
-- equal SUM(delta) over the ledger for its key, and FR-106 requires it be
-- reconstructible from the ledger alone. It MAY go negative: an admin
-- adjustment is unrestricted (A-31), and clamping at zero would break the sum
-- invariant — which is to say it would make this table start lying rather than
-- stop it.
-- ---------------------------------------------------------------------------
CREATE TABLE visitor_point_balances (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- CANONICAL form: trimmed and lower-cased before it reaches here (A-35)
    visitor_name VARCHAR(255),   -- as captured at ticket issue, for display only
    balance NUMERIC(20, 2) NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (event_id, email)
);

-- ---------------------------------------------------------------------------
-- 3. TENANT_TRANSACTIONS
--
-- DELIBERATELY HAS NO `amount` COLUMN. Principle XI and FR-090 make hiding
-- merchant revenue a STORAGE guarantee, not a display rule: the figure is
-- received, validated against the minimum, converted to points, and discarded.
-- Its absence is the feature. An organiser cannot see a merchant's takings even
-- with direct database access, and no future screen can surface it by accident.
--
-- It also has no proof key: the reference points the other way, from
-- proof_uploads to here, so one transaction carries several proofs and they are
-- read back as a set.
-- ---------------------------------------------------------------------------
CREATE TABLE tenant_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
    recorded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, -- the cashier
    -- The amount the visitor spent (FR-090, revised 2026-09-02).
    --
    -- Stored HERE and nowhere else. It is deliberately not copied onto the
    -- ledger entry, which is a points record, and it reaches no API response,
    -- no screen and no log -- see internal/points/no_amount_test.go, which
    -- still enforces the logging half of the rule.
    --
    -- This column previously did not exist, and its absence was the guarantee
    -- that an organiser could not see merchant revenue. That guarantee is now
    -- held by there being no reader, which is weaker: widening a DTO is enough
    -- to break it.
    amount NUMERIC(20, 2) NOT NULL CHECK (amount >= 0),
    points_awarded NUMERIC(20, 2) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_tenant_transactions_tenant_id ON tenant_transactions (tenant_id, created_at);
CREATE INDEX idx_tenant_transactions_ticket_id ON tenant_transactions (ticket_id);

-- ---------------------------------------------------------------------------
-- 4. VISITOR_POINT_LEDGER — append-only, the record
--
-- Every change to a balance is a row here, and the balance above is their sum.
-- Like tenant_transactions, it carries NO amount column.
-- ---------------------------------------------------------------------------
CREATE TABLE visitor_point_ledger (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical; the balance this credits (FR-102)
    -- The ticket the interaction came through. NULL for an admin adjustment,
    -- which is made against a person's balance and not through any ticket (A-03).
    ticket_id UUID REFERENCES tickets(id) ON DELETE RESTRICT,
    -- The closed set of FR-103. Spec 028 adds a fourth, VISITOR_SUBMISSION,
    -- which constitution amendment 6.10.0 admitted; adding a fifth requires
    -- amending Principle XI.
    source VARCHAR(20) NOT NULL CHECK (source IN ('TENANT_SALE', 'BOOTH_AWARD', 'ADMIN_ADJUSTMENT')),
    tenant_id UUID REFERENCES tenants(id) ON DELETE RESTRICT, -- whichever the source implies;
    booth_id UUID REFERENCES booths(id) ON DELETE RESTRICT,   -- both NULL for an adjustment
    delta NUMERIC(20, 2) NOT NULL, -- signed; may be negative or zero (FR-087)
    balance_after NUMERIC(20, 2) NOT NULL,
    -- Every entry names its author (Principle XI). NOT NULL is the whole point:
    -- an entry that cannot be attributed to someone is not an audit trail.
    -- Spec 028's visitor submissions have no staff user and will need this
    -- relaxed WITH a compensating attribution column — not simply dropped.
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    transaction_id UUID REFERENCES tenant_transactions(id) ON DELETE RESTRICT, -- present for a sale
    -- The configuration IN FORCE when a rule produced this figure (FR-104).
    -- Without it, SC-005 becomes unverifiable the moment an admin edits the
    -- rule: nothing would record which rule the old entries were computed under.
    -- NULL for a fixed booth award and for an adjustment, neither of which
    -- applies a rule.
    applied_step_amount NUMERIC(20, 2),
    applied_points_per_step NUMERIC(20, 2),
    reason TEXT, -- optional, adjustments only (A-32)
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    -- The source decides which organisation column may be populated. A sale
    -- names a tenant, an award names a booth, an adjustment names neither.
    CONSTRAINT visitor_point_ledger_source_scope CHECK (
        CASE source
            WHEN 'TENANT_SALE'      THEN tenant_id IS NOT NULL AND booth_id IS NULL
            WHEN 'BOOTH_AWARD'      THEN booth_id  IS NOT NULL AND tenant_id IS NULL
            WHEN 'ADMIN_ADJUSTMENT' THEN tenant_id IS NULL     AND booth_id IS NULL
            ELSE FALSE
        END
    ),
    -- Both halves of the applied rule travel together or not at all: one alone
    -- could not reproduce the arithmetic it exists to explain.
    CONSTRAINT visitor_point_ledger_applied_rule_paired
        CHECK ((applied_step_amount IS NULL) = (applied_points_per_step IS NULL))
);

-- Balance reconstruction and the windowed ranking read the same shape.
CREATE INDEX idx_visitor_point_ledger_event_email ON visitor_point_ledger (event_id, email, created_at);
-- The admin's event-wide history.
CREATE INDEX idx_visitor_point_ledger_event_created ON visitor_point_ledger (event_id, created_at);

-- ---------------------------------------------------------------------------
-- 5. The append-only rule, enforced.
--
-- Principle XI: "Entries are never updated and never deleted. A correction MUST
-- be a new, compensating entry. No administrative action, MIGRATION, or cleanup
-- may edit history in place."
--
-- That last clause is why this is a trigger and not a code review convention.
-- A convention binds the application; it does not bind a future migration, a
-- psql session, or an ORM someone reaches for at 2am. The `payments` table is
-- append-only by discipline alone and predates this principle — this one is the
-- principle's first table, so it is enforced where the rule actually lives.
-- ---------------------------------------------------------------------------
CREATE FUNCTION visitor_point_ledger_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION
        'visitor_point_ledger is append-only (constitution principle XI): % refused. Append a compensating entry instead.',
        TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER visitor_point_ledger_no_update_or_delete
    BEFORE UPDATE OR DELETE ON visitor_point_ledger
    FOR EACH ROW EXECUTE FUNCTION visitor_point_ledger_append_only();

-- ---------------------------------------------------------------------------
-- 6. BOOTH_TICKET_AWARDS — the limit's claim table
--
-- The counting unit of FR-100 is (booth, ticket), and this primary key IS that
-- unit. Mutated by ONE guarded INSERT ... ON CONFLICT ... DO UPDATE ... WHERE
-- whose returned row count is the verdict: zero rows means the limit is
-- reached. No count is ever read into Go before the write, which is how FR-101
-- and SC-010 are satisfied without a read-then-write — Principle XI requires the
-- database to enforce the limit, not application code. One statement covers
-- N=1, N>1 and unlimited, because the limit is a parameter and not a schema
-- shape. Full SQL in research.md decision 3; the shape mirrors the existing
-- event.CheckAndDeductQuota.
--
-- ON DELETE RESTRICT on both FKs is deliberate: `tickets` cascades from
-- `orders`, and a cascade must never be able to erase points history.
-- ---------------------------------------------------------------------------
CREATE TABLE booth_ticket_awards (
    booth_id UUID NOT NULL REFERENCES booths(id) ON DELETE RESTRICT,
    ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
    -- The period this count belongs to, as a DATE in ASIA/JAKARTA (FR-071).
    --
    -- ─────────────────────────────────────────────────────────────────────────
    -- PUTTING IT IN THE PRIMARY KEY IS WHAT MAKES THE RESET FREE.
    --
    -- A new day is a new row, so nothing expires a counter, no scheduled job
    -- resets anything, and the guarded claim keeps exactly the shape it had —
    -- only its conflict target grew by one column. The alternative, a
    -- `window_started_at` on one row that the UPDATE clears when the window has
    -- elapsed, needs the statement to both compare and reset inside one guard,
    -- and it destroys the history it overwrites.
    --
    -- LIFETIME uses the sentinel '0001-01-01', so it is one row like the rest
    -- and the same statement serves every period kind. There is deliberately no
    -- branch on period kind in SQL: the caller decides which period an award
    -- falls in, and this counts within it.
    --
    -- A DATE, and computed in Asia/Jakarta by the CALLER. The server runs
    -- TZ=UTC, so a boundary derived from the process clock would land at 07:00
    -- local — mid-event — and reset allowances while the gates are open.
    -- ─────────────────────────────────────────────────────────────────────────
    period_start DATE NOT NULL,
    awarded_count INTEGER NOT NULL CHECK (awarded_count >= 1),
    first_awarded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (booth_id, ticket_id, period_start)
);

-- Games played (FR-097) is DERIVED from this table, never stored:
--   SELECT SUM(awarded_count) FROM booth_ticket_awards WHERE ticket_id = $1
--
-- The sum spans EVERY period, which is the right total for "games played" — a
-- visitor who played on three days played three times. Only the LIMIT is
-- period-scoped, and it is scoped by the primary key rather than by this query.
-- This index is what keeps that cheap. It is deliberately not a
-- tickets.game_count column: that would put one counter per ticket where the
-- limit needs one per (booth, ticket), so a visitor who played one activity
-- would be refused at every other booth. It would also require the `points`
-- domain to write into a `ticket`-domain table, which Principle II forbids.
-- Deriving it means the displayed total and the enforced limit read the same
-- rows and cannot drift apart.
CREATE INDEX idx_booth_ticket_awards_ticket_id ON booth_ticket_awards (ticket_id);

-- ---------------------------------------------------------------------------
-- 7. MASTER_UPLOAD_TYPE — what an upload is for
--
-- Shaped after master_social_media (000018) deliberately, down to the fixed ids
-- and the 'SYSTEM' author: same kind of small, seeded, rarely-changing
-- vocabulary, so it should look the same and be read the same way.
--
-- THE SEEDED IDS ARE A SCHEMA CONTRACT. Application code resolves a type by id,
-- never by name — renaming a row must not change behaviour, exactly as
-- master_social_media's header states for the same reason.
--
-- IT CLASSIFIES AN UPLOAD; IT DOES NOT CONFIGURE ONE. There is deliberately no
-- is_public column, no prefix column and no size column. Whether an object is
-- public follows from its type IN APPLICATION CODE, because the object-key
-- prefix is what the bucket policy actually enforces — a flag here would be a
-- second source of truth whose disagreement with the first is silent until a
-- payment proof is served publicly (FR-094).
-- ---------------------------------------------------------------------------
CREATE TABLE master_upload_type (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1..3; the ids are a schema contract
    code VARCHAR(30) NOT NULL UNIQUE, -- what application code matches on alongside the id
    name VARCHAR(100) NOT NULL, -- display ONLY; nothing resolves a type by it
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- retire a type by clearing this, never by deleting the row
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by VARCHAR(50) NOT NULL, -- 'SYSTEM' for the seeded rows: a reserved literal, not an account
    updated_at TIMESTAMP WITH TIME ZONE, -- nullable, NO default — the master shape
    updated_by VARCHAR(50)
);

-- OVERRIDING SYSTEM VALUE is required: GENERATED ALWAYS rejects an explicit id
-- in a plain INSERT. Same mechanism, same reason, as 000018.
INSERT INTO master_upload_type (id, code, name, created_by) OVERRIDING SYSTEM VALUE VALUES
    (1, 'TENANT_PROOF', 'Tenant payment proof', 'SYSTEM'),
    (2, 'EVENT_BANNER', 'Event banner',         'SYSTEM'),
    (3, 'EVENT_LOGO',   'Event logo',           'SYSTEM');
SELECT setval(pg_get_serial_sequence('master_upload_type', 'id'),
              (SELECT max(id) FROM master_upload_type));

-- ---------------------------------------------------------------------------
-- 8. UPLOADS — upload intent, then object metadata, for EVERY purpose
--
-- One table serves payment proofs and event brand assets. FR-060 already
-- required them to share the upload MECHANISM; sharing the table means one
-- lifecycle and one sweeper instead of two that could diverge.
--
-- ref_id IS WHAT CLAIMED THE UPLOAD, NEVER WHO OWNS IT.
--
-- That distinction is the whole design and it is easy to get backwards. An
-- owner — the event, the tenant — is known when the credential is minted, so a
-- column holding one would never be NULL. `ref_id` is NULL until the owning
-- change is SAVED, and THAT NULL IS THE ENTIRE ORPHAN TEST: a row nothing has
-- claimed is invisible to every application surface and is removed by the
-- sweeper after the retention window (FR-095, research.md decision 1).
--
-- So a proof's ref_id is its TRANSACTION, not its tenant; a brand asset's is
-- its EVENT, written when the admin saves rather than when the file is chosen.
-- Writing it at mint time — tempting, since the event id is already in hand —
-- would make brand rows permanently non-NULL and invisible to the sweep.
--
-- THERE IS NO event_id AND NO tenant_id COLUMN. A column that must point at a
-- transaction OR an event cannot carry a foreign key to either, and three id
-- columns was one too many. Both values survive in the SERVER-CHOSEN object
-- key (proofs/{eventID}/{tenantID}/…), which is what the storage prefix policy
-- reads. Authorization RESOLVES the owning event — for a brand asset ref_id is
-- the event, for a proof it is reached through the transaction — and must not
-- parse the key, or a naming change becomes a privilege change (FR-093/FR-094).
--
-- The price of dropping the FK is stated rather than hidden: the old
-- ON DELETE RESTRICT is gone, so the database no longer refuses to delete a
-- transaction that still has proofs attached.
-- ---------------------------------------------------------------------------
CREATE TABLE uploads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    object_key TEXT NOT NULL UNIQUE, -- SERVER-chosen; never client-supplied
    type_id SMALLINT NOT NULL REFERENCES master_upload_type(id) ON DELETE RESTRICT,
    -- NO foreign key, deliberately: this points at a transaction or an event
    -- depending on type_id. NULL until the owning change is saved.
    ref_id UUID,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, -- who minted the credential
    content_type VARCHAR(50) NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')), -- pinned into the upload policy itself
    -- As reported by the store AFTER upload; NULL until then. Recorded because
    -- the STORE enforces the 5 MB ceiling and this API does not, so keeping the
    -- figure makes an over-limit object that somehow landed visible to an audit
    -- rather than only to whoever reads store metrics.
    file_size_bytes BIGINT CHECK (file_size_bytes IS NULL OR file_size_bytes <= 5242880),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- An owner's uploads, read as a set: a sale's proofs, an event's brand assets.
CREATE INDEX idx_uploads_type_ref ON uploads (type_id, ref_id);
-- The sweeper's only query. Partial, so its scan stays roughly the size of the
-- unclaimed backlog rather than growing with every upload ever made.
CREATE INDEX idx_uploads_orphans ON uploads (created_at) WHERE ref_id IS NULL;

-- FR-064, as a CONSTRAINT rather than a discipline: an event has at most one
-- live banner and one live logo, so replacing either must delete the row it
-- supersedes and the object with it. The index is what makes a second live row
-- impossible instead of merely unintended.
--
-- PARTIAL AND TYPE-SCOPED, and both halves matter. It covers the brand types
-- only, because one sale legitimately carries SEVERAL proofs — applying it to
-- TENANT_PROOF would refuse the second photo a cashier attaches. And it covers
-- claimed rows only, because unclaimed rows all share ref_id NULL and PostgreSQL
-- would otherwise treat those NULLs as distinct anyway, which reads as working
-- while meaning nothing.
--
-- The ids are the schema contract from section 7: 2 = EVENT_BANNER, 3 = EVENT_LOGO.
CREATE UNIQUE INDEX uploads_one_live_brand_asset
    ON uploads (type_id, ref_id)
    WHERE ref_id IS NOT NULL AND type_id IN (2, 3);
