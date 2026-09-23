# HTTP API Contract: Role-Prefixed Surfaces

**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md) · **Data model**: [data-model.md](../data-model.md)

Five prefixes under `/api/v1`, one per role (FR-035). Every route below the sign-in routes is
behind one shared middleware that resolves role, permissions and scope from the credential before
any business logic runs (FR-023), and refuses a request whose credential names a different event,
tenant or booth than the data it addresses (FR-030).

**Conventions are this project's, not the attached PDF's** (spec A-10): `/api/v1/...`, bearer
credentials, HTTP status semantics. The contract PDF describes an external reference system; only
its *fields* informed this design.

**The browser never calls these routes.** Principle X puts exactly one server-side module in
front of them; the acceptance suite's direct calls are the documented exception.

---

## Permissions

**A permission is a route.** Each row in `permissions` carries an HTTP method and a route pattern,
so the middleware resolves what a request requires from the request itself — no handler names a
permission string (FR-014). Roles hold grants against those rows, never against a role name
(FR-013), so the labels below can move between roles by changing a seed.

Permissions also carry a `parent_id`, but **only to group them in the admin picker**. Granting a
folder grants nothing; `role_permissions` always points at a leaf.

| Grouping (folder) | Leaf routes | Held by |
|---|---|---|
| Tenant point capture | `GET /api/v1/tenant/scan/:ticket_code`, `POST /api/v1/tenant/upload-credential`, `POST /api/v1/tenant/transaction` | Tenant |
| Booth awards | `GET /api/v1/game-master/scan/:ticket_code`, `POST /api/v1/game-master/award` | Game Master |
| Point ledger | `GET /api/v1/admin/ledger`, `POST /api/v1/admin/points/adjust` | Admin, Super Admin |
| Point ledger *(added 2026-09-23, FR-283, FR-284)* | `POST /api/v1/super-admin/events/:id/points/adjust` | **Super Admin only** |
| Leaderboard | `GET/PUT /api/v1/admin/leaderboard` | Admin, Super Admin |
| Leaderboard *(added 2026-09-23, FR-283, FR-284)* | `GET/PUT /api/v1/super-admin/events/:id/leaderboard`, `GET /api/v1/super-admin/events/:id/leaderboard/stream` | **Super Admin only** |
| Tenant management | `GET/POST/PATCH /api/v1/admin/tenants[/:id]` | Admin, Super Admin |
| Booth management | `GET/POST/PATCH /api/v1/admin/booths[/:id]`, `GET /api/v1/admin/booths/:id/awards`, `POST /api/v1/admin/booths/:id/awards/:entry_id/reverse` | Admin, Super Admin |
| Staff management | `POST /api/v1/admin/tenants/:id/users`, `/booths/:id/users`, `/gate-keepers`, `/users/:id/reset-password`, `PATCH /users/:id/deactivate` | Admin, Super Admin |
| Admin creation | `POST /api/v1/super-admin/admins` | **Super Admin only** (FR-042) |
| Event configuration | `GET/PUT /api/v1/admin/point-settings`, `PUT /api/v1/admin/brand` | Admin, Super Admin |
| Your own account | `POST /api/v1/auth/password`, `POST /api/v1/auth/logout`, **`GET /api/v1/auth/me`** *(added 2026-09-11, FR-224)* | **All five roles** |

Note the granularity this buys: `GET` and `POST` on `/api/v1/admin/tenants` are separate rows, so
read can be granted without write — which the old single `tenant.manage` name could not express.

**Adding a route means seeding its permission.** A route with no row is refused for everyone,
including a Super Admin, because the middleware fails closed. FR-015 makes this a build-time
failure rather than a runtime mystery: a test compares the router's registered routes against the
seed in both directions, so an unseeded route and a stale seed each fail.

---

## Authentication — unauthenticated, throttled

Throttled with its own switch and env-settable thresholds, plus mandatory account lockout
(FR-032, A-21). Forwarded client address per FR-033; the API accepts that assertion only from the
application server.

### `POST /api/v1/auth/login`

```jsonc
// EVERY role, Super Admin included (FR-007, FR-016 — revised 2026-09-08)
{ "username": "UWELL-01", "password": "······" }
```

*The Super Admin's `{ "email": … }` form is WITHDRAWN. There is no email sign-in in the system.*
An **email address** presented to any sign-in surface is refused without disclosing whether any
account exists (FR-018). Success returns the credential plus the acting context — never a chooser, because every
account has exactly one (FR-022):

```jsonc
{
  "expires_at": "2026-08-31T18:00:00Z",
  "context": {
    "role": "TENANT",
    "event": { "id": "…", "name": "JIVE Jakarta 2026", "brand_primary_color": "#E11D48" },
    "tenant": { "id": "…", "name": "Uwell", "code": "UWELL" }
  }
}
```

`booth` replaces `tenant` for a Game Master; both are absent for Admin and Gate Keeper; `event` is
absent for Super Admin. `brand_primary_color` is returned here so the workspace can render in it
without a second round trip (FR-056).

The credential itself is set as a script-unreadable, same-site cookie by the application server,
never returned to page script (FR-034, Principle X).

**Claim set and the revocation mechanism** — FR-031 requires the *next* request after revocation
to be refused, which a stateless token cannot do alone — are **research.md decision 4**.

### `POST /api/v1/auth/password` — any authenticated user

`{ "current_password": "…", "new_password": "…" }` → 204. FR-050: every account starts with a
password its creator has seen, so being able to replace it is what stops the creator from holding
it forever. There is deliberately **no** forgot-password route (FR-020): no email is sent
anywhere, so a reset link would have no way to travel.

**The wire shape is UNCHANGED by the 2026-09-11 profile increment**, and that is worth stating
because the screen around it changed completely (FR-225: a collapsible, a generated password, a
confirmation dialog). None of that reaches the API. The current password stays MANDATORY, and it
matters more than it looks: the session doing the changing SURVIVES (FR-050 ends every *other*
session and not this one), so without the field an unlocked screen is a permanent account takeover
rather than a temporary one.

**Two behaviours are now attached to it**, neither visible in the body:

- It stamps `users.password_changed_at` (FR-226), in the **same `UPDATE`** as the hash. The admin
  reset path (`/users/:id/reset-password`) stamps it too — every write to `password_hash` does.
- It still ends other sessions by **deleting** them. `password_changed_at` MUST NOT be consulted by
  any authorization path: Principle XIII admits exactly one revocation mechanism, and a timestamp
  compared against a session's `created_at` would be a second one.

### `GET /api/v1/auth/me` — any authenticated user *(added 2026-09-11, FR-224)*

The profile page's only read. Answers for the caller's own account and takes no parameters — there
is nothing to address, because the session names the subject.

```jsonc
{
  "username": "ADMIN-JIVE",              // the ONLY sign-in identifier, every role (FR-007)
  "display_name": "Super Admin",
  "email": "admin@vapefest.my",          // NULLABLE — contact only, never a credential (A-19)
  "role_id": 5,                          // keyed on, never the name — see below
  "role": "Super Admin",
  "scope_kind": "GLOBAL",                // EVENT | TENANT | BOOTH | GLOBAL
  "event_name": null,                    // NULLABLE — the scope sub-line; null for a Super Admin
  "password_changed_at": "2025-08-16T04:12:00Z"  // NULLABLE — null means NEVER CHANGED since issue
}
```

