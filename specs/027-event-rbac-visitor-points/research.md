# Phase 0 Research: Event-Scoped RBAC, Tenant & Booth Point Capture

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md)

Five decisions were open when planning began. Each is resolved below with the alternatives that
were rejected and why. Decision 1 was settled by **running a real MinIO container and measuring**
rather than by reading documentation; decision 5 by **compiling the project's actual Tailwind
config** rather than by assuming how `@theme inline` behaves.

---

## Decision 1 — Payment-proof upload: presigned **POST policy**, not presigned PUT

**Decision.** The browser uploads with a `multipart/form-data` **POST** against a
`PresignedPostPolicy` minted by the API. Module: `github.com/minio/minio-go/v7`.

FR-078 requires one credential to constrain three things at once — object key, content type, and a
5 MB maximum. Measured against `quay.io/minio/minio` with `minio-go v7.3.0`:

| Primitive | Result |
|---|---|
| `PresignedPutObject` | 40 MB body with **no content type at all → 200 OK, 41,943,040 bytes stored** |
| `PresignHeader(PUT, {Content-Type})` | pins the type, but 6 MB with the right type → **200 OK, stored** |
| `PresignHeader(PUT, {Content-Type, Content-Length})` | an **equality pin**, not a maximum |
| **`PresignedPostPolicy` + `SetKey` + `SetContentType` + `SetContentLengthRange(1, 5<<20)`** | 6 MB → **400 `EntityTooLarge`**; wrong type → **403**; wrong key → **403**; 0 bytes → **400 `EntityTooSmall`**; correct → **204** |

`content-length-range` in a POST policy is the only S3 primitive that expresses a *maximum*.
Exactly one candidate satisfies FR-078.

**Rationale.** A presigned PUT would let any signed-in tenant store a file of unbounded size —
FR-078's size constraint would be a claim the system could not enforce, which Principle IX
explicitly forbids describing as a limit.

Three specifics that are load-bearing rather than incidental:

- **`Region` MUST be set in `minio.Options`.** `PresignedPostPolicy` calls `getBucketLocation`,
  which short-circuits on a non-empty region and otherwise issues a live `GET ?location`
  (`minio-go/v7@v7.3.0/bucket-cache.go`). With the region set, minting is pure HMAC over a JSON
  document — **zero network** — which is what makes it structurally impossible for a handler to
  dial the store inside a transaction (Principles IV and XI).
- **`SetContentType` (equality) against a server allowlist `{image/jpeg, image/png}`**, never
  `SetContentTypeStartsWith("image/")`, which admits `image/svg+xml` — a scriptable format.
  FR-068's "JPG, JPEG and PNG" is two MIME values, not three.
- **The key is server-chosen**, `proofs/{eventID}/{tenantID}/{yyyy}/{mm}/{dd}/{uuid}.{jpg|png}`.
  A client-supplied key with `SetKeyStartsWith` would let one tenant write into another's prefix.

**Browser side**: append all returned fields first and `file` **last** (S3 ignores fields after
it), and set no `Content-Type` header on the fetch — the browser must write the multipart
boundary; the pinned type travels as a form field. MinIO's default
`MINIO_API_CORS_ALLOW_ORIGIN=*` answers the preflight, so no CORS configuration is needed locally
or in CI. Staff read-back is a per-request `PresignedGetObject` (2 min); the bucket stays private,
and an unsigned GET at the same address returns **403** — verified.

**Orphan sweep (FR-095).** Minting writes an `uploads` intent row with a NULL `ref_id`; **no
application surface ever reads an unclaimed row**, so reachability comes solely from `ref_id`
being written when the owning change is saved — a sale claiming its proof, or an admin committing
a brand asset. That is exactly what FR-095 demands.

Two corrections to an earlier draft of this paragraph, recorded rather than silently overwritten:
it cited FR-082, which is the file type/size rejection, not the sweep; and it named
`tenant_transactions.proof_object_key`, a column that does not exist and never did — the reference
points from `uploads` to the transaction, which is what lets one sale carry several proofs. A ticker sweeper — same shape as the existing
`internal/payment/sweeper.go`, started beside it in `cmd/api/main.go` — deletes unconsumed rows
older than the retention window and removes their objects. Deleting a key that was never uploaded
is a no-op.

