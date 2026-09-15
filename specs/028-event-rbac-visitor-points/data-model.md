# Data Model: Event-Scoped RBAC, Tenant & Booth Point Capture

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Research**: [research.md](./research.md)

`SCHEMA.md` is the absolute source of truth for the database and MUST be updated in the same
commit as each migration (spec D-02). This document is the design; `SCHEMA.md` becomes the record.

House conventions this model follows, taken from the existing schema rather than invented:
UUID primary keys with `uuid_generate_v4()` for entity tables; the `genders`/`order_statuses`
master shape (`is_active`, `created_at`/`created_by`, `updated_at`/`updated_by`) for lookup
tables; `TIMESTAMP WITH TIME ZONE` throughout; and no explicit `BEGIN`/`COMMIT` in migrations,
since `golang-migrate` wraps each one.

---

## 1. Identity (`internal/auth`) — migration 000019

Replaces the `admins` table. Ordinary RBAC: users, roles, permissions, role→permission grants,
user→role assignments.

### `roles` — master shape, seeded, closed set

| Column | Type | Notes |
|---|---|---|
| `id` | SMALLINT identity PK | seeded 1–5; **this** is the stable key code and seeds reference |
| `name` | VARCHAR(50) NOT NULL UNIQUE | human-readable, and the label itself: `Tenant`, `Game Master`, `Admin`, `Gate Keeper`, `Super Admin` — no underscores, no separate label column |
| `scope_kind` | VARCHAR(20) NOT NULL | `TENANT` \| `BOOTH` \| `EVENT` \| `GLOBAL` — what FR-005 binds this role to |
| `is_active`, `created_at`, `created_by`, `updated_at`, `updated_by` | | master shape |

`name` carries no machine meaning and nothing branches on it. Authorization matches on the route
(`permissions.method` + `permissions.path`), never on a role's name — FR-013 forbade name-based
checks before this table was reshaped, which is exactly what makes a display-string name safe.

`scope_kind` stays an uppercase enum rather than becoming human-readable, because unlike `name` it
IS a machine value: it appears in the credential's `scp` claim and in a CHECK constraint. It is
data, not a code branch — what lets one assignment table serve all five roles.

### `permissions` — a route table with a grouping tree, seeded

| Column | Type | Notes |
|---|---|---|
| `id` | SMALLINT identity PK | |
| `name` | VARCHAR(100) NOT NULL | human-readable label: `Tenant management`, `Record a sale`, `Adjust points` |
| `parent_id` | SMALLINT REFERENCES `permissions`(id) | **Grouping only** — NULL on a top-level folder. Granting a parent grants **nothing** |
| `method` | VARCHAR(10) | HTTP method. NULL on a folder row |
| `path` | VARCHAR(255) | the **route pattern**, e.g. `/api/v1/tenant/scan/:ticket_code`. NULL on a folder row |
| `description` | TEXT | |
| `created_at`, `updated_at` | TIMESTAMPTZ | no `is_active`, no `created_by`/`updated_by` — seeded, not admin-edited |

**CHECK**: a row is a folder or a leaf, never both and never neither — `(method IS NULL) = (path IS NULL)`.
**UNIQUE** (`method`, `path`) where both are non-NULL, so a request resolves to exactly one
required permission.

A permission **is a route**; the tree exists for the admin permission-picker, not for
authorization. Three things follow, each easy to get wrong:

* **Store the route PATTERN, never a URL.** Matching is against Echo's `c.Path()`, which returns
  the registered pattern with parameters intact. Matching raw URLs would never hit a row
  containing `:ticket_code`.
* **Granularity is finer than named permissions were.** One `tenant.manage` becomes three leaves —
  `GET`, `POST`, `PATCH` on `/api/v1/admin/tenants` — so read can be granted without write.
  Roughly 60 seeded leaves rather than 11 names.
* **A route with no permission row is unreachable, not open.** The middleware fails closed
  (research.md decision 4), so a forgotten seed refuses every caller including Super Admin. That
  is the safe direction, and it is why the seeder is guarded by a test (FR-013a).

### `role_permissions`

| Column | Type | Notes |
|---|---|---|
| `role_id` | SMALLINT NOT NULL REFERENCES `roles` | |
| `permission_id` | SMALLINT NOT NULL REFERENCES `permissions` | |
| PRIMARY KEY (`role_id`, `permission_id`) | | |

FR-013: access checks consult this table, never a role name. Moving a route from Admin to Gate
Keeper is a seed change, not a code change — and because the permission carries the route, no
handler names a permission string either.

Every row here MUST reference a **leaf**. A folder is not grantable. The table is seeded and
closed, so that is held by the seed plus a test rather than a constraint; were permissions ever to
become admin-editable, the Postgres way to enforce it is a stored generated `is_leaf` column with
a composite foreign key.

### `users`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `username` | VARCHAR(100) **NOT NULL** UNIQUE | **globally** unique (FR-009). *Revised 2026-09-08: held by ALL FIVE roles including Super Admin, and the ONLY sign-in identifier (FR-007). Was nullable while the Super Admin signed in by email* |
| `email` | VARCHAR(255) | *Revised 2026-09-08.* **Contact only, never a credential** — optional and **NOT unique** (A-19, FR-010 withdrawn). Was the Super Admin's sign-in identifier |
| ~~`contact_email`~~ | — | **REMOVED 2026-09-08**, data merged into `email`. Two address columns existed only because one was a credential; sign-in on usernames alone (FR-007) leaves the second nothing to carry |
| `phone` | VARCHAR(30) | *migration 000030, FR-181.* Optional contact detail, never a credential. Nullable is forced: every account predating it has none. Deliberately unindexed — no read filters on it. **(This row was missing from this table until 2026-09-08; the column has existed since 000030.)** |
| `display_name` | VARCHAR(255) NOT NULL | seeded from the email local part when migrating admins (FR-012) |
| `password_hash` | VARCHAR(255) NOT NULL | **bcrypt**, matching `internal/admin/service.go` so existing hashes migrate unchanged (A-14) |
| `is_active` | BOOLEAN NOT NULL DEFAULT TRUE | reversible deactivation (FR-011, FR-053). **Not** the same state as `deleted_at` |
| `last_login_at` | TIMESTAMPTZ | *migration 000033, FR-191.* Stamped on every successful sign-in. NULL until the account first signs in, and rendered as absent then. **Not** derived from `sessions`, whose rows the sweeper deletes past expiry and which every reset, move and delete clears |
| `password_changed_at` | TIMESTAMPTZ | *migration 000040, FR-226.* Stamped by **every** write to `password_hash` — the self-service change (FR-050) **and** the admin reset (FR-051). NULL means **never changed since issue**, not unknown, and renders as "Never changed" (FR-224). No backfill. **Nothing may authorize against it** — see the prohibition below |
| `deleted_at` | TIMESTAMPTZ | *migration 000034, FR-192.* NULL for a live account. Set by the console's Delete. Every user read filters `deleted_at IS NULL` |
| `created_at`, `created_by`, `updated_at`, `updated_by` | | |

**CHECK**: ~~exactly one identifier — `(username IS NULL) <> (email IS NULL)`~~ — **`users_exactly_one_identifier`
is DROPPED (2026-09-08)**. It enforced the two-kinds rule FR-007 withdrew; with `username` NOT NULL
for everyone and `email` a plain optional field, there is nothing left for it to assert. Dropping it
also makes research decision 8 moot: the edit dialog's identifier field is always Username.

**The `username` unique index stays FULL, deliberately** *(FR-192, 2026-09-08)*. A partial index
`WHERE deleted_at IS NULL` would free a deleted account's username for reuse, and FR-192 forbids
that: the ledger still names the original holder, so handing their sign-in name to a different
person makes the audit trail read as one person. *(`email` had a unique index when this was
written; migration 000033 drops it — the address is contact information now, optional and
non-unique.)* This is the opposite of the partial-index
style migration 000032 argues for, so the column comment must carry the reason — otherwise a later
reader corrects it back.