**`role_id` travels beside `role`, and the id is the one the console keys on.** `RoleBadge` takes
colour and glyph from the ID because renaming a role is a display change that must not alter
behaviour (FR-202, FR-205) — a badge keyed on `roles.name` silently loses its colour the day
somebody edits the row. The name comes too, as the label fallback for a role outside the seeded
five, so the page shows what the server sent rather than nothing.

**The scope is two flat fields, not a nested object.** An earlier draft of this contract drew
`"scope": { "kind": …, "name": … }`; the flat pair matches how `ActingContext` already reports scope
and avoids a wrapper whose only job is to hold one nullable string.

**Both nullable fields stay nullable on the wire.** The API reports absence; the console decides
that an absent email renders as a plain hyphen `-` (FR-205) and an absent timestamp renders "Never changed" (FR-224,
FR-226). Substituting a placeholder here would destroy the second one's meaning — "never changed"
says the account still holds the password its creator generated, which is a fact, not a blank.

**Why this exists at all, when a session already identifies the caller.** Four of the six facts —
username, email, the scope's NAME and `password_changed_at` — are carried by neither
`ActingContext` nor the console's cookies. Putting them there instead was rejected: Principle XIII
permits caching a session's existence and expiry and nothing else, and `password_changed_at` changes
*during* a session, so a cookie-borne copy would render yesterday's date immediately after a change
and keep rendering it until the next sign-in.

**It is one route for both workspaces, and for three more later.** It sits in the authenticated
folder every role already holds, so the Admin's and the Super Admin's profile pages are the same
component reading the same endpoint. Reusing `GET /api/v1/admin/users/:id` was rejected: it is a
management payload behind the Staff-management permission, the Super Admin's equivalent is a
different path, and it could never serve the Tenant, Game Master and Gate Keeper roles whose
profile pages are currently out of scope but not ruled out.

**Its permission row is seeded by migration `000040`** and granted to all five roles. Without the
seed the route is **dead, not open** — the middleware fails closed, so a Super Admin is refused too
— and FR-015's seeder guard test fails the build rather than leaving it to be discovered in a
browser.

---

## `/tenant` — cashier at a merchant

### `GET /api/v1/tenant/scan/:ticket_code` — `points.record_sale`

Resolves the code against the caller's own event — a narrower question than gate validation's
outcomes, deliberately ignoring the ticket's admission window (A-07, amended). *(Rewritten 2026-09-14.
This section said the scan "returns exactly `valid` or `invalid`" and that an `invalid` response
"discloses nothing further"; the code has never answered a refusal with a `200`, and the table below is
what it returns.)*

`200` — the ticket can be served:

```jsonc
{ "status": "valid",
  "ticket": { "id": "…", "code": "JIVE-A1B2C3", "visitor_name": "Ana", "visitor_email": "ana@x.com" } }
```

`visitor_email` is returned for the expand-toggle of FR-077.

**Refusals**, checked in this order — **not recognised first** (FR-078, FR-142: a non-ticket QR must read
as not recognised, whatever the window), **then the window** (true for every visitor), **then admission**:

| Status / code | When | `data` |
|---|---|---|
| `404` / `404001` | unknown code, or another event's ticket — indistinguishable (FR-142) | `null` |
| `409` / `409015` `LEADERBOARD_NOT_OPEN` | now is before `leaderboard_from` (FR-275) | `{ "from": RFC3339, "to": RFC3339 \| null }` |
| `409` / `409016` `LEADERBOARD_CLOSED` | now is at or after `leaderboard_to` (FR-275) | `{ "from": RFC3339 \| null, "to": RFC3339 }` |
| `409` / `409012` `TICKET_NOT_ADMITTED` | the ticket has not passed the gate, or is revoked (FR-170) | `null` |

The window is **half-open `[from, to)`**, evaluated by PostgreSQL `now()` with the ranking's bounds; a
NULL bound is unlimited, so an event with no window set is never refused (research Decision 31).

### `POST /api/v1/tenant/upload-credential` — `points.record_sale`

`{ "content_type": "image/jpeg" }` — checked against a server allowlist of exactly
`{image/jpeg, image/png}`. The **key is server-chosen and never accepted from the client**; a
client-supplied key would let one tenant write into another's prefix.

Returns a **presigned POST policy**, not a presigned PUT — measured: a presigned PUT cannot bound
size at all, so it could not satisfy FR-093's requirement to constrain key, content type *and*
5 MB together (research.md decision 1):

```jsonc
{
  "url": "https://objectstore/…/proofs",
  "object_key": "proofs/{eventID}/{tenantID}/2026/08/31/{uuid}.jpg",
  "fields": {
    "bucket": "…", "key": "…", "Content-Type": "image/jpeg",
    "policy": "…", "x-amz-algorithm": "…", "x-amz-credential": "…",
    "x-amz-date": "…", "x-amz-signature": "…"
  },
  "expires_at": "2026-08-31T12:05:00Z"
}
```

The browser POSTs `multipart/form-data` with **every field first and `file` last** (S3 ignores
fields after the file), and sets **no `Content-Type` header** on the fetch — the browser must write
the multipart boundary; the pinned type travels as a form field. Success is `204`. Refusals come
from the store, not this API: `400 EntityTooLarge` over 5 MB, `403` on a wrong type or key.

Minting performs **zero network I/O** (the client is constructed with an explicit region, so no
bucket-location lookup fires), which is what makes it structurally impossible for a handler to
dial the store inside a transaction — Principles IV and XI.

### `POST /api/v1/tenant/transaction` — `points.record_sale`

```jsonc
{ "ticket_id": "…", "amount": 25000, "upload_ids": ["…"] }
```

The amount is validated against the event minimum **here**, independently of the browser's
disabled button (FR-080), converted to points by `floor(amount ÷ step) × pointsPerStep`, and
**then discarded — it is never stored** (FR-090). Below the minimum → `400`.

```jsonc
{ "transaction_id": "…", "points_awarded": 20, "balance_after": 120,
  "proofs": [{ "id": "…", "content_type": "image/jpeg", "file_size_bytes": 402131 }] }
```

Confirming claims the named uploads by setting their `transaction_id`, in the same transaction as
the transaction and ledger rows. An upload id that is already claimed, or belongs to another
tenant, is refused. Proofs come back as an **array** — the schema carries 0..n per transaction
even though FR-081 currently requires the form to submit exactly one.

The transaction row, the ledger entry and the balance move in one transaction, all-or-nothing
(FR-086, FR-087). No cache or network call sits inside it; the cached total is adjusted after the
commit returns (FR-135, Principle XI).

**The leaderboard window is re-checked at the write** *(added 2026-09-14, FR-275)*, as the FIRST
statement of that transaction, so it is evaluated at the same `now()` the ledger entry's `created_at`
receives. Outside the window → `409015` / `409016` with the scan's `data`; nothing is recorded, no
upload is claimed, no points move. A ticket scanned inside the window and submitted after it closes
is refused here.

