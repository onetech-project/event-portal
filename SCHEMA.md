# This PostgreSQL schema must be used as the absolute truth for `sqlc` model generation.

```sql
-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. ADMINS -- DROPPED by migration 000019 (spec 027).
-- Its rows were copied into `users` as Super Admins with their ids and bcrypt
-- hashes intact, so every existing admin signs in unchanged. See section 16.
-- The number is left in place rather than reused: renumbering the sections below
-- would make every existing reference to "section 7" wrong.

-- 2. EVENTS
CREATE TABLE events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(255) UNIQUE NOT NULL,
    description TEXT,
    venue VARCHAR(255) NOT NULL,
    address TEXT NOT NULL,
    start_date TIMESTAMP WITH TIME ZONE NOT NULL,
    end_date TIMESTAMP WITH TIME ZONE NOT NULL,
    banner_url TEXT,
    status VARCHAR(50) NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'COMPLETED')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    -- Expected visitor count for the detail page's info bar ("30.000+
    -- Visitors"); NULL hides the cell. Added by migration 000006 (spec 008).
    scale BIGINT,
    -- Spec 027, migration 000022. NULLABLE on purpose: "this event has no brand
    -- colour" is a state the frontend handles by falling back to the design
    -- system's palette, so it has to be sayable. '#RRGGBB' or '#RRGGBBAA';
    -- the format is validated in the application before it reaches a stylesheet.
    brand_primary_color VARCHAR(9),
    -- Object-store keys for the event's logo and banner. `banner_url` above is
    -- RETAINED as the fallback for events that predate the object store, so no
    -- event needs re-uploading; `banner_object_key` wins where both are present.
    logo_object_key TEXT,
    banner_object_key TEXT,
    -- Spec 027, migration 000039. MOVED HERE from `event_point_settings`.
    --
    -- The string every visitor display name at this event begins with --
    -- `manjo` gives `manjo_04817263` (spec 028 FR-037).
    --
    -- Spec 029, migration 000053 era: CHANGING IT RE-ISSUES EVERY DEFAULT HANDLE
    -- at the event, before and after the change alike, keeping each handle's 8
    -- digits (FR-037). It no longer "applies forward". The prefix write and the
    -- attendees rewrite commit in one transaction, and slot creation reads this
    -- column FOR SHARE so a booking in flight cannot commit a straggler under the
    -- old prefix. Names a visitor CHOSE live in visitor_usernames and are never
    -- touched by it.
    --
    -- It lived with the point settings until 2026-09-09, and did not belong
    -- there: it is an event's own setting rather than a point rule, and
    -- `internal/points` stored, validated and served it WITHOUT EVER READING
    -- IT. Its actual consumer generates handles at ticket issue and used to
    -- subquery the points table to do so; it now reads the row it already
    -- relates to. The move deleted a reach-across rather than only rehousing a
    -- column.
    --
    -- The CHECK came with it and is not decoration: without it an organiser
    -- could set a prefix containing a space or a quote and every visitor at
    -- that event would carry it in their handle.
    --
    -- NOT in any cached DTO, and that is what keeps it out of Principle VII's
    -- invalidation duty: every query in this codebase names its columns and
    -- none uses SELECT *, so arriving on a cached TABLE does not put a column
    -- in a cached PAYLOAD. Adding it to the public event DTO is the change that
    -- would attach the duty.
    username_prefix VARCHAR(20) NOT NULL DEFAULT 'user'
        CHECK (username_prefix ~ '^[A-Za-z0-9_-]{1,20}$')
);

-- 3. TICKET TYPES
CREATE TABLE ticket_types (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    name VARCHAR(100) NOT NULL,
    -- Admin-authored note rendered on the booking card. Blank falls back to the
    -- standard non-refundable wording.
    description TEXT,
    price NUMERIC(12, 2) NOT NULL,
    quota INT NOT NULL CHECK (quota >= 0), -- Atomic constraint to prevent overselling. REMAINING quota, never an allocation; any sold-count displayed beside it is derived from order_items and attributed per order status, never merged (constitution, Critical Data Flow Rules)
    -- When this type may be BOUGHT. Prints nowhere guest-facing; it only gates
    -- whether a row on the selection page is choosable.
    sales_start TIMESTAMP WITH TIME ZONE NOT NULL,
    sales_end TIMESTAMP WITH TIME ZONE NOT NULL,
    -- When a ticket of this type ADMITS its holder (migration 0014, spec 015).
    -- event_start is the instant admission opens, NOT showtime: validation admits
    -- no tolerance (FR-014), so a holder arriving one moment earlier is refused.
    -- Both endpoints inclusive. Backfilled from the parent event, so every
    -- pre-existing ticket type kept displaying exactly what it displayed before.
    -- Deliberately unconstrained against the sales window in either direction
    -- (FR-003) — a ticket may stay on sale after the day it admits to.
    event_start TIMESTAMP WITH TIME ZONE NOT NULL,
    event_end TIMESTAMP WITH TIME ZONE NOT NULL,
    -- Acquisition CHANNEL, not merely listing (migration 0016, spec 022).
    -- FALSE means this type is obtained by REGISTERING at
    -- /events/:slug/register/:id rather than by buying, and carries all three
    -- behaviours: hidden from every guest purchase surface, refused by booking,
    -- checkout and availability, and ineligible for package composition. The
    -- name is narrower than the rule (FR-001a) — there is no way to only hide a
    -- type; clearing this also makes it free to register for.
    -- DEFAULT TRUE, and that is load-bearing: this column is the negation of the
    -- `is_registration_only` it replaced, so a DEFAULT FALSE copied from that
    -- draft would make every ticket type in the system invisible at once, with
    -- no error raised anywhere (SC-009 exists to catch exactly that).
    -- Deliberately unconstrained against `price` (FR-003) — a registration
    -- charges nothing whatever is stored, so pricing these at 0 is convention,
    -- not an invariant, and a CHECK would encode a rule the spec rejects.
    is_visible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    -- `>=`, unlike packages_sales_window_chk's strict `>`: an event whose
    -- start_date equals its end_date is legal, and the 0014 backfill copies
    -- those dates verbatim, so a strict check would have failed on real rows.
    CONSTRAINT ticket_types_event_window_chk CHECK (event_end >= event_start)
);

-- 4a. ORDER STATUSES (master data, migration 0009; re-keyed by 0013)
-- The status set is data, not a CHECK constraint. orders references a row by id
-- (migration 0013) while the NAME stays the value every interface exchanges and
-- displays — reads alias `order_statuses.name AS status`, writes resolve the
-- name in-statement, so no Go comparison or wire shape changed (spec 011
-- FR-026).
-- The seeded ids are FIXED and part of the schema contract: idx_orders_payment_expiry
-- (bottom of this file) is a partial index, and PostgreSQL requires an immutable
-- predicate — a subquery resolving 'PENDING' is rejected, so the literal 1 is
-- the only option.
CREATE TABLE order_statuses (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1=PENDING, 2=PAID, 3=CANCELLED, 4=EXPIRED
    name VARCHAR(256) NOT NULL UNIQUE, -- mandatory + unique: the name is what resolves to this row
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- retire a status by clearing this, never by deleting the row
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by VARCHAR(50) NOT NULL, -- 'SYSTEM' for the seeded rows; an admin's id once master-list CRUD exists
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by VARCHAR(50)
);

-- 4b. GENDERS (master data, migration 0008; re-keyed by 0013)
-- The registration forms' gender options (GET /ticket/genders); `name` is the
-- canonical value stored on the wire, and checkout validates submissions
-- against the active rows. attendees.gender_id references the id; the order
-- service maps name <-> id (spec 011 FR-018, FR-025).
CREATE TABLE genders (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded: 1, 2
    name VARCHAR(100) NOT NULL UNIQUE, -- seeded: FEMALE, MALE
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- deactivating hides the option; stored references keep resolving
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by VARCHAR(50) NOT NULL, -- 'SYSTEM' for the seeded rows
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by VARCHAR(50)
);

-- 4c. FEES (master data, migration 0010; SCOPED by migration 000041)
-- What booking applies to the order subtotal: PERCENT takes value% of the
-- subtotal, FIXED is a flat rupiah amount. Edits affect only future bookings.
--
-- Spec 027 FR-228: a fee carries a SCOPE, and the two scopes apply TOGETHER.
--   GLOBAL (event_id IS NULL) — every booking on every event. Super Admin's,
--     managed at /super-admin/fees, which is the ONLY editor of a global fee.
--   EVENT  (event_id set)     — that event's bookings only. Managed by that
--     event's Admin on the event detail's Fee tab, where the global rows are
--     also shown but READ-ONLY, for every role including the Super Admin.
--
-- Booking applies the UNION: every active global row PLUS every active row of
-- the event the booking names, globals positioned first. There is no
-- inheritance step and no override — an event can never opt out of a global
-- fee, which is what makes it safe to give an event Admin this table at all.
--
-- Ordering between scopes is PRESENTATION ONLY: a PERCENT fee is computed
-- against the subtotal and a FIXED one is flat, so no fee is ever computed on
-- another fee and the total cannot change with the order.
CREATE TABLE fees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL, -- seeded: PPN (11%), Admin Fee (1200) — both GLOBAL
    fee_type VARCHAR(10) NOT NULL CHECK (fee_type IN ('PERCENT', 'FIXED')),
    value NUMERIC(12, 2) NOT NULL CHECK (value >= 0),
    position INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE,
    -- Spec 027, migration 000041. NULL is a VALUE here, not an absence: it
    -- means "applies to every event". The two seeded rows land in it for free,
    -- which is why 000041 writes no data statement at all.
    --
    -- ON DELETE CASCADE removes an event's own fee rows with the event. It does
    -- NOT reach order_fees, which is deliberately not a foreign key onto this
    -- table, so past orders keep their frozen lines through an event delete.
    event_id UUID NULL REFERENCES events(id) ON DELETE CASCADE
);

-- TWO PARTIAL UNIQUE INDEXES, NOT ONE COMPOSITE. This replaced the original
-- global UNIQUE(name) in migration 000041, and the shape is load-bearing.
--
-- A single UNIQUE (event_id, name) would not constrain the GLOBAL rows at all:
-- PostgreSQL treats NULL as distinct from NULL, so (NULL, 'PPN') is insertable
-- any number of times — and every copy is then applied to every booking on
-- every event. The product double-charges silently from the second row on, and
-- nothing in a passing test suite reveals it until that row exists.
--
-- Collapsing these two into one composite index looks tidier. Do not.
CREATE UNIQUE INDEX fees_global_name_key ON fees (name) WHERE event_id IS NULL;
CREATE UNIQUE INDEX fees_event_name_key  ON fees (event_id, name) WHERE event_id IS NOT NULL;
CREATE INDEX        idx_fees_event_id    ON fees (event_id);

-- A COLLISION THE SCHEMA CANNOT REFUSE, recorded here because it must be
-- refused somewhere: an EVENT fee named for an active GLOBAL fee is two
-- legitimately distinct rows (they differ in event_id), so no index rejects it
-- — and both would be applied, putting two 'PPN' lines on one order and
-- charging twice. It is refused at WRITE TIME by both fee surfaces. It cannot
-- be caught later: order_fees freezes whatever was computed.

-- 4d. ORDER FEES (per-order snapshot, migration 0010)
-- The computed fee lines frozen onto the order at booking — name carries any
-- percentage baked in ('PPN (11%)'). Deliberately NOT a foreign key onto the
-- editable master row: history must never change under a fee edit.
CREATE TABLE order_fees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    position INT NOT NULL DEFAULT 0
);

-- 4. ORDERS
-- Two-phase booking (spec 008): booking creates the row with contact fields NULL
-- and payment_expires_at = now()+BOOKING_HOLD; checkout fills the primary
-- contact, calls the gateway, and overwrites payment_expires_at with
-- now()+PAYMENT_WINDOW. The same column carries both deadlines, so one sweeper
-- query expires both phases.
-- total_amount = subtotal + SUM(order_fees.amount); subtotal is NULL on orders
-- that predate fees (migration 0010).
-- Spec 011: there is no buyer form — buyer_* is the primary contact, a snapshot
-- of the TOPMOST holder form (first slot group in canonical slot order). The
-- holder's dob/gender live only on their attendee row (buyer_dob/buyer_gender
-- dropped by migration 0012).
CREATE TABLE orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_number VARCHAR(100) UNIQUE NOT NULL,
    buyer_name VARCHAR(255), -- primary contact — snapshot of the topmost holder form (spec 011); NULL until checkout
    buyer_email VARCHAR(255), -- primary contact email; also the delivery fallback for empty holder emails
    buyer_phone VARCHAR(50), -- primary contact phone; fed to the payment gateway customer details
    subtotal NUMERIC(12, 2), -- pre-fee sum of the lines (migration 0010)
    total_amount NUMERIC(12, 2) NOT NULL,
    status_id INTEGER NOT NULL REFERENCES order_statuses(id), -- was a varchar name FK (0009), re-keyed by 0013; reads alias order_statuses.name AS status, so the wire still carries PENDING/PAID/...
    payment_provider VARCHAR(50), 
    payment_url TEXT, -- provider's generate-qr-code action URL (audit/fallback); not a page the guest is sent to
    payment_qr_string TEXT, -- raw QRIS payload; the QR image is rendered from this on demand, never stored
    payment_expires_at TIMESTAMP WITH TIME ZONE, -- server-owned deadline: 1h booking hold, then 14m payment window
    terms_agreed_at TIMESTAMP WITH TIME ZONE, -- durable T&C agreement record; checkout refuses NULL
    event_terms_id UUID REFERENCES event_terms(id) ON DELETE SET NULL, -- which terms document was agreed
    email_sent BOOLEAN DEFAULT FALSE,
    -- NOTE: there is deliberately NO is_registration column (spec 022, decision
    -- reversed 2026-08-20; Constitution Principle IV v6.0.0).
    --
    -- PAID has two origins — a gateway-settled purchase and a free registration —
    -- and the second is DERIVED, not stored: an order is a registration when it
    -- carries an order_items line for a ticket type with is_visible = FALSE.
    -- Containment guarantees such a type can never be bought or bundled, so one
    -- such line can only have come from the registration path.
    --
    -- Any surface reporting revenue MUST apply that derivation; the status alone
    -- no longer implies money moved.
    --
    -- The accepted cost, recorded because the schema cannot enforce it: the value
    -- is not stable over time. Making an invitation ticket type purchasable again
    -- retroactively reclassifies every historical order that used it.
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);


-- 4e. MASTER_SOCIAL_MEDIA (master data, migration 0018)
-- The shared platform list every event draws its social channels from (spec 024).
-- Seeded by the migration AND administrator-managed: create, rename, re-icon,
-- retire, restore. Because it has a write path, its cached surface is invalidated
-- on commit; the service-start refresh is retained only as a backstop for a change
-- arriving by migration. There is no DELETE — see is_active below.
-- Born in the post-0013 master shape, so 0013's uuid->smallint surgery is never
-- repeated here.
CREATE TABLE master_social_media (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1..9; the ids ARE a schema contract (see below)
    name VARCHAR(100) NOT NULL UNIQUE, -- display name ONLY; nothing resolves a platform by it
    icon VARCHAR(100) NOT NULL, -- catalog-qualified '<catalog>:<key>'; a bare key means lucide, which is how spec 009's stored values keep resolving with no migration
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- retire a platform by clearing this, never by deleting a row saved links point at
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by VARCHAR(50) NOT NULL, -- 'SYSTEM' for the seeded rows; a reserved literal, not an account
    updated_at TIMESTAMP WITH TIME ZONE, -- nullable, NO default: the master shape, unlike the event-child one
    updated_by VARCHAR(50) -- NULL on every seeded row; spec 024 admits no updater
);
-- The seeded ids are FIXED, exactly as order_statuses' are:
--   1 WhatsApp   2 Instagram  3 Twitter/X  4 YouTube  5 TikTok
--   6 Facebook   7 LinkedIn   8 GitHub     9 Other
-- id 1 = WhatsApp is load-bearing: the guest header's Help-link override resolves
-- WhatsApp BY ID, never by name, so renaming the row cannot break the Help link on
-- every event (spec 024 FR-003, FR-020).
-- 5. ORDER ITEMS
-- A XOR line: either an individual ticket_type line or a package line, never both.
-- A package line is stored ONCE at the package's own price, so total_amount stays
-- exactly SUM(quantity * price) with no invented per-constituent price allocation.
CREATE TABLE order_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    ticket_type_id UUID REFERENCES ticket_types(id) ON DELETE RESTRICT,
    package_id UUID REFERENCES packages(id) ON DELETE RESTRICT,
    quantity INT NOT NULL,
    price NUMERIC(12, 2) NOT NULL,
    CONSTRAINT order_items_line_kind_chk CHECK (
        (ticket_type_id IS NOT NULL AND package_id IS NULL) OR
        (ticket_type_id IS NULL     AND package_id IS NOT NULL)
    ),
    CONSTRAINT order_items_quantity_chk CHECK (quantity > 0)
);

-- 6. ATTENDEES (Dynamic forms output)
-- ticket_type_id stays NOT NULL even for bundle-derived registrants: that is what
-- preserves one-pass-per-attendee for packages. package_id records only which bundle
-- the slot came from.
-- Spec 008: rows are created as EMPTY SLOTS inside the booking transaction
-- (identity columns NULL) and filled at checkout; the order service enforces
-- completeness before payment starts, so PAID orders always have full slots.
-- Spec 010: package_unit is the ordinal of the purchased bundle unit the slot
-- belongs to (1..quantity of its package order line) — one visitor form fills a
-- whole unit, and checkout requires identical visitor data within it. NULL for
-- standalone slots and for bundle slots booked before spec 010 (those keep the
-- pre-010 one-form-per-slot behavior).
-- Spec 011: gender is a real reference to the genders master (migration 0012
-- replaced the free-text column + fixed CHECK with gender_id). The API keeps
-- exchanging the gender ID (migration 0017, 2026-08-24): a form submits
-- gender_id, and the order readback carries both gender_id and the display name
-- — a retired entry is absent from the active master list, so a client given
-- only one could resolve neither the other nor the restored-form case.
-- Phone is validated digits-only 10-12 at checkout since spec 011 (no CHECK —
-- pre-011 rows keep their 7-20-digit-era values).
CREATE TABLE attendees (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    ticket_type_id UUID NOT NULL REFERENCES ticket_types(id) ON DELETE RESTRICT,
    package_id UUID REFERENCES packages(id) ON DELETE RESTRICT,
    package_unit SMALLINT CHECK (package_unit IS NULL OR package_unit >= 1),
    name VARCHAR(255), -- NULL while the slot is unfilled (pre-checkout)
    email VARCHAR(255), -- per-holder e-ticket delivery address (spec 011)
    phone VARCHAR(50),
    dob DATE,
    gender_id SMALLINT REFERENCES genders(id), -- NULL while unfilled; name<->id mapped in the order service (0012, re-keyed by 0013)
    -- Spec 027, migration 000025. The visitor's HANDLE, shown on the
    -- leaderboard instead of their address.
    --
    -- `{prefix}_{8 digits}`, stamped when the slot is created. The prefix is the
    -- event's (events.username_prefix). Spec 029 FR-037: when that prefix
    -- changes, every handle at the event is RE-ISSUED under the new prefix with
    -- the same 8 digits, in the prefix change's own transaction. Every value in
    -- this column is a DEFAULT handle by construction -- a name the visitor chose
    -- lives in visitor_usernames (section 31) and wins wherever a name is shown.
    --
    -- NOT unique, and deliberately so: it is a display handle, not an
    -- identifier. The ledger keys on email and always did; a UNIQUE constraint
    -- here would make a random collision refuse a booking, which is a worse
    -- failure than two visitors sharing a label.
    --
    -- ONE ADDRESS AT ONE EVENT CARRIES ONE HANDLE (migration 000027).
    --
    -- The value therefore REPEATS across rows on purpose: a visitor holding
    -- three tickets has three attendee rows and one handle. That is what makes
    -- the leaderboard coherent — a balance is keyed on the address, so those
    -- three tickets are one competitor in one row, and that row has to have one
    -- name.
    --
    -- Enforced by the WRITE, not by a constraint. The handle is stamped
    -- provisionally when the slot is created (the address is not known yet:
    -- slots are booked, identities are filled at checkout) and reconciled by
    -- UpdateAttendeeDetails, which makes the row adopt the handle that address
    -- already uses at this event. A UNIQUE constraint could not express this
    -- and the reverse constraint — one handle per address — would need an
    -- event_id this table deliberately does not carry.
    --
    -- Rows with NO address are NOT merged: they are not one person, and merging
    -- them would put every anonymous holder at an event under a single name.
    --
    -- Nullable because rows predating the migration had none. The migration
    -- backfills every one of them, so the NULL is history rather than a state
    -- the application produces.
    username VARCHAR(64)
);

-- 7. TICKETS (Generated after PAID)
CREATE TABLE tickets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ticket_code VARCHAR(100) UNIQUE NOT NULL,
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    attendee_id UUID NOT NULL REFERENCES attendees(id) ON DELETE CASCADE,
    -- Spec 027, migration 000026. Was `status VARCHAR(50)` with a CHECK; the
    -- CHECK is now the foreign key, and the VARCHAR is gone rather than kept
    -- alongside, because two columns meaning the same thing is how they start
    -- to disagree.
    --
    -- THIS COLUMN IS A PRECONDITION, not just a record: only status 2 (USED --
    -- admitted at the gate) may earn points. See section 30.
    status_id SMALLINT NOT NULL REFERENCES master_ticket_status(id) ON DELETE RESTRICT,
    qr_code_url TEXT,
    -- Spec 027 FR-263, migration 000051. The moment this ticket was admitted at
    -- a gate. NULL until then, and NULL for every ticket admitted before the
    -- column existed -- the migration deliberately backfills nothing.
    --
    -- IT REPLACES `updated_at` AS THE ADMISSION TIME, and the distinction is the
    -- reason it exists. The two were interchangeable only while admission was
    -- the sole write touching an attendee's ticket; any later write moves
    -- `updated_at` without admitting anyone, so a list sorted on `updated_at`
    -- would promote a ticket that was merely edited.
    --
    -- NOT backfilled from `updated_at`, ever: on a revoked ticket that column
    -- holds the revocation, so copying it would date the admission to the
    -- moment the ticket was withdrawn.
    --
    -- ALSO A LEADERBOARD TIE INSTANT (Constitution v9.0.0, spec 029 FR-009): a
    -- participant who has never scored reached their zero at their earliest
    -- admission, and a NULL here ranks after every dated one.
    validated_at TIMESTAMPTZ,
    -- Spec 027 FR-268, migration 000051. WHO admitted the holder. NULL until
    -- admitted, and NULL for admissions predating the column -- nobody recorded
    -- a scanner before it, and inventing one would be a false audit record.
    --
    -- ON DELETE RESTRICT because staff are retired by `users.deleted_at` and
    -- never hard-deleted (FR-192), so the restriction costs nothing in practice
    -- and prevents the one outcome that would matter: a scanner's name silently
    -- vanishing from every row they admitted.
    --
    -- ── BOTH COLUMNS ARE WRITE-ONCE, AND NOTHING HERE ENFORCES IT ──
    -- They are stamped inside the guarded `UPDATE` that performs ACTIVE -> USED,
    -- which is already conditioned on `status_id = ACTIVE`. That guard is the
    -- ONLY thing making them write-once: a second scan changes no row, so it
    -- cannot restamp them. Any future path that reaches USED by a different
    -- statement would silently re-date an admission, and no constraint would
    -- refuse it.
    validated_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
-- Spec 027, migration 000051. The attendee list's sort (FR-263) and the scanner
-- filter's predicate (FR-268). The second is PARTIAL: an unadmitted ticket has
-- no scanner and the filter never asks for one.
CREATE INDEX idx_tickets_validated_at ON tickets (validated_at DESC NULLS LAST);
CREATE INDEX idx_tickets_validated_by ON tickets (validated_by) WHERE validated_by IS NOT NULL;

-- 8. PAYMENTS (Webhook & Transaction Logs)
-- Append-only. Rows are never updated in place: the sequence IS the audit trail.
-- `status` holds either the provider's RAW transaction status or one of this
-- domain's own markers (DISPUTED, SETTLED_AFTER_EXPIRY, SETTLE_REFUSED_NO_QUOTA,
-- SESSION_DUPLICATE, SESSION_OPENED) — both live in one column, which is what
-- makes the sequence a single readable narrative.
CREATE TABLE payments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    provider VARCHAR(50) NOT NULL,
    transaction_id VARCHAR(255) NOT NULL, -- the gateway's network transaction id; falls back to the order number on a marker row that has none of its own
    payment_type VARCHAR(100),
    status VARCHAR(50) NOT NULL,
    raw_response JSONB,
    ext_ref_id VARCHAR(255), -- gateway's own reference (eri) for the payment session, captured at session open (migration 0015)
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 9. PACKAGES (Bundle offers)
-- DELIBERATELY has no quota / inventory / stock column. Availability is derived at
-- read time from the remaining quota of the ticket_types reached through
-- package_tickets. An inventory column here would be a second source of truth.
CREATE TABLE packages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
    sales_start TIMESTAMP WITH TIME ZONE NOT NULL,
    sales_end TIMESTAMP WITH TIME ZONE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- was status ACTIVE|INACTIVE (migration 0013); a boolean on the wire too, unlike the order status
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT packages_sales_window_chk CHECK (sales_end > sales_start),
    CONSTRAINT packages_id_event_uk UNIQUE (id, event_id)
);

-- 10. PACKAGE_TICKETS (Composition junction)
-- event_id is denormalised so the two composite foreign keys make cross-event
-- composition structurally impossible: both resolve against the same event_id value.
-- Requires ticket_types_id_event_uk UNIQUE (id, event_id) on ticket_types.
CREATE TABLE package_tickets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    package_id UUID NOT NULL,
    ticket_type_id UUID NOT NULL,
    event_id UUID NOT NULL,
    quantity INT NOT NULL DEFAULT 1 CHECK (quantity > 0),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT package_tickets_package_fk FOREIGN KEY (package_id, event_id)
        REFERENCES packages (id, event_id) ON DELETE CASCADE,
    CONSTRAINT package_tickets_ticket_type_fk FOREIGN KEY (ticket_type_id, event_id)
        REFERENCES ticket_types (id, event_id) ON DELETE RESTRICT,
    CONSTRAINT package_tickets_unique_member UNIQUE (package_id, ticket_type_id)
);

-- 11. EVENT_TERMS (spec 008 — one live T&C document per event)
-- content is sanitized HTML: the API sanitizes on write (bluemonday), so read
-- paths render it verbatim. CASCADE: content must not block event deletion.
CREATE TABLE event_terms (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 12. EVENT_ACTIVITIES (spec 008 — detail-page content blocks)
-- icon is a named key from a fixed client-side set, never a URL (no object storage).
CREATE TABLE event_activities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    icon VARCHAR(100),
    position INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 13. EVENT_GUEST_STARS (spec 008 — lineup names)
CREATE TABLE event_guest_stars (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    position INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 14. EVENT_GUIDELINES (spec 008 — visitor rules on the detail page)
CREATE TABLE event_guidelines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    description VARCHAR(500) NOT NULL,
    icon VARCHAR(100),
    position INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 15. EVENT_SOCIAL_MEDIA (spec 024 — one event's presence on one platform)
-- CASCADE like every other event-owned content table: links must never block an
-- event delete and must never outlive the event.
-- NOT a cached surface. These rows are read on the single-record event detail
-- path, which Principle VII keeps outside the cacheable list — which is exactly
-- why a link edit needs no invalidation anywhere.
CREATE TABLE event_social_media (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    -- SMALLINT, not INTEGER: the FK column and master_social_media.id must be the
    -- same type (the rule 0013 records for orders.status_id).
    -- RESTRICT, not CASCADE: a platform in use is retired via is_active, never
    -- deleted, so a delete that would orphan live links must fail loudly.
    platform_id SMALLINT NOT NULL REFERENCES master_social_media(id) ON DELETE RESTRICT,
    url TEXT NOT NULL, -- validated structurally on write (absolute, http/https, has a host); never fetched
    -- Spec 029 FR-080, migration 000056. The handle, WITHOUT its '@': the sigil is
    -- punctuation a screen adds, and storing it would make "@manjo.expo" and
    -- "manjo.expo" two spellings of one account. Nullable -- a mark in the footer
    -- needs only a URL, and most rows will never carry one.
    username VARCHAR(30),
    -- Which of an event's accounts the leaderboard's mission asks visitors to
    -- follow (spec 029 FR-043). Manjo's own account is NOT here: it is the same
    -- at every event, so it comes from PLATFORM_INSTAGRAM_USERNAME.
    leaderboard BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    created_by VARCHAR(50), -- carried at the request's explicit direction; DIVERGES from the other event-child tables, which have no audit-user columns
    updated_by VARCHAR(50),
    -- This constraint IS the one-link-per-platform rule (FR-014): two links for one
    -- platform would render two identical marks a guest cannot tell apart. It
    -- surfaces as pgconn 23505 and the repository MUST map it to a domain sentinel,
    -- or a raw constraint violation reaches the API instead of a 409.
    CONSTRAINT event_social_media_unique_platform UNIQUE (event_id, platform_id),
    -- Instagram's own shape. Here rather than in a service because a malformed
    -- handle is printed to every visitor at the event, with no second reader.
    CONSTRAINT event_social_media_username_shape
        CHECK (username IS NULL OR username ~ '^[A-Za-z0-9._]{1,30}$'),
    -- The flag exists to NAME an account: marked with no username would put the
    -- mission back to having nothing to print while the console showed the
    -- choice as made.
    CONSTRAINT event_social_media_leaderboard_needs_username
        CHECK (NOT leaderboard OR username IS NOT NULL)
);
-- ONE ACCOUNT PER EVENT MAY CARRY THE FLAG, enforced by the database (FR-080).
-- A partial unique index rather than a check-then-write: two admins saving two
-- accounts in the same second would both read "none chosen" and both write, and
-- the mission would name whichever row a later query returned first.
CREATE UNIQUE INDEX event_social_media_one_leaderboard_account
    ON event_social_media (event_id) WHERE leaderboard;

-- ===========================================================================
-- SPEC 027 -- EVENT-SCOPED RBAC, TENANT & BOOTH POINT CAPTURE
-- Migrations 000019 (auth) -> 000020 (organisations) -> 000021 (points)
--            -> 000022 (event extension)
--
-- Two rules govern most of what follows and are easy to violate by accident:
--   * Constitution Principle XI makes visitor_point_ledger the RECORD and
--     visitor_point_balances a derived convenience. Where they disagree the
--     ledger is right, and the ledger is append-only -- enforced by a trigger,
--     not by convention (section 21).
--   * The transaction amount is stored on tenant_transactions and NOWHERE else.
--     The ledger has no `amount` column, and no log, metric or trace may carry
--     the figure -- both absolute. EXACTLY ONE read path returns it: an event
--     Admin's view of one tenant's own sales, one row per sale (Constitution
--     v8.0.0). No aggregate over amounts is returned anywhere, on that surface
--     or any other (revised 2026-09-04; see section 26).
-- ===========================================================================

-- 16. ROLES (master data, migration 000019, seeded, closed set)
-- `name` is the label itself -- human-readable, no underscores, no separate
-- label column -- and NOTHING branches on it. Authorization matches the route
-- (permissions.method + .path), never a role's name, which is exactly what
-- makes a display string safe to store here.
CREATE TABLE roles (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1..5; the ids ARE a schema contract, like order_statuses'
    name VARCHAR(50) NOT NULL UNIQUE,
    -- Unlike `name`, this IS a machine value: it appears in the credential's
    -- scope claim and in user_roles' composite FK. Uppercase enum on purpose.
    scope_kind VARCHAR(20) NOT NULL CHECK (scope_kind IN ('TENANT', 'BOOTH', 'EVENT', 'GLOBAL')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by VARCHAR(50) NOT NULL, -- 'SYSTEM' for the seeded rows, per the genders/master_social_media shape
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by VARCHAR(50),
    -- Redundant as a key, required anyway: user_roles' composite FK needs a
    -- matching unique constraint to point at. This is what lets an assignment's
    -- scope be checked against its role declaratively.
    CONSTRAINT roles_id_scope_kind_key UNIQUE (id, scope_kind)
);
-- The seeded ids are FIXED:
--   1 Tenant (TENANT)   2 Game Master (BOOTH)   3 Admin (EVENT)
--   4 Gate Keeper (EVENT)   5 Super Admin (GLOBAL)

-- 17. PERMISSIONS (migration 000019, seeded)
-- A PERMISSION IS A ROUTE. The middleware resolves what a request requires from
-- the request itself; no handler names a permission string. The tree exists for
-- the admin's permission picker and grants nothing -- role_permissions always
-- points at a leaf.
--
-- `path` holds the route PATTERN as Echo reports it from c.Path()
-- ('/api/v1/tenant/scan/:ticket_code'), never a request URL. Matching URLs
-- would never hit a row containing a parameter.
--
-- A route with no row here is UNREACHABLE, not open: the middleware fails
-- closed, so a forgotten seed refuses every caller including Super Admin. That
-- is why a test compares the router against this seed in both directions.
CREATE TABLE permissions (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL, -- human-readable: 'Tenant management', 'Record a sale'
    parent_id SMALLINT REFERENCES permissions(id) ON DELETE RESTRICT, -- GROUPING ONLY; NULL on a top-level folder
    method VARCHAR(10), -- NULL on a folder row
    path VARCHAR(255),  -- NULL on a folder row
    description TEXT,
    -- No is_active and no created_by/updated_by: seeded by migration, never
    -- admin-edited, so there is no author to record and nothing to retire.
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT permissions_folder_or_leaf CHECK ((method IS NULL) = (path IS NULL))
);

-- 18. ROLE_PERMISSIONS (migration 000019)
-- Access checks consult this table, never a role name. Moving a route from
-- Admin to Gate Keeper is a seed change, not a code change.
--
-- Every row MUST reference a LEAF. The table is seeded and closed, so that is
-- held by the seed plus the guard test rather than by a constraint; were
-- permissions ever to become admin-editable, the Postgres way is a stored
-- generated is_leaf column with a composite foreign key.
CREATE TABLE role_permissions (
    role_id SMALLINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    permission_id SMALLINT NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT,
    PRIMARY KEY (role_id, permission_id)
);

-- 19. USERS (migration 000019, replaces `admins`)
-- ONE identifier per account, and exactly one: a username for Tenant, Game
-- Master, Admin and Gate Keeper; an email address for Super Admin alone.
-- Usernames are GLOBALLY unique -- a username carries no event, so sign-in has
-- nothing to disambiguate one with. That is also what removed the sign-in
-- context chooser entirely, at the price of one account per scope.
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    -- Spec 027 FR-007, migration 000033. The ONLY sign-in identifier in the
    -- system, held by ALL FIVE roles including Super Admin, and TYPED by the
    -- creating admin rather than generated (FR-194). Globally unique (FR-009)
    -- because a username carries no event, so sign-in has nothing to
    -- disambiguate one with.
    username VARCHAR(100) UNIQUE NOT NULL,
    -- Spec 027 A-19, migration 000033. CONTACT ONLY, and NEVER a credential —
    -- nothing authenticates on it and nothing looks an account up by it.
    --
    -- It was the Super Admin's sign-in identifier until 2026-09-08, which is
    -- the only reason it was UNIQUE; FR-010 withdrew that rule with the
    -- credential. Uniqueness is NOT restored: two cashiers at one shop may
    -- legitimately share a manager's address, and refusing that would be
    -- enforcing an identifier rule on an address book entry.
    --
    -- `contact_email` was merged into this column and dropped by 000033. Two
    -- address columns existed only because one of them was a credential.
    email VARCHAR(255),
    -- Spec 027 FR-181, migration 000030. Optional contact detail, NEVER a
    -- credential -- the same warning contact_email carries, for the same
    -- reason: nothing authenticates on it and nothing looks an account up by it.
    --
    -- Nullable is forced rather than chosen. Every account predating the column
    -- has none, so NOT NULL could not be added without inventing a value for a
    -- real person; an unset phone renders as ABSENT rather than as an empty
    -- cell, because "nobody recorded one" and "the system cannot hold one" are
    -- different facts.
    --
    -- Deliberately UNINDEXED: no read filters on it.
    phone VARCHAR(30),
    display_name VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL, -- bcrypt, so hashes migrated from `admins` work unchanged
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    -- Spec 027 FR-191, migration 000033. Stamped on every successful sign-in.
    --
    -- The user-management roster's LAST ACTIVE column reads THIS, never
    -- `sessions`: session rows are deleted past their expiry by the sweeper
    -- (internal/auth/sweeper.go) and cleared outright by a password reset
    -- (FR-051), a role-and-scope move (FR-193), a delete (FR-192) and a
    -- self-service password change (FR-050), so a session-derived column is
    -- blank in normal use rather than only at the edges.
    --
    -- NULL until the account first signs in, and rendered as ABSENT then --
    -- which is the state every freshly created account is in. No backfill:
    -- nobody's past sign-ins were recorded and an invented timestamp is worse
    -- than an absent one.
    last_login_at TIMESTAMP WITH TIME ZONE,
    -- Spec 027 FR-226, migration 000040. When this account's password was last
    -- WRITTEN. Stamped by EVERY write to `password_hash` -- the self-service
    -- change (FR-050) and the admin reset (FR-051) alike -- in the SAME UPDATE
    -- as the hash, never a second statement that could diverge from it.
    --
    -- NULL means NEVER CHANGED SINCE ISSUE, not unknown. The profile renders it
    -- as "Never changed" (FR-224), which is information rather than an absence:
    -- the account still carries the credential its creator generated and handed
    -- over (FR-043). No backfill -- `created_at` is not a stand-in, and an
    -- invented date would destroy exactly that signal while looking tidier.
    --
    -- `updated_at` is NOT this column. It moves on a display-name edit, a
    -- role-and-scope move (FR-193) and a deactivation (FR-053), none of which
    -- touch the credential.
    --
    -- ------------------------------------------------------------------------
    -- NOTHING MAY AUTHORIZE AGAINST THIS COLUMN.
    --
    -- No query may compare a session's `created_at` to it; no middleware may
    -- refuse a session for predating it. Principle XIII admits exactly ONE
    -- mechanism for ending a credential -- deleting the session row -- and
    -- forbids a second BY NAME: "No second mechanism (an epoch counter, a
    -- denylist, a version column) may be introduced." A timestamp recording
    -- password changes is a version column wearing a display label, and a
    -- session created before this stamp MUST still authenticate.
    --
    -- This is spelled out here because the tempting change is a one-line WHERE
    -- clause that would look like a security improvement, would pass every
    -- existing test, and would quietly give the system two revocation
    -- mechanisms -- which is how a guarantee gets half-implemented.
    -- ------------------------------------------------------------------------
    --
    -- Deliberately UNINDEXED: nothing filters on it; one screen renders it.
    password_changed_at TIMESTAMP WITH TIME ZONE,
    -- Spec 027 FR-192, migration 000034. A SOFT delete, and not by preference:
    -- every column naming a user as an author is `NOT NULL ... ON DELETE
    -- RESTRICT` (tenant_transactions.recorded_by, visitor_point_ledger
    -- .created_by, uploads.created_by, user_roles.user_id), so PostgreSQL
    -- refuses to remove a cashier who recorded one sale. The alternatives --
    -- nulling those authors, or snapshotting a name onto every row they wrote
    -- -- contradict FR-113 and weaken Principle XI.
    --
    -- DISTINCT from `is_active`. Deactivating is reversible and keeps the
    -- account on the roster; deleting removes it from every roster for good and
    -- refuses its sign-in. Every user read filters `deleted_at IS NULL`.
    --
    -- Deliberately UNINDEXED: the only predicate is IS NULL and nothing filters
    -- on its value.
    deleted_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT, -- NULL on rows migrated from `admins`: they predate the concept
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT
    -- `users_exactly_one_identifier CHECK ((username IS NULL) <> (email IS NULL))`
    -- was DROPPED by migration 000033. It enforced the two-kinds-of-identifier
    -- rule that FR-007 withdrew on 2026-09-08; with `username` NOT NULL for
    -- everyone and `email` a plain optional field there is nothing left for it
    -- to assert.
);

-- 20. TENANTS (migration 000020) -- a merchant that sells at an event
CREATE TABLE tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) NOT NULL, -- unique per event; the username prefix convention
    -- Deactivating refuses its users at sign-in and at every request, and keeps
    -- its history. ON DELETE RESTRICT is the other half: an organisation with
    -- history is deactivated, never deleted -- the guard Principle VI already
    -- puts on events and ticket types.
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT tenants_event_id_code_key UNIQUE (event_id, code)
);

-- 21. BOOTHS (migration 000020) -- an activity a game master runs at an event
--
-- >>> READ THIS BEFORE TOUCHING THE AWARD COLUMNS. <<<
-- The event configuration is a GLOBAL this table OVERRIDES, not a default it
-- COPIES. All three controls behave alike:
--
--     award_override    NULL = INHERIT the event's value
--     award_period      NULL = INHERIT the event's value
--     award_limit_mode  'INHERIT' | 'UNLIMITED' | 'FIXED'   (never NULL)
--
-- Resolution happens at AWARD TIME, so an event-level edit reaches every booth
-- that has not overridden the setting; it never re-evaluates an award already
-- granted.
--
-- The mode column is why this is safe, and the history is the argument for it.
-- `award_limit` NULL used to mean UNLIMITED, one line under an `award_override`
-- NULL that meant INHERIT -- two nullables, opposite meanings, and a documented
-- trap. The mitigation then was to COPY the limit at booth creation so its NULL
-- stayed unambiguous. That could not survive making the event value inherited:
-- NULL would have had to mean INHERIT here too, the opposite of what it meant.
-- So the state is NAMED. `award_limit` is now read ONLY when the mode is FIXED,
-- and the constraint below enforces that rather than leaving it to each reader.
CREATE TABLE booths (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    -- Points this booth awards per interaction. NULL = inherit
    -- event_point_settings.default_booth_award.
    award_override NUMERIC(20, 2) CHECK (award_override IS NULL OR award_override >= 0),
    -- How many times ONE TICKET may be awarded at THIS booth, and over what
    -- period. Per ticket, never per email: five tickets sharing a holder
    -- address earn five awards.
    award_limit_mode VARCHAR(10) NOT NULL DEFAULT 'INHERIT'
        CHECK (award_limit_mode IN ('INHERIT', 'UNLIMITED', 'FIXED')),
    -- Read ONLY when the mode is FIXED.
    award_limit INTEGER,
    -- NULL = inherit the event's period. LIFETIME never resets and is the
    -- behaviour that existed before this column; DAY/WEEK/MONTH reset at
    -- midnight ASIA/JAKARTA -- not UTC, which is the server's zone and would put
    -- the boundary at 07:00 local, mid-event.
    award_period VARCHAR(10)
        CHECK (award_period IS NULL OR award_period IN ('LIFETIME', 'DAY', 'WEEK', 'MONTH')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT booths_event_id_code_key UNIQUE (event_id, code),
    -- The number and the mode must agree, in BOTH directions. A FIXED mode with
    -- no number is a limit nobody set; a number under any other mode is a value
    -- that would be silently ignored -- worse than refused, because an admin
    -- would see it saved and believe it applied.
    --
    -- Zero stays refused: a booth that can never award is what is_active
    -- expresses, and the limit is either unlimited or a real allowance.
    CONSTRAINT booths_award_limit_matches_mode CHECK (
        (award_limit_mode = 'FIXED' AND award_limit IS NOT NULL AND award_limit >= 1)
        OR (award_limit_mode <> 'FIXED' AND award_limit IS NULL)
    )
);

-- 22. USER_ROLES (migration 000019; the two organisation FKs added by 000020)
-- One assignment binds a user to a role AND to the thing that role acts on.
-- `scope_kind` is denormalised from `roles` so the binding is checkable without
-- application code: the composite FK forces it to agree with the role, and the
-- CHECK then forces the right scope column to be the populated one. Neither is
-- expressible as a plain table CHECK, which cannot read another table.
CREATE TABLE user_roles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    role_id SMALLINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    scope_kind VARCHAR(20) NOT NULL,
    event_id UUID REFERENCES events(id) ON DELETE RESTRICT, -- NULL for Super Admin only
    tenant_id UUID REFERENCES tenants(id) ON DELETE RESTRICT, -- set iff scope_kind = 'TENANT'
    booth_id UUID REFERENCES booths(id) ON DELETE RESTRICT,   -- set iff scope_kind = 'BOOTH'
    granted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    granted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    -- Revocation is a TIMESTAMP, never a delete: an assignment that granted
    -- points in the past must stay readable to explain the ledger.
    revoked_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT user_roles_role_scope_fkey
        FOREIGN KEY (role_id, scope_kind) REFERENCES roles(id, scope_kind) ON DELETE RESTRICT,
    CONSTRAINT user_roles_scope_columns_match_kind CHECK (
        CASE scope_kind
            WHEN 'TENANT' THEN tenant_id IS NOT NULL AND booth_id IS NULL     AND event_id IS NOT NULL
            WHEN 'BOOTH'  THEN booth_id  IS NOT NULL AND tenant_id IS NULL    AND event_id IS NOT NULL
            WHEN 'EVENT'  THEN event_id  IS NOT NULL AND tenant_id IS NULL    AND booth_id IS NULL
            WHEN 'GLOBAL' THEN event_id  IS NULL     AND tenant_id IS NULL    AND booth_id IS NULL
            ELSE FALSE
        END
    )
);

-- 23. SESSIONS (migrations 000019, 000058) -- the authority for a signed-in staff user
-- PostgreSQL is authoritative. Redis MAY cache a session for speed, but a cache
-- miss falls through to here and SUCCEEDS, and flushing Redis signs nobody out.
-- Every revocation deletes the row and the cached entry together; a cached
-- session outliving its row is the one failure this design must not have.
--
-- There is deliberately NO `token_epoch` on `users`. With sessions, killing a
-- user's credentials is DELETE FROM sessions WHERE user_id = $1 -- the same
-- operation revocation already needs, not a second mechanism beside it.
--
-- SLIDING SESSIONS (migration 000058, spec 030, Better Auth's model). A session
-- lasts SESSION_TTL and USING IT pushes that end forward, at most once per
-- SESSION_UPDATE_AGE. There is no absolute ceiling: a session ends by
-- going unused for a whole lifetime, or by being revoked. With refresh off it
-- lasts SESSION_TTL from SIGN-IN and never moves, which is what it always did.
--
-- TWO CARRIERS, AND THEY DO NOT REVOKE ALIKE (constitution 10.0.0):
--   * the session COOKIE carries `token_hash`'s pre-image and is resolved here
--     on every request, so a revocation lands on the next one;
--   * a stateless JWT is accepted on its signature and expiry alone, with NO row
--     read. A revoked staff member keeps API access until it expires, which
--     JWT_TTL (15m by default) bounds. Nothing about those tokens is
--     recorded here -- a record of them would be the denylist Principle XIII
--     forbids.
CREATE TABLE sessions (
    -- A ROW IDENTIFIER, NEVER A CREDENTIAL. It was presentable in a cookie until
    -- spec 030 removed that carrier: the id is readable from any token naming
    -- the session, so resolving by it ignored the token's own expiry.
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- ending a user ends their sessions
    -- The end of the SIGN-IN, and it MOVES. Refresh on: every use past the
    -- update age sets it to now() + SESSION_TTL, so a shortened setting
    -- reaches sessions that already exist. Refresh off: sign-in + SESSION_TTL,
    -- fixed.
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    -- When the PASSWORD sign-in happened. Nothing derives an expiry from it any
    -- more -- the model has no ceiling -- but it is what says how old a sign-in
    -- is, and refresh never rewrites it.
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    last_used_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    ip_address INET, -- captured at creation, for the admin's session list
    user_agent TEXT,
    -- SHA-256 of the credential the client presents. The credential itself is
    -- NEVER stored (a leaked backup must not be a bag of working sessions), and
    -- a plain hash is right here: the input is 32 bytes of uniform randomness,
    -- so there is no dictionary to resist and no work factor worth paying on the
    -- path every authenticated request takes.
    token_hash BYTEA NOT NULL,
    -- When `expires_at` last moved. The update age is measured from here, which
    -- keeps a busy staff member to one write per interval rather than one per
    -- request.
    last_renewed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- 24. EVENT_POINT_SETTINGS (migration 000021)
-- One row per event, seeded COMPLETE at event creation and backfilled for every
-- pre-existing event by migration 000022 -- which is what makes "no settings
-- row" a state the application never has to handle, and what lets the refusals
-- below be CHECK constraints rather than scattered validation.
--
-- Everything here is an event-wide value or a per-booth DEFAULT. A booth's own
-- award and limit live on `booths` (section 21); that split is what makes
-- "Ring Toss awards 10, Photo Booth awards 25" expressible at all.
--
-- EVERY COLUMN HERE IS A POINTS SETTING, and the name says so on purpose
-- (migration 000039). A rename to `event_settings` was considered and rejected:
-- Constitution Principle XI justifies this whole subsystem on severability --
-- delete the two domains and the tables and the product is what it was -- and
-- the table's NAME is what tells a future maintainer this row goes with them.
-- `username_prefix`, the one column that did not fit, moved to `events`
-- instead. Do not add a generic event setting here; add it there.
CREATE TABLE event_point_settings (
    event_id UUID PRIMARY KEY REFERENCES events(id) ON DELETE RESTRICT,
    -- THE WHOLE TENANT RULE, IN ONE DOCUMENT (migration 000039, FR-211 to
    -- FR-214). This replaced `step_amount` and `points_per_step`, which were
    -- the multiple rule when it was the ONLY rule.
    --
    --   {
    --     "mode": "MULTIPLY",                                  -- or "CONDITIONS"
    --     "multiply":   {"amount": "10000.00", "point": "10.00"},
    --     "conditions": [{"operator": ">", "amount": "20000.00", "point": "20.00"}]
    --   }
    --
    -- MULTIPLY   floor(amount / multiply.amount) * multiply.point -- rounds
    --            DOWN to the completed step, so Rp19.999 against a Rp10.000
    --            step earns one step's points, not one and a bit.
    -- CONDITIONS the HIGHEST `point` among the rules the amount satisfies.
    --            Never the sum, never the first match. No match earns zero, and
    --            the sale is still recorded (FR-087).
    --
    -- BOTH BRANCHES ARE ALWAYS PRESENT. `mode` selects which one prices a sale;
    -- the other is RETAINED, not applied. That is what makes "switching mode
    -- preserves what the other mode held" (FR-211) structural rather than a
    -- discipline someone has to remember -- there is no write that can omit a
    -- branch.
    --
    -- Values are STRINGS, matching this project's wire rule for money and
    -- points. Operators are ASCII -- > < >= <= = -- never the Unicode glyphs
    -- the screen renders, because a confusable character inside a stored
    -- operator is invisible in a diff and in a log.
    --
    -- Rules have NO id and NO position: resolution is by highest reward, so
    -- order carries no meaning, and nothing outside this document points at a
    -- rule. A sale's award is a number priced when it was recorded (FR-072).
    --
    -- The two CHECKs are structural only. The refusal an admin READS names
    -- which rule was wrong (`tenant_rule.conditions[1].operator`, FR-214), and
    -- a constraint cannot express that -- it lives in Go.
    --
    -- The DEFAULT is what seeds a new event, so there is one definition of the
    -- seeded rule rather than a second one composed in Go.
    tenant_rule JSONB NOT NULL
        DEFAULT '{"mode":"MULTIPLY","multiply":{"amount":"10000.00","point":"10.00"},"conditions":[]}'::jsonb,
    CONSTRAINT event_point_settings_tenant_rule_mode
        CHECK (tenant_rule->>'mode' IN ('MULTIPLY', 'CONDITIONS')),
    CONSTRAINT event_point_settings_tenant_rule_conditions_array
        CHECK (jsonb_typeof(tenant_rule->'conditions') = 'array'),
    -- `min_transaction_amount` WAS HERE and is WITHDRAWN (migration 000039,
    -- FR-068). A tenant transaction has no minimum: the rule above expresses
    -- any floor an organiser wants -- MULTIPLY pays nothing below one step, and
    -- a CONDITIONS threshold IS a floor, written where a reader can see it. A
    -- separate scalar was a second way to say the same thing, and the two could
    -- disagree. What replaced its enforcement is a zero-or-negative refusal on
    -- the amount, which is data validity rather than a business rule.
    -- What a booth awards when its own award_override is NULL.
    default_booth_award NUMERIC(20, 2) NOT NULL DEFAULT 10.00 CHECK (default_booth_award >= 0),
    -- The GLOBAL a booth follows until it overrides it. NULL here means new
    -- booths are created unlimited. Nullable, unlike its neighbours, because
    -- "unlimited" is a real setting rather than a missing one.
    default_award_limit INTEGER DEFAULT 1 CHECK (default_award_limit IS NULL OR default_award_limit >= 1),
    -- Over what period that limit is counted, and the global every booth
    -- follows until it overrides. NOT NULL, unlike its neighbour: the event
    -- inherits from nobody, so it has no "inherit" state to express.
    default_award_period VARCHAR(10) NOT NULL DEFAULT 'LIFETIME'
        CHECK (default_award_period IN ('LIFETIME', 'DAY', 'WEEK', 'MONTH')),
    -- Spec 027, migration 000025. The prefix every visitor handle at this event
    -- starts with -- `{prefix}_{8 digits}`, so 'manjo' gives 'manjo_04817263'.
    --
    -- Here rather than on `events` because it is per-event configuration of the
    -- POINTS feature, seeded with its neighbours when the event is created
    -- (FR-074) and edited on the same admin screen.
    --
    -- The CHECK is not decoration: without it an organiser could set a prefix
    -- containing a space or a quote and every visitor at that event would carry
    -- it in their handle.
    -- Social-media submission settings (migration 000039, FR-216).
    --
    -- CONFIGURED HERE, AWARDED BY SPEC 028. This feature owns the two numbers;
    -- the visitor upload flow, the ledger write and the ATOMIC enforcement of
    -- the cap are spec 028's. Storing a cap is not enforcing one.
    --
    -- The award may be zero, like every other award here.
    social_points_per_upload NUMERIC(20, 2) NOT NULL DEFAULT 10.00
        CHECK (social_points_per_upload >= 0),
    -- How many submissions one visitor may make PER DAY, refilling at midnight
    -- Asia/Jakarta -- the boundary rule of `default_award_period` above, reused
    -- for its reason: the server runs UTC, and a UTC boundary lands at 07:00
    -- local and would refill allowances mid-event.
    --
    -- The period is FIXED, so there is no period column beside it: the design
    -- states "per day" and offers no selector.
    --
    -- NOT NULL with NO "unlimited" state, unlike `default_award_limit`.
    -- Principle XII makes this cap the only control on an UNVERIFIED point
    -- source, so "no cap" is deliberately not a configuration this offers. Zero
    -- switches submissions off, which is a setting rather than an error.
    social_upload_limit INTEGER NOT NULL DEFAULT 1
        CHECK (social_upload_limit >= 0),
    -- THE LEADERBOARD WINDOW (migration 000021; FR-126, FR-127; spec 028 FR-275).
    -- The admin's "Set Event Time". Documented here on 2026-09-15 -- the columns
    -- have existed since 000021 and this block never listed them.
    --
    -- HALF-OPEN [from, to): `from` is included, `to` is not, so two adjacent
    -- windows cannot both count the instant they share. A NULL bound is
    -- UNLIMITED on that side, and both NULL -- a new event's state, since
    -- neither has a default -- means all time.
    --
    -- TWO JOBS, SINCE SPEC 028 FR-275. It bounds what the RANKING counts, by
    -- each ledger entry's own `created_at`. And it bounds whether a TENANT SALE
    -- or a BOOTH AWARD may be written at all: both are refused outside it, at
    -- the scan and again as the first statement of the crediting transaction,
    -- evaluated against PostgreSQL's now() -- the same instant that
    -- transaction's ledger entry receives. An ADMIN ADJUSTMENT is exempt: it is
    -- written at its own time and moves the balance, not the ranking.
    --
    -- Changing the window alters no balance, no ledger entry and no award
    -- (FR-131); it only changes what is counted and, from then on, what may be
    -- earned.
    leaderboard_from TIMESTAMP WITH TIME ZONE,
    leaderboard_to TIMESTAMP WITH TIME ZONE,
    CONSTRAINT event_point_settings_leaderboard_order CHECK (
        leaderboard_from IS NULL OR leaderboard_to IS NULL
        OR leaderboard_from < leaderboard_to
    ),
    -- `username_prefix` WAS HERE and MOVED to `events` (migration 000039). See
    -- section 1 for why -- briefly: it is an event's own setting, and this
    -- domain never read it.
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by UUID REFERENCES users(id) ON DELETE RESTRICT
);

-- 25. VISITOR_POINT_BALANCES (migration 000021) -- derived, reconcilable
-- Keyed on (event, EMAIL), not on a ticket: several tickets sharing a holder
-- address form ONE balance and ONE competitor.
--
-- THIS TABLE IS A CONVENIENCE, NOT AN AUTHORITY (Principle XI). It must always
-- equal SUM(delta) over the ledger for its key, and must be reconstructible
-- from the ledger alone. It MAY go negative: an admin adjustment is
-- unrestricted, and clamping at zero would break the sum invariant -- which is
-- to say it would make this table start lying rather than stop it.
--
-- Every column here is derived, and that is restored rather than merely true: a
-- non-derived `is_active` lived here briefly on 2026-09-04 for a visitor-
-- blocking feature that was withdrawn the same day. It is gone, and this
-- invariant holds for the whole table again.
CREATE TABLE visitor_point_balances (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- CANONICAL form: trimmed and lower-cased before it reaches here
    visitor_name VARCHAR(255),   -- as captured at ticket issue, for display only
    balance NUMERIC(20, 2) NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (event_id, email)
);

-- 26. TENANT_TRANSACTIONS (migration 000021)
--
-- CARRIES THE `amount`, AND IS THE ONLY THING THAT DOES (revised 2026-09-04).
--
-- This column did not exist until 2026-09-02, and its absence was the guarantee
-- that an organiser could not see merchant revenue -- true even with direct
-- database access, and unbreakable by any future screen. That guarantee has now
-- been weakened TWICE, and what remains is:
--
--   * the amount is NOT copied to the ledger (section 27), which is a points
--     record and must stay one. ABSOLUTE;
--   * it may NOT reach any log, metric or trace. ABSOLUTE, unchanged since the
--     original rule, and enforced by backend/internal/points/no_amount_test.go;
--   * EXACTLY ONE API response returns it and exactly one screen displays it
--     (Constitution v8.0.0): an event Admin's view of one tenant's own sales,
--     one row per sale, so an amount can be checked against its receipt. Every
--     other response returns none;
--   * NO AGGREGATE over amounts is returned anywhere -- no revenue figure, no
--     total, no average, no roll-up -- on that surface or any other. Seeing what
--     a tenant earned means adding the rows up by hand. This is the whole of
--     what now keeps takings invisible.
--
-- Read that last point as load-bearing. The protection moved from the absence of
-- a COLUMN, to the absence of a READER, to the SHAPE of one reader's response.
-- Widening a DTO breaks it; so does adding a total to that one endpoint.
-- Re-check whenever the transaction or ledger surfaces grow a field.
--
-- It also has no proof key: the reference points the other way, from
-- uploads to here (section 29a), so one transaction carries several proofs
-- and they are read back as a set.
CREATE TABLE tenant_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
    recorded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, -- the cashier
    -- Never logged (absolute). Returned by exactly ONE endpoint: an Admin's view
    -- of this tenant's own sales, per row, never aggregated (Constitution v8.0.0).
    amount NUMERIC(20, 2) NOT NULL CHECK (amount >= 0),
    points_awarded NUMERIC(20, 2) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    -- A VOID (migration 000031, FR-184). Set together or not at all: a void with
    -- no author is not an audit trail, and an author with no time is not a
    -- record. Voiding does NOT delete this row or its ledger entry -- it appends
    -- a compensating ADMIN_ADJUSTMENT entry for minus the points awarded, which
    -- is the only correction Principle XI permits. These two columns exist so a
    -- second void can be REFUSED: "has an adjustment that happens to cancel this
    -- sale" is not decidable, because an admin may legitimately adjust a balance
    -- by the same figure for an unrelated reason.
    voided_at TIMESTAMP WITH TIME ZONE,
    voided_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT tenant_transactions_void_is_attributed
        CHECK ((voided_at IS NULL) = (voided_by IS NULL))
);

-- The Overview list reads one tenant's LIVE sales, newest first; a voided row is
-- excluded, so the index carries only what the query returns.
CREATE INDEX idx_tenant_transactions_live
    ON tenant_transactions (tenant_id, created_at DESC)
    WHERE voided_at IS NULL;

-- 27. VISITOR_POINT_LEDGER (migration 000021) -- append-only, THE RECORD
-- Every change to a balance is a row here, and section 25's balance is their
-- sum. UNLIKE tenant_transactions, it carries no amount column: the ledger is a
-- points record, and copying the figure here would put it on the surface the
-- admin actually reads (FR-104).
CREATE TABLE visitor_point_ledger (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical; the balance this credits
    -- The ticket the interaction came through. NULL for an admin adjustment,
    -- which is made against a person's balance and not through any ticket.
    ticket_id UUID REFERENCES tickets(id) ON DELETE RESTRICT,
    -- A CLOSED set of the four constitution amendment 6.10.0 admitted. The
    -- fourth, VISITOR_SUBMISSION, arrived with spec 029 (migration 000053); a
    -- fifth requires amending Principle XI.
    source VARCHAR(20) NOT NULL CONSTRAINT visitor_point_ledger_source_check
        CHECK (source IN ('TENANT_SALE', 'BOOTH_AWARD', 'ADMIN_ADJUSTMENT', 'VISITOR_SUBMISSION')),
    tenant_id UUID REFERENCES tenants(id) ON DELETE RESTRICT, -- whichever the source implies;
    booth_id UUID REFERENCES booths(id) ON DELETE RESTRICT,   -- both NULL for an adjustment
    delta NUMERIC(20, 2) NOT NULL, -- signed; may be negative or zero
    balance_after NUMERIC(20, 2) NOT NULL,
    -- Every entry names its author. For the three STAFF sources that is the
    -- staff user, and visitor_point_ledger_author below makes it mandatory. A
    -- VISITOR_SUBMISSION has no staff user and inventing one would lie in the
    -- audit trail (Principle XI), so it MUST be NULL there: the visitor it names
    -- is the entry's own (event_id, email) plus story_submission_id. Relaxed
    -- WITH that compensating attribution in migration 000053, not simply dropped.
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    transaction_id UUID REFERENCES tenant_transactions(id) ON DELETE RESTRICT, -- present for a sale
    -- The configuration IN FORCE when a rule produced this figure. Without it,
    -- the points arithmetic becomes unverifiable the moment an admin edits the
    -- rule: nothing would record which rule the old entries were computed under.
    -- NULL for a fixed booth award and for an adjustment, neither of which
    -- applies a rule.
    applied_step_amount NUMERIC(20, 2),
    applied_points_per_step NUMERIC(20, 2),
    reason TEXT, -- optional, adjustments only
    -- The entry this one CANCELS (migration 000032, FR-186). NULL on everything
    -- that reverses nothing, which is almost every row.
    --
    -- This is the booth equivalent of tenant_transactions.voided_at, and it
    -- lives on the CORRECTION rather than on the thing corrected because a
    -- booth award has no row of its own to stamp: it is a ledger entry, which
    -- is append-only, plus a counter in booth_ticket_awards whose key holds no
    -- per-award identity. Written on INSERT and never again -- the append-only
    -- trigger below refuses anything else, and Principle XI forbids a migration
    -- backfilling it.
    --
    -- Note the asymmetry it exists to bridge: an award NAMES its booth, but the
    -- ADMIN_ADJUSTMENT that reverses it may not (see the source-scope CHECK), so
    -- a booth-scoped query returns the award and never its correction. That is
    -- why the Activity list hides a reversed award with a NOT EXISTS on this
    -- column and not by looking for an adjustment at the booth.
    reverses_ledger_entry_id UUID REFERENCES visitor_point_ledger(id) ON DELETE RESTRICT,
    -- Spec 029, migration 000053. The story submission a VISITOR_SUBMISSION
    -- credits for (section 32). Present exactly for that source.
    story_submission_id UUID REFERENCES story_submissions(id) ON DELETE RESTRICT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    -- The source decides which reference column may be populated. A sale names
    -- a tenant, an award names a booth, a visitor submission names its
    -- submission, an adjustment names none of them.
    CONSTRAINT visitor_point_ledger_source_scope CHECK (
        CASE source
            WHEN 'TENANT_SALE'        THEN tenant_id IS NOT NULL AND booth_id IS NULL AND story_submission_id IS NULL
            WHEN 'BOOTH_AWARD'        THEN booth_id  IS NOT NULL AND tenant_id IS NULL AND story_submission_id IS NULL
            WHEN 'ADMIN_ADJUSTMENT'   THEN tenant_id IS NULL     AND booth_id IS NULL  AND story_submission_id IS NULL
            WHEN 'VISITOR_SUBMISSION' THEN tenant_id IS NULL     AND booth_id IS NULL  AND story_submission_id IS NOT NULL
            ELSE FALSE
        END
    ),
    -- Principle XI's attribution rule, structural (migration 000053): a staff
    -- source MUST name its user, a visitor source MUST NOT.
    CONSTRAINT visitor_point_ledger_author
        CHECK ((source = 'VISITOR_SUBMISSION') = (created_by IS NULL)),
    -- Both halves of the applied rule travel together or not at all: one alone
    -- could not reproduce the arithmetic it exists to explain.
    CONSTRAINT visitor_point_ledger_applied_rule_paired
        CHECK ((applied_step_amount IS NULL) = (applied_points_per_step IS NULL))
);

-- THIS INDEX IS THE REFUSAL, not an optimisation (migration 000032, FR-186).
-- Removing a booth award twice must be refused BY THE DATABASE -- Principle XI
-- again: never by a read-then-write in application code. One entry may be
-- reversed at most once, and the second INSERT is what fails.
-- Partial because almost every entry reverses nothing: NULLS DISTINCT would
-- admit them anyway, and saying so states the intent rather than relying on it.
CREATE UNIQUE INDEX visitor_point_ledger_one_reversal_per_entry
    ON visitor_point_ledger (reverses_ledger_entry_id)
 WHERE reverses_ledger_entry_id IS NOT NULL;

-- A submission's credit, found from the submission (spec 029, migration 000053).
CREATE INDEX idx_visitor_point_ledger_story
    ON visitor_point_ledger (story_submission_id)
 WHERE story_submission_id IS NOT NULL;

-- The append-only rule, ENFORCED. Principle XI: "Entries are never updated and
-- never deleted... No administrative action, MIGRATION, or cleanup may edit
-- history in place." That last clause is why this is a trigger and not a code
-- review convention: a convention binds the application, but it does not bind a
-- future migration, a psql session, or an ORM someone reaches for at 2am.
-- `payments` (section 8) is append-only by discipline alone and predates the
-- principle; this is the principle's first table, so it is enforced where the
-- rule actually lives.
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

-- 28. BOOTH_TICKET_AWARDS (migration 000021) -- the limit's claim table
-- The counting unit is (booth, ticket), and this primary key IS that unit.
--
-- Mutated by ONE guarded INSERT ... ON CONFLICT ... DO UPDATE ... WHERE whose
-- returned row count is the verdict: zero rows means the limit is reached. No
-- count is ever read into Go before the write -- Principle XI requires the
-- DATABASE to enforce the limit, never a read-then-write in application code.
-- One statement covers N=1, N>1 and unlimited, because the limit is a parameter
-- and not a schema shape. The shape mirrors event.CheckAndDeductQuota.
--
-- ON DELETE RESTRICT on both FKs is deliberate: `tickets` cascades from
-- `orders`, and a cascade must never be able to erase points history.
CREATE TABLE booth_ticket_awards (
    booth_id UUID NOT NULL REFERENCES booths(id) ON DELETE RESTRICT,
    ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
    -- The period this count belongs to, as a DATE in ASIA/JAKARTA.
    --
    -- PUTTING IT IN THE PRIMARY KEY IS WHAT MAKES THE RESET FREE. A new day is a
    -- new row, so nothing expires a counter, no scheduled job resets anything,
    -- and the guarded claim keeps the shape it had -- only its conflict target
    -- grew by one column. LIFETIME uses the sentinel '0001-01-01', so it is one
    -- row like the rest and the same statement serves every period kind.
    --
    -- Computed by the CALLER in Asia/Jakarta. The server runs TZ=UTC, where the
    -- boundary would land at 07:00 local and refill allowances mid-event.
    period_start DATE NOT NULL,
    awarded_count INTEGER NOT NULL CHECK (awarded_count >= 1),
    first_awarded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (booth_id, ticket_id, period_start)
);
-- Games played is DERIVED from this table, never stored:
--   SELECT SUM(awarded_count) FROM booth_ticket_awards WHERE ticket_id = $1
-- The sum spans EVERY period, which is the right total: a visitor who played on
-- three days played three times. Only the LIMIT is period-scoped, and it is
-- scoped by the primary key rather than by this query.
-- Deliberately not a tickets.game_count column: that would put one counter per
-- ticket where the limit needs one per (booth, ticket), so a visitor who played
-- one activity would be refused at every OTHER booth. It would also require the
-- `points` domain to write into a `ticket`-domain table, which Principle II
-- forbids. Deriving it means the displayed total and the enforced limit read
-- the same rows and cannot drift apart.

-- 29. MASTER_UPLOAD_TYPE (migration 000021) -- what an upload is for
-- Shaped after master_social_media (section 11) deliberately: same kind of
-- small, seeded, rarely-changing vocabulary, so it looks the same and is read
-- the same way. THE SEEDED IDS ARE A SCHEMA CONTRACT -- application code
-- resolves a type by id, never by name.
--
-- It CLASSIFIES an upload; it does not CONFIGURE one. There is deliberately no
-- is_public, no folder and no size column. No object is public (spec 032,
-- constitution 11.0.0): every read is a signed link. What the type still decides,
-- in application code, is the key's top-level folder (tenant/, visitor/, event/)
-- and from it the KIND of link -- a reusable one for a brand asset, a five-minute
-- one per read for evidence. A flag here would be a second source of truth whose
-- disagreement with the first is silent until a payment proof is handed out as a
-- link every visitor can use.
CREATE TABLE master_upload_type (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1..6; the ids are a schema contract
    -- TENANT_PROOF, EVENT_BANNER, EVENT_LOGO (000021); STORY_FOLLOW_EVENT,
    -- STORY_FOLLOW_PLATFORM, STORY_PROOF (000053, and RENAMED by 000057 from
    -- STORY_FOLLOW_JIVE/_MANJO -- the ids did not move, only the code and the
    -- label, because the accounts became configuration in 000056 and those
    -- names were the last brand literals. Spec 029 -- the three proofs of
    -- one story submission, all under the visitor/ folder, laid out by spec
    -- 032 FR-025 as visitor/{eventID}/{YYYY-MM-DD}/{uuid}.{ext}. Older ones
    -- sit under stories/ until the one-time move, FR-026, relocates them)
    code VARCHAR(30) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL, -- display ONLY; nothing resolves a type by it
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- retire a type here, never by deleting the row
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by VARCHAR(50) NOT NULL, -- 'SYSTEM' for the seeded rows
    updated_at TIMESTAMP WITH TIME ZONE,
    updated_by VARCHAR(50)
);

-- 29a. UPLOADS (migration 000021) -- upload intent, then object metadata
-- ONE table for every purpose: payment proofs and event brand assets alike.
--
-- ref_id IS WHAT CLAIMED THE UPLOAD, NEVER WHO OWNS IT, and that distinction is
-- the whole design. An owner is known when the credential is minted and would
-- therefore never be NULL. ref_id is NULL until the owning change is SAVED, AND
-- THAT NULL IS THE WHOLE ORPHAN TEST: a row nothing has claimed is invisible to
-- every application surface and is removed by the sweeper after the retention
-- window. So a proof's ref_id is its TRANSACTION, and a brand asset's is its
-- EVENT, written when the admin saves rather than when the file is chosen.
--
-- THERE IS NO event_id AND NO tenant_id COLUMN. A column that must point at a
-- transaction OR an event cannot carry a foreign key to either, and three id
-- columns was one too many. Both values survive in the SERVER-CHOSEN object
-- key, laid out by spec 032 FR-025 (one date folder, a fresh UUID file name):
--   tenant/{eventID}/{tenantID}/{YYYY-MM-DD}/{uuid}.{ext}   payment proof
--   visitor/{eventID}/{YYYY-MM-DD}/{uuid}.{ext}             story proof
--   event/{eventID}/{YYYY-MM-DD}/{uuid}.{ext}               banner or logo
-- Older files sit under proofs/, stories/ and brand/ with a YYYY/MM/DD date
-- until the one-time move (FR-026) copies each one and rewrites its object_key.
-- Nothing reads an id back out of a key; only its TOP-LEVEL FOLDER carries
-- meaning, and it decides how a link to the file is signed. Authorization
-- RESOLVES the owning event -- for a brand asset ref_id IS the event, for a
-- proof it is reached through the transaction -- and must not parse the key,
-- or a naming change becomes a privilege change.
--
-- The price of the missing FK is stated rather than hidden: the old
-- ON DELETE RESTRICT is gone, so the database no longer refuses to delete a
-- transaction that still has proofs attached.
CREATE TABLE uploads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    object_key TEXT NOT NULL UNIQUE, -- SERVER-chosen; never client-supplied
    type_id SMALLINT NOT NULL REFERENCES master_upload_type(id) ON DELETE RESTRICT,
    ref_id UUID, -- NO foreign key: a transaction id or an event id, per type_id. NULL until saved
    -- WHO MINTED THE CREDENTIAL, exactly one of these two (migration 000053,
    -- uploads_one_uploader): a staff user for proofs and brand assets, or the
    -- canonical email of the visitor who minted a story proof (spec 029). The
    -- same attribution shape as the ledger's, for the same reason.
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    uploaded_by_email VARCHAR(255),
    content_type VARCHAR(50) NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')), -- pinned into the upload policy itself
    -- As reported by the store AFTER upload; NULL until then. Recorded because
    -- the STORE enforces the 5 MB ceiling and this API does not, so keeping the
    -- figure makes an over-limit object that somehow landed visible to an audit
    -- rather than only to whoever reads store metrics.
    file_size_bytes BIGINT CHECK (file_size_bytes IS NULL OR file_size_bytes <= 5242880),
    -- Spec 027 FR-156/FR-157, migration 000023. VERIFICATION, and the queue for it.
    --
    -- content_type above records what the uploader DECLARED: the upload policy
    -- pins it from a value the client supplied when asking for a credential, so
    -- a browser tells the truth and a script need not. These columns are the
    -- only thing that ever checks the declaration against the bytes.
    --
    -- THE QUEUE IS THIS TABLE. There is no jobs table and no broker (Principle
    -- VI): the work item is a row that already exists, the backlog is
    -- `scan_state = 1`, and the worker is the ticker the sweepers already use.
    landed_at TIMESTAMP WITH TIME ZONE, -- when the STORE said the object exists; NULL = never uploaded
    -- 0 AWAITING, 1 PENDING (the queue), 2 VERIFIED, 3 REJECTED (object removed).
    -- A CHECK rather than a master_* lookup: the other lookups exist because a
    -- human picks from them or a surface renders them; these four are internal
    -- machinery for one worker.
    scan_state SMALLINT NOT NULL DEFAULT 0 CHECK (scan_state BETWEEN 0 AND 3),
    scanned_at TIMESTAMP WITH TIME ZONE,
    scan_failure TEXT, -- kept after the object is deleted: then it is the only evidence
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT uploads_one_uploader CHECK ((created_by IS NULL) <> (uploaded_by_email IS NULL))
);

-- 30. MASTER_TICKET_STATUS (migration 000026) -- where a ticket is in its life
-- Shaped after master_upload_type (section 29) and order_statuses: a small
-- seeded vocabulary whose IDS ARE A SCHEMA CONTRACT, retired with is_active
-- rather than deleted.
--
-- The lookup exists because the status stopped being a label and became a
-- GATE. The flow the event runs is: a gate keeper admits the holder, and only
-- then may a tenant sell to them or a booth award them. Before this the till
-- and the booth never consulted the ticket at all, so points could be earned
-- by anyone holding a code they had never presented at the gate.
CREATE TABLE master_ticket_status (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- seeded 1..3; the ids are a schema contract
    name VARCHAR(50) UNIQUE NOT NULL, -- ACTIVE, USED, REVOKED
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- retire a status here, never by deleting the row
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);
-- Seeded (migration 000026):
--   1 ACTIVE  -- issued and not yet admitted. Cannot earn points.
--   2 USED    -- admitted at the gate. The ONLY status that may earn points, and
--               (Constitution v9.0.0) what makes the holder's email a leaderboard
--               participant on zero points. Admission itself moves no points.
--   3 REVOKED -- withdrawn. Cannot be admitted and cannot earn points.

-- ============================================================================
-- SPEC 029 -- VISITOR LEADERBOARD, STORY MISSION & CHOSEN USERNAMES
-- Migration 000053. All three tables are owned by internal/points. The visitor
-- identity they key on is an ASSERTION -- an email holding a ticket -- and not an
-- account (Constitution Principle XII).
-- ============================================================================

-- 31. VISITOR_USERNAMES -- a visitor's CHOSEN public name (FR-032-FR-036)
-- Presence of a row IS "this visitor chose a name"; absence means they show their
-- default handle (attendees.username). A separate table so the prefix re-issue
-- never has to ask which handles are chosen, and so uniqueness can be enforced on
-- chosen names without making random default handles collide into a refused
-- booking. Presentation state, not a points record: updated and deleted freely.
-- A DELETE is the staff reset (FR-041).
CREATE TABLE visitor_usernames (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical: trimmed and lower-cased
    username VARCHAR(24) NOT NULL,
    set_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, email),
    -- FR-035. The last clause keeps a chosen name from ever taking a default
    -- handle's shape under ANY prefix.
    CONSTRAINT visitor_usernames_shape CHECK (
        username ~ '^[A-Za-z0-9 ._-]{3,24}$'
        AND username = btrim(username)
        AND username !~ '_[0-9]{8}$'
    )
);
-- FR-036. THIS INDEX IS THE REFUSAL: case-insensitive uniqueness per event,
-- enforced by the database so two concurrent saves leave exactly one holder.
CREATE UNIQUE INDEX visitor_usernames_unique_per_event
    ON visitor_usernames (event_id, lower(username));

-- 32. STORY_SUBMISSIONS -- one claim of the Instagram Story mission (FR-056)
-- Granted on trust (FR-050): nothing here records a verification because none
-- happens. Its three proofs are uploads rows (types 4-6) whose ref_id is this id;
-- its credit is the ledger entry naming it; a staff deletion stamps
-- deleted_at/deleted_by and appends a compensating ADMIN_ADJUSTMENT. Deleted is
-- terminal -- there is no restore.
CREATE TABLE story_submissions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical
    story_link TEXT, -- as typed; required since 2026-09-22, so NULL only on rows stored while FR-045 made it optional
    story_link_key TEXT, -- normalised: https instagram.com + /stories/ path, host case, www., query, fragment and trailing slash ignored
    points_awarded NUMERIC(20, 2) NOT NULL CHECK (points_awarded >= 0), -- Points per Upload AT submission (FR-049)
    jakarta_day DATE NOT NULL, -- the Asia/Jakarta calendar day it counted against (FR-057)
    submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT story_submissions_link_paired CHECK ((story_link IS NULL) = (story_link_key IS NULL)),
    CONSTRAINT story_submissions_deletion_paired CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
-- FR-062. THE REFUSAL: one story may be claimed once per event. Ignores
-- deleted_at on purpose -- a deleted claim's story stays claimed.
CREATE UNIQUE INDEX story_submissions_one_per_link
    ON story_submissions (event_id, story_link_key)
 WHERE story_link_key IS NOT NULL;
-- Story Management's list: active submissions, newest first.
CREATE INDEX idx_story_submissions_event_active
    ON story_submissions (event_id, submitted_at DESC)
 WHERE deleted_at IS NULL;
CREATE INDEX idx_story_submissions_event_email ON story_submissions (event_id, email);

-- 33. VISITOR_STORY_ALLOWANCE -- the daily story cap counter (FR-057-FR-060)
-- Submissions are unverified, so this is the ONLY bound on the source
-- (Principle XII). Claimed by one guarded INSERT ... ON CONFLICT ... DO UPDATE
-- ... WHERE used < limit whose empty result means the limit is reached -- the
-- booth_ticket_awards shape (section 28), atomic under concurrency. A new day is
-- a new row, so nothing resets anything. Never decremented: a staff deletion
-- does not give an allowance back (FR-060).
CREATE TABLE visitor_story_allowance (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL, -- canonical
    day DATE NOT NULL, -- Asia/Jakarta calendar day, computed by the caller; never the server's UTC day
    used INTEGER NOT NULL CHECK (used >= 1),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, email, day)
);

-- INDEXES FOR PERFORMANCE
-- Spec 027, migration 000025. The leaderboard reads a handle per competitor.
CREATE INDEX idx_attendees_username ON attendees (username);
-- Spec 027, migration 000023. The scan worker's only query, and the reason it
-- stays cheap as the table grows: partial, so the scan is the size of the
-- unverified backlog rather than of every upload ever made.
CREATE INDEX idx_uploads_pending_scan ON uploads (landed_at) WHERE scan_state = 1;
CREATE INDEX idx_events_slug ON events(slug);
CREATE INDEX idx_orders_order_number ON orders(order_number);
CREATE INDEX idx_tickets_ticket_code ON tickets(ticket_code);
-- Spec 027, migration 000026. The gate's own filter, and the admission check
-- that every sale and every award now makes.
CREATE INDEX idx_tickets_status_id ON tickets (status_id);
CREATE INDEX idx_ticket_types_event_id ON ticket_types(event_id);
CREATE INDEX idx_packages_event_id ON packages(event_id);
CREATE INDEX idx_package_tickets_package_id ON package_tickets(package_id);
CREATE INDEX idx_package_tickets_ticket_type_id ON package_tickets(ticket_type_id);
-- Partial: package lines are the minority and the only rows the delete-guard scans.
CREATE INDEX idx_order_items_package_id ON order_items(package_id) WHERE package_id IS NOT NULL;
CREATE INDEX idx_attendees_order_id ON attendees(order_id);
-- attendees.email IS indexed, on lower(email), since migration 000028 — and
-- this comment used to say the opposite, so the reversal is recorded rather
-- than quietly edited away.
--
-- It said: a draft of spec 022 added this index for a per-address duplicate
-- check, FR-023 removed that rule (an address may register as many times as
-- quota allows), and no other read filters on the address — so an index kept
-- "in case" was pure write amplification on attendee insert.
--
-- Spec 027 made a read that does filter on the address, on every render of the
-- leaderboard: one address at one event has one display handle (FR-169), so
-- resolving a competitor's name means finding their attendee rows by address.
-- Without the index that is a sequential scan of `attendees` per ranked row.
--
-- On the EXPRESSION, not the column: the queries compare `lower(email)`, and an
-- index on the raw column could not serve them — it would be the write cost
-- with none of the benefit, which is exactly what the old comment warned about.
CREATE INDEX idx_attendees_email_lower ON attendees (lower(email)) WHERE email IS NOT NULL;

-- The expiry sweeper's only query: PENDING orders whose payment deadline passed.
-- Partial, so it stays roughly the size of the live payment window.
-- Partial on the LITERAL seeded id, not a name lookup: a partial index predicate
-- must be immutable, so PostgreSQL rejects a subquery here. This is why
-- order_statuses.id = 1 is PENDING by contract (migration 0013).
CREATE INDEX idx_orders_payment_expiry ON orders (payment_expires_at) WHERE status_id = 1;
-- Spec 008 content lookups, all by owning event.
CREATE INDEX idx_event_terms_event_id ON event_terms(event_id);
CREATE INDEX idx_event_activities_event_id ON event_activities(event_id);
CREATE INDEX idx_event_guest_stars_event_id ON event_guest_stars(event_id);
CREATE INDEX idx_event_guidelines_event_id ON event_guidelines(event_id);
CREATE INDEX idx_event_social_media_event_id ON event_social_media(event_id);

-- Spec 027 indexes.
-- Sessions: "end this user's sessions" is one statement, and the sweeper scans
-- by expiry.
CREATE INDEX idx_sessions_user_id ON sessions (user_id);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);
-- Spec 030 (migration 000058). The lookup EVERY authenticated request makes, so
-- it is not optional. UNIQUE because two sessions sharing a credential would
-- make "which session is this?" unanswerable, and that answer decides who the
-- caller is.
CREATE UNIQUE INDEX idx_sessions_token_hash ON sessions (token_hash);
-- A request resolves to exactly ONE permission. Partial because every folder
-- row has NULLs in both columns; stating it partially says the intent rather
-- than relying on NULLs not colliding in a plain UNIQUE.
CREATE UNIQUE INDEX permissions_method_path_key ON permissions (method, path) WHERE method IS NOT NULL;
-- An account holds exactly ONE active role in exactly ONE scope. A person who
-- administers three events holds three accounts -- the price of having removed
-- the sign-in context chooser, and this index is where it is actually paid.
-- Partial, so revoked history accumulates freely.
CREATE UNIQUE INDEX user_roles_one_active_per_user ON user_roles (user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_user_roles_event_id ON user_roles (event_id) WHERE revoked_at IS NULL;
-- The staff roster for one organisation, which is how both management screens
-- read. Partial on the active assignment, since a revoked one never appears.
CREATE INDEX idx_user_roles_tenant_id ON user_roles (tenant_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_user_roles_booth_id ON user_roles (booth_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_tenants_event_id ON tenants (event_id);
CREATE INDEX idx_booths_event_id ON booths (event_id);
CREATE INDEX idx_tenant_transactions_tenant_id ON tenant_transactions (tenant_id, created_at);
CREATE INDEX idx_tenant_transactions_ticket_id ON tenant_transactions (ticket_id);
-- Balance reconstruction and the windowed ranking read the same shape.
CREATE INDEX idx_visitor_point_ledger_event_email ON visitor_point_ledger (event_id, email, created_at);
-- The admin's event-wide history.
CREATE INDEX idx_visitor_point_ledger_event_created ON visitor_point_ledger (event_id, created_at);
-- Keeps the derived games-played sum cheap (section 28).
CREATE INDEX idx_booth_ticket_awards_ticket_id ON booth_ticket_awards (ticket_id);
-- An owner's uploads, read as a set: a sale's proofs, an event's brand assets.
CREATE INDEX idx_uploads_type_ref ON uploads (type_id, ref_id);
-- The orphan sweeper's only query. Partial, so its scan stays roughly the size
-- of the unclaimed backlog rather than growing with every upload ever made.
CREATE INDEX idx_uploads_orphans ON uploads (created_at) WHERE ref_id IS NULL;
-- An event has at most ONE live banner and ONE live logo, so replacing either
-- must delete the row it supersedes. This index is what makes a second live row
-- impossible instead of merely unintended.
--
-- PARTIAL AND TYPE-SCOPED, and both halves matter. It covers the brand types
-- only, because one sale legitimately carries SEVERAL proofs -- applying it to
-- TENANT_PROOF would refuse the second photo a cashier attaches. And it covers
-- claimed rows only, because unclaimed rows all share ref_id NULL and PostgreSQL
-- would treat those NULLs as distinct anyway, which reads as working while
-- meaning nothing. The ids are the schema contract: 2 = EVENT_BANNER, 3 = EVENT_LOGO.
CREATE UNIQUE INDEX uploads_one_live_brand_asset
    ON uploads (type_id, ref_id)
    WHERE ref_id IS NOT NULL AND type_id IN (2, 3);