**Delete and deactivate are different states and both exist.** `is_active = false` is reversible and
the account stays on every roster, greyed; `deleted_at` removes it from all of them permanently and
refuses its sign-in. Deactivation does **not** end sessions (the middleware re-resolves
`UserIsActive` each request, so the next one is refused anyway); deletion **does**, in the same
transaction that sets the column.

### `user_roles`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID NOT NULL REFERENCES `users` ON DELETE RESTRICT | |
| `role_id` | SMALLINT NOT NULL REFERENCES `roles` | |
| `event_id` | UUID REFERENCES `events` ON DELETE RESTRICT | NULL for Super Admin |
| `tenant_id` | UUID REFERENCES `tenants` ON DELETE RESTRICT | set iff role is TENANT |
| `booth_id` | UUID REFERENCES `booths` ON DELETE RESTRICT | set iff role is GAME_MASTER |
| `granted_by` | UUID REFERENCES `users` | |
| `granted_at`, `revoked_at` | TIMESTAMPTZ | revocation is a timestamp, not a delete |

**CHECK**: the populated scope column matches the role's `scope_kind`.
**UNIQUE** on `user_id` where `revoked_at IS NULL` — FR-052 makes an account hold exactly one
active role in exactly one scope, so a second scope means a second account.

**This table already expresses FR-193's move, and needs no new structure** *(2026-09-08)*. Moving a
user between a tenant and a booth is: stamp `revoked_at` on the live row, insert a new one with the
new `role_id` and scope column, both in the transaction that also runs `DeleteUserSessions`. The
partial unique index is what makes it safe — the two writes cannot leave an account holding two
active roles even under a concurrent second move, because the index refuses the second insert rather
than the application checking first. Revocation being a timestamp rather than a delete is also what
keeps the history intact: the row recording that this person was a Game Master at Booth X survives
the move.

### `sessions` — the authority for a signed-in staff user

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | the value a cookie or a JWT payload names |
| `user_id` | UUID NOT NULL REFERENCES `users` ON DELETE CASCADE | ending a user ends their sessions |
| `expires_at` | TIMESTAMPTZ NOT NULL | |
| `created_at`, `last_used_at` | TIMESTAMPTZ NOT NULL | |
| `ip_address` | INET | captured at creation, for the admin's session list |
| `user_agent` | TEXT | |

INDEX on (`user_id`) so "end this user's sessions" is one statement, and on (`expires_at`) for the
sweeper.

**PostgreSQL is authoritative (FR-024).** Redis MAY cache a session for speed, but a cache miss
falls through here and succeeds, and flushing Redis signs nobody out — it costs latency only.
Every revocation deletes the row **and** the cached entry in one operation (FR-026); a cached
session outliving its row is the one failure this design must not have.

`token_epoch` is **gone**. It existed only to kill credentials on a password change while every
row stayed valid; with sessions, that is `DELETE FROM sessions WHERE user_id = $1` — the same
operation that handles revocation, rather than a second mechanism beside it.

A JWT carries this `id` in its payload and nothing else load-bearing. It grants nothing on its
own: the session must be live, so a JWT whose session was revoked is refused even though its
signature verifies and its expiry has not passed (FR-027). The JWT exists for a planned mobile
app that wants a bearer token rather than a cookie (A-36).

Expired rows are swept on the pattern of `backend/internal/payment/sweeper.go`.

---

## 2. Organisations — migration 000020

### `tenants` and `booths`

Both take the same shape (an event-owned entity with staff), differing only in what a booth
additionally configures.

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `event_id` | UUID NOT NULL REFERENCES `events` ON DELETE RESTRICT | FR-004 |
| `name` | VARCHAR(255) NOT NULL | |
| `code` | VARCHAR(50) NOT NULL | unique per event; the username prefix convention (A-20) |
| `is_active` | BOOLEAN NOT NULL DEFAULT TRUE | FR-054: deactivating refuses its users, keeps its history |
| audit columns | | |

`booths` adds:

| Column | Type | Notes |
|---|---|---|
| `award_override` | NUMERIC(20,2) | NULL means **inherit the event value** (FR-070) |
| `award_limit_mode` | VARCHAR(10) NOT NULL DEFAULT `'INHERIT'` | `INHERIT`, `UNLIMITED` or `FIXED` (FR-071) |
| `award_limit` | INTEGER | read **only when mode is FIXED**. CHECK: NULL unless FIXED, and ≥ 1 when set |
| `award_period` | VARCHAR(10) | NULL means **inherit**; otherwise `LIFETIME`, `DAY`, `WEEK` or `MONTH` (FR-071) |

> ⚠️ **The nullables on this row do NOT all mean the same thing, and that is the trap.**
> `award_override` NULL = *inherit*, `award_period` NULL = *inherit*, `award_limit` NULL = *not
> applicable, read the mode instead*. Only the first two are alike.
>
> The mode column exists precisely so that a third meaning never lands on a NULL. An earlier
> design had `award_limit` NULL mean *unlimited*, which then collided the moment the event
> configuration became an inherited GLOBAL rather than a copied default (FR-070) — because NULL
> then had to mean *inherit* as well. Naming the state fixes that permanently: adding a fourth
> mode later costs a CHECK edit, not another overloaded NULL.
>
> Note what this changes about resolution. The limit is now **resolved at read time** like the
> award value, not copied at creation, so an event-level edit reaches every non-overriding booth
> (FR-070, FR-072). `SCHEMA.md` must say all of this explicitly, or the next person to read the
> table will get one of them wrong (research.md decision 3).

**UNIQUE** (`event_id`, `code`). `ON DELETE RESTRICT` mirrors the guard Principle VI puts on
events and ticket types: an organisation with history is deactivated, never deleted.

**Neither `code` is entered by an admin** *(booths joined tenants here on 2026-09-07, FR-188)*. It
is generated server-side — the name slugged, four random digits appended — and a caller-sent value
is **ignored rather than refused**, because a code the console never showed is not a field an admin
can be asked to correct. Collisions are handled by retrying against this UNIQUE constraint, not by
pre-checking for one. No migration is involved: the column was always `NOT NULL` and always
generated for tenants; booths simply stop demanding one from the client (research.md decision 7).

**The three override columns stay independently nullable, and the editor no longer exposes that**
*(2026-09-07, FR-187)*. One switch returns all three to inheriting together. The storage is
deliberately left wider than the interface: a later editor can re-expose per-field inheritance
without a migration, and nothing about resolution at award time changes.

---

## 3. Points (`internal/points`) — migration 000021

### `event_point_settings`

One row per event, seeded complete at event creation (FR-074). The spec calls this concept the
event's *point configuration* (FR-065); `event_point_settings` is its table.

**The name is KEPT (clarification of 2026-09-09), and after this change it is exactly accurate.**
A rename to `event_settings` was considered and rejected: Principle XI justifies the subsystem on
severability — delete the domains and the tables and the product is what it was — and the name is
what tells a future maintainer this table goes with them. `username_prefix`, the one column that
did not fit, **moves to `events`** rather than the table being renamed around it. Every column
below is now a points setting.

**Everything here is an event-wide value or a per-booth default.** A booth's own award and limit
stay on `booths` — that is what makes "Ring Toss awards 10, Photo Booth awards 25" expressible.