---

## `/game-master` — operator at a booth

### `GET /api/v1/game-master/scan/:ticket_code` — `points.award`

As the tenant scan, plus what the award would be and whether this booth may still grant it:

```jsonc
{ "status": "valid",
  "ticket": { "id": "…", "code": "…", "visitor_name": "Ana", "visitor_email": "ana@x.com" },
  "booth": { "name": "Ring Toss", "award": 10 },
  "limit": { "max_per_ticket": 1, "already_awarded": 0, "period": "DAY" },
  "games_played": 3 }
```

`max_per_ticket: null` means unlimited. `period` is `LIFETIME`, `DAY`, `WEEK` or `MONTH` and says
what `already_awarded` counts within — a client showing "1 of 1" without it cannot tell a spent day
from a spent ticket. Both are the values IN FORCE, already resolved against the event where the
booth inherits. At the limit the ticket **still resolves as valid** (FR-100) — the operator needs
to know the ticket is good; only the award is refused.

`already_awarded` is this booth's count; `games_played` is the ticket's total across every booth
(FR-097). Both are derived from the same claim rows, so they cannot disagree — there is no stored
per-ticket counter to drift.

**Refusals** are the tenant scan's table, in the same order: `404001`, then `409015` / `409016` outside
the leaderboard window *(added 2026-09-14, FR-275)*, then `409012`.

### `POST /api/v1/game-master/award` — `points.award`

`{ "ticket_id": "…" }` — no amount, no override, no file (FR-097). The award value comes from the
booth's override or the event default; the limit is enforced **server-side per booth per ticket**,
by the database rather than a read-then-write (FR-100, FR-101, SC-010) — mechanism in
**research.md decision 3**. At the limit → `409` / `409010` naming the limit, with no ledger entry written.

**Outside the leaderboard window** *(added 2026-09-14, FR-275)* → `409015` / `409016` with the scan's
`data`. Checked as the first statement of the award's transaction, before the allowance is claimed,
so a refused award **consumes no allowance**. Admission (`409012`) is still checked before the
transaction opens, so a ticket that is both unadmitted and outside the window is told `409012` here —
the scan will already have refused it with the window.

**`POST /api/v1/admin/points/adjust` is NOT subject to the window** — an adjustment after close is
written at its own time and moves the balance, not the ranking (FR-275, the 2026-09-10 decision).

---

## `/admin` — event-scoped administrator

Every route is confined to the caller's own event (FR-044); naming another event's tenant, booth
or user is refused (FR-030).

