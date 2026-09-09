-- Spec 027: the organisational layer between an event and its staff. An event
-- has many tenants (merchants who sell) and many booths (activities a game
-- master runs); each owns users, and a user belongs to exactly one of them.
--
-- Both tables take the same shape — an event-owned entity with staff —
-- differing only in what a booth additionally configures.

-- ---------------------------------------------------------------------------
-- 1. TENANTS
-- ---------------------------------------------------------------------------
CREATE TABLE tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT, -- FR-004
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) NOT NULL, -- unique per event; the username prefix convention (A-20)
    -- FR-054: deactivating refuses its users at sign-in and at every request,
    -- and keeps its history. ON DELETE RESTRICT below is the other half — an
    -- organisation with history is deactivated, never deleted, mirroring the
    -- guard Principle VI already puts on events and ticket types.
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT tenants_event_id_code_key UNIQUE (event_id, code)
);

CREATE INDEX idx_tenants_event_id ON tenants (event_id);

-- ---------------------------------------------------------------------------
-- 2. BOOTHS
--
-- THE EVENT CONFIGURATION IS A GLOBAL THIS TABLE OVERRIDES, NOT A DEFAULT IT
-- COPIES (FR-070). All three award controls behave the same way:
--
--   award_override    NULL = INHERIT the event's value
--   award_period      NULL = INHERIT the event's value
--   award_limit_mode  'INHERIT' | 'UNLIMITED' | 'FIXED'  (never NULL)
--
-- Resolution happens at AWARD TIME, so an event-level edit reaches every
-- booth that has not overridden the setting. It never re-evaluates an award
-- already granted (FR-072).
--
-- A note on how this got here, because the history is the argument for the
-- shape. `award_limit` NULL used to mean UNLIMITED, sitting one line under an
-- `award_override` NULL that meant INHERIT — two nullables, two meanings, and a
-- documented trap. The mitigation then was to COPY the limit at booth creation
-- so its NULL stayed unambiguous. That mitigation could not survive FR-070:
-- once the event value is inherited rather than copied, NULL has to mean
-- INHERIT here too, which is the opposite of what it meant. So the state is
-- NAMED instead. `award_limit` is now read only when the mode is FIXED, which
-- the table constraint enforces rather than leaving to each reader.
-- (research.md decision 3; SCHEMA.md states this too, by requirement.)
-- ---------------------------------------------------------------------------
CREATE TABLE booths (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    -- Points this booth awards per interaction. NULL means inherit
    -- event_point_settings.default_booth_award (FR-070).
    award_override NUMERIC(20, 2) CHECK (award_override IS NULL OR award_override >= 0),

    -- How many times ONE TICKET may be awarded at THIS booth, and over what
    -- period (FR-071, A-34). Per ticket, never per email: five tickets sharing
    -- a holder address earn five awards.
    --
    -- THE MODE EXISTS SO THAT NO THIRD MEANING LANDS ON A NULL.
    --
    -- An earlier version of this table had `award_limit` NULL mean UNLIMITED,
    -- with `award_override` NULL meaning INHERIT two lines above it — two
    -- nullables, two meanings, already a documented trap. Making the event
    -- configuration an inherited GLOBAL rather than a copied default (FR-070)
    -- then forced NULL to mean INHERIT here as well, which is the opposite of
    -- what it meant. Naming the state ends that: a fourth state later costs a
    -- CHECK edit, not another overloaded NULL.
    award_limit_mode VARCHAR(10) NOT NULL DEFAULT 'INHERIT'
        CHECK (award_limit_mode IN ('INHERIT', 'UNLIMITED', 'FIXED')),
    -- Read ONLY when the mode is FIXED; the constraint below enforces that
    -- rather than trusting every reader to remember it.
    award_limit INTEGER,
    -- NULL means inherit the event's period, like award_override above. The
    -- non-NULL values are a closed set: LIFETIME never resets and is the
    -- behaviour that existed before this column, DAY/WEEK/MONTH reset at
    -- midnight Asia/Jakarta.
    award_period VARCHAR(10)
        CHECK (award_period IS NULL OR award_period IN ('LIFETIME', 'DAY', 'WEEK', 'MONTH')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT booths_event_id_code_key UNIQUE (event_id, code),
    -- The number and the mode must agree, in both directions. A FIXED mode with
    -- no number is a limit nobody set; a number under any other mode is a value
    -- that would be silently ignored, which is worse than being refused —
    -- an admin would see it saved and believe it applied.
    --
    -- Zero stays refused: a booth that can never award is what is_active
    -- expresses, and the limit is either unlimited or a real allowance.
    CONSTRAINT booths_award_limit_matches_mode CHECK (
        (award_limit_mode = 'FIXED' AND award_limit IS NOT NULL AND award_limit >= 1)
        OR (award_limit_mode <> 'FIXED' AND award_limit IS NULL)
    )
);

CREATE INDEX idx_booths_event_id ON booths (event_id);

-- ---------------------------------------------------------------------------
-- 3. Close 000019's forward reference.
--
-- user_roles.tenant_id and .booth_id were declared there without constraints
-- because the tables did not exist yet. This is the first moment they can, and
-- ON DELETE RESTRICT is what stops a deleted organisation from silently
-- orphaning the assignment that explains a ledger entry's author.
-- ---------------------------------------------------------------------------
ALTER TABLE user_roles
    ADD CONSTRAINT user_roles_tenant_id_fkey
        FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
    ADD CONSTRAINT user_roles_booth_id_fkey
        FOREIGN KEY (booth_id) REFERENCES booths(id) ON DELETE RESTRICT;

-- The staff roster for one organisation, which is how both management screens
-- read. Partial on the active assignment, since a revoked one never appears.
CREATE INDEX idx_user_roles_tenant_id ON user_roles (tenant_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_user_roles_booth_id ON user_roles (booth_id) WHERE revoked_at IS NULL;