| Column | Type | Default | Requirement |
|---|---|---|---|
| `event_id` | UUID PK REFERENCES `events` | | FR-065 |
| `tenant_rule` | JSONB NOT NULL | the seeded document below | **Added 2026-09-09.** FR-211 to FR-214. Holds BOTH pricing modes and the selector naming which is in force. Replaces the planned `tenant_rule_mode` column and the planned `tenant_point_rules` table |
| ~~`step_amount`~~ | | | **DROPPED 2026-09-09**, into `tenant_rule.multiply.amount`. The migration COPIES the value before dropping the column |
| ~~`points_per_step`~~ | | | **DROPPED 2026-09-09**, into `tenant_rule.multiply.point`. Copied first, same as above |
| ~~`min_transaction_amount`~~ | | | **DROPPED 2026-09-09.** FR-068 is withdrawn: a tenant transaction has no minimum. See Decision 13 — the down migration restores the column's shape, never its per-event values |
| `default_booth_award` | NUMERIC(20,2) NOT NULL | `10.00` | FR-069, CHECK ≥ 0 |
| `default_award_limit` | INTEGER | `1` | FR-071 — the GLOBAL a booth inherits; NULL = unlimited. The event inherits from nobody, so it needs no mode column |
| `default_award_period` | VARCHAR(10) NOT NULL | `'LIFETIME'` | FR-071 — `LIFETIME`, `DAY`, `WEEK` or `MONTH`. `LIFETIME` is the pre-existing behaviour, so a seeded event behaves exactly as it did |
| `social_points_per_upload` | NUMERIC(20,2) NOT NULL | `10.00` | **Added 2026-09-09.** FR-216, CHECK ≥ 0. What one self-service submission awards. Configured here, awarded by spec 028 |
| `social_upload_limit` | INTEGER NOT NULL | `1` | **Added 2026-09-09.** FR-216, CHECK ≥ 0. How many submissions one visitor may make **per day**, refilling at midnight Asia/Jakarta. The period is **fixed, so there is no period column** — the design draws no selector, and `PeriodStart(PeriodDay, …)` supplies the boundary. **NOT NULL and no `unlimited` state** — Principle XII makes this the only control on an unverified source, so "no cap" is not a configuration this column offers |
| ~~`username_prefix`~~ | | | **MOVED to `events` 2026-09-09.** It is an event's own setting, not a point rule, and `internal/points` never consumed it — see section 4 |
| audit columns | | | |

FR-073's refusals are these CHECK constraints plus service-level validation that names the
offending field. **The zero-versus-positive asymmetry now covers seven columns and is still not
uniform**: only `step_amount` must be positive (`PointsFor` divides by it). `points_per_step`,
`default_booth_award` and `social_points_per_upload` may be zero — an event that awards nothing
for a thing is a legitimate configuration. `social_upload_limit` may be zero, which means
submissions are switched off rather than misconfigured. `default_award_limit` is the odd one:
NULL is unlimited, and a stated value must be at least 1. A validator that treated the seven
alike would refuse four configurations the spec permits.

### `event_point_settings.tenant_rule` — the whole tenant rule, in one document

**Added 2026-09-09 (FR-211 to FR-214).** The planned `tenant_point_rules` child table is
**withdrawn before it was built**, along with the `tenant_rule_mode`, `step_amount` and
`points_per_step` columns. One JSONB column carries all of it:

```jsonc
{
  "mode": "MULTIPLY",                                     // or "CONDITIONS" — FR-211
  "multiply":   { "amount": "10000.00", "point": "10.00" },          // FR-212
  "conditions": [                                                     // FR-213
    { "operator": ">", "amount": "20000.00", "point": "20.00" },
    { "operator": ">", "amount": "30000.00", "point": "30.00" }
  ]
}
```

That literal — with `conditions` empty — is the column DEFAULT, which is what keeps FR-074's
"seeded complete" true without a seeding statement.

**Values are JSON STRINGS, never bare numbers.** This is the project's wire rule for money and
points applied to storage. Precision is not the reason — `shopspring/decimal` unmarshals from the
literal text either way — **uniformity is**: one representation everywhere means no reader has to
know which form a given document used.

**Operators are stored as ASCII symbols** — `>`, `<`, `>=`, `<=`, `=` — the closed set of FR-213.
The screen renders `≥` and `≤`; those glyphs are never stored, because a confusable character
inside an operator is invisible in a diff and in a log.

**Two CHECK constraints survive the move to JSONB and are worth having:**
`CHECK (tenant_rule->>'mode' IN ('MULTIPLY','CONDITIONS'))` and
`CHECK (jsonb_typeof(tenant_rule->'conditions') = 'array')`. They catch a malformed document at
the boundary. They are NOT the user-facing validation: FR-214 requires a refusal naming *which*
rule was wrong, which a constraint violation cannot express — that lives in Go, as it would have
with the table.

**Both branches persist whichever is selected.** This is what makes FR-211's preservation
structural: the planned column design kept the inactive mode alive only by requiring every `PUT` to
send fields it was not using, a discipline enforced by nobody whose failure surfaced one mode
switch later. There is no payload here that can omit a branch.

**No `position`, and no rule identity.** FR-213 resolves by highest matching reward, so order
carries no meaning and none is stored. Nothing outside this document references a rule: a sale's
award is a number priced when it was recorded (FR-072), never a pointer into a configuration a
later save rewrote.

**No `tenant_id`, and none may be added** — a per-tenant rule is the override FR-215 refuses.

**This document does NOT carry any sale's amount.** It carries thresholds an admin typed.
Principle XI's rule is about the amount of a *sale*, which still lives only on
`tenant_transactions`.

**What `sqlc` does with it, so nobody is surprised.** JSONB generates as `[]byte` — the
`pg_catalog.numeric → decimal.Decimal` override in `sqlc.yaml` maps columns and cannot reach inside
a document. The repository unmarshals into a typed Go struct at its boundary, which is where every
other row-to-domain mapping already happens. `payments.raw_response` is the existing precedent.

### `visitor_point_balances` — derived, reconcilable

| Column | Type | Notes |
|---|---|---|
| `event_id` | UUID NOT NULL REFERENCES `events` | |
| `email` | VARCHAR(255) NOT NULL | **canonical form**: trimmed, lower-cased (A-35) |
| `visitor_name` | VARCHAR(255) | as captured at ticket issue, for display |
| `balance` | NUMERIC(20,2) NOT NULL DEFAULT 0 | |
| PRIMARY KEY (`event_id`, `email`) | | FR-102, FR-109 |

**This table is a convenience, not an authority** (Principle XI). It must always equal
`SUM(delta)` over the ledger for that key, and FR-106 requires it be reconstructible from the
ledger alone. It may go negative — an admin adjustment is unrestricted (A-31), and clamping would
break the sum invariant.

### `visitor_point_ledger` — append-only, the record

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `event_id` | UUID NOT NULL REFERENCES `events` | |
| `email` | VARCHAR(255) NOT NULL | canonical; the balance this credits (FR-102) |
| `ticket_id` | UUID REFERENCES `tickets` | the ticket the interaction came through; NULL for an admin adjustment (A-03) |
| `source` | VARCHAR(20) NOT NULL | CHECK IN (`TENANT_SALE`, `BOOTH_AWARD`, `ADMIN_ADJUSTMENT`) — the closed set of FR-103 |
| `tenant_id` / `booth_id` | UUID | whichever the source implies; both NULL for an adjustment |
| `delta` | NUMERIC(20,2) NOT NULL | signed; may be negative or zero (FR-087) |
| `balance_after` | NUMERIC(20,2) NOT NULL | |
| `created_by` | UUID NOT NULL REFERENCES `users` | every entry names its author (Principle XI) |
| `transaction_id` | UUID REFERENCES `tenant_transactions` | present for a sale |
| `applied_step_amount`, `applied_points_per_step` | NUMERIC(20,2) | the config **in force** when a rule produced the figure (FR-104); NULL for a fixed award or adjustment |
| `reason` | TEXT | optional, adjustments only (A-32) |
| `reverses_ledger_entry_id` | UUID REFERENCES `visitor_point_ledger` | *(migration 000032, FR-186)* the entry this one cancels. NULL on everything that reverses nothing, which is almost every row |
| `created_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | |

**No `UPDATE` and no `DELETE` are ever issued against this table** (FR-105). It carries **no
amount column** — FR-090 forbids persisting the transaction amount anywhere.

INDEX on (`event_id`, `email`, `created_at`) for balance reconstruction and the windowed ranking;
INDEX on (`event_id`, `created_at`) for the admin history.

PARTIAL UNIQUE INDEX on (`reverses_ledger_entry_id`) `WHERE reverses_ledger_entry_id IS NOT NULL`
— **this index is the refusal**, not an optimisation. Removing a booth award twice must be refused
by the database rather than by a count read into Go (FR-186, Principle XI), and one entry may be
reversed at most once. Partial rather than a bare `UNIQUE` to state the intent: PostgreSQL 16's
`NULLS DISTINCT` default would already admit the many NULLs, and three earlier migrations argue in
their own comments that relying on that reads as working while meaning nothing.

**The reversal cannot name the booth.** `visitor_point_ledger_source_scope` forces
`tenant_id IS NULL AND booth_id IS NULL` on every `ADMIN_ADJUSTMENT`, so the only link from a
correction back to the booth it belongs to is the entry it reverses. A booth-scoped query
therefore sees the award and not its reversal — which is why the Activity list excludes reversed
awards through `NOT EXISTS (… r.reverses_ledger_entry_id = l.id)` and never by filtering
`booth_id`.

**The column is written on `INSERT` and never again.** A backfill is forbidden by Principle XI and
refused by the append-only trigger, so no migration may populate it for history that predates it.
That history has no reversals, which is the correct answer rather than a gap.

### `tenant_transactions`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `event_id`, `tenant_id` | UUID NOT NULL | |
| `ticket_id` | UUID NOT NULL REFERENCES `tickets` | |
| `recorded_by` | UUID NOT NULL REFERENCES `users` | the cashier |
| `points_awarded` | NUMERIC(20,2) NOT NULL | |
| `created_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | |

| `amount` | NUMERIC(20,2) NOT NULL CHECK (amount >= 0) | *(FR-090, revised 2026-09-02; SCHEMA.md §26)* the sale's own figure. **Stored here and NOWHERE else** — never copied onto the ledger (FR-104), never written to a log, metric or trace |

**The amount IS stored, and this table is the only place it lives** *(corrected 2026-09-08 — this
section said "Deliberately has no `amount` column" and cited A-28, both of which the 2026-09-02
revision of FR-090 reversed; Principle XI moved to v7.0.0 to admit the column and to v8.0.0 to
admit a single reader)*. Exactly ONE endpoint may return it: the tenant Overview list, one row per
sale (FR-180, FR-122). Every other response, and every aggregate over it, is still forbidden.

It also has **no proof key**: the reference points the other way, from `uploads` to here, so
one transaction can carry several proofs and they are read back as a set.

### `booth_ticket_awards` — the limit's claim table

| Column | Type | Notes |
|---|---|---|
| `booth_id` | UUID NOT NULL REFERENCES `booths` ON DELETE RESTRICT | |
| `ticket_id` | UUID NOT NULL REFERENCES `tickets` ON DELETE RESTRICT | |
| `period_start` | DATE NOT NULL | the first day of the period this count belongs to, **in Asia/Jakarta** |
| `awarded_count` | INTEGER NOT NULL | CHECK ≥ 1 |
| `first_awarded_at`, `updated_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | |
| PRIMARY KEY (`booth_id`, `ticket_id`, `period_start`) | | the counting unit of FR-100 |

**`period_start` in the key is what makes the reset free.** A new day is a new row, so nothing
expires a counter, no scheduled job resets anything, and the guarded statement below keeps exactly
the shape it already had — only its conflict target grows by one column. The alternative, a
`window_started_at` on a single row that the UPDATE clears when the window has elapsed, needs the
statement to both compare and reset inside one guard, and it destroys the history it overwrites.

A `LIFETIME` limit uses a fixed sentinel `period_start` (`0001-01-01`), so it too is one row and
the same statement serves it. There is no branch on period kind in SQL — the caller computes which
period the award falls in and the statement counts within it.

**It is a DATE, not a timestamp, and it is computed in Asia/Jakarta.** The server runs `TZ=UTC`,
so this conversion is explicit at the call site; deriving it from the process clock would put the
day boundary at 07:00 local and reset allowances during an event (FR-071).

Mutated by **one guarded `INSERT … ON CONFLICT … DO UPDATE … WHERE`** whose returned row count is
the verdict — zero rows means the limit is reached. No count is ever read into Go before the
write, which is how FR-101 and SC-010 are satisfied without a read-then-write. One statement
covers `N=1`, `N>1` and unlimited because the limit is a parameter, not a schema shape. Full SQL
in **research.md decision 3**; the shape mirrors the existing `event.CheckAndDeductQuota`.

`ON DELETE RESTRICT` on both FKs is deliberate: `tickets` cascades from `orders`, and a cascade
must never be able to erase points history (Principle XI).

**Games played (FR-097) is derived from this table, not stored.**
`SELECT SUM(awarded_count) FROM booth_ticket_awards WHERE ticket_id = $1` — add an INDEX on
`ticket_id` to keep it cheap. It is deliberately **not** a `tickets.game_count` column: that would
put one counter per ticket where the limit needs one per (booth, ticket), so a visitor who played
one activity would be refused at every other booth. It would also require the `points` domain to
write into a `ticket`-domain table, which Principle II forbids. Deriving it means the displayed
total and the enforced limit read the same rows and cannot drift apart.

### `master_upload_type` — what an upload is for

| Column | Type | Notes |
|---|---|---|
| `id` | SMALLINT GENERATED ALWAYS AS IDENTITY PK | **seeded ids are a schema contract**, as `master_social_media`'s are |
| `code` | VARCHAR(30) NOT NULL UNIQUE | `TENANT_PROOF`, `EVENT_BANNER`, `EVENT_LOGO` |
| `name` | VARCHAR(100) NOT NULL | display only; nothing resolves a type by it |
| `is_active` | BOOLEAN NOT NULL DEFAULT true | retire a type by clearing this, never by deleting the row |
| `created_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | |
| `created_by` | VARCHAR(50) NOT NULL | `'SYSTEM'` for the seeded rows — a reserved literal, not an account |
| `updated_at`, `updated_by` | TIMESTAMPTZ / VARCHAR(50) | nullable, no default — the master shape |

Shaped after `master_social_media` deliberately, down to the fixed ids and the `'SYSTEM'` author.

**It classifies an upload; it does not configure one.** In particular it carries **no access
policy** — no `is_public`, no prefix, no size ceiling. Whether an object is public follows from
its type *in application code* (`pkg/objectstore`), because the object-key prefix is what the
bucket policy actually enforces, and a column here would be a second source of truth whose
disagreement is silent until a payment proof is served publicly (FR-094).

### `uploads` — upload intent and object metadata, for every purpose