**Alternatives rejected**: presigned PUT (cannot bound size — fails FR-078); relaying the upload
through the API (costs the API process memory and connections at the busiest moment, and buys no
boundary since the same bytes from the same browser reach the same store); a public bucket
(FR-081 requires staff-only access).

**Risk.** The store becomes a dependency of the tenant flow. It is a soft dependency in the
Infrastructure sense — the API boots without it, `/healthz` reports degraded exactly as it already
does for the cache, and no guest path touches it — but a tenant sale genuinely cannot complete
while it is down, and must say which step failed (FR-069).

**Affects**: FR-077 to FR-082 · `backend/pkg/objectstore/` (new) · `docker-compose.yml` · D-04.

---

## Decision 2 — Leaderboard cache: window bounds **in the key**

**Decision.** Three Redis keys per (event, window), reached through a new `cache.Ranking`
interface alongside `cache.Lists`:

```text
pts:rank:{ev:<uuid>}:<startμs>-<endμs>:m   STRING  materialisation marker
pts:rank:{ev:<uuid>}:<startμs>-<endμs>:z   ZSET    member = email, score = in-window points
pts:rank:{ev:<uuid>}:<startμs>-<endμs>:t   HASH    email → MAX(occurred_at), for tie-breaking
pts:rank:{ev:<uuid>}:epoch                 STRING  INCR fence
```

**Rationale, and the elegant part.** The window bounds are a **fingerprint in the key**, exactly
as `cache.Key.Fingerprint` already encodes a filtered order-list variant. FR-118 — the admin
changes the window — therefore needs **no invalidation at all**: new bounds produce a different
key, the next read misses and rebuilds from the ledger, and the old keys expire. That is strictly
better than a generation counter here, because a counter can be forgotten or fail, and a failed
`INCR` after a committed window change leaves provably-wrong entries serving.

Four details that are decisions, not incidentals:

- **A separate marker key, because a Redis ZSET cannot be empty.** Without `:m`, a genuinely empty
  window (FR-120) is a permanent miss, and the first award into it would materialise a set from a
  single delta — a ranking built from one entry rather than from the ledger.
- **`Apply` carries the ledger entry's own `occurred_at`** (from `RETURNING`), never
  `time.Now()`. That is what makes the spec's "an adjustment dated inside a closed window counts,
  by its own timestamp" (FR-100) work with no extra machinery, and it keeps a closed window's
  aggregate stable.
- **TTL is absolute from materialisation and never refreshed by a write.** This is Principle VII's
  "TTL as a backstop bounding the damage of a missed invalidation": it caps how long any drift
  from a lost increment can survive. Refreshing on write would make a busy event's drift immortal.
- **A ZSET score is a float64 and cannot carry a second ordering key**, so FR-116's deterministic
  tie-break needs the companion hash — earliest to reach the score ranks higher.

`ZINCRBY` is what makes concurrent credits safe at the cache layer: no path in this design reads a
total and writes it back, mirroring Principle XI's rule for the database.

**Alternatives rejected**: one ZSET per event with the window applied at read time (cannot exclude
out-of-window entries from a score already summed); a generation counter for window changes (can
fail after a committed change); a plain string counter per email (no ranking without reading every
key); reusing `cache.Lists` (generation-based key/value bytes — it has no sorted-set operation, so
extending it would smuggle a second contract into one interface).

**Risk.** An incremental counter can drift if an `Apply` is lost. This is why FR-125's
reconciliation is mandatory rather than nice-to-have, and why the TTL backstop is not refreshed.

**Affects**: FR-113 to FR-119, FR-122 to FR-126 · `backend/pkg/cache/` (new `Ranking` interface +
`NoOp`) · `internal/points/ranking.go`.

---

## Decision 3 — Award limit: one guarded `INSERT … ON CONFLICT … DO UPDATE … WHERE`

**Decision.** A `booth_ticket_awards(booth_id, ticket_id, awarded_count)` claim table, mutated by a
single statement whose **returned row count is the verdict**. No count is ever read into Go before
the write.