| Route | Permission | Purpose |
|---|---|---|
| `GET/POST/PATCH /api/v1/admin/tenants[/:id]` | `tenant.manage` | list, create, rename, deactivate (FR-121) |
| `GET/POST/PATCH /api/v1/admin/booths[/:id]` | `booth.manage` | as above, plus `award_override`, `award_limit_mode` (`INHERIT`/`UNLIMITED`/`FIXED`) with `award_limit`, and `award_period` (FR-123). The three travel together: the console returns all of them to inherited at once, and `award_limit` is refused unless the mode is `FIXED` (FR-187) |
| `GET /api/v1/admin/booths/:id/awards` | `booth.manage` | one row per award this booth granted — visitor handle, email, points, time — newest first, paged and searched by handle or email (FR-188). An award a reversal names is **absent**, and the row that reversed it is not here either: an `ADMIN_ADJUSTMENT` may not carry a `booth_id` |
| `POST /api/v1/admin/booths/:id/awards/:entry_id/reverse` | `booth.manage` | appends a compensating `ADMIN_ADJUSTMENT` of minus the award, naming the entry it cancels (FR-186). `POST`, not `DELETE` — nothing is deleted. A second reverse of the same award is `409`, refused by the unique index rather than by a prior read. The booth's per-ticket claim is **not** released |
| `GET /api/v1/admin/users` | `user.manage` | the roster (FR-191). Adds `role` and `status` filters to the existing `tenant_id`/`booth_id`; returns assignment **names** not ids, plus `last_active` from `users.last_login_at` — stamped at sign-in, NOT derived from `sessions`, whose rows are swept on expiry and cleared by every reset, move and delete (FR-191). Null for an account that has never signed in. **No `event` column** — the Admin's list is single-event by definition. Excludes `deleted_at IS NOT NULL`. **`query` searches the full name and `email` ONLY** — never the username (FR-191). `email` is contact information, not a credential; there is no sign-in address to confuse it with (FR-007, A-19). This one endpoint also backs the tenant Team & Access tab and the booth staff list via `tenant_id`/`booth_id`, so that search set is all three rosters'. Carries `role_counts` beside `items` — active, non-deleted, keyed by role (FR-191's cards) |
| `POST /api/v1/admin/users` | `user.manage` | ONE create for the whole wizard: `{role, tenant_id \| booth_id \| none, username, display_name, email, phone}`. The username is **typed by the caller** and refused if taken anywhere in the system (FR-009, FR-194); the password is **generated** and returned exactly once (FR-045). Role `ADMIN` is refused here — that is the Super Admin's (FR-042, FR-047) |
| `PATCH /api/v1/admin/users/:id` | `user.manage` | edit: identifier, phone, and the role-and-scope move (FR-193, FR-195). The identifier is the **username**, for every role including Super Admin (FR-007, revised 2026-09-08). *Research decision 8's role-conditional identifier field is MOOT — there is only one kind now.* A move revokes the live `user_roles` row, inserts the new one, and deletes every session the account holds, in one transaction. Refused for any Admin but the caller themselves (FR-189) |
| `DELETE /api/v1/admin/users/:id` | `user.manage` | **soft** delete: sets `deleted_at` and deletes the account's sessions in one transaction (FR-192). Not a hard delete — every author column is `ON DELETE RESTRICT`, so the row must survive for `tenant_transactions` and `visitor_point_ledger` to keep naming it. Refused on the caller's own account and on any other Admin (FR-189) |
| `POST /api/v1/admin/tenants/:id/users`<br>`POST /api/v1/admin/booths/:id/users` | `user.manage` | issues a globally unique username and an initial password, **returned exactly once** (FR-045, FR-048). **Superseded by `POST /admin/users`; retired in a later change, not this one** — the acceptance suite arranges every operator through them (research Decision 9) |
| `POST /api/v1/admin/gate-keepers` | `user.manage` | same create-and-hand-over path (FR-049). Superseded and retired on the same schedule |
| `POST /api/v1/admin/users/:id/reset-password` | `user.manage` | new password shown once; the old one dies immediately (FR-051). The edit dialog's "Generate New Password" **proposes** a value; nothing is written until the dialog is saved (FR-196) |
| `PATCH /api/v1/admin/users/:id/deactivate` | `user.manage` | own event only (FR-053). Reversible, and **not** the same action as `DELETE` above |
| `GET/PUT /api/v1/admin/point-settings` | `point_settings.manage` | FR-065 to FR-074, FR-211 to FR-216; refusals name the offending field. **Payload revised 2026-09-09 — see below** |
| `PUT /api/v1/admin/brand` | `event.brand` | sets `brand_primary_color`; invalidates the cached event lists after commit (FR-058) |
| `GET /api/v1/admin/ledger` | `ledger.read` | filter by visitor email, tenant, booth, source (FR-108). **Payload revised 2026-09-10 — see below.** Returns **no transaction amount** — not because none is stored (FR-090 was revised 2026-09-02 and `tenant_transactions.amount` exists), but because the ledger is a points record and FR-104 forbids copying the figure onto it |
| `POST /api/v1/admin/points/adjust` | `points.adjust` | `{ "email": "…", "delta": "-20", "reason": "…" }` *(corrected 2026-09-23: `delta` is a decimal string — a JSON number fails the bind with 400 — the reason has been REQUIRED since 2026-09-10, FR-111; and "unrestricted magnitude and sign" has been wrong since 2026-09-11: a deduction that would take the balance below zero is refused `400`, landing exactly on zero is allowed, FR-110)*. Unrestricted positive magnitude, deductions floored at a zero balance, refused for an email with no ticket on the event (FR-110 to FR-114) |
| `GET/PUT /api/v1/admin/leaderboard` | `leaderboard.manage` | ranking, and the window (FR-126, FR-130, FR-131) |
| `GET /api/v1/admin/event`<br>`PUT /api/v1/admin/event` | `event.manage` | *(added 2026-09-11, FR-230, FR-232)* the caller's own event — name, slug, venue, address, dates, scale, status, banner, logo. **No `:id` segment and no `event_id` in the body**: the event comes from the credential, and a body carrying one is **refused**, not ignored (Principle XIII). `PUT` invalidates the cached event payloads after commit, identically to the Super Admin's route — a second write path is a second place to forget it |
| `GET/POST/PUT/DELETE /api/v1/admin/event/content` | `event.manage` | *(added 2026-09-11, FR-230)* T&C, activities, guest stars, guidelines — the four the console presents as **one tab**. Scoped as above |
| `GET/POST/PUT/DELETE /api/v1/admin/event/social` | `event.manage` | *(added 2026-09-11, FR-230)* the event's social links (spec 024). Scoped as above |
| `GET/POST/PUT/DELETE /api/v1/admin/ticket-types[/:id]`<br>`GET/POST/PUT/DELETE /api/v1/admin/packages[/:id]` | `event.manage` | *(added 2026-09-11, FR-230)* **flat routes**, per PRD.md §1.5 which is LOCKED — no `/admin/event/ticket-types`. The console renders both in **one table with a `Type` column** (`Package`/`Single`); the records stay distinct, and `order_items_line_kind_chk` still refuses a line carrying both ids |
| `PUT /api/v1/admin/event/prefix` | `event.manage` | *(added 2026-09-11, FR-230)* sets `events.username_prefix` (spec 028 FR-037), closing FR-219's recorded gap. **Existing `attendees.username` values are NOT restamped** — a handle already shown to a visitor must not change under them, so one event may hold handles of two shapes. Nothing may "repair" this with a backfill |
| `GET /api/v1/admin/fees`<br>`POST /api/v1/admin/fees`<br>`PATCH/DELETE /api/v1/admin/fees/:id` | `fee.manage` | *(added 2026-09-11, FR-228)* the caller's event. `GET` returns the **union** — the event's own rows and every active **global** row — each carrying `scope` and `editable`. Writes touch **event rows only**: naming a global fee's id is refused, and so is a body carrying `event_id`. Creating a fee named for an **active global fee is refused** — both would apply and the order would carry two `PPN` lines |
| `GET /api/v1/admin/orders` | `order.read` | *(added 2026-09-11, FR-231)* that event's orders, `DataTable`-paged. **No `event` column and no `event_id` filter** — the Admin's list is single-event by definition. Reuses the Super Admin list's existing optional `event_id` filter with the id forced from the credential; `orders` carries no `event_id` column, so the join runs `order_items → ticket_types → events` exactly as it already does. Each row's fee lines come from the order's frozen `order_fees`, never from the event's current rows |
| `GET /api/v1/admin/attendees` | `order.read` | *(added 2026-09-11, FR-231)* that event's attendees, scoped and shaped as above |
| `GET /api/v1/admin/event/summary` | `event.manage` | *(added 2026-09-11, FR-233)* the detail page's cards: status, and revenue as **two figures** — gross (`SUM(total_amount)`) and net (`SUM(subtotal)`). Both count settled purchases only and **both exclude free registrations**, which are derived from an `order_items` line whose ticket type has `is_visible = FALSE` — never from the `PAID` status alone |

**Not registered for the Admin, and the absence is the control** *(added 2026-09-11)*: there is **no
`POST /api/v1/admin/events`** and **no `DELETE /api/v1/admin/event`**. Creating an event and deleting
one are the Super Admin's (FR-042, FR-229). The refusal is the absence of a route rather than a check
inside one, so `cmd/api/permissions_test.go` can see it: that guard compares mounted routes against
seeded permissions in **both** directions, and its value depends on the route table being the honest
description of who may do what.


### `GET /api/v1/admin/ledger` — payload revised 2026-09-10 (FR-221)

The screen behind this endpoint became a read-only table, and the row moved with it. **The route,
the permission (`ledger.read`) and every filter are unchanged**; only the row's fields and the
declared search set move.

**The row GAINS `username`** — `attendees.username`, the visitor's display handle, resolved by
email through the same lateral subquery the leaderboard, the booth Activity list and the tenant
sales list already use. It is `""` for an address with no attendee row, never `null`: an empty
string is a handle that has not been chosen, and a client that has to branch on `null` to render an
avatar's initials will get it wrong once.

**The row LOSES `has_proof`.** It existed to say whether a per-row proof control should be offered,
and that control moved to the tenant Overview (FR-094, FR-221). A boolean that answers a question
no caller asks any more is how the next reader concludes the affordance is still there.
`balance_after` is deliberately **kept** though this screen no longer renders it: it is a ledger
fact (FR-104, FR-106), not a switch describing a control.

**`GET /api/v1/admin/ledger/:id/proofs` is UNCHANGED** and still serves the tenant Overview. So is
**`POST /api/v1/admin/points/adjust`**, which keeps its permission and its refusals (FR-110 to
FR-114). *(Corrected 2026-09-10: this said it "simply has no console caller after this change".
FR-223 gives it one — the leaderboard's adjust dialog — and adds one refusal; see below. Visitor
History remains read-only.)* Neither endpoint is deprecated, and the point the original sentence was
making holds: a staff route without a permission row is dead rather than open, and the grant is
never retroactive, which is why neither needed re-seeding when a screen came back.


### `POST /api/v1/admin/points/adjust` — one refusal added 2026-09-10 (FR-223, FR-111)

**The shape is unchanged**: `{ "email": "…", "delta": "-500", "reason": "…" }`, permission
`points.adjust`, `201` with the created entry. No new field, no new mode, no new route.

**`reason` is now REQUIRED.** A missing, blank or whitespace-only reason is refused `400` naming the
`reason` field. FR-111's "MAY carry a free-text reason" was amended the same day: an adjustment is
the one movement in the ledger built from nothing but an admin's judgement, and the reason is the
only thing that explains it afterwards.

**`delta` remains a SIGNED amount and the endpoint remains the only arithmetic-free path.** The
leaderboard dialog composes the sign from its `+`/`−` selector and sends the result; it does NOT
send a target total, and the server does no subtraction. What is stored is what was typed, signed.
Zero is still refused. Magnitude, sign and cap are still unchecked — FR-110 is explicit that there
is none.

**The entry carries today's time, always.** A closed leaderboard window does not change that and
MUST NOT cause a backdated entry: the balance moves, the ranking does not, and the window is
measuring a period that is over (FR-126, FR-129).

**A DEDUCTION MAY NOT TAKE THE BALANCE BELOW ZERO** *(added 2026-09-11, FR-110 amended, FR-223)*.
A negative `delta` whose magnitude exceeds the visitor's current balance is refused `400` naming the
amount field. Deducting **exactly** the balance is accepted and lands on zero — the rule is *must not
EXCEED*. Magnitude in the POSITIVE direction remains unrestricted; FR-110's "no cap" survives for
credits and is withdrawn only for debits.

**The balance is read INSIDE the transaction**, under the row lock the credit already takes. Read
before it, and a concurrent award or void moves the balance between the check and the write — which
is the outcome the rule exists to prevent.

**This is a rule on THIS endpoint, not a system invariant.** `POST /admin/tenants/:id/transactions/
:id/void` (FR-184) and the booth award reversal (FR-186) each append a compensating negative without
checking the total, and were deliberately left alone: a void refused because of something that
happened after the sale is a worse failure. Nothing may document, assert or assume that balances are
never negative.

**The leaderboard row gains `balance`** so the console can enforce the same rule before the round
trip. It is resolved by the per-page lookup that already resolves handles — no new route, no new
permission, no cache entry.

**The declared search set is `username` OR `email`** (FR-174). It was `email` OR the adjustment
`reason`; the reason is no longer matched. The predicate lives in **two** queries —
`ListEventLedger` and `CountEventLedger` — and they are revised together, or the pager promises
rows the list cannot serve.

**Tenant management returns points, never money** (FR-122). This is not a projection choice —
the only endpoint permitted to return a per-sale amount is the tenant Overview list (FR-180), under the single exception Principle XI v8.0.0 carves out. *Revised 2026-09-08: this said "there is no amount in the database to return", which stopped being true when FR-090 was revised on 2026-09-02.*

**Booth management returns no awarded-point total at all** (FR-124, revised 2026-09-07). The
console shows a booth's awards one row at a time on its detail page and never rolls them up.

The point-settings `PUT` applies forward only: awards already granted are never re-evaluated
(FR-072).

### The point-settings payload, revised 2026-09-09

Both `GET` and `PUT` carry the same object. Money and points stay decimal **strings**, as
everywhere else on this wire — a JSON number is an IEEE double, and a total that rounds stops
reconciling against the ledger. The same rule now applies inside `tenant_rule`, which is stored as
JSONB and travels unchanged between the wire and the column.

```jsonc
{
  "tenant_rule": {                     // FR-211 to FR-214. One document, both modes
    "mode": "CONDITIONS",              // or "MULTIPLY" — selects which one prices a sale
    "multiply":   { "amount": "10000.00", "point": "10.00" },
    "conditions": [
      { "operator": ">",  "amount": "20000.00", "point": "20.00" },
      { "operator": ">=", "amount": "30000.00", "point": "30.00" }
    ]
  },
  "default_booth_award": "10.00",
  "default_award_limit": 5,            // null = unlimited
  "default_award_period": "LIFETIME",
  "social_points_per_upload": "10.00", // FR-216
  "social_upload_limit": 1             // FR-216 — submissions per visitor PER DAY
}
```

**`social_upload_limit` is a DAILY allowance**, refilling at midnight Asia/Jakarta (FR-216). There
is no period field because the period is fixed; a client must not infer one is coming.

**`operator` is an ASCII symbol** from the closed set `>`, `<`, `>=`, `<=`, `=` (FR-213). The
screen may render `≥` and `≤`; those glyphs never reach the wire or the column.

**`username_prefix` is GONE from this payload.** The column moved to `events` (clarification of
2026-09-09) and `internal/points` no longer stores, validates or serves it. Its editor arrives with
Event Management (FR-219); until then the seeded value stands.

**`min_transaction_amount`, `step_amount`, `points_per_step`, `tenant_rule_mode` and
`username_prefix` are GONE from both directions.** The first is FR-068, withdrawn; the next three
are folded into `tenant_rule`; the last moved to `events`. A `PUT` still sending any of them is not
refused — an unknown field is ignored, as elsewhere on this wire — but nothing reads them.

**`tenant_rule` is replaced whole, and it is the unit of atomicity.** The document the `PUT`
carries becomes the column's value; there are no per-rule routes and none may be added. This is
how FR-211's "the mode and its rules are saved together, as one change" is enforced rather than
hoped for — a partial write is not expressible.

**Sending `mode` without the branch it selects is a REFUSAL, not a merge.** `{"mode":"CONDITIONS"}`
alone does not preserve the stored `multiply`; it is an incomplete document and is refused naming
`tenant_rule.multiply`. The server does not merge a partial document into the stored one, because
a merge makes "what did I just save?" unanswerable from the request alone. A client keeping the
other branch sends it back — which costs the client nothing, since it read the whole document to
render the screen.

**An empty `conditions` array is valid** and prices every sale at zero (FR-214). It is a
configuration, not a validation failure.

**Refusals name the field, and for a rule they name the rule** (FR-214):
`tenant_rule.conditions[1].operator` rather than `tenant_rule`. A refusal an admin cannot map to a
row on screen is a refusal they have to bisect.

**`GET /api/v1/tenant/scan/:ticket_code` no longer carries `min_transaction_amount`.** The till
used it to disable submission below the floor (FR-079, withdrawn). The field is removed rather
than left returning zero — a client reading a zero minimum behaves correctly by accident, which is
the kind of correctness that stops holding when someone repurposes the field.

That field was the **only** reason `scan` read the settings row at all, so the handler loses a
database round trip on the hottest operator path (`handler.go:114`). Nothing replaces it: the
scan resolves a ticket, and pricing is FR-085's business at submission time. Resist the temptation
to send the rule set here so the till can preview an award — FR-077 and FR-083 describe what the
cashier sees, and neither includes a projected point total.

**Paging, search and filtering — the shared shape for every list above** (FR-174). `page` and
`limit` (never `page_size`), default 20, maximum 100, **clamped rather than refused**: an
over-large size is reduced and a page past the end is corrected to the last real one. `query` is a
case-insensitive substring match, and each list declares which of its own columns it searches.
Responses carry `{ items, page, limit, total, total_pages }` with `items` never null. The two
user rosters additionally carry `role_counts` — the only list responses that do, because they are
the only ones with summary cards above the table (FR-191).

`?status=active|inactive` filters the tenant and booth lists. **Absent means all** — filtering
narrows from everything, because an "active only" default would make an organisation vanish from
the page an admin lands on the moment it is deactivated. An **unrecognised value is ignored, not
refused**: a filter is a view, and answering `?status=nonsense` with an error turns a stale
bookmark into a broken page. The predicate runs in SQL beside the search, so the reported `total`
counts the filtered set — dropping rows from a page the server already counted would leave the
pager promising a total it never returned.

**That gap is now closed** *(2026-09-08, FR-182, FR-191)*. Between 2026-09-04 and this change the
console could create no staff account at all — both organisation staff pages were deleted and their
replacement did not exist. `/admin/user-management` and its Super Admin twin are that replacement,
and they are the ONLY place an account is created. An organisation's roster stays view-only.

**Two refusals here are handler-level, not permission-level, and that is not a shortcut.** FR-189
("an Admin may not edit or delete another Admin, but may edit themselves") and FR-197 ("a Super
Admin may not delete their own account") both depend on the *subject's* role and on whether the
subject is the caller. A permission is a route (FR-014); it cannot express "any Admin except
yourself". The screen draws those controls unavailable, and the API refuses the write regardless of
what the screen drew — hiding a button is not enforcement (Principle X).

---

## `/super-admin` — unscoped

Holds **every** `/admin` route above, on **every** event, with an explicit `event_id` where the
Admin's version takes it from the credential (FR-043). Plus:

| Route | Permission | Purpose |
|---|---|---|
| `GET /api/v1/super-admin/users` | `user.manage` | the roster across **every** event (FR-191). Carries an **`event` column and an `event_id` filter**, which the Admin's version does not — an Admin row names the event its role is held on, a Super Admin row names none (FR-005). Assignment is the Tenant or Booth **only**, and is absent for both admin tiers. Same search set as the Admin's. `role_counts` carries a fourth entry for Super Admin, counted **globally** rather than per event — a Super Admin belongs to none, so per-event grouping returns zero for it |
| `POST /api/v1/super-admin/users` | `user.manage` + `user.manage_admin` | as the Admin's create, taking an explicit `event_id`, and the only one that accepts role `ADMIN` (FR-042). Role `SUPER_ADMIN` is refused: no console surface creates one (FR-190) |
| `PATCH /api/v1/super-admin/users/:id`<br>`DELETE /api/v1/super-admin/users/:id` | `user.manage` | any user on any event, **including Admins and other Super Admins** (FR-197). The one refusal is the caller deleting their own account — nothing creates a Super Admin, so it is not recoverable from inside the product |
| `POST /api/v1/super-admin/admins` | `user.manage_admin` | create an Admin bound to a named event (FR-042). **Superseded by `POST /super-admin/users`**; its screen `/super-admin/admins` is deleted in this change |
| `PATCH /api/v1/super-admin/users/:id/deactivate` | `user.manage` | any user, any event (FR-053) |
| `POST /api/v1/super-admin/points/reconcile` | `points.adjust` | recompute cached totals from the ledger and report drift (FR-138). Mandatory rather than nice-to-have: an incremental counter can drift when an update is lost, and a counter nobody can check is a number nobody can defend |
| `GET /api/v1/super-admin/events/:id/leaderboard` | `leaderboard.manage` | *(added 2026-09-23, FR-283)* the named event's ranking. `page`, `limit`, `query` and the response exactly as `GET /admin/leaderboard` (FR-171). Any event status (FR-279) |
| `PUT /api/v1/super-admin/events/:id/leaderboard` | `leaderboard.manage` | *(added 2026-09-23, FR-283)* the named event's duration. Body, bounds (spec 029 FR-079), refusals and response exactly as `PUT /admin/leaderboard`; the saved duration names the signed-in Super Admin |
| `GET /api/v1/super-admin/events/:id/leaderboard/stream` | `leaderboard.manage` | *(added 2026-09-23, FR-283)* the named event's live SSE feed. Frames, heartbeat and per-heartbeat session re-check exactly as the Admin's stream (FR-176, spec 030). The event is checked BEFORE the `200` is written, so an unknown one is a `404` and never a stream that opens on nothing |
| `POST /api/v1/super-admin/events/:id/points/adjust` | `points.adjust` | *(added 2026-09-23, FR-283)* `{ "email": "…", "delta": "-20", "reason": "…" }` — `delta` is a decimal STRING, as on the Admin route; and the `201` exactly as `POST /admin/points/adjust` (FR-110 to FR-114, FR-223), on the named event. The entry names the signed-in Super Admin |

**The per-event leaderboard routes close a gap FR-043 already promised** *(added 2026-09-23)*. The
Super Admin holds `GET/PUT /admin/leaderboard` and `POST /admin/points/adjust` from the seed, and
they reach nothing for it: they take the event from the credential, and a Super Admin's credential
names none (FR-005). The four routes above take it from the path instead.

- **A malformed or unknown `:id` is `404 EVENT_NOT_FOUND`** on all four, before any other work. An
  event in ANY status is accepted, so the check asks whether the event exists, not whether it is
  published — the event provider's question is the wrong one here.
- **Granted to the Super Admin ONLY** (migration `000061`, FR-284). The event is whatever the URL
  says, so an Admin holding these could address every event by editing an address.
- **The username reset needs no new route.** `POST /api/v1/super-admin/events/:id/username-reset`
  already exists (spec 029 FR-041, [spec 029's contract](../../029-visitor-leaderboard/contracts/http-api.md))
  and the Super Admin's board calls it.

The existing console's routes — events, orders, attendees, fees, social media, ticket validation —
move under this prefix with no capability lost (FR-038). Capability parity is required; markup
parity is not, since the console is re-laid out (SC-013).


### Fees carry a SCOPE *(added 2026-09-11, FR-228)*

`fees` gains a nullable `event_id`: **`NULL` is global, a value is event-scoped.** A booking applies
the **union** — every active global row plus every active row of the event the booking names — with
globals positioned first. There is no inheritance step and no override: an event cannot opt out of a
global fee.

| Route | Permission | Purpose |
|---|---|---|
| `GET /api/v1/super-admin/fees` | `fee.manage` | **global rows only.** This is the standalone `/super-admin/fees` page and the **only** editor of `PPN` and the platform admin fee |
| `GET /api/v1/super-admin/fees?event_id=…` | `fee.manage` | the **union** for that event, each row carrying `scope` (`GLOBAL`/`EVENT`) and `editable` |
| `POST /api/v1/super-admin/fees` | `fee.manage` | `event_id` **absent** creates a global fee; **present** creates an event fee. Scope travels in the body, not the path — PRD.md §1.5's flat convention, so there is no `/events/:id/fees` |
| `PATCH/DELETE /api/v1/super-admin/fees/:id` | `fee.manage` | either scope |

**`scope` and `editable` are computed at the boundary, not stored.** `scope` derives from
`event_id`; `editable` derives from the caller's role and the row's scope. The sqlc row does not
escape the repository (Principle III).

**The event detail's Fee tab does NOT edit global rows for ANY role, the Super Admin included.** It
renders them read-only beside the event's own editable rows, identically in both workspaces. Editing
`PPN` from inside one event's page reprices **every** event in the product, and a screen scoped to
one event cannot honestly present a control with that reach. That is why the standalone page
survives, and it is what makes the Fee tab **one component** rather than a role-conditional pair.

**Two refusals that no database constraint can provide.** A second global fee named `PPN` is refused
by a **partial** unique index — `UNIQUE (name) WHERE event_id IS NULL`; a plain
`UNIQUE (event_id, name)` constrains nothing, because `NULL` is never equal to `NULL`. And an **event**
fee named for an active global fee is two legitimately distinct rows, so no index can refuse it: it
must be refused at write time by querying the global rows, on both fee surfaces. `order_fees` freezes
the computed lines, so nothing downstream can catch a double charge afterwards.

**No guest-facing contract moves.** The booking and checkout request shapes are unchanged; per-event
fees are resolved server-side from an `event_id` the booking request already carries
(`BookingRequest.EventID`).

---

## `/gate-keeper`

*(Rewritten 2026-09-14. This section read "sign-in and a landing surface only … out of scope (spec
A-02)" — A-02 was reversed on 2026-09-02, and neither gate route was ever documented here.)*

Both routes take the event from the session (`auth.ActorFrom` → `EventID`, `cmd/api/main.go:852-856`),
never from the request. An account bound to no event → `403` `CodeForbidden`. Permissions are seeded as
`GET gate/tickets/:code` and `POST gate/tickets/:code/use`, granted to role 4
(`migrations/000019_rbac_auth.up.sql:328-329`, re-applied by `000038:53-54,89`).

### `GET /api/v1/gate/tickets/:code` — read a ticket's state; admits nobody

```jsonc
{
  "ticket_code": "JIVE-A1B2C3",
  "status": "ACTIVE",                    // ACTIVE | USED | REVOKED
  "attendee_name": "Ana",
  "event_name": "Jive Fest",
  "ticket_type_name": "Day 1",
  "used_at": null,                       // RFC3339, only when status is USED
  "admissible": false,                   // exactly: refusal == null
  "refusal": "NOT_YET_VALID",            // NEW 2026-09-14: null | ALREADY_USED | REVOKED | NOT_YET_VALID | EXPIRED
  "admits_from": "2026-09-20T09:00:00+07:00",   // NEW: the ticket TYPE's admission window, always present
  "admits_until": "2026-09-20T21:00:00+07:00"   // NEW
}
```

- **`refusal` precedence** is spec 015 FR-018's: `ALREADY_USED`, then `REVOKED`, then the window. A ticket
  already admitted says so even when it is also out of window.
- **The admission window is inclusive at both ends** (spec 015 FR-014) — unlike the leaderboard window,
  which is half-open. Both are correct for what they measure.
- Unknown code, or another event's ticket → `404` / `404001`, indistinguishable (FR-142).
- The page `/gate-keeper/{code}` renders only when `refusal` is `null`; otherwise it redirects home with
  `?refused=<reason>&code=<code>&t=<ms>` and the instants the toast names (FR-151, research Decision 28;
  `t` is a per-refusal change marker, never compared with the browser's clock).

### `POST /api/v1/gate/tickets/:code/use` — admit (the irreversible ACTIVE → USED)

No body. `200` → `{ "ticket_code": "…", "status": "USED" }`. Stamps `validated_at` and `validated_by`
once (FR-263, FR-268). **Refusals — documented 2026-09-14 as they already are, and deliberately not
changed** (research Decision 29; the Super Admin's `MarkUsed` shares them):

| Status / code | When | Message |
|---|---|---|
| `404` / `404001` | unknown code, or another event's ticket | "No ticket matches that code." |
| `409` / `409011` | already used, **or revoked** — the two share a code | "…already been used, at &lt;RFC3339&gt;." / "…not valid: it has been revoked." |
| `409` / **`400001`** | outside the admission window, either side | "This ticket admits between &lt;RFC3339&gt; and &lt;RFC3339&gt;…" |
| `409` / `409011` | lost a race with another gate | as already used |

### Verified against the built payload, 2026-09-15

Against the API built from source by the acceptance rig, not against this document's examples:

- **`GET /gate/tickets/:code`** — `gate-keeper.spec.ts` read `refusal: null` with RFC3339 `admits_from` /
  `admits_until` on an admissible ticket, `refusal: "ALREADY_USED"` after admission, and
  `refusal: "NOT_YET_VALID"` on a ticket whose window opens in a month. The struct's ten JSON keys match
  the example above exactly. `REVOKED` and `EXPIRED` were verified in Go only (`gate_test.go`): the product
  has no path that revokes a ticket, and the rig has no clock to expire one.
- **`GET /tenant/scan/:code`** — `409` / `409016` with `data.from` and `data.to` on a closed window,
  `409015` with `data.to: null` on one not yet open, `404` for an unrecognised code while closed, and
  `200` with no window set (`tenant-pos.spec.ts`). The API log recorded `LEADERBOARD_CLOSED` and
  `LEADERBOARD_NOT_OPEN` as the rejection codes.
- **`POST /tenant/transaction`**, **`GET /game-master/scan/:code`**, **`POST /game-master/award`** — `409016`
  while closed, and the booth's award granted after reopening (`booth-awards.spec.ts`).
- **`POST /gate/tickets/:code/use`** — the refusal table above is transcribed from the code
  (`service.go`), and only the already-used row is asserted end to end (`gate-keeper.spec.ts:91`, message
  with an RFC3339 time). The other rows are unchanged code that no spec in this increment drove.
- **The instants' offset** is whatever the API's database session renders; examples here show `+07:00`,
  the rig's own. Clients must parse RFC3339 rather than match a suffix.

**The gate screen does not word any of these** in the ordinary case. On a refusal it re-reads the page,
whose `GET` answer redirects with the legible toast (research Decision 30). Only if the re-read still
finds the ticket admissible — the read and the write disagree — does the panel show the write's message,
so the refusal is never silent (FR-152). A client that must tell revoked from used, or
not-yet-valid from expired, reads the `GET` above rather than parsing these messages.

---

## The Attendance Overview — revised 2026-09-14 (FR-260 to FR-271)

`GET /api/v1/super-admin/attendees` and `GET /api/v1/admin/attendees` keep their routes, their
permission (`order.read`) and their paging. **The row, the filters and the search set all change**,
and one route is added beside them.

### The row

**Every row is now an ISSUED TICKET** (FR-266). The list reads `tickets` joined to the holder's
`attendees` row rather than the reverse, so a booking that never settled — `PENDING`, `EXPIRED` —
does not appear at all. The paged `total` counts tickets. **`ticket_status` is therefore never
`null`**, and the `"No ticket yet"` case disappears from this contract.

| Field | Source | Notes |
|---|---|---|
| `name` | `attendees.name` | unchanged |
| `ticket_code` | `tickets.ticket_code` | **NEW** — the code printed on the e-ticket, rendered beneath the name. Also the row's stable identity, which the payload previously had none of |
| `is_package` | `attendees.package_id IS NOT NULL` | **NEW** — a boolean, not a name. The client renders **"Bundle"** or **"Day Pass"** (FR-272); **no ticket-type name and no package name is sent**, because the column classifies the row's kind rather than identifying the product (FR-267). "Day Pass" is a FIXED word, so an event selling a "VIP" single shows it on those rows — an accepted cost, not a defect to repair by adding a name to this payload |
| `validated_at` | `tickets.validated_at` | **NEW** — `null` until admitted, AND `null` for a ticket admitted before migration `000051`, which backfills nothing (FR-263) |
| `scanner` | `users.display_name` via `tickets.validated_by` | **NEW** — `null` until admitted, and for admissions predating migration `000051`. **No user id is sent**: the column renders a name and nothing links from it |
| `email` | `attendees.email` | unchanged |
| `ticket_status` | `master_ticket_status.name` | `ACTIVE`, `USED` or `REVOKED` — **never null now** |

**REMOVED**: `ticket_type_name`, `order_number`, `is_registration`. The first two lose their columns
(FR-267) and the third loses the Origin column with them; the `EXISTS` subquery that derived
`is_registration` goes with it. **`order_number` is removed from the payload even though search no
longer matches it** — nothing renders it, and a field nothing reads is how the next reader concludes
the column is still there.

**The status names on the wire do NOT change.** `USED` reads "Checked In" and `ACTIVE` reads "Not
Checked In" **in the client** (FR-260, FR-267). The wire carries the master name, the filter carries
the master name, and Principle III keeps presentation out of both.

### The filters

Every one owns a query parameter, and the client renders each as a combobox (FR-269 — a frontend
concern, noted so the parameter list is not mistaken for a select).

| Parameter | Values | Narrows the summary? |
|---|---|---|
| `search` | free text — matches **`attendees.name` and `tickets.ticket_code` ONLY** (FR-270) | yes |
| `type` | `package` \| `single` — partitioned by `attendees.package_id IS NOT NULL` | yes |
| `status` | `USED` \| `ACTIVE` \| `REVOKED` | **no** — the cards are navigation (FR-234) |
| `scanned_by` | a user id | yes |
| `start_date`, `end_date` | bound `tickets.validated_at`; a range applied hides every unadmitted ticket | yes |
| `event_id` | Super Admin only; the Admin's route **forces it from the session** and refuses a supplied one | yes |

**`search` narrowing is a REMOVAL, and it has a consequence elsewhere.** Matching on
`attendees.email` and `orders.order_number` is withdrawn. Spec 022 FR-053 — locate a registration by
partial email — now runs through `GET /api/v1/{admin,super-admin}/orders`, whose search already
covers `buyer_email` and whose registration orders carry the registrant as buyer. **That endpoint's
search set is now load-bearing for another specification and must not be narrowed.**

**`type` sends `package` and `single`; the screen says "Bundle" and "Day Pass".** The parameters keep the schema's words because
`packages` is what the table and the console's Packages tab are called; a URL is not a label.

### The sort

`validated_at DESC NULLS LAST`, then `tickets.created_at DESC`, then `attendees.name ASC`, then
`attendees.id ASC` (FR-263). The final id tiebreak keeps the total order stable across pages
(spec 021 research R4).

### `GET /api/v1/{admin,super-admin}/attendees/summary`

Route, permission and shape unchanged — `{ ticket_holders, statuses[] }`. Two changes behind it:

- **It narrows on `type`, `scanned_by` and the date window** as well as `search` and `event_id`. It
  still does **not** narrow on `status`.
- **Its INNER join to `tickets` is no longer asymmetric with the list.** The list now joins the same
  way, so `ticket_holders` equals the list's row total for any given filter. The deliberate
  asymmetry the query's own comment records ceases to exist.

**The date window's arithmetic looks wrong and is not.** With a range applied, every row was admitted
inside it, so *Not Checked In* reads **0** and *Total* equals *Checked In* + *Revoked* (FR-264).

### `GET /api/v1/{admin,super-admin}/attendees/scanners` — NEW

Options for the scanner filter: `{ id, name }` pairs, paged and searchable, listing **the accounts
that may admit a ticket in this scope** — the event's Gate Keepers (role 4) and every Super Admin
(role 5) — whether or not they have ever scanned (FR-268). Scoped exactly as its sibling: the
Admin's copy takes the event from the session.

**It exists because the obvious reuse is a privilege escalation** (research Decision 25).
`GET /api/v1/super-admin/users` already answers "gate keepers at event Y, paged and searchable", and
is granted to **role 5 alone**; granting it to an event Admin would hand a single-event operator a
cross-event roster of every account in the system. The event-scoped twin cannot return the other half
of the set either — a Super Admin's assignment is `GLOBAL` with a NULL `event_id`, so an event-scoped
staff query returns none of them, by construction.

**Each mount needs its own seeded permission.** An unseeded staff route is a 403 for everyone, the
Super Admin included, and the grant is never retroactive.

### Verified against the built payload, 2026-09-14

Everything in this section **ships and was checked against the running API**: the row fields, the
sort, the search set, the summary's narrowing, the scanner-options route, and both date bounds.

**This paragraph replaces a list of three things that did not exist yet**, written when the contract
ran ahead of the code. All three landed the same day and the list is kept here as a record of what
"written ahead" meant, not as a caveat that still applies:

- **`GET .../attendees/scanners`** — built (Phase 41 T752/T753), with its own seeded permission.
- **The `scanned_by` filter** — the API accepted it from the start; the control to choose one with
  arrived in T763.
- **`start_date` / `end_date`** — the API accepted them and the page honoured them from the address
  from the start. **What was missing was any way for a reader to SET them**, which made a shipped
  filter reachable only by hand-editing the URL. The header's picker (T757–T759) closed that.

**The address carries `YYYY-MM-DD` days**, not timestamps: `parseBound` widens a bare `end_date` to
the end of that day, so a hand-edited `end_date=2026-09-10` returns the whole of the 10th rather than
a window stopping a minute short. RFC 3339 is still accepted for a caller that wants an exact
instant.

### What did NOT change

**`POST /api/v1/gate/tickets/:code/use` and `POST /api/v1/admin/tickets/:code/use` are untouched** —
same request, same response, same permissions. Both now record who admitted the ticket, and **the
acting user is taken from the credential, never from the body**: a `validated_by` request field would
let any caller holding the route record someone else as the scanner (research Decision 24).

**No new ticket status.** The design draws a fourth badge, "Not Attended"; `master_ticket_status`
holds three rows whose ids are a schema contract. A contract inventing `NOT_ATTENDED` would have made
the seeded vocabulary a lie.

---

## Error shape

Unchanged from the existing API: HTTP status carries the outcome, the body carries field-level
detail for a `400`. Two rules this feature adds:

- An authorization refusal **discloses nothing about the resource** (FR-029) — a `403` for a
  tenant reaching another tenant's data is indistinguishable from one for a resource that does not
  exist.
- A sign-in refusal discloses nothing about whether the identifier exists (FR-018), which the
  existing admin login already achieves by comparing against a dummy bcrypt hash on a miss
  (`internal/admin/service.go:45`) — the same technique carries over.