Formerly `proof_uploads`. One table now serves payment proofs and event brand assets, because
FR-060 already required them to share the upload *mechanism* and a second table would have meant a
second lifecycle and a second sweeper.

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `object_key` | TEXT NOT NULL UNIQUE | server-chosen; never client-supplied |
| `type_id` | SMALLINT NOT NULL REFERENCES `master_upload_type` ON DELETE RESTRICT | what this upload is for |
| `ref_id` | UUID | **what CLAIMED it** — a transaction id or an event id. **NO foreign key.** **NULL until the owning change is saved,** and that NULL is the whole orphan test. The table's **only** identifier |
| `created_by` | UUID NOT NULL REFERENCES `users` | who minted the credential |
| `content_type` | VARCHAR(50) NOT NULL | `image/jpeg` or `image/png` — the value pinned into the upload policy. The equality allowlist matters *more* for brand assets, which are public: FR-061 requires the prefix cannot serve markup or script |
| `file_size_bytes` | BIGINT | as reported by the store after upload; CHECK ≤ 5 MB mirrors the policy's own ceiling |
| `created_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | |

`ref_id` carries no FK because a column that must point at a transaction **or** an event cannot be
constrained to one of them. The price is stated rather than hidden: the old
`ON DELETE RESTRICT` is gone, so the database no longer refuses to delete a transaction that still
has proofs attached.

**There is no `event_id` and no `tenant_id` column, and that is deliberate.** Three id columns was
one too many, and collapsing them settled what `ref_id` means: *what claimed this*, never *who owns
this*. An owner is known when the credential is minted and would therefore never be NULL — putting
it here would blind the sweep and leave a sale unable to name its own proofs. Both values survive
in the server-chosen object key (`proofs/{eventID}/{tenantID}/…`), which is what the storage prefix
policy reads.

**Authorization resolves; it does not read a column, and it does not parse the key.** FR-093 and
FR-094 scope access to staff of the owning event: for a brand asset `ref_id` *is* the event, and
for a proof the event is reached through the transaction. Parsing the key would make a naming
change a privilege change.

INDEX on (`type_id`, `ref_id`) so an owner's uploads are read as a set, and a partial index on
`ref_id IS NULL` so the sweeper's scan stays cheap as the table grows.

**A partial UNIQUE index on (`type_id`, `ref_id`) for the BRAND types only**, where
`ref_id IS NOT NULL`. That is FR-064's "no unreferenced object behind" made a database constraint:
saving a replacement deletes the superseded row in the same transaction and its object is removed
from the store after commit. It is deliberately not applied to `TENANT_PROOF`, because one sale
legitimately carries several proofs.

**The reference points from upload to owner, not the reverse.** That is what makes one
transaction able to carry several proofs and be read back as an array, and it makes FR-095's
orphan test a single predicate — `ref_id IS NULL` — rather than a second `consumed_at` column
that could disagree with it.

**`ref_id` is written when the owning change is SAVED, never at mint time**, and that holds for
every type. A brand asset's `event_id` is already in hand when its credential is minted, which
makes writing `ref_id` there tempting — and wrong: the row would be permanently non-NULL and
therefore invisible to the sweep, so an admin who picks a file and then walks away would leave an
object behind forever. One rule, one predicate, every type.

**No application surface lists this table unfiltered.** Proofs are reached only through their
transaction; a row with a NULL `ref_id` is invisible to every surface and is removed by the ticker
sweeper after the retention window (research.md decision 1).

`file_size_bytes` is recorded because the store enforces the 5 MB ceiling, not this API — keeping
the figure makes an over-limit upload that somehow landed visible to an audit rather than only to
whoever reads store metrics.

---

## 4. Event extension — migration 000022

| Table | Column | Notes |
|---|---|---|
| `events` | `logo_object_key` TEXT | nullable; the object-store key for the event logo (FR-059) |
| `events` | `banner_object_key` TEXT | nullable; wins over `banner_url` when present (FR-063) |
| `events` | `banner_url` TEXT | **retained** as the fallback for events not yet migrated — no event needs re-uploading |
| `events` | `brand_primary_color` VARCHAR(9) | **nullable** (FR-055) so the unset state FR-057 handles is reachable. Hex, `#RRGGBB` or `#RRGGBBAA` |
| `events` | `username_prefix` VARCHAR(20) NOT NULL DEFAULT `'user'` | **Moved here from `event_point_settings`, migration 000039.** The string every visitor display name at this event begins with — `jive` gives `jive_04817263` (spec 028 FR-037). CHECK `^[A-Za-z0-9_-]{1,20}$`, carried across with the column |

`events` is a Principle VII cached surface, so writing `brand_primary_color` carries the existing
invalidation duty (FR-058, spec A-27) — no new cacheable surface is created.

**`username_prefix` does NOT join that duty, and the reason is worth stating rather than assuming.**
Arriving on a cached table does not put a column in a cached DTO: every query in this codebase names
its columns and none uses `SELECT *`, so the prefix reaches nothing that is cached. Its consumer
reads it by explicit subquery at ticket issue. **The duty attaches the day someone adds it to the
public event DTO** — and that is the change to watch for, not this one.

**Why the prefix sits here and not with the point settings** (clarification of 2026-09-09). It is
an event's own setting rather than a point rule, and `internal/points` never consumed it — the
domain stored, validated and served it without ever reading it. Its actual consumer generates
visitor handles at ticket issue and today subqueries the points table to do so
(`internal/order/queries/order.sql:522`, and `internal/testsupport`); after the move it reads a
column on the row it already relates to. The move therefore **removes an existing reach-across**
rather than only rehousing a column.

---

## 5. Derived state outside PostgreSQL

**Redis** holds per-email totals and the ranking, through a new `cache.Ranking` interface beside
`cache.Lists` (which is generation-based key/value bytes and cannot express a sorted set):

```text
pts:rank:{ev:<uuid>}:<startμs>-<endμs>:m   STRING  materialisation marker — a ZSET cannot be empty
pts:rank:{ev:<uuid>}:<startμs>-<endμs>:z   ZSET    member = email, score = in-window points
pts:rank:{ev:<uuid>}:<startμs>-<endμs>:t   HASH    email → MAX(occurred_at), for FR-129's tie-break
pts:rank:{ev:<uuid>}:epoch                 STRING  INCR fence
```

**The window bounds are in the key**, so FR-131 (the admin changes the window) needs no
invalidation at all — new bounds are a different key. Updates carry the ledger entry's own
`occurred_at`, never `time.Now()`. Details, including why the TTL is never refreshed on write, in
**research.md decision 2**.

**Object store** holds payment-proof images and nothing else. Keying, the presigned-credential
primitive, and the orphan sweep are **research.md decision 1**.

Neither is a source of truth. Flushing Redis costs latency (FR-136, SC-022); losing the object
store costs the audit trail for past sales but blocks no guest path and no award.

---

## Increment 2026-09-10 (FR-221) — NO SCHEMA CHANGE

**`visitor_point_ledger` is untouched, and so is every other table.** FR-221 rebuilt
`/admin/ledger` as a read-only table and changed no storage: every one of the six columns it draws
is already a column on the ledger or a join away from one, and the username it adds comes from
`attendees.username`, which has existed since the handle was introduced.

There is **no migration `000040` in this increment**; `000039_point_management` remains the head,
and `SCHEMA.md` is deliberately not edited — the repository rule is that it moves with the
migration that realises a change, and there is none to move with.

Recorded rather than omitted, because every other increment in this feature moved the schema and a
reader checking whether this one did should find the answer here instead of inferring it from an
absence. The read path changes in `queries/points.sql` (two queries) and nowhere else; see the plan.

**FR-223 (same day) is also a NO SCHEMA CHANGE increment.** It moves point adjustment onto the
leaderboard and makes the reason REQUIRED (FR-111, amended) — but `visitor_point_ledger.reason`
already exists and stays **nullable**. Required-ness is a validation rule, not a column.

Making it `NOT NULL` was considered and **rejected**: entries written before this change legitimately
carry no reason, and a backfill would have to invent text nobody wrote — putting a fabricated
sentence into the record Principle XI exists to protect. The constraint lives where the judgement
is, in the handler.

## Increment 2026-09-11 (FR-224–FR-227) — migration `000040`, one column and one seed

**`users.password_changed_at`** is added, nullable, unindexed, un-backfilled. `000040` becomes the
head; `SCHEMA.md` moves in the same commit.

**It copies `last_login_at` deliberately, including what it refuses to do.** Both are nullable
timestamps about an account's history; both are rendered as ABSENT rather than invented when unset;
neither is indexed, because nothing filters on either. The parallel is the reason no backfill
happens: every account predating the column genuinely has no recorded change, and `created_at` is
not a stand-in. "Never changed" says the account still carries the credential its creator generated
and handed over (FR-043) — a fact worth showing, and one a fabricated date would erase.

**`updated_at` was the no-migration alternative and was rejected.** It moves on a display-name edit,
a role-and-scope move (FR-193) and a deactivation (FR-053), so a row labelled "Last changed" would
report the date someone renamed the account.

### THE PROHIBITION, which belongs in the column comment and not only here

**Nothing may authorize against `password_changed_at`.** No query may compare a session's
`created_at` to it; no middleware may refuse a session for predating it. Constitution **Principle
XIII** forbids exactly this — *"No second mechanism (an epoch counter, a denylist, a **version
column**) may be introduced"* to end a credential — and a timestamp recording password changes is a
version column with a friendly label. Sessions end by **deletion**, in `EndOthersFor`, and by
nothing else. The column exists to render one row on one screen.

This is recorded at column level because the tempting change is a one-line `WHERE` clause that would
look like a security improvement, pass every existing test, and quietly give the system two
revocation mechanisms — which is how a guarantee gets half-implemented.

### No other table moves

`sessions` is untouched: FR-050's "end every other session" is already `EndOthersFor`, and this
increment changes neither the rule nor its mechanism. The new `GET /api/v1/auth/me` reads `users`,
`user_roles`, `roles` and the scope's name through joins that already exist — it adds a permission
row in `permissions` plus five `role_permissions` grants (seeded by `000040`), which is data, not
schema.