```sql
INSERT INTO booth_ticket_awards AS bta (booth_id, ticket_id, period_start, awarded_count)
SELECT @booth_id, @ticket_id, @period_start, 1
 WHERE @award_limit::int IS NULL OR @award_limit::int >= 1
ON CONFLICT (booth_id, ticket_id, period_start) DO UPDATE
   SET awarded_count = bta.awarded_count + 1, updated_at = now()
 WHERE @award_limit::int IS NULL OR bta.awarded_count < @award_limit::int
RETURNING bta.awarded_count;
```

**Rationale.** One statement covers all three limit states because the limit is a *parameter*, not
a schema shape: at `N=1` the second concurrent attempt conflicts, re-reads the committed row,
evaluates `1 < 1` false and returns nothing; at `N>1` the guard is `awarded_count < N`; at
unlimited the `NULL IS NULL` short-circuit means no attempt is ever refused. Zero rows returned is
the refusal — never a negative or over-limit count. This is the same shape as the existing
`event.CheckAndDeductQuota`, which is the point: the codebase already has one atomic
compare-and-mutate idiom, and this is it.

SC-010's unlimited half exercises the identical statement as its limit-of-1 half, so there is one
code path to get right.

**The reset period (2026-09-02) cost this statement one column and nothing else.** `period_start`
joins the conflict target, so a new day is a new row and the counter "resets" because the key
moved — no scheduled job expires anything, no second statement compares a window, and the verdict
is still the returned row count. `LIFETIME` uses a fixed sentinel date so it is one row like the
rest, which is why there is no branch on period kind in SQL: the caller decides which period an
award falls in, and this counts within it. The date is computed in **Asia/Jakarta**, explicitly —
the server runs `TZ=UTC`, where the boundary would land at 07:00 local, mid-event.

**A trap this surfaced, and how it was finally closed.** `booths` originally had **two nullable
columns whose NULLs meant different things**: `award_override` NULL meaning *inherit the event
default*, and `award_limit` NULL meaning *unlimited*. The first mitigation was to **copy** the
limit at booth creation rather than resolve it at read time, which kept NULL unambiguous.

That mitigation did not survive contact with the 2026-09-02 clarification, and it is worth
recording why. Making the event configuration an inherited GLOBAL rather than a copied default
(FR-070) forces `award_limit` NULL to mean *inherit* — the exact meaning already taken by its
neighbour, and the opposite of what it meant before. Two different NULL meanings became three, on
one row, with one of them silently changing.

The fix is to stop encoding states as NULLs: `award_limit_mode` is `INHERIT`, `UNLIMITED` or
`FIXED`, and the number is read only when FIXED. `SCHEMA.md` must state this explicitly, or the
next person to read the table will make one of them wrong.

**Alternatives rejected**: a partial unique index on `(booth_id, ticket_id)` (solves only `N=1`);
`SELECT … FOR UPDATE` then update (a read-then-write, which FR-088 forbids and which holds a row
lock across application logic); an advisory lock (correct but serialises on a lock the database
cannot see the meaning of, and leaks if a session dies); a counter with a `CHECK` (the failure
arrives as a constraint violation to parse, not a clean zero-rows verdict).

`ON DELETE RESTRICT` on both FKs is deliberate: `tickets` cascades from `orders`, and a cascade
must never erase points history (Principle XI).

**Affects**: FR-058, FR-087, FR-088, SC-010 · migration `000021` · `internal/points/`.

---

## Decision 4 — ~~Revocation: the JWT asserts, PostgreSQL decides~~ **SUPERSEDED**

**Superseded on 2026-08-31 by a sessions table.** This decision proposed a JWT carrying
`epc/rol/scp/sid/evt` claims, cross-checked against a per-request `ResolveActor` read, with
`users.token_epoch` closing the one hole that read could not see — a credential that must die
while every row it names stays valid.

**Why it was replaced.** The decision's own rejection of server-side sessions read: *"a second
store to keep consistent, for a guarantee one indexed read already gives."* That reasoning was
about **Redis**, and it does not transfer to a table in the same PostgreSQL. The load-bearing
fact is that FR-026 had already forced a database read on every protected request — so
statelessness, the JWT's only real advantage, was surrendered before this decision was written.
Given the read happens anyway, a session lookup simply *is* that read, and it retires
`token_epoch`, the five-way claim-versus-row disagreement check, and the algorithm-confusion
hardening in one move.

