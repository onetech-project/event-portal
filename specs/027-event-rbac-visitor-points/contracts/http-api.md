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
| Leaderboard | `GET/PUT /api/v1/admin/leaderboard` | Admin, Super Admin |
| Tenant management | `GET/POST/PATCH /api/v1/admin/tenants[/:id]` | Admin, Super Admin |
| Booth management | `GET/POST/PATCH /api/v1/admin/booths[/:id]`, `GET /api/v1/admin/booths/:id/awards`, `POST /api/v1/admin/booths/:id/awards/:entry_id/reverse` | Admin, Super Admin |
| Staff management | `POST /api/v1/admin/tenants/:id/users`, `/booths/:id/users`, `/gate-keepers`, `/users/:id/reset-password`, `PATCH /users/:id/deactivate` | Admin, Super Admin |
| Admin creation | `POST /api/v1/super-admin/admins` | **Super Admin only** (FR-042) |
| Event configuration | `GET/PUT /api/v1/admin/point-settings`, `PUT /api/v1/admin/brand` | Admin, Super Admin |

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

---

## `/tenant` — cashier at a merchant

### `GET /api/v1/tenant/scan/:ticket_code` — `points.record_sale`

Resolves the code against the caller's own event. Returns exactly `valid` or `invalid` (FR-076) —
a narrower question than gate validation's five outcomes, and deliberately ignoring the admission
window (A-07).

```jsonc
{ "status": "valid",
  "ticket": { "id": "…", "code": "JIVE-A1B2C3", "visitor_name": "Ana", "visitor_email": "ana@x.com" } }
```

`visitor_email` is returned for the expand-toggle of FR-077. An `invalid` response discloses
nothing further.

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

### `POST /api/v1/game-master/award` — `points.award`

`{ "ticket_id": "…" }` — no amount, no override, no file (FR-097). The award value comes from the
booth's override or the event default; the limit is enforced **server-side per booth per ticket**,
by the database rather than a read-then-write (FR-100, FR-101, SC-010) — mechanism in
**research.md decision 3**. At the limit → `409` naming the limit, with no ledger entry written.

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
| `GET/PUT /api/v1/admin/point-settings` | `point_settings.manage` | FR-065 to FR-074; refusals name the offending field |
| `PUT /api/v1/admin/brand` | `event.brand` | sets `brand_primary_color`; invalidates the cached event lists after commit (FR-058) |
| `GET /api/v1/admin/ledger` | `ledger.read` | filter by visitor email, tenant, booth, source (FR-108). Returns **no transaction amount** — not because none is stored (FR-090 was revised 2026-09-02 and `tenant_transactions.amount` exists), but because the ledger is a points record and FR-104 forbids copying the figure onto it |
| `POST /api/v1/admin/points/adjust` | `points.adjust` | `{ "email": "…", "delta": -20, "reason": "…" }`. Unrestricted magnitude and sign, optional reason, refused for an email with no ticket on the event (FR-110 to FR-114) |
| `GET/PUT /api/v1/admin/leaderboard` | `leaderboard.manage` | ranking, and the window (FR-126, FR-130, FR-131) |

**Tenant management returns points, never money** (FR-122). This is not a projection choice —
the only endpoint permitted to return a per-sale amount is the tenant Overview list (FR-180), under the single exception Principle XI v8.0.0 carves out. *Revised 2026-09-08: this said "there is no amount in the database to return", which stopped being true when FR-090 was revised on 2026-09-02.*

**Booth management returns no awarded-point total at all** (FR-124, revised 2026-09-07). The
console shows a booth's awards one row at a time on its detail page and never rolls them up.

The point-settings `PUT` applies forward only: awards already granted are never re-evaluated
(FR-072).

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

The existing console's routes — events, orders, attendees, fees, social media, ticket validation —
move under this prefix with no capability lost (FR-038). Capability parity is required; markup
parity is not, since the console is re-laid out (SC-013).

---

## `/gate-keeper`

Sign-in and a landing surface only. Its validation console is out of scope for this feature
(spec A-02), so no domain routes are added here.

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