## Increment 2026-09-11 (FR-228–FR-233) — migration `000041`, one column and an index swap

**`fees.event_id`** is added, nullable, indexed, with **no backfill and no data statement at all**.
`000041` becomes the head; `SCHEMA.md` moves in the same commit.

```sql
ALTER TABLE fees
    ADD COLUMN event_id UUID NULL REFERENCES events(id) ON DELETE CASCADE;

ALTER TABLE fees DROP CONSTRAINT fees_name_key;          -- the global UNIQUE(name)

CREATE UNIQUE INDEX fees_global_name_key
    ON fees (name)           WHERE event_id IS NULL;
CREATE UNIQUE INDEX fees_event_name_key
    ON fees (event_id, name) WHERE event_id IS NOT NULL;

CREATE INDEX idx_fees_event_id ON fees (event_id);
```

**`NULL` is a value here, not an absence.** It means *this fee applies to every event*, and it is the
state the two seeded rows (`PPN` 11%, `Admin Fee` Rp1200) land in for free the moment the column
exists without a default. That is why this increment writes no `INSERT` and no `UPDATE`: the
superseded per-event-only model needed 2×N rows copied; this one needs zero.

### The index swap is the whole risk, and the composite index is a trap

**A single `UNIQUE (event_id, name)` would not constrain the global rows at all.** PostgreSQL treats
`NULL` as distinct from `NULL`, so `(NULL, 'PPN')` is insertable any number of times — and every
copy is then applied to **every booking on every event**. Two **partial** indexes are required, and
the old `fees_name_key` must be dropped or no event may hold a fee named for a global one.

The prohibition belongs in `SCHEMA.md` beside the indexes, not only here: the tempting
"simplification" is to collapse two partial indexes into one composite, which looks tidier, passes
every existing test, and silently double-charges the whole product the first time a second global
fee is created.

### A collision the schema CANNOT refuse

An event fee named for an active global fee is two legitimately distinct rows — they differ in
`event_id` — so no index can reject it. Both are applied, the order carries two `PPN` lines, and it
charges twice. **The refusal is application-level, at write time, on both fee surfaces**, by querying
the active global rows. It cannot be recovered afterwards: `order_fees` freezes the computed lines.

### What the cascade does and does not reach

`fees.event_id` is `ON DELETE CASCADE`, so deleting an event drops its own fee rows. It does **not**
reach `order_fees`, which is deliberately not a foreign key onto the master row (migration 0010) —
**past orders keep their frozen fee lines through an event delete**. Nor does it make events freely
deletable: `ticket_types.event_id` is `ON DELETE RESTRICT`, so an event with ticket types still
refuses deletion, and FR-229's header dialog must present that refusal as a reason rather than as a
generic failure.

### No other table moves

`orders` is untouched — it still carries **no `event_id`**, and the only path from an order to its
event remains `order_items → ticket_types → events`. That is sufficient because the booking request
already names the event (`BookingRequest.EventID`), so the scoped fee read needs no derivation.
`events` is untouched. The two dozen or so routes this increment mounts add rows to `permissions` and
`role_permissions`, seeded by `000041` — data, not schema, and a route without its row is dead rather
than open.

## Increment 2026-09-14 (FR-260–FR-271) — migration `000051`, two columns and one index

**`tickets` gains the admission record**: who admitted the holder, and when. `000051` becomes the
head; `SCHEMA.md` moves in the same commit.

```sql
ALTER TABLE tickets
    ADD COLUMN validated_at TIMESTAMPTZ NULL,
    ADD COLUMN validated_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT;

-- The list's sort: validated first, most recent first, NULLs last (FR-263).
CREATE INDEX idx_tickets_validated_at ON tickets (validated_at DESC NULLS LAST);

-- The scanner filter's predicate (FR-268). Partial: an unadmitted ticket has no
-- scanner, and the filter never asks for one.
CREATE INDEX idx_tickets_validated_by ON tickets (validated_by) WHERE validated_by IS NOT NULL;
```

**No backfill, and the absence is the decision** (research Decision 23). `updated_at` is not a source
for `validated_at`: revocation moves it too, so copying it across would date a revoked ticket's
admission to the moment it was withdrawn — a confident wrong answer on exactly the rows an auditor
reads. For `validated_by` there is no candidate at all. NULL is truthful and every surface renders a
hyphen for it.

### Both columns are write-once, and nothing in the schema enforces that

They are stamped inside the existing guarded `UPDATE` — the one already conditioned on
`status_id = ACTIVE` — so a second scan changes no row and cannot restamp them. **That guard is the
only thing making them write-once.** A future path that moves a ticket to `USED` by any other
statement would silently re-date an admission, and no constraint would refuse it. The rule belongs in
the column comment in `SCHEMA.md`, not only here.

**`ON DELETE RESTRICT`, not `SET NULL`.** Staff are retired by `deleted_at` (FR-192) and never
hard-deleted, so the restriction costs nothing in practice and prevents the one outcome that would
matter: a scanner's name vanishing from every row they admitted.

### This is the first foreign key from `tickets` into the auth domain

`tickets` has referenced `orders`, `attendees` and `master_ticket_status`. It has never referenced
`users`. Principle II is not breached — the **write** stays wholly inside the ticket domain, which
supplies the id from an injected resolver (research Decision 24) and joins nothing — but the
**read** that renders the scanner's name is the first `order`→`auth` SQL join in the product, and
`cmd/api/architecture_test.go` inspects Go imports only and cannot see it. Recorded here because no
test will say it.

### `master_ticket_status` does NOT move

The design draws a fourth badge, "Not Attended". The seeded vocabulary stays **three** rows —
`ACTIVE`, `USED`, `REVOKED` — whose ids are a schema contract (§30). What changes is wording, in one
frontend module (research Decision 27): `USED` reads "Checked In", `ACTIVE` reads "Not Checked In".
**The stored names, the wire values and the filter's URL values are unchanged.** A migration that
added a status to match the drawing would have made the ids a lie.

### No other table moves

`attendees` is untouched — no `event_id`, no denormalised ticket state. The list reaches the event
through `ticket_types` exactly as it does today, and reaches the attendee through
`tickets.attendee_id`, which is `NOT NULL` and therefore cannot drop a row when the join flips
(research Decision 26).

## Increment 2026-09-14 (FR-151, FR-274, FR-275) — no migration; two existing columns gain a second job

**No table, column, index or constraint changes.** `000051` stays the head. What changes is what two
existing columns are FOR, and one read's shape.

### `event_point_settings.leaderboard_from` / `leaderboard_to` now gate earning, not only ranking

Created by `000021_visitor_points.up.sql:54-59`:

```sql
leaderboard_from TIMESTAMP WITH TIME ZONE,   -- NULL: unbounded below
leaderboard_to   TIMESTAMP WITH TIME ZONE,   -- NULL: unbounded above
CONSTRAINT event_point_settings_leaderboard_order CHECK (
    leaderboard_from IS NULL OR leaderboard_to IS NULL
    OR leaderboard_from < leaderboard_to)
```

Until this increment they bounded the RANKING only (FR-126, FR-127). They now also bound whether a
**tenant sale** or a **booth award** may be written at all (FR-275). **Admin adjustments are exempt.**