**What replaced it** (FR-021, FR-024 to FR-028, A-36):

* A `sessions` table in PostgreSQL is the authority. Revoking is deleting a row; a password
  change or reset deletes that user's sessions.
* Redis MAY cache a session, but **no session exists only in the cache**: a miss falls through to
  PostgreSQL and succeeds, and a flush signs nobody out. Every revocation deletes the cached
  entry with the row — a cached session outliving its row is the one failure this must not have.
* **The JWT is retained**, carrying only the session id, for a **planned mobile app** that wants
  a bearer token rather than a cookie. It grants nothing alone: the session must be live, so its
  `exp` is a ceiling on usefulness, never a grant of access.

What survives from this decision unchanged: authorization **fails closed** (a resolver error is
401/503, never an allow — Principle VII's fail-open rule is about Redis and must not be borrowed
here), and the actor resolution **must not be cached**, which remains both the FR-026 bug and an
unlisted cacheable surface.

## Decision 5 — Brand colour: a server-rendered `<style>` scoped to **`body`**

**Decision.** Each event-scoped route-group layout (a server component) renders one `<style>`
element redeclaring six custom properties on `body`. `brandStyleSheet(hex | null): string` is a
pure function returning `""` when unset.

**Rationale, verified by compiling the project's own config.** `app/globals.css` declares its
palette under `@theme inline`. Compiling a reduced copy with the installed
`@tailwindcss/postcss` v4 emits `.bg-primary { background-color: var(--primary) }` and **no
`--color-primary` in `:root` at all** — `inline` inlines the definition into every utility. So
redeclaring `--primary` on an element rebrands its whole subtree. This is not a new trick; it is
the mechanism the existing `.dark` block already relies on.