| Rule | Value | Held by |
|---|---|---|
| Shape | **half-open `[from, to)`** — `from` admits, `to` refuses | `points.sql:226-227` (ranking), the new `LeaderboardWindowState` (earning) |
| NULL bound | unlimited on that side; both NULL (a new event's state) never refuses | the same predicates |
| Clock | PostgreSQL `now()` — the crediting transaction's instant, which `visitor_point_ledger.created_at DEFAULT now()` also receives | research Decision 31 |
| Order | `from < to` | the CHECK above |

**The ranking and the refusal read the same instant by construction.** The write guard is a statement in
the crediting transaction, and `now()` is constant across a transaction — so an entry the guard admits is
an entry the ranking counts, to the microsecond. That equality is the reason the check is not in Go.

**`SCHEMA.md` has never documented these two columns or their CHECK** (the `event_point_settings` block at
`SCHEMA.md:908` lists the tenant rule and the booth defaults only). The table is the schema's "absolute
source of truth", and a column that now refuses sales cannot stay undocumented there. This increment adds
them — documentation only, since nothing is migrated.

**A ticket type's admission window is a DIFFERENT window with a DIFFERENT boundary.**
`ticket_types.event_start` / `event_end` are inclusive at both ends (spec 015 FR-014) and govern the gate
only. The operator scan still ignores them (A-07, amended). An organiser who edits a ticket type's dates
after sale changes nothing at the till or the booth; the leaderboard window is what ends earning.

### The gate read's shape (not a table)

`GateTicket` — the ticket domain's own DTO, never a sqlc row — gains three fields, all derived from the
existing `GetTicketDetailByCode` row (`ticket.sql:14-44`), which already selects `tt.event_start` and
`tt.event_end`:

| Field | Type | Derivation |
|---|---|---|
| `refusal` | enum, nullable | `ALREADY_USED` if status is USED; else `REVOKED` if REVOKED; else `NOT_YET_VALID` / `EXPIRED` from the admission window; else `null` |
| `admits_from` | timestamptz | `ticket_types.event_start` |
| `admits_until` | timestamptz | `ticket_types.event_end` |

`admissible` is retained and becomes exactly `refusal IS NULL`. No query is added; see
[contracts/http-api.md](./contracts/http-api.md#-gate-keeper).

### State transitions — unchanged

`ACTIVE → USED` stays the only admission transition, guarded by the same single-statement `UPDATE`. A
refused credit writes no row in `tenant_transactions`, `visitor_point_ledger`, `booth_ticket_awards`
or `uploads`, and moves no row in `visitor_point_balances`: the guard runs first in the transaction and a refusal rolls it back.

## Relationships

```text
events ─┬─< tenants ─────< user_roles >── users
        ├─< booths  ─────< user_roles >──/
        ├─< event_point_settings (1:1)
        ├─< visitor_point_balances   (event_id, email)   ← derived
        └─< visitor_point_ledger     (append-only)       ← the record
                  │
                  ├── created_by  → users
                  ├── ticket_id   → tickets      (nullable: adjustments have none)
                  └── transaction_id → tenant_transactions (nullable: awards have none)

tenant_transactions ── ticket_id → tickets
                    └──< uploads   (0..n, by (type_id, ref_id); NULL ref_id = orphan, swept)
                              └─ object_key → object store (no FK; a different system)

events ──< uploads   (0..1 banner + 0..1 logo, same table, by (type_id, ref_id))
           note: no event_id/tenant_id columns — ref_id is the only id, and the
           event/tenant survive in the object key

master_upload_type ──< uploads   (type_id; the ONLY FK on the classifying side)
```

`tickets` and `events` are owned by other domains. `points` never imports them: it reaches
ticket and holder data through an interface injected in `cmd/api/adapters.go`, as `order` reaches
`event` today (Principle II).

## Migration ordering and reversibility

`000019` identity → `000020` organisations → `000021` points → `000022` event extension
(`000022_event_brand_and_point_settings`). Each
carries a `.down.sql`. Dropping `admins` happens in `000019` **after** its rows are copied into
`users` as Super Admins with their bcrypt hashes intact (FR-012) — the down migration restores
the table and the rows, so the step is reversible in both directions.

Later increments of this feature continue the same sequence rather than amending those four.
`000030_staff_phone` added the optional staff phone number (FR-181); `000031_transaction_void`
added `tenant_transactions.voided_at`/`voided_by` and the partial live-sales index (FR-184);
**`000032_booth_award_reversal`** adds `visitor_point_ledger.reverses_ledger_entry_id`, its partial
unique index and the two booth-activity permissions (FR-186, FR-188). Its down file reverses in
exact order — `role_permissions`, `permissions`, `DROP INDEX IF EXISTS`, `DROP COLUMN IF EXISTS` —
because dropping a permission ahead of its grants fails on the foreign key.

**`000039_point_management` (2026-09-09)** is the next free number — `000038` is
`repair_in_place_permission_seeds`. **Its up-file ORDER is load-bearing**, which the earlier draft
of this section wrongly said it was not: step 3 reads columns that step 4 drops.

1. `ALTER TABLE events ADD COLUMN username_prefix VARCHAR(20) NOT NULL DEFAULT 'user'` with the
   `^[A-Za-z0-9_-]{1,20}$` CHECK the old column carried.
2. **`UPDATE events e SET username_prefix = s.username_prefix FROM event_point_settings s WHERE
   s.event_id = e.id`** — carrying each event's existing prefix across before the source is
   dropped.
3. `ADD COLUMN social_points_per_upload`, `ADD COLUMN social_upload_limit` on
   `event_point_settings`, with their CHECKs and defaults; `ADD COLUMN tenant_rule JSONB NOT NULL
   DEFAULT '…'` with the seeded document and its two CHECKs. Adding `NOT NULL` columns **with a
   default** backfills every existing row in one statement, which is what keeps FR-074's "seeded
   complete" true for events that already exist.
4. **`UPDATE event_point_settings SET tenant_rule = jsonb_build_object('mode','MULTIPLY','multiply',
   jsonb_build_object('amount', step_amount::text, 'point', points_per_step::text),
   'conditions','[]'::jsonb)`** — carrying each event's existing rule INTO the document. **Skip
   this and every event silently reverts to the Rp10.000→10 default**, which is a data loss that
   looks like a working migration.
5. `DROP COLUMN step_amount`, `DROP COLUMN points_per_step`, `DROP COLUMN min_transaction_amount`,
   `DROP COLUMN username_prefix` — all on `event_point_settings`.

**Two statements read columns that a later statement drops (2 before 5, and 4 before 5), which is
the whole reason the order is written down.**

**No permission rows.** The social settings and the rule ride on
`GET/PUT /api/v1/admin/point-settings`, whose two permissions were seeded by `000019`
(`000019_rbac_auth.up.sql` lines 332-333), and Event Management re-parents a page over the existing
`admin/brand` permissions. Nothing here adds a route, so nothing here adds a grant — which is the
only reason this migration does not need the `role_permissions`-before-`permissions` down
ordering the three before it did.

**The down file reverses in order, and it is lossy TWICE. Both are stated in comments in the file
rather than left to be found.**

1. Re-add `step_amount`, `points_per_step`, `min_transaction_amount`; `UPDATE` to extract
   `tenant_rule->'multiply'->>'amount'` and `->>'point'` back into the first two.
2. `DROP COLUMN tenant_rule` — **this discards every `CONDITIONS` rule**, because the restored
   schema has nowhere to put them. Acceptable: on rollback the pricing rule is `MULTIPLY` again by
   definition, and sales already priced kept their award as a number (FR-072).
3. `DROP COLUMN social_*`. Re-add `event_point_settings.username_prefix`, copy it back from
   `events`, then drop it there.
4. `min_transaction_amount` comes back `NOT NULL DEFAULT 10000.00` — the column, not the values an
   organiser had set.

**`SCHEMA.md` changes in the same commit** (AGENTS.md, and the constitution's data-flow rules).
Section 24's table definition, its comment about "the multiple rule, and the only rule", and the
`min_transaction_amount` comment are all wrong the moment this migration lands.

---

## Entity-relationship diagram

New tables in bold prose below; `events` and `tickets` are existing tables this feature touches.
`admins` is **dropped** by migration `000019` after its rows migrate into `users` as Super Admins.
Audit columns (`created_at`/`created_by`/`updated_at`/`updated_by`) are omitted from the diagram
for legibility — see the tables above for the full shape.

```mermaid
erDiagram
    events ||--o{ tenants : "owns"
    events ||--o{ booths : "owns"
    events ||--|| event_point_settings : "seeded complete at creation"
    events ||--o{ user_roles : "scopes ADMIN and GATE_KEEPER"
    events ||--o{ visitor_point_balances : "scopes"
    events ||--o{ visitor_point_ledger : "scopes"

    users ||--o{ user_roles : "holds exactly one live"
    roles ||--o{ user_roles : "typed by"
    roles ||--o{ role_permissions : "granted"
    permissions ||--o{ role_permissions : "granted to"
    permissions ||--o{ permissions : "folder contains leaf"

    tenants ||--o{ user_roles : "scopes TENANT"
    booths ||--o{ user_roles : "scopes GAME_MASTER"

    tenants ||--o{ tenant_transactions : "records"
    tickets ||--o{ tenant_transactions : "scanned"
    users ||--o{ tenant_transactions : "recorded_by"
    tenant_transactions ||--|| visitor_point_ledger : "produces one entry"

    booths ||--o{ booth_ticket_awards : "limit counted per booth"
    tickets ||--o{ booth_ticket_awards : "limit counted per ticket"

    users ||--o{ visitor_point_ledger : "created_by"
    tickets ||--o{ visitor_point_ledger : "interaction came through"
    tenants ||--o{ visitor_point_ledger : "originating org"
    booths ||--o{ visitor_point_ledger : "originating org"
    users ||--o{ uploads : "minted by"
    master_upload_type ||--o{ uploads : "classifies"
    tenant_transactions ||--o{ uploads : "ref_id when TENANT_PROOF - many per sale, NULL until saved"
    events ||--o{ uploads : "ref_id when EVENT_BANNER or EVENT_LOGO - at most one live each"

    visitor_point_ledger }o..|| visitor_point_balances : "SUM of delta reconstructs it - no FK, derived"

    events {
        uuid id PK
        varchar brand_primary_color "NEW nullable hex - NULL means design-system default"
        text logo_object_key "NEW - object store key, public-read prefix"
        text banner_object_key "NEW - wins over banner_url when present"
        text banner_url "RETAINED as fallback - no event needs re-uploading"
    }

    tickets {
        uuid id PK
        varchar ticket_code UK
        varchar status "ACTIVE USED REVOKED - only REVOKED is refused by an operator scan"
        timestamptz validated_at "NEW 2026-09-14 - stamped once at ACTIVE->USED, NULL until admitted"
        uuid validated_by FK "NEW 2026-09-14 FR-268 - the user who admitted it, ON DELETE RESTRICT, NULL until admitted and for pre-column admissions (no backfill)"
    }

    roles {
        smallint id PK "the stable key - code and seeds reference this, never the name"
        varchar name UK "human-readable label - Tenant, Game Master, Admin, Gate Keeper, Super Admin"
        varchar scope_kind "TENANT BOOTH EVENT GLOBAL - a machine value, stays uppercase"
        bool is_active
    }

    permissions {
        smallint id PK
        smallint parent_id FK "grouping ONLY - granting a parent grants nothing"
        varchar name "human-readable label"
        varchar method "HTTP method - NULL on a folder row"
        varchar path "route PATTERN not a URL - NULL on a folder row"
        text description
    }

    role_permissions {
        smallint role_id PK "composite PK with permission_id"
        smallint permission_id PK
    }

    users ||--o{ sessions : "holds"
    sessions {
        uuid id PK "named by a cookie or a JWT payload"
        uuid user_id FK "CASCADE - ending a user ends their sessions"
        timestamptz expires_at
        timestamptz last_used_at
        inet ip_address "for the admin session list"
        text user_agent
    }

    users {
        uuid id PK
        varchar username UK "globally unique - ALL five roles - the only sign-in identifier"
        varchar email "optional contact only - not unique - never a credential"
        varchar display_name
        varchar password_hash "bcrypt - existing admin hashes migrate unchanged"
        bool is_active
    }

    user_roles {
        uuid id PK
        uuid user_id FK "UNIQUE where revoked_at IS NULL - one live role per account"
        smallint role_id FK
        uuid event_id FK "NULL for Super Admin"
        uuid tenant_id FK "set iff role is TENANT"
        uuid booth_id FK "set iff role is GAME_MASTER"
        uuid granted_by FK
        timestamptz revoked_at "revocation is a timestamp never a delete"
    }

    tenants {
        uuid id PK
        uuid event_id FK
        varchar name
        varchar code "UNIQUE per event - the username prefix"
        bool is_active "deactivating refuses its users and keeps its history"
    }

    booths {
        uuid id PK
        uuid event_id FK
        varchar name
        varchar code "UNIQUE per event"
        bool is_active
        numeric award_override "NULL means INHERIT the event value"
        varchar award_limit_mode "INHERIT or UNLIMITED or FIXED - named states never an overloaded NULL"
        int award_limit "read only when mode is FIXED"
        varchar award_period "NULL means INHERIT - else LIFETIME DAY WEEK MONTH"
    }

    event_point_settings {
        uuid event_id PK
        numeric step_amount "default 10000 - CHECK gt 0"
        numeric points_per_step "default 10"
        numeric min_transaction_amount "default 10000"
        numeric default_booth_award "default 10"
        int default_award_limit "default 1 - the GLOBAL a booth inherits - NULL means unlimited"
        varchar default_award_period "default LIFETIME - the pre-existing behaviour"
    }

    tenant_transactions {
        uuid id PK
        uuid event_id FK
        uuid tenant_id FK
        uuid ticket_id FK
        uuid recorded_by FK
        numeric points_awarded
        timestamptz created_at
    }

    booth_ticket_awards {
        uuid booth_id PK "composite PK with ticket_id and period_start - the counting unit"
        uuid ticket_id PK
        date period_start PK "Asia-Jakarta day the period opens - a new period is a new row so the reset is free"
        int awarded_count "guarded INSERT ON CONFLICT - zero rows returned means limit reached"
        timestamptz first_awarded_at
    }

    visitor_point_balances {
        uuid event_id PK "composite PK with email"
        varchar email PK "canonical - trimmed and lower-cased"
        varchar visitor_name "as captured at ticket issue"
        numeric balance "DERIVED - may go negative - never an authority"
    }

    visitor_point_ledger {
        uuid id PK
        uuid event_id FK
        varchar email "the balance this credits - grouped by person not ticket"
        uuid ticket_id FK "which ticket it came through - NULL for an adjustment"
        varchar source "TENANT_SALE BOOTH_AWARD ADMIN_ADJUSTMENT - closed set"
        uuid tenant_id FK "NULL unless TENANT_SALE"
        uuid booth_id FK "NULL unless BOOTH_AWARD"
        numeric delta "signed - may be negative or zero"
        numeric balance_after
        uuid created_by FK "every entry names its author"
        uuid transaction_id FK "present for a sale"
        numeric applied_step_amount "the config in force when a rule produced the figure"
        numeric applied_points_per_step
        text reason "optional - adjustments only"
        timestamptz created_at "APPEND ONLY - never updated never deleted - NO amount column"
    }

    master_upload_type {
        smallint id PK "seeded ids are a schema contract"
        varchar code UK "TENANT_PROOF - EVENT_BANNER - EVENT_LOGO"
        varchar name "display only - nothing resolves a type by it"
        boolean is_active "retire a type here - never by deleting the row"
    }

    uploads {
        uuid id PK
        text object_key UK "server-chosen - never client-supplied - carries event and tenant"
        smallint type_id FK "what this upload is for"
        uuid ref_id "NO FK - the ONLY identifier - what CLAIMED it - transaction id or event id - NULL means orphaned"
        uuid created_by FK
        varchar content_type "image/jpeg or image/png"
        bigint file_size_bytes "as reported by the store after upload"
        timestamptz created_at
    }
```

Three things the diagram is deliberately saying:

- **`visitor_point_ledger` → `visitor_point_balances` is a dotted, FK-less line.** The balance is
  derived and reconstructible; the ledger is the record. Principle XI: where they disagree, the
  ledger is right.
- **`booth_ticket_awards` keys on (booth, ticket)**, not on a user and not on an email. That is
  A-34's asymmetry made structural — the limit bounds a ticket while the balance accrues to a
  person.
- **Neither `tenant_transactions` nor `visitor_point_ledger` has an amount column.** FR-090 makes
  that a storage guarantee rather than a display rule, so its absence is load-bearing.