**Why `body` and not a wrapper `<div style={…}>`** — the obvious first answer, and wrong here.
Base UI portals its overlays out of the tree (`DialogPortal` documents "appended to `<body>`", and
`Popover`, `Tooltip`, `Select` and the sidebar's mobile `Sheet` do the same). A wrapper's custom
properties never reach them, so **every confirmation dialog (FR-070) and every mobile nav sheet
would render in the default palette while the page behind it was branded**. Declaring on `body`
covers in-flow and portalled content alike. `:root` and `body` are different elements, so there is
no specificity contest.

**Exactly six tokens**: `--primary`, `--primary-foreground`, `--ring`, `--sidebar-primary`,
`--sidebar-primary-foreground`, `--sidebar-ring`. A-13 scopes branding to one colour; touching
`--background`/`--foreground` would be shipping a theme.

**`--primary-foreground` is computed, not configured** — derived from the hex by WCAG relative
luminance. That is the concrete answer to the spec's "insufficient contrast … MUST remain legible"
edge case, and being a pure function it is unit-tested against awkward inputs (`#ffff00`,
`#000080`, `#808080`) rather than eyeballed.

**FR-050 and A-29 are one code path**: no colour → `""` → no `<style>` → the design-system
default. The Super Admin layout simply never calls it. The hex is interpolated into a stylesheet,
so it MUST be validated against a strict `#RRGGBB(AA)` pattern before interpolation.

**Sidebar and scanner.** Add shadcn `sidebar` (with `sheet`, `separator`), `input-otp`
(`REGEXP_ONLY_DIGITS` for the PIN sign-in), and `sonner` (the "Invalid Ticket" toast). The
operator scanners **generalise the existing `@zxing/browser` component** at
`frontend/components/admin/ticket/qr-scanner.tsx` rather than adding a second scanning library.

**Alternatives rejected**: a wrapper div with inline style (portalled overlays escape it); CSS-in-JS
(a client-side dependency for a value the server already knows, and it flashes); a per-event
stylesheet fetched client-side (a flash of the wrong theme, and a second network round trip on the
operator's critical path).

**Risk.** `@theme inline` is load-bearing and its removal **fails silently** — drop `inline` and
both the brand colour and the existing `.dark` block go inert with no build error. Mitigate with
an acceptance assertion on the *computed* colour of a primary element (FR-049 needs one anyway),
not a unit test of the emitted string, which would still pass.

**Affects**: FR-048 to FR-050, FR-070, FR-105, FR-121, A-13, A-29, A-30 · `frontend/app/(*)/layout.tsx`
· `frontend/lib/event/brand.ts` · D-08.

---

## Decision 6 — Reversing a booth award: a pointer on the correction, not a stamp on the award

*Added 2026-09-07 for FR-186.*

**Decision.** The compensating `ADMIN_ADJUSTMENT` entry **names the entry it cancels**, through a
new nullable, self-referencing, partially-unique column:

```sql
ALTER TABLE visitor_point_ledger
  ADD COLUMN reverses_ledger_entry_id UUID REFERENCES visitor_point_ledger(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX visitor_point_ledger_one_reversal_per_entry
    ON visitor_point_ledger (reverses_ledger_entry_id)
 WHERE reverses_ledger_entry_id IS NOT NULL;
```

The Activity list excludes any award a reversal names. A second removal is refused because the
insert violates that index — a `23505` translated to a `409`, not a question asked beforehand.

**Rationale.** FR-184 solved the same decidability problem for a tenant sale a different way, and
the difference is not taste. A sale **is a row** in `tenant_transactions`, so `voided_at` /
`voided_by` have somewhere to live, and migration 000031's own header explains why they must:
*"has an adjustment that happens to cancel this sale" is not decidable*, because an admin may
legitimately adjust a balance by the same figure for an unrelated reason.

A booth award owns no such row. It exists as a `visitor_point_ledger` entry plus a counter in
`booth_ticket_awards` whose primary key is `(booth_id, ticket_id, period_start)` — a counter, not
an award log, with no identity to point at and nothing to stamp. That leaves three options and two
of them are worse:

| Option | Why not |
|---|---|
| Stamp the ledger row | The table is append-only, enforced by a `BEFORE UPDATE OR DELETE` trigger that raises unconditionally. Principle XI forbids it and PostgreSQL refuses it. |
| Introduce a `booth_awards` per-award table mirroring `tenant_transactions` | A second record of an award, beside the ledger entry that already is one. Two rows per award that must agree, and nothing making them. |
| **A pointer on the correction** | One nullable column. Append-only preserved — the value is written on `INSERT` and never again. The correction becomes self-describing, and the uniqueness *is* the guard. |

**Three consequences, each of which bites somewhere non-obvious.**

*The reversal cannot name the booth.* `visitor_point_ledger_source_scope` forces
`tenant_id IS NULL AND booth_id IS NULL` on every `ADMIN_ADJUSTMENT`. So a booth-scoped query sees
the award and not its reversal, which is precisely why "exclude reversed awards" is a `NOT EXISTS`
against `reverses_ledger_entry_id` and not a filter on `booth_id`.

*The column can never be backfilled.* Not by a migration, not from psql, not by an ORM at 2am.
Principle XI says no migration may edit history in place, and the trigger enforces it — which is
the reason the trigger exists rather than a convention.

*The exclusion belongs to the Activity query alone.* Principle XII requires the **ledger** to show
a reversed award and its correction both. FR-186 requires the **Activity list** to hide the award.
Those coexist only while the filter lives in one query. Move it into a shared repository method or
a DTO and the ledger view loses a row it is constitutionally required to show — silently, because
nothing tests it.

**Alternatives considered.** A bare column-level `UNIQUE` was rejected in favour of the partial
index: PostgreSQL 16 defaults to `NULLS DISTINCT` so it would work, but three existing migrations
each argue in a comment that leaning on NULLs-not-colliding "reads as working while meaning
nothing". Copying `VoidSale`'s `SELECT … FOR UPDATE` + `:execrows` double guard was rejected
because there is nothing to lock and FR-186 asks for the index to be the refusal — which is also
Principle XI's own rule about concurrency being the database's problem.

**Deliberately not done: releasing the award claim.** `booth_ticket_awards` is untouched. A
reversal moves points; it does not assert the visitor never played. Decrementing would rewrite the
derived games-played total after the fact, hand a capped allowance back so
award-reverse-award walks past a limit the booth set, and put a decrement beside the guarded
`INSERT … ON CONFLICT` that Decision 3 relies on for concurrency. The cost is stated rather than
hidden: an award granted against the **wrong** ticket leaves that ticket unable to earn at the
booth for the rest of the period.

**Affects**: FR-186, FR-188, Principle XI, Principle XII · migration `000032_booth_award_reversal`
· `SCHEMA.md` §27 · `backend/internal/points/{queries/points.sql,repository.go,ledger.go,handler.go}`
· `frontend/services/points/reverse-booth-award.ts`.

---

## Decision 7 — The booth code is generated, by generalising the tenant generator

*Added 2026-09-07 for FR-188.*

**Decision.** `CreateBooth` stops requiring a code. `generateTenantCode` and `slugify` in
`backend/internal/auth/tenant_code.go` take a fallback prefix instead of the hard-coded literal
`"tenant"`, and `CreateBooth` gains the retry-on-unique-violation loop `CreateTenant` already has,
against the existing `booths_event_id_code_key`.

**Rationale.** FR-188 says creating a booth must not ask for a code, and the drawn dialog has no
field for one. The API as it stands calls `requireNameAndCode` and answers `400 {"code":"required"}`
— so a dialog built to the design would fail **every** submission, with an error naming a field the
admin was never shown. That is the whole of the problem; the only question is where the code comes
from.

The tenant path answered it already: ignore any caller-sent code, slug the name, append four random
digits from `crypto/rand`, and retry up to three times on `23505` rather than pre-checking for a
collision. Generalising it is a smaller change than writing a booth-shaped copy, and a copy would
be the second place the same idea lives — which is how the two drift.

Two details that are not cosmetic. The fallback prefix must become `"booth"` for a booth: a name
that slugs to nothing (all punctuation, all non-ASCII) currently yields a code reading `tenant-0417`
on a booth. And `CreateBooth` has no retry loop at all today, so generalising the generator without
adding one turns a rare collision into a user-visible 500.

**Alternatives considered.** Keeping a code field in the dialog was rejected — it contradicts
FR-188 and the design, and a booth number is an identifier the organiser reads rather than chooses.
Generating in the frontend was rejected outright: uniqueness is a database property, and a client
that picks a code cannot retry against a constraint it cannot see.

**Consequence for the acceptance suite.** `createBooth()` in `__test__/support/staff.ts` sends
`code: unique("booth")` and is called from twelve-plus places across three spec files. The code
becomes ignored rather than refused, exactly as it is for tenants, so the helper and every call
site keep working — but `BoothInput.code` goes optional on the frontend, and the `saveBooth` unit
tests that pass `{name, code}` fixtures move with it.

**Affects**: FR-188 · `backend/internal/auth/{tenant_code.go,organisation.go}`
· `frontend/services/admin/organisation.ts` · `frontend/__test__/support/staff.ts`.

---

## Decision 8 — ~~The edit dialog's identifier field follows the ACCOUNT~~ **SUPERSEDED**

> **SUPERSEDED the same day, 2026-09-08, by the username-only sign-in decision.** This decision
> existed solely because a Super Admin had an email where the other four roles had a username, so
> a single identifier field had to resolve its meaning from the target's role. FR-007 was then
> rewritten to put **every** role on a username and `contact_email` was removed, which leaves one
> identifier and one address. **The edit dialog's identifier field is now always Username, with no
> conditional.** The reasoning below is kept because it is what exposed the two-address ambiguity
> that triggered the larger change — the problem was real, and the simpler fix was to delete the
> distinction rather than to render it correctly.

*Added 2026-09-08 for FR-195, FR-197. Superseded 2026-09-08.*

**Decision.** The edit dialog renders **one** identifier field, bound to whichever identifier the
account actually carries: a **Username** field for a Tenant, Game Master, Gate Keeper or Admin row,
and an **Email** field for a Super Admin row. The label changes with it. It is never two fields,
and never a Username field showing an email.

**Rationale.** This is the one thing the new designs do not draw and FR-195 did not state, and it
is not a styling question — it is forced by the schema. FR-007 gives a username to the four
event-facing roles and an email to the Super Admin alone; `users_exactly_one_identifier
CHECK ((username IS NULL) <> (email IS NULL))` enforces exactly one of them per row, and
`users.username` is commented "NULL only for Super Admin".

The collision is between two requirements written a week apart. **FR-195** says the edit dialog
carries a username, because the design's edit frame draws one. **FR-197** says a Super Admin may
edit another Super Admin — an account that has no username to draw. Rendering the field
unconditionally puts an empty, uneditable Username box on every Super Admin row; writing to it
violates the CHECK constraint at the database rather than at the form.

A conditional field is also the honest reading of FR-016 and FR-018: the two identifiers are not
interchangeable labels for one thing, they are different credentials that different sign-in
surfaces accept, and a form that calls a Super Admin's email a "username" teaches the operator the
wrong thing about the screen they will next sign in on.

**Alternatives considered.** Two always-visible fields with one disabled was rejected — it draws a
control that can never be used and invites the reader to wonder which one wins. Making the field
read-only for Super Admins was rejected because it removes a capability FR-197 just granted, and
an email is exactly the kind of thing that needs correcting. Excluding Super Admin rows from edit
entirely was rejected: that is option C of the 2026-09-08 clarification, which was declined.

**Consequence.** `PATCH /admin/users/:id` takes the identifier as a single optional field whose
meaning the server resolves from the target's role, rather than as `username` and `email` keys the
caller chooses between — a caller that could send both could try to give one account two.

**Affects**: FR-007, FR-016, FR-195, FR-197 · `backend/internal/auth/lifecycle_handler.go`
· `frontend/components/admin/users/` · `SCHEMA.md` (`users_exactly_one_identifier`).

---

## Decision 9 — One create endpoint, but the three it replaces are retired in a SEPARATE change

*Added 2026-09-08 for FR-190, FR-195.*

**Decision.** `POST /api/v1/admin/users` takes the role and the scope together and serves the whole
wizard. `POST /admin/tenants/:id/users`, `POST /admin/booths/:id/users` and
`POST /admin/gate-keepers` **stay live** through this increment and are removed in a later one.

**Rationale.** The wizard picks a role first and a scope second (FR-190), so a screen built on the
existing endpoints would have to choose which of three URLs to call from a dropdown value — the
routing logic would live in the browser, and the Gate Keeper and Admin branches would have no
scope segment to fill. One endpoint taking `{role, tenant_id | booth_id | none}` is the shape the
form already has.

**The reason for the two-step retirement is the acceptance suite, and it is specific.**
`__test__/support/staff.ts` arranges every operator the suite uses through those three routes, and
its helpers are called from `booth-awards`, `tenant-pos`, `staff-rbac`, `event-admin` and
`operator-scan`. AGENTS.md records what a broken staff fixture looks like from the outside: ~18
failures across specs that share nothing but a sign-in, presenting as `401 Those sign-in details
are incorrect`, failing in ~250ms, and reading like a component regression rather than a missing
account. Retiring the routes in the same commit that adds the screens means any such failure is
ambiguous between the new endpoint, the rewritten helper, and the new UI.

So: the new endpoint lands and the helper moves onto it in this increment, with the old routes
still answering. If the helper is wrong, the old routes are still there to bisect against. They are
deleted, with their permission rows, once the suite has been green on the new one.

**Alternatives considered.** Keeping all four endpoints permanently was rejected — FR-015 requires
every route to carry a permission row and every permission row to name a route, so three dead
creates are three permissions granting reachable capability nobody audits. Rewriting the helper
and deleting the routes together was rejected for the reason above.

**Affects**: FR-015, FR-041, FR-048, FR-190 · `backend/internal/auth/lifecycle_handler.go`
· `backend/migrations/000034_staff_soft_delete.up.sql` · `frontend/__test__/support/staff.ts`.

---

## Cross-cutting note: an FR-numbering correction

The research prompts cited leaderboard requirements as FR-112 to FR-125. The spec as committed
numbers that block **FR-113 to FR-126** — the block shifted by one when FR-076 (tenant
transactions are unlimited) was inserted during the final clarification round. The decisions above
cite the **committed** numbers. Verified against `spec.md`, not carried over from the prompts.
