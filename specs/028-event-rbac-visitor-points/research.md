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

> **Corrected 2026-09-17 — "no invalidation at all" was true of the key and false of the writes.**
> A key per window means a board reading a *different* window never sees stale entries. It does not
> mean every window's ranking stays current: that depends on each `Apply` reaching the window the
> board reads. The adapter applied every entry to the **all-time** window only, so once an admin
> saved "Set Event Time", the board served whatever it had last built — every sale, booth award,
> story claim and adjustment missing until the TTL lapsed (ten minutes), on the console and the open
> board alike, in breach of FR-132. Two changes, both in `internal/points`:
>
> - **An entry is applied to every ranking a board can be reading** — the duration in force when it
>   committed, read inside the crediting transaction, and the all-time ranking a cleared duration
>   returns to (once, not twice, when no duration is set). One helper, `Service.project`, makes that
>   decision for all seven ledger-writing paths; the adapter only files each call under the window it
>   is handed.
> - **Saving a duration drops that duration's cached ranking.** Set, changed and set back, a
>   duration's earlier ranking has missed every entry applied while the other was in force. The
>   *old* duration's keys are still left to expire, which is the part of the original reasoning that
>   holds.
>
> Acceptance: `visitor-leaderboard.spec.ts`, "A set Event Time sees every movement as it happens".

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

## Decision 10 — The create wizard's outcome is a TOAST, and it names the account from the server's echo

**Decision.** A successful `Create User` closes the dialog and raises `toast.success("User created",
{ description: "`<username>` can sign in now." })`. The username comes from
`outcome.credential.username` — what the API says it wrote — not from the `username` state the form
holds.

**Rationale — why a toast rather than the roster's existing alert.** `user-management.tsx` already
has a perfectly good pattern for announcing something after a dialog closes: the `StatusAlert` that
carries the edit dialog's committed password (FR-196), which sits inline above the table and stays
until the page changes. It was the obvious candidate and was NOT taken, because the two
announcements are not the same kind of thing. The edit alert carries a SECRET the reader must act
on before it is lost, so it must persist and must not be dismissible by accident. "The account
exists" is a receipt: it needs to be seen once, it is re-checkable by looking at the roster
directly, and a persistent banner for it would still be sitting there during the next unrelated
edit. `sonner` is already mounted for the whole staff shell (`staff-theme.tsx:43`), so the toast
costs no new wiring.

**Rationale — why the SERVER's username.** The two should be identical: the admin typed it and the
API echoes it back. Where they can diverge is normalisation — the create path may trim or
case-fold, and FR-009's uniqueness is enforced on the stored value. Announcing the form's copy
would then name an account that does not exist under that spelling, which is worst precisely when
it matters: the reader hands over a username that will not sign in. The service already surfaces
`credential` on success (`services/admin/staff.ts:224`), so the correct source costs nothing.

**The consequence worth naming:** the toast is now the ONLY confirmation the write landed. The
dialog closing means the same thing whether the call succeeded or the reader pressed Escape, so a
dropped toast makes a successful create indistinguishable from an abandoned one. That is why the
acceptance scenario asserts the toast's text rather than merely asserting the dialog is gone.

**Alternatives considered.** The inline `StatusAlert`, rejected above. A toast carrying the
password as well, rejected — FR-210 keeps the secret to the one step that shows it, and repeating
it invites the reader to believe the second one is different. A toast with no username, rejected —
it discards the one fact the retired screen still contributed, and FR-194 makes the username
non-secret by construction.

**Affects**: FR-045, FR-194, FR-210 · `frontend/components/admin/users/create-user-wizard.tsx`
· `frontend/components/admin/users/generated-password-field.tsx`
· `frontend/__test__/specs/user-management.spec.ts`.

---

## Decision 11 — The `CONDITIONS` rule is evaluated in **Go, before the transaction opens**

**Decision.** The tenant rule is loaded with the `event_point_settings` row in the existing
`repo.Settings` read — it is a column on that row (Decision 12) — carried on the `Settings` struct,
and resolved by `Settings.PointsFor`: a pure function that takes the amount and returns the award. No SQL evaluates the rule, and nothing
about pricing happens between `BEGIN` and `COMMIT`.

**Rationale — the transaction boundary is already correct, and this is the change that could break
it.** `RecordSale` loads settings and calls `PointsFor` at `service.go:279-291`, *before*
`db.InTx` opens at line 294. Pushing rule resolution into SQL would put a second round trip inside
the block that holds the balance row lock, which is exactly the serialisation Principles IV, VII
and XI each forbid in their own words. The rules must be read anyway — the admin screen renders
them — so folding them into the read that already happens costs one join and moves nothing.

**Rationale — a pure function is the only version of this that is cheap to prove.** FR-213's
resolution has four behaviours worth a table test: several rules matching, none matching, an empty
list, and mixed operators where a `<` rule outbids a `>` rule. In Go those are a `for` loop over
literal cases. In SQL every one of them needs a database, and the acceptance suite and the Go
suite cannot both hold that database at once (AGENTS.md).

**The resolution itself is `max`, not a sort.** Every rule is tested; the largest `reward_points`
among the matches wins; no match yields `decimal.Zero`. There is no ordering, no `LIMIT 1`, and no
early exit — an early exit is how "first match" gets reintroduced by accident, and FR-213 says
row order carries no meaning.

**Alternatives considered.** A SQL `CASE`/`MAX` expression inside the insert, rejected above.
A materialised "effective points" column, rejected — it is a copy of a derivation whose input is
the amount, and FR-072 says a configuration change must not re-evaluate a sale already priced,
which a stored derivation invites someone to do. Sorting the rules and taking the first, rejected
— it produces the same answer by a mechanism that reads like precedence, and the next reader
"fixes" the sort direction.

**Affects**: FR-066, FR-211, FR-213 · `backend/internal/points/config.go` ·
`backend/internal/points/repository.go` · `backend/internal/points/queries/points.sql`.

---

## Decision 12 — ~~Rules are **rows in a child table**~~ **SUPERSEDED 2026-09-09**

**Superseded the day it was written, by the clarification session of 2026-09-09.** It chose a
`tenant_point_rules` child table with per-column CHECK constraints and a delete-and-reinsert save.
**The rule is now ONE JSONB column, `event_point_settings.tenant_rule`, holding both pricing
modes** —
see the data model's `tenant_rule` section for the document, its CHECKs and its migration.

**What the original decision got wrong, stated because the reasoning is the reusable part.** It
rested on CHECK constraints being the enforcement. They are not: **FR-214 requires a refusal that
names WHICH rule was wrong** — `tenant_rules[1].operator` — and a constraint violation yields a
constraint name, not a row index. So the validation an admin actually reads had to be written in
Go under either design, and the table's constraints were a second line of defence behind code that
was already doing the work. Weighing them as the deciding factor overvalued them.

**What tipped it, once that was set aside.** No query filters on a rule's interior — Decision 11
already loads the whole set and resolves it in Go — and no rule is ever addressed individually. A
table whose rows are never queried, never joined and never referenced is a table earning nothing.
And folding `MULTIPLY` into the same document makes FR-211's preservation **structural**: the
column design kept the inactive mode alive only by requiring every `PUT` to send fields it was not
using, a discipline nobody enforces, whose failure appears one mode switch later as a step amount
mysteriously back at its default.

**What survived the reversal.** The save is still one atomic write inside the settings
transaction — now a single `UPDATE` rather than a delete-and-reinsert, which is strictly simpler.
Rules still have no identity and no order. And the two cheap JSONB CHECKs (`mode` in the closed
set, `conditions` is an array) keep a malformed document out at the boundary.

**The costs, carried forward rather than dropped.** `sqlc` types JSONB as `[]byte` — the
`numeric → decimal.Decimal` override maps columns and cannot reach inside a document — so the
repository unmarshals at its boundary instead of scanning a generated struct;
`payments.raw_response` is the existing precedent. And the migration MUST copy `step_amount` and
`points_per_step` into the document **before** dropping them.

**Affects**: FR-211 to FR-215 · migration `000039` · `SCHEMA.md` in the same commit.

---

## Decision 13 — `min_transaction_amount` is **dropped**, and the down migration cannot restore it

**Decision.** The migration drops the column from `event_point_settings`. The `.down.sql` re-adds
it `NOT NULL DEFAULT 10000.00 CHECK (>= 0)`, which restores the *shape* and not the *values*.

**Rationale.** FR-068 is withdrawn: there is no minimum, so a column holding one is a rule with no
reader, and leaving it in place is how a withdrawn rule comes back — some later handler reads a
column that is still there and still populated. Dropping it is the only version of "withdrawn"
the schema can express.

**The irreversibility is stated rather than discovered.** Rolling this migration back gives every
event Rp10.000 again, including events an organiser had deliberately set to zero. That is
acceptable because the forward direction is the intended one and because no event's minimum
carries meaning after FR-068 — but a rollback is a data loss, not merely a schema reversal, and
the `.down.sql` says so in a comment.

**What replaces its enforcement.** `RecordSale`'s refusal at `service.go:286` becomes a
zero-or-negative check (FR-080 revised), which is a data-validity refusal and belongs beside the
other malformed-input refusals rather than beside the settings read. `Rp1` must now be accepted
and recorded, and `quickstart.md` scenario 3 inverts to assert exactly that.

**Affects**: FR-068, FR-079, FR-080, FR-087, A-23 · `backend/internal/points/{config,settings,
service,handler,repository}.go` · `frontend/schema/points/settings.ts` ·
`frontend/components/tenant/transaction/transaction-form.tsx` ·
`frontend/__test__/support/staff.ts` · `frontend/__test__/specs/tenant-pos.spec.ts`.

---

## Decision 14 — The social-media limit ships **without a period**, and its label says so

**Decision** *(revised 2026-09-09 — the open item is now SETTLED)*. `event_point_settings` gains
`social_points_per_upload` and `social_upload_limit`. The limit is **daily**, the period is
**fixed**, and the field carries the design's label, **"Daily Upload Limit"**.

**What settled it: the design, and the absence of a control in it.** Node `2144-1396` says "per
day" twice — in the field's own caption and in the yield line ("points/day") — and draws **no
period selector** beside it. A drawing that states a period and offers no way to change it is
stating a fixed one. The earlier position here (ship periodless under a neutral label, defer to
spec 028) was the right call while the question was open and is simply superseded now that it is
answered.

**No period COLUMN, which is the part worth not over-building.** Fixed means fixed: one integer,
and `PeriodStart(PeriodDay, …)` — already implemented in `backend/internal/points/period.go` with
the midnight Asia/Jakarta boundary — supplies the reset instant. Adding a
`social_upload_limit_period` column would offer a choice the design does not, and every value but
`DAY` would be untested.

**Spec 028's FR-024 is updated in the same change**, from a periodless per-visitor cap to a daily
one. Leaving the two specs disagreeing about the only control on an unverified source (Principle
XII) is exactly the sort of split that gets discovered in production.

**Defaults, chosen and stated so they are arguable rather than accidental.**
`social_points_per_upload` defaults to **10.00**, matching `default_booth_award` — a submission is
worth about what showing up at a booth is worth. `social_upload_limit` defaults to **1**, matching
`default_award_limit`'s seed, because Principle XII makes the cap the only control and a
permissive default on an unverified source is the wrong way to be wrong. Neither number appears in
spec 027 or 028; both are seeds an organiser edits on the first screen they see.

**`username_prefix` is NOT touched.** FR-219 removes its *editor*, not its column: spec 028's
handle generation reads it, FR-074 and spec 028's FR-039 require it seeded, and the CHECK stays.
Dropping the column to match the screen would break a feature that has not shipped yet.

**Affects**: FR-216, FR-217, FR-219 · spec 028 FR-024, FR-037, FR-039 · new migration.

## Decision 15 — A read-only screen keeps the FACTS and drops the SWITCHES

**Decision.** When FR-221 turned `/admin/ledger` into a read-only table, two of its wire fields
stopped being rendered. **`has_proof` is removed from the payload; `balance_after` is kept.** The
rule the two cases establish: **remove a field that implies a control, keep a field that states a
fact.**

**Rationale.** `has_proof` is a boolean whose entire purpose is to answer *should this row offer a
proof button?* The button moved to the tenant Overview (FR-094, FR-221), so the question has no
asker — and a payload that keeps answering it is how the next reader concludes the affordance still
exists on this surface. That is the same failure the last increment named when it refused to leave
`minTransactionAmount` on a helper that ignored it.

`balance_after` reads the same way at a glance — also unrendered, also unread — and goes the other
way, because it is not describing a control. It is a ledger fact FR-104 requires recorded and FR-106
makes the reconciliation anchor. A client reading this payload to check a balance against the sum of
its deltas is doing something legitimate; a client reading `has_proof` can only be deciding whether
to draw a button that is gone.

**The general form**, so the next read-only conversion does not re-argue it: a field describing the
DOMAIN survives the screen that stopped showing it, and a field describing the INTERFACE dies with
it. `applied_step_amount` and `applied_points_per_step` fall on the domain side and are kept — and
in this case they are still rendered, as the `ACTIVITY` cell's second line.

**Alternatives considered.**

- *Remove both.* Consistent, and wrong about `balance_after`: it deletes a fact from the record's
  own read path to tidy a screen. The ledger's API is not this screen's backing store.
- *Keep both.* Cheapest, no wire change, and leaves the trap `has_proof` sets.
- *Keep `has_proof` and stop populating it.* The worst of the three — a field that is present,
  typed, always `false`, and lies about why.

## Decision 16 — Both secondary facts share ONE cell, and no row shows two

**Decision.** The design draws six columns; User Story 6 needs two facts they have no room for — an
adjustment's `reason` (scenario 8) and a tenant sale's applied rule (scenario 5). Both render as a
**muted second line inside the `ACTIVITY` cell**, and no row ever carries both.

**Rationale.** The row types are disjoint in exactly the right way: a sale has no reason, an
adjustment applies no per-amount rule, a booth award has neither and shows the activity label alone.
One slot therefore serves both without ever having to choose between them or stack them, which is
what makes this cheaper than a seventh column that is empty on two thirds of every page.

**It also avoids a row action, which FR-221 forbids.** Scenario 5 originally read *"when the admin
opens it"* — a detail view this table does not have. Putting the fact on the row is what let the
scenario be amended to `reads its row` rather than deleted.

**The trap it introduces**, named in the plan: a second line rendered unconditionally looks correct
against any single-source fixture. The assertion that catches it needs a sale, an award and an
adjustment on one page.

**Alternatives considered.**

- *A seventh column.* Departs from the design, and is blank for booth awards and for whichever of
  the other two it does not serve.
- *An expandable row.* A row action by another name, and FR-221 carries none.
- *Drop both and amend the scenarios.* Available, and it spends two of the facts a points dispute
  actually turns on to save one line of rendering.

## Decision 17 — The adjustment takes a DELTA, not a target total

**Decision.** The leaderboard's adjust dialog takes a **direction and an amount** — a `+`/`−`
selector beside a positive value box — and sends the signed result to the existing endpoint. It does
NOT take a "New Total Points", though design node `1568-31132` draws exactly that.

**Rationale — the delta removes four problems rather than one.**

1. **A target has to name WHICH total.** The leaderboard shows points earned inside the window
   (FR-127); the balance is all-time; no console screen displays the balance at all. A target would
   set one and leave the other reading something else, on a control sitting on the row it did not
   change. A delta moves both by the same amount and names neither.
2. **A target is read-modify-write, on a live board.** The leaderboard holds an open SSE stream and
   points land during an event. A target computed from a figure rendered seconds ago lands wrong the
   moment a booth award arrives — and nothing reports that it missed. A delta is commutative: a
   concurrent `+50` does not make `−500` incorrect.
3. **A target needs API surface a delta does not.** `POST /admin/points/adjust` already takes
   `{email, delta, reason}`. A target would need a new field or mode and a subtraction computed
   inside the transaction, under the balance row lock, against a windowed aggregate.
4. **A target puts arithmetic between the admin and the record.** With a delta the stored entry IS
   what was typed. With a target it is a number the server derived, and a dispute about the entry
   becomes a dispute about the derivation.

**Alternatives considered.**

- *Target, with the browser subtracting.* Simplest to build, silently wrong under concurrency.
- *Target, with the server subtracting atomically inside `db.InTx`.* Correct, and the machinery
  exists — but it buys nothing the delta does not already have, at the cost of API surface and
  problem 1, which no implementation strategy solves.
- *Target, with optimistic refusal on a moved figure.* Makes the race visible instead of silent, and
  adds a `409` path plus a retry to a correction an admin is making at a busy event.

**What the delta does NOT solve, and is accepted:** the `+` default. An admin who means to deduct
and does not touch the selector adds instead, doubling the error. Recorded in the spec as an
accepted exposure rather than an oversight, against the recommendation.

## Decision 18 — "Current points" comes from the ROW, and is a snapshot

**Decision.** The adjustment dialog's current-points figure is read from the leaderboard row or
podium card the dialog was opened from, and frozen at that moment. It is NOT fetched, NOT the
all-time balance, and NOT subscribed to the live stream.

**Rationale — the sourcing IS the correctness argument.** Two numbers could fill this line: the
in-window leaderboard total (FR-127) and the all-time balance. They are sums over the same ledger
rows for the same event, differing only by `leaderboard_from`/`leaderboard_to` — nullable columns
with no default. **On most events they are identical**, so an implementation that reads the wrong one
passes every test and looks right on every screen, until an admin narrows the window with "Set Event
Time" on that very screen. Taking the value from the row removes the choice: there is no second
number to fetch, so there is none to fetch wrongly.

It also keeps a property the console has had since FR-221 — **the balance is displayed nowhere.**
Putting it in this dialog would make it the one place a second points total appears, sitting on top
of a row showing a different one.

**A snapshot, not a live value.** The board holds an open SSE connection and moves during an event.
A figure changing under an admin mid-edit is worse than one a moment stale, and correctness does not
depend on it: the amount typed is a DELTA, so a movement arriving between open and Save shifts the
result by that movement rather than producing an error. Keeping it live would also put a second
consumer on Principle VII's one cached surface to show a number already on the page.

**Alternatives considered.**

- *Fetch the balance for the dialog.* Introduces the second total, contradicts the row behind it,
  and needs an endpoint that does not exist.
- *Subscribe to the stream so the figure stays current.* Correct-looking, and it buys nothing the
  delta model does not already have — at the cost of a live consumer per open dialog.
- *Omit the line.* Defensible, and it was on the table. Rejected because the design draws it and it
  is what lets an admin check the arithmetic on screen: 150 shown, deduct 50, row reads 100.

## Decision 19 — The balance rides the lookup the board already makes

**Decision.** The adjustment cap needs the visitor's balance on screen and at the endpoint. On screen
it arrives as a field on the leaderboard row, resolved by the **same per-page Postgres lookup that
already resolves handles**. At the endpoint it is read **inside the transaction**, under the row lock
`Credit` already takes.

**Rationale — the round trip already happens.** `LeaderboardView` calls `withHandles` on BOTH
branches, cached and uncached, because the Redis sorted set holds no handles; `ranking.go:126` calls
it *"a bounded lookup over one page of addresses, not an aggregate."* Extending
`HandlesForEmails` to return the balance alongside the handle adds a joined column to a query that
runs anyway. No new route, no new permission row, no migration, and no extra query on what is now the
admin landing page (FR-222).

**The endpoint's read is separate and must be**, because the two answer different questions. The
screen's figure is a SNAPSHOT — good enough to guide, stale by the time Save is pressed. The
endpoint's is the authority, and it is only correct if taken under the lock: read before `db.InTx`
opens and a concurrent award or void can move the balance between the check and the write, which is
precisely the outcome the rule exists to prevent.

**Alternatives considered.**

- *A new `GET /admin/points/balance`, fetched when the dialog opens.* Clean in isolation, and it
  costs a **migration**: a staff route without a seeded permission row is DEAD rather than open
  (FR-015, enforced by the seeder guard). It also gives the dialog a loading state before it can
  validate, so Save flickers between enabled and disabled on a control whose entire job is refusing
  the wrong number.
- *Put the balance in the Redis sorted set beside the ranking.* Avoids the join, and puts a second
  derived total in the accelerator with its own invalidation duty — for a number one dialog reads.
  Principle VII admits exactly one cached surface here and this is not it.
- *Derive it in the browser from the ledger endpoint's `balance_after`.* The newest entry's
  `balance_after` IS the balance, so this needs nothing new at all — and it is wrong for a visitor
  with no entries, depends on ordering the client does not control, and makes a validation rule
  depend on a page of history being fetched first.

**What this does NOT buy.** The screen's figure still goes stale, so the endpoint's refusal can
surprise an admin whose screen said the amount was fine. That is not a flaw in the sourcing — it is
the reason the endpoint enforces the rule at all, and the refusal must say so in words.

---

## Decision 20 — The profile reads a NEW endpoint, because the session may not carry what it renders

**Decision.** `/admin/profile` and `/super-admin/profile` render from **`GET /api/v1/auth/me`**, a
new route in the authenticated folder held by all five roles, seeded by migration `000040`. The six
facts it returns — username, display name, email, role, the scope's NAME, `password_changed_at` —
are read from PostgreSQL on every render and cached nowhere.

**Rationale — four of the six have no existing source.** `ActingContext` carries `UserID`,
`DisplayName`, `OrganisationName`, `Role`, `ScopeKind`, the three scope ids and
`BrandPrimaryColor`. The cookies `startSession` writes carry the token, a workspace LABEL, the brand
colour, the organisation name and an expiry. Username, email, the event's NAME and
`password_changed_at` appear in neither. The page cannot be assembled from what the console already
holds, so something new is required; the only question was what.

**Principle XIII decides it, not convenience.** *"Only the session's own existence and expiry may be
cached. Roles, permissions and scope MUST be read fresh on every protected request."* That rules out
the cheapest option — widening the session cookie — on principle, and the cheapest option also fails
on its own terms: `password_changed_at` changes DURING a session, so a cookie-borne copy would show
the old date immediately after a change and keep showing it until the next sign-in. The page's
whole job is reporting the state of a credential, on the same screen that changes it.

**Alternatives considered.**

- *Widen the session cookie / the sign-in response.* Rejected twice over: Principle XIII forbids
  caching identity beyond existence and expiry, and the stale-date defect above makes it wrong even
  if the principle allowed it. Widening the sign-in response would also put profile facts on the one
  payload that should stay about credentials.
- *Reuse `GET /api/v1/admin/users/:id` with the id from `ActingContext`.* No new route, no new
  permission, no migration — and rejected: it is a MANAGEMENT payload sitting behind the
  Staff-management permission, the Super Admin's equivalent is a different path, so one page would
  choose its data source by workspace. It also could never serve the Tenant, Game Master and Gate
  Keeper roles, whose profile pages are out of scope today but explicitly not ruled out.
- *Render from `ActingContext` and simply drop the four missing rows.* Honest, free, and it deletes
  the reason the page exists: without the username a user cannot see the name they sign in with, and
  without `password_changed_at` the Password & Security card is a button and nothing else.

**A new route usually costs a migration, and here it does not cost an extra one.** FR-015's seeder
guard makes an unseeded route DEAD rather than open, so `/auth/me` needs a permission row — but
`000040` is already being written for `password_changed_at`, and `RegisterAuthenticatedRoutes`
already exists as a folder *"held by all five roles, which is why it is its own permission folder
rather than an exemption."* One migration carries the column and both seeds. This is the same
calculation Decision 19 made and came out the other way: there, the migration would have been the
route's alone.

**What this does NOT buy.** A round trip per profile render, which is the correct trade — the page
is opened rarely and must never show a stale credential date — and no progress on FR-050 for the
three workspaces that still have no password screen at all. `/auth/me` is shaped to serve them
when that is fixed; it does not fix it.

---
## Decision 21 — Fee scope is a NULLABLE COLUMN and a UNION, not an inheritance layer

**Decision.** `fees` gains `event_id UUID NULL REFERENCES events(id) ON DELETE CASCADE`. `NULL` means
global; a value means event-scoped. A booking's fee lines are **every active global row PLUS every
active row of the booking's event** — a union, resolved in one `WHERE` clause on the booking
transaction, with globals positioned first. The two seeded rows (`PPN` 11%, `Admin Fee` Rp1200)
become global by having no `event_id`, so **no data statement runs at all**.

**Rationale — the union is what makes the permission split safe.** The Admin was first denied the Fee
tab outright, because an organiser who can delete the PPN row keeps selling tickets and nothing on
the booking path refuses it. A union removes the exposure rather than guarding it: PPN is not the
Admin's row to delete, so the tab can be handed over. **An inheritance model would not have achieved
that** — "an event may override the defaults" means an event may override PPN, which is the same
exposure wearing a different word.

**It also deleted an accepted cost rather than mitigating one.** The per-event-only model — copy both
rows onto every existing event, start new events empty — was chosen first, with the consequence
recorded in the spec: a new event sells untaxed until somebody visits the Fee tab. Holding PPN
globally means a new event charges it from its first booking. The earlier model needed a migration
that writes two rows per event; this one needs none.

**Alternatives considered.**

- *Per-event only, copied at migration.* Superseded. It required `UNIQUE (event_id, name)` to be
  re-keyed **before** the copy or the migration failed on its second row, it wrote 2×N rows, and it
  left every future event's tax line to human memory.
- *Global defaults with per-event override.* Rejected for the reason above and for a second: "what
  does this event charge" would need two reads and a resolution rule, and an event silently drifting
  from a changed default is invisible on the event's own screen.
- *A separate `event_fees` table.* Rejected: two tables holding the same four columns, two admin
  surfaces, two reads on the booking transaction, and `computeFeeLines` taking a union of two row
  types. One nullable column expresses the same thing.

**The uniqueness constraint is the part that is easy to get wrong, and the failure is silent.**
A single `UNIQUE (event_id, name)` does **not** constrain the global rows: PostgreSQL treats `NULL`
as distinct from `NULL`, so `(NULL, 'PPN')` may be inserted any number of times, and each copy is
then applied to **every booking on every event**. Two partial indexes are required —
`UNIQUE (name) WHERE event_id IS NULL` and `UNIQUE (event_id, name) WHERE event_id IS NOT NULL`.
Nothing in a passing test suite reveals the missing one until a second global fee exists.

**A second collision is not a constraint at all.** An event fee named for an active global fee is two
legitimately different rows — they differ in `event_id` — so no index can refuse it, and the order
would carry two `PPN` lines and charge twice. It must be refused at **write time**, on both fee
surfaces, by querying the global rows. `order_fees` freezes whatever was computed, so nothing
downstream can catch it afterwards.

**What this does NOT buy.** Any notion of a fee that applies to *some* events — that is N event rows,
not a feature — and no way for an event to opt out of a global fee, which is the deliberate point
rather than a limitation.

---

## Decision 22 — The Admin's event routes are the SAME handlers on a second mount point

**Decision.** The event-scoped Admin's event management is served by registering the **existing
`internal/event` and `internal/order` handler methods** on `/api/v1/admin`, with the event id forced
from `auth.ActingContext.EventID` instead of read from the path, query or body. The Super Admin's
`/api/v1/super-admin` registration is untouched. **Create and delete are not registered for the
Admin at all** (FR-229, FR-042), so the refusal is the absence of a route rather than a check inside
one.

**Rationale.** The two workspaces validate the same entity. A second copy of event validation drifts,
and the drift is invisible until one workspace accepts a payload the other refuses — at which point
the bug is in whichever copy was not being read. One handler set with two scope resolvers keeps a
single definition of what a valid event is.

**Forcing the scope rather than filtering it is Principle XIII, not a convenience.** The Admin's
`event_id` never appears in a request. `/admin/fees` MUST **refuse** a body carrying one rather than
ignoring it: ignoring an unexpected field trains a client to send it and leaves the next reader
unsure whether it was honoured.

**Route shape stays flat, following the convention already recorded in the code.**
`internal/event/admin_handler.go` states that ticket-type routes are flat per PRD.md §1.5, which is
LOCKED — `event_id` travels in the query or body, never as a path segment. Fees follow it: there is
no `/events/:id/fees`, and scope is carried in the payload as `scope` and `editable`.

**Alternatives considered.**

- *One route set with a role branch inside each handler.* Rejected: it puts authorisation in the
  handler body, where `cmd/api/permissions_test.go` cannot see it. That guard compares mounted routes
  against seeded permissions **in both directions**, and its value comes from the route table being
  the honest description of who may do what.
- *A thin `/admin` proxy onto the `/super-admin` handlers.* Rejected: the proxy would hold the scope
  rule, so the scope rule would live outside the domain that owns the data, and every new event route
  would need a matching proxy entry that nothing enforces.

**The cost is the permission seed block.** About two dozen routes each need a row in migration
`000041`, and the middleware fails closed — an unseeded route is refused for **everyone**, the Super
Admin included. This is real work and the first thing that will fail; budgeting it as a footnote is
how an increment gets called finished while half its surface answers 403.

---


## Cross-cutting note: an FR-numbering correction

The research prompts cited leaderboard requirements as FR-112 to FR-125. The spec as committed
numbers that block **FR-113 to FR-126** — the block shifted by one when FR-076 (tenant
transactions are unlimited) was inserted during the final clarification round. The decisions above
cite the **committed** numbers. Verified against `spec.md`, not carried over from the prompts.

---

## Decision 23 — The admission record is **two columns on `tickets`**, not an events table

**Decision.** `validated_at TIMESTAMPTZ` and `validated_by UUID REFERENCES users(id) ON DELETE
RESTRICT`, both NULL until the ticket is admitted, both stamped once at the ACTIVE → USED transition
and never rewritten (FR-263, FR-268).

**Rationale.** A ticket is admitted **at most once**. The status column already enforces it: the
`UPDATE` is guarded on `status_id = ACTIVE`, so a second scan changes no row. A one-to-one fact
belongs on the row it describes — an `admissions` table would carry exactly one row per used ticket,
be joined on every read of this list, and introduce the possibility of two rows disagreeing about a
transition the schema already makes singular.

**`ON DELETE RESTRICT`, not `SET NULL`.** Staff accounts are retired by `deleted_at` (FR-192) and
never hard-deleted, so the restriction costs nothing in practice and prevents the one outcome that
would matter: a scanner's name silently vanishing from every row they admitted.

**No backfill, and this is the load-bearing half.** `updated_at` looks like a source for
`validated_at` and is not one — revocation moves it too, so a backfill would date a revoked ticket's
admission to the moment it was withdrawn, producing a confident wrong answer on exactly the rows an
auditor would look at. For `validated_by` there is no candidate at all. NULL is the truthful value
and the surfaces render a hyphen for it.

**Alternatives considered.** An `admissions` table (rejected: a join and a second truth for a
one-to-one fact). Reusing `updated_at` (rejected in clarification, 2026-09-14: it moves on creation
and revocation). Deriving the scanner from an audit log (rejected: no such log exists, and building
one to answer a column is a larger feature wearing a smaller one's clothes).

---

## Decision 24 — The acting user reaches the ticket domain by **widening the injected func type**

**Decision.** `ticket.GateActor` widens from `func(echo.Context) (uuid.UUID, bool)` to also yield the
acting user id, and the Super Admin's `POST /admin/tickets/:code/use` — which has **no actor resolver
at all** today — gains one of the same shape. Both are satisfied in `cmd/api` from
`auth.ActorFrom(c)`.

**Rationale.** The ticket domain may not import `auth`: `cmd/api/architecture_test.go`'s
`TestNoDomainImportsAnotherDomain` fails the build, and Principle II names the remedy — *"a Go
interface injected into the consuming domain's service"*. The pattern already exists three times
over (`GateActor`, `order.ActorResolver`, `points.ActorResolver`), so this is the established shape
rather than a new mechanism.

**The user id MUST NOT come from the request.** The obvious cheaper route — a `validated_by` field in
the POST body — would let any caller holding the route's permission record someone else as the
scanner. The value is an audit fact about who acted; it can only come from the credential that
authorised the action.

**The existing comment is narrowed, not contradicted.** `handler.go:37-42` records that only the
event id is taken because *"whether this account MAY admit was already settled by the authorization
middleware."* That remains true **for authorization**. It was never a claim about recording, and the
widening does not weaken it — the resolver still decides nothing about permission.

**Both paths, or neither is worth doing.** Wiring the gate alone leaves every Super Admin admission
with a NULL scanner, indistinguishable on screen from a pre-migration ticket.

**Alternatives considered.** Importing `auth` (forbidden, and caught by a test). A request-body field
(rejected: forgeable). A middleware that stamps a context value the domain reads by string key
(rejected: the same coupling with the type safety removed).

---

## Decision 25 — The scanner options are a **dedicated options route per workspace**, because the obvious reuse is a privilege escalation

**Decision.** A new `GET /api/v1/{admin,super-admin}/attendees/scanners`, returning `{id, name}`
pairs — paged, searchable, and scoped exactly as its sibling attendee routes are — rather than
reusing the staff list endpoint.

**This reverses the expectation the plan started with**, and the reason is worth recording because
the reuse looks correct until one permission is checked.

**`GET /api/v1/super-admin/users` already answers "gate keepers at event Y, searchable and paged"**
(`role_id=4&event_id=…&query=…`). It is also **granted to role 5 alone** —
`migrations/000034_staff_soft_delete.up.sql:70-71` grants it `WHERE r.id = 5`. An event Admin
calling it gets a 403 from a middleware that fails closed. Giving them the grant would hand a
single-event operator a **cross-event roster of every staff account in the system**, which is
precisely the boundary FR-042 and FR-044 draw.

**And the event-scoped twin cannot return the other half of the set.** FR-268's options are the
event's Gate Keepers **and every Super Admin**. `ListStaff` filters `ur.event_id = $1`; a Super
Admin's assignment is `scope_kind = 'GLOBAL'` with a NULL `event_id`, so an event-scoped query
returns none of them, by construction. There is no parameter that fixes this — the filter is doing
exactly what it should.

So the two roles cannot be fetched by one existing call, and cannot be fetched by two existing calls
either, because the Admin holds neither route that would return the second role. A purpose-built
route is not the heavier option here; it is the only one that does not move a permission boundary.

**Three further reasons it is the better shape anyway.** The staff payload carries `can_edit`,
`can_delete` and `role_counts` an options list has no use for. The staff search parameter is named
`query` while every list filter on this page uses the list conventions. And an options route can
answer the one question the screen actually asks — *who could appear in the Scanner column here* —
rather than a general staff question the caller must then re-filter.

**Alternatives considered.** `role_ids` as a repeated parameter on the staff endpoints (rejected: it
solves the two-role problem and none of the permission problem). Granting the Admin the cross-event
staff route (rejected: escalation). Deriving the options from the tickets already admitted (rejected
in clarification, 2026-09-14: a keeper who has admitted nobody must still be findable).

---

## Decision 26 — The attendee list becomes **ticket-first**, and the instruction to keep the join LEFT is reversed in place

**Decision.** `ListAttendeesAdmin` reads `tickets` joined to `attendees` rather than `attendees` LEFT
joined to `tickets` (FR-266). `CountAttendeesAdmin` changes in the same commit.

**Rationale.** Every column the design asks for is a property of a ticket — the code, the admission
time, the scanner, the status — and the page is a list of admissions. A LEFT join keeps rows that
have none of those values, which the design renders as five empty cells and the status vocabulary has
no word for.

**The existing doc comment must be REWRITTEN, not merely outvoted.** `order.sql:379-395` instructs,
emphatically, that the join stay LEFT, and explains why: attendee slots exist from BOOKING. That
reasoning was correct for a list of attendees and is wrong for a list of tickets. A contradicted
comment left in place is worse than no comment, because the next reader has to guess which of the two
current instructions is live.

**Two things the flip must not lose.** `CountAttendeesAdmin` carries the paired instruction *"Keep
the two WHERE clauses identical"* — if it still counts slots while the list returns tickets, the
pager claims rows the list cannot produce. And the type partition still reads
`attendees.package_id`, reached through `tickets.attendee_id`, which is `NOT NULL` — so the partition
survives the flip intact.

**A simplification falls out.** `CountAttendeesByTicketStatusAdmin` is *already* an INNER join
because it counts holders, and its doc comment records that asymmetry with the list as deliberate.
Once the list is INNER too, the asymmetry **ceases to exist** and both comments should say so. The
`is_registration` EXISTS subquery goes with the Origin column FR-267 deletes.

**Alternatives considered.** Keeping the LEFT join and hiding no-ticket rows in the WHERE clause
(rejected: the same result by a less honest route, and it leaves the count query ambiguous). Keeping
them and rendering placeholders (rejected in clarification, 2026-09-14).

---

## Decision 27 — One status vocabulary, in the module that already owns status appearance

**Decision.** Ticket-status display labels — "Checked In", "Not Checked In", "Revoked" — live in
`components/shared/status-badge.tsx` beside the variant and icon each status already has (FR-260,
FR-267).

**This resolves a live contradiction rather than introducing a rule.** Today `StatusBadge` renders
the **raw status string** as its child (`status-badge.tsx:183`) — `VISUALS` maps status to
`{variant, Icon}` and has no label field — while `attendee-admission-cards.tsx:5-9` holds a competing
`ADMISSION_LABELS` map. So the shipped screen shows a badge reading `USED` directly beneath a card
reading "Admitted", for the same set of tickets. Nobody decided that; it is what two label sets in
two files produce.

**The module is the right home by its own stated rule.** Its doc block (`status-badge.tsx:19-30`)
says a surface that hand-rolls status rendering *"re-opens the drift this file closes"*. A label is
status rendering. Adding a `label` to `StatusVisual` and deleting `ADMISSION_LABELS` moves exactly
two call sites and leaves one vocabulary.

**The raw name stays the wire value.** `master_ticket_status` still seeds `ACTIVE`, `USED`,
`REVOKED`; the filter's URL values are still those names (FR-262). Only the words on screen change —
the same separation FR-262 keeps between the `package` parameter and the "Bundle" label.

**A third copy survives deliberately.** `lib/list-summary/empty-summaries.ts:36` lists the three
status names to zero-fill a failed read. That is a *set of statuses*, not a set of labels, and
collapsing it into the display module would tie which cards exist to how they are worded.

**Alternatives considered.** Labels on the page (rejected: three surfaces, three drifts). Labels from
the API (rejected: the API sends the master name, and Principle III keeps the wire contract
independent of presentation).

---

## Decision 28 — A refusal travels home as ONE parameter set, `?refused=<reason>&code=<code>`

*(Increment 2026-09-14 — gate refusals, scan debounce, leaderboard window. FR-151, FR-274, FR-275.)*

**Decision.** Every ticket screen that refuses a scanned code redirects to its workspace home with
`?refused=<reason>&code=<code>&t=<server ms>`, plus the instants the toast names — `at` for an
already-used ticket, `from` and `until` for either window. `?invalid=` and `?notAdmitted=` are retired
into it.

**`t` is a change marker, never a clock reading the browser compares against** *(added at analysis,
2026-09-14)*. It is the refusal's server-side `Date.now()`, so two refusals of the same code produce two
different addresses. Without it, the second refusal of a code still held up yields a byte-identical
address; if Next does not remount the screen for it, nothing the screen keys on changes — see Decision
32. The browser never subtracts `t` from its own clock: the two hosts' clocks are not the same clock.

The reason set is closed:

| Reason | Raised by | Toast names |
|---|---|---|
| `not_found` | all three | the code |
| `not_admitted` | tenant, booth | the entrance (FR-170) |
| `used` | gate | when (`at`, FR-143) |
| `revoked` | gate | — |
| `not_yet_valid` | gate | the admission window (`from`, `until`) |
| `expired` | gate | the admission window (`from`, `until`) |
| `leaderboard_not_open` | tenant, booth | the leaderboard window (FR-275) |
| `leaderboard_closed` | tenant, booth | the leaderboard window (FR-275) |

`ScanWorkspace` holds the copy in ONE map keyed by reason, the shape `FAULT_COPY` already has for
camera faults (`scan-workspace.tsx:233`), and every refusal toast carries `id: refused:<reason>:<code>`.

**Why one set rather than one parameter per reason.** Eight reasons as eight parameters means eight
`params.get` calls, an eight-term `resumeWhenGranted` expression (today's is two terms,
`scan-workspace.tsx:207-208`), and a toast effect with eight branches. FR-274's suppression also needs
"which code was just refused" regardless of why — with one set, that is `params.get("code")`.

**The instants are display data, not authority.** A forged address shows its author a wrong date in a
toast on their own screen; nothing is read from it, admitted by it or credited through it. The
alternative — the home re-reading the ticket to find the window — adds a request to every refusal and
makes a static-shaped home do a data read for a message.

**Formatting.** `lib/format.ts:107` `formatDateTime` (en-GB, day-first), in the browser. It formats in
the DEVICE's zone; the product has no per-event timezone (`events` carries none; the API process zone
is `APP_TIMEZONE`, default `Asia/Jakarta`, `pkg/timezone/timezone.go:44-49`). An operator's handset at
the venue is in the venue's zone, which is what the spec's "event's local time" means in practice.
Recorded as an accepted assumption rather than solved: pinning a zone in the formatter would be wrong
for the first event held elsewhere.

**Alternatives considered.** One parameter per reason (rejected above). Home re-reads the ticket
(rejected above). A preformatted sentence in the URL (rejected: copy leaves the component that owns
it, and a URL becomes a place wording is edited).

**Cost.** `operator-scan.spec.ts:325` asserts `/\/tenant\?invalid=scan$/`, and both
`scan-workspace.test.tsx` and `scan-workspace.toast.test.tsx` drive the old names. They change in the
same commit.

---

## Decision 29 — The gate READ names its refusal; the gate WRITE's codes are left alone

**Decision.** `GateTicket` (`internal/ticket/service.go:441-452`) gains:

- `refusal` — `null`, or one of `ALREADY_USED`, `REVOKED`, `NOT_YET_VALID`, `EXPIRED`;
- `admits_from`, `admits_until` — the ticket TYPE's admission window, RFC3339, always present.

`admissible` stays, defined as `refusal == null`. Precedence is spec 015 FR-018's, which `Validate`
already implements (`service.go:203-231`): used, then revoked, then the window — a ticket that was
already admitted says so even if it is also out of window. `Detail` already carries both instants
(`dto.go:46-47`, filled by `ticket.sql:22`), so the read gains no query.

**Why keep `admissible`.** `gate-keeper.spec.ts:108` and `:122-127` read it, and it is the one fact a
caller that does not care WHY needs. Deriving it from `refusal` in one place keeps the two from
disagreeing.

**Why the WRITE's codes do not split**, although they are poor: a revoked ticket shares `409011` with an
already-used one (`service.go:384-385`), and the window refusal is `CodeInvalidDateRange`, which maps
to **`400001`** under a 409 status (`apperr.go:172-174`). Both are shared with the Super Admin's
`MarkUsed` (`service.go:290-292`), a covered flow whose `admin-console.spec.ts` validation scenarios
stand unchanged (FR-142). Splitting them buys the gate nothing Decision 30 does not already give it.

**Alternatives considered.** Return only `refusal` and drop `admissible` (rejected: a contract break for
no gain). Refuse the READ with a 409 per reason (rejected: the page would lose the ticket's name and the
window it needs for the toast, and a read that errors on a real ticket is the wrong answer to "what is
this ticket's state").

---

## Decision 30 — A refused ADMIT re-reads the page instead of re-wording the refusal

**Decision.** When `admitTicket` returns a refusal (`404001`, `409011`, or `400001`), `AdmissionPanel`
calls `router.refresh()`. The page's read (Decision 29) now finds the refusal and redirects home with
Decision 28's toast. Only a failure that is not a refusal — network, `5xx`, `401` — toasts on the panel
(FR-152).

**The refresh has a fallback, because FR-152 does not permit silence** *(added at analysis,
2026-09-14)*. If the read and the write disagree — the write refused, the re-read still finds the
ticket admissible — the page renders the panel again instead of redirecting, and the operator would
see nothing at all. So the panel keeps the write's message in state before refreshing, and an effect
on the `ticket` prop toasts it when the refreshed page hands the panel a NEW ticket object while that
message is pending. A refresh re-serialises the server component's props, so a panel that survives
the refresh always receives a new object; a panel that redirected has unmounted and toasts nothing.
The toast therefore appears exactly once, on whichever screen the operator ends up on.

**Why.** Between the scan and the press, another gate can admit the ticket or its window can close. The
write's own messages say so with RFC3339 instants (`service.go:388-391`, `:432`) and cannot tell
revoked from used (Decision 29). Re-reading routes every refusal, whenever it happens, through ONE
wording path — the one that names the window legibly. For an admit, `400001` can only mean the window:
the request carries no body to fail validation.

**Alternatives considered.** Parse the write's message (rejected: wording as an interface). Split the
write's codes (rejected in Decision 29). Toast the write's message verbatim, as today
(`admission-panel.tsx:48-52`; rejected: an RFC3339 instant in a toast held up at a gate).

---

## Decision 31 — The leaderboard window is checked by the DATABASE's clock, in one predicate, and at the write inside the transaction

**Decision.** One query, `LeaderboardWindowState(event_id)`, returns `leaderboard_from`,
`leaderboard_to`, and two booleans computed against Postgres `now()` with the ranking's exact bounds —
**half-open `[from, to)`**, a NULL bound unlimited:

```text
not_yet_open = from IS NOT NULL AND now() <  from
closed       = to   IS NOT NULL AND now() >= to
```

That is `SumLedgerByEmail`'s predicate (`points.sql:226-227`) and `RankLedgerPage`'s (`:548-549`), and
the cache's (`pkg/cache/ranking_redis.go:111`), stated a fourth time with the same boundaries. It is
called:

- **at the SCAN**, inside `ResolveTicket` (`points/service.go:158`) — after the ticket resolves
  (`:159-171`) and before `requireAdmitted` (`:173`) — which both scans reach (`ResolveForAward` at
  `:415`); advisory, so an operator is never shown a form over a visitor who cannot earn;
- **at the WRITE**, as the FIRST statement inside `db.InTx` in `RecordSale` (`:311`) and `AwardPoints`
  (`:533`) — authoritative.

Refusals are two new codes, `409015 LEADERBOARD_NOT_OPEN` and `409016 LEADERBOARD_CLOSED`, each
`WithData({from, to})` (`apperr.go:343`) so the page can name the window without parsing a message.

**WHY THE DATABASE'S CLOCK, AND WHY INSIDE THE TRANSACTION.** A ledger entry's time is
`created_at DEFAULT now()` (`migrations/000021_visitor_points.up.sql:162`), and the ranking filters on
it. Postgres `now()` is the TRANSACTION's start instant, identical for every statement in it. So a
guard that is a statement in the crediting transaction evaluates the window at *exactly* the instant
the entry will carry. A Go `time.Now()` before the transaction is a second clock on a second host, read
before a settings query, a pricing step and a `BEGIN`: a sale checked at 15:59:59.990 commits with
`created_at` 16:00:00.004 — credited, excluded from the ranking, and precisely the defect FR-275 closes,
reintroduced at the boundary. The points domain has no injectable clock either (`service.go:21-47`), so
a Go check would also be the untestable one.

**It does not break the rule the comment at `service.go:303-306` guards.** That rule keeps work from
sitting *under the balance row lock*. As the first statement of the transaction, the guard runs before
`RecordTenantSale`, `ClaimBoothAward` or `Credit` takes any lock, so it lengthens no lock hold. It is
neither a network call nor a cache call (Principles IV, XI). A refusal rolls the transaction back, so a
booth's allowance cannot have been consumed — and the guard runs before `ClaimBoothAward` (`:536`)
anyway.

**Precedence at the scan: NOT RECOGNISED, then the WINDOW, then admission** *(corrected at analysis,
2026-09-14 — the draft put the window before the ticket lookup)*.

- **Not recognised first**, because FR-078 requires an invalid scan to read as invalid, and FR-142 makes
  another event's ticket indistinguishable from no ticket. Checking the window first would answer a QR
  from a cereal box with "points have closed" — true, and the wrong thing to tell a cashier who scanned
  the wrong object. The cost is one ticket lookup on a closed event's scans, which is the lookup every
  scan already makes.
- **The window before admission**, because a closed window is true for every visitor; "send them to the
  gate first" (`requireAdmitted`, `:225-231`) is a useless instruction after close.

At the write, `AwardPoints` still checks admission before its transaction (`:502`), so a not-admitted
ticket submitted after close is told "not admitted" — harmless, because the scan already refused it with
the window.

**Admin adjustments cannot reach it.** `Adjust` (`ledger.go:179`) shares only `repo.Credit`
(`repository.go:101`) with these paths. The guard MUST live in the two service methods and
`ResolveTicket`, never in `Credit`.

**Alternatives considered.** A Go-side check (rejected above). Two columns added to `BoothConfig`'s
existing `JOIN event_point_settings` (`points.sql:41`) to save the booth paths a read (rejected: the
tenant scan has no such query, so the predicate would exist twice in two shapes). A cached window
(rejected: Principle XI forbids awarding depending on the cache, and a stale window is a wrong refusal).

**Cost, stated.** The tenant scan gains ONE primary-key read of `event_point_settings` — the round trip
`handler.go:97-98` records removing from "the hottest operator path" when the minimum amount was
withdrawn. The booth scan and both writes gain one each. Sub-millisecond on a PK, and the price of an
exact boundary.

---

## Decision 32 — FR-274's memory is the bounce address, and the ignore sits in the hook BEFORE the camera stops

**Decision.** `useQrScanner` gains `accept?: (text: string) => boolean`, consulted for every decoded
frame **before** `stopQuietly` (`useQrScanner.ts:386-392`). A rejected frame is dropped and scanning
continues. `ScanWorkspace` passes a predicate refusing `?code=`'s value until 3 seconds after the
refusal arrived — `refusedAt`, recorded by the effect keyed on Decision 28's `t` (below).

**Why the hook and not `onDecode`.** The hook stops the camera on the first decode and only then calls
back. Ignoring the code in `ScanWorkspace`'s callback would leave a stopped camera behind a live-looking
viewfinder — the "dead loop that looks alive" failure the hook's own doc block (`:184-191`) exists to
prevent.

**Why the address and not a ref.** The loop exists because the ref does not survive: the server page's
`redirect()` reaches `RedirectErrorBoundary`, which commits the `[code]` segment and unmounts
`ScanWorkspace` before replacing back (Next 16.3.3 `layout-router.js:549,666-672`). That is *very likely*
the path — the observed loop fits only a remount — and **it must be confirmed at runtime**, because on a
3xx-replay path the key stays `__PAGE__`, nothing remounts, and `leaving.current` (`scan-workspace.tsx:195`,
never reset) would instead block every later decode.

**The address alone does NOT survive both paths, and the draft said it did** *(corrected at analysis,
2026-09-14)*. On the no-remount path a second refusal of a code still held up produces the same address
as the first, so nothing the screen reads changes: `leaving` stays `true` and a timer keyed on `code`
never re-arms. **Decision 28's `t` is what makes it path-independent.** `ScanWorkspace` keys ONE effect on
`t`: it resets `leaving.current` to `false` and records `refusedAt = Date.now()` (the browser's own clock,
read once, never compared with `t`). On a remount the effect runs because the component is new; without
one it runs because `t` changed. Either way each refusal re-arms exactly once.

**Timed from arrival, not from the refusal.** The browser does not know when the API refused on the API's
clock, and `t` is deliberately not compared with its own; it knows when the refusal arrived. Arrival is
after the refusal, so the code is ignored for *at least* 3 seconds from it, which is what FR-274 requires.

**Why the toast `id` as well.** After 3 seconds a code still held up is read again and refused again. With
`id: refused:<reason>:<code>`, sonner 2.0.8 updates the toast in place (`node_modules/sonner/dist/index.mjs:195-198`)
rather than stacking a second. The Toaster lives in the persistent staff layout
(`components/layout/staff-theme.tsx:43`), which is why stacking survived the remount at all.

**Alternatives considered.** A module-level "last refused" variable (rejected: invisible state shared by
three workspaces and every test file importing the module, and lost on a hard navigation).
`sessionStorage` (rejected: browser storage for a three-second fact, with try/catch on every access).
Closing the camera after a refusal (declined at clarification).

---

## Decision 33 — The gate's confirmation is the till's SHAPE, extracted into `components/operator/`

**Decision.** Extract `OperatorConfirmDialog` into `components/operator/confirm-dialog.tsx`: controlled
(`open`, `title`, `description: ReactNode`, `pending`, `onConfirm`, `onCancel`), with the till's shield
disc, card and two equal-width actions fixed — "Not anymore" and "Sure, let's go!" (FR-083).
`ConfirmSaleDialog` (`tenant/transaction/confirm-dialog.tsx:41-121`) becomes a wrapper that keeps its
trigger, its title, its rupiah sentence and its test unchanged. The gate renders the same component with
its own title and sentence.

**Why `operator/`.** It is where `OperatorSuccessModal` lives for the stated reason that "the part that
must not drift is the part they share" (`success-modal.tsx:20-31`). The gate now ends exactly as the till
does; the confirmation that precedes that ending is the same kind of shared part.

**Alternatives considered.** Reuse `ConfirmSaleDialog` as-is (rejected: it owns a "SEND & GIVE POINTS"
trigger and a hard-coded rupiah sentence). Reuse `ConfirmDestructiveDialog` (rejected: a destructive
triangle rather than a shield, a "Cancel" label, buttons that stack on a phone
(`components/ui/dialog.tsx:104`), and a header comment at `:37-40` refusing a second vocabulary). A copy
in `gate-keeper/` (rejected: the drift `operator/` exists to prevent).

**One prop dies with it.** With the gate no longer resuming on arrival (FR-146), `ScanWorkspace`'s
`resumeOnArrival` has no caller. It is deleted rather than left set to `false` everywhere. The hook's
`resumeWhenGranted` survives: every bounce-back still reopens the camera.

---

## Decision 34 — The ticket row's Copy link keeps the hook and drops the display

*(Increment 2026-09-15 — the copy label and the edit dialog's password. FR-259, FR-196.)*

**Decision.** `TicketRowActions` (`components/shared/event-detail/ticket-row-actions.tsx:52`) keeps
`useCopyToClipboard` for its BOOLEAN — the success toast and the refusal toast branch on it — and stops
reading `copied`. The item always renders the `Copy` icon and "Copy link" (`:150-155` today render
`Check` / "Link copied" once `copied` is true).

**Why the flag was worse than redundant.** `copied` is component state and nothing resets it, so after
one copy every later opening of that row's menu read "Link copied" — for as long as the page lived, and
whatever the clipboard had since been given. The toast is the report (FR-259, 2026-09-14); a second one
that never expires misstates the clipboard.

**Alternatives considered.** Reset `copied` after a timeout (rejected: still a second report, and the
requester asked for the label to stay put). Call `navigator.clipboard` directly and drop the hook
(rejected: the hook is what turns an absent or refused clipboard into `false` instead of a TypeError,
which is the refusal branch's whole input). Change the password field too (declined at clarification).

---

## Decision 35 — The edit dialog renders `GeneratedPasswordControl` under a plain heading, and gates Save on `taken`

**Decision.** `EditUserDialog` (`components/admin/users/edit-user-dialog.tsx:203-229`) replaces its
readonly `Input`, "Generate another" link and private warning with
`components/shared/generated-password-control.tsx`, under a `<span>` heading reading "New
auto-generated password" in `Field`'s label typography (`text-sm font-medium`). Before anything is
proposed it keeps today's prompt and "Generate new password" button. A new `taken` state gates Save:

```text
Save disabled  ⇔  pending || incomplete || (proposed !== null && !taken)
onReroll       →  proposed = proposePassword(); taken = false
onTaken        →  taken = true      // fired on a copy AND on a refused copy
```

**NOT `Field`, although the answer said "the same field treatment".** `Field` nests its children inside
a `<label>` (`components/ui/field.tsx`), and this control holds two BUTTONS — reroll and copy. A label
wrapping buttons mislabels them to a screen reader and makes the whole row a click target for the first
one, so pressing near the value would reroll the password. `change-password-form.tsx:139-151` met the
same trap and chose a plain heading for exactly this reason; `WizardField` has a `group` prop for it.
The heading matches `Field`'s label typography, which is what the clarification was about.

**Why reuse the control rather than the wizard's field.** Declined at clarification — the wizard's
`WizardField` label is uppercase and letter-spaced, and the rest of this dialog is not. The control is
where the drift that matters lives: the value, the reroll, the copy and FR-210's warning sentence.

**The warning changes wording, and that is the point.** The dialog's own sentence read "…It will not be
shown again once you save."; the shared control's reads "…It will not be shown again." One sentence on
every surface is why the control was lifted out (its own doc block).

**Alternatives considered.** `GeneratedPasswordField` whole (declined). `Field` around the control
(rejected above). No gate (declined).

---

## Decision 36 — The roster's post-save password banner is RETIRED, and a toast names the account instead *(FLAGGED — a consequence, not an instruction)*

**Decision.** `UserManagement`'s `issued` banner (`components/admin/users/user-management.tsx:79, 111-122`)
— "New password: <value> — copy it now. It will not be shown again." after an edit that changed the
password — is removed. A save that changed the password toasts **"Password changed"** over
"`<username>` must sign in with the new password." and carries no password. A save without one keeps
whatever the roster does today.

**Why this follows from Decision 35 and FR-210, and why it is flagged.** Nobody asked for it directly.
But with Save gated on the password having been TAKEN, the banner repeats a credential the admin
already holds, and it renders the password into the page where it stays until the admin navigates — a
password on screen for a length of time nobody chose. The create wizard retired its equivalent
post-creation screen for the same reason (FR-210: "the toast MUST NOT carry the password, nor repeat
the warning about it: that warning belongs to the step where it can still be followed"), and the
requester asked for the edit dialog to behave like create. Recorded as a decision rather than slipped
in, so it can be reversed in review without touching Decision 35.

**Alternatives considered.** Keep the banner (rejected on the reasoning above; it also makes the
spec's "saving is the last moment the password can be seen" untrue). Keep it but auto-dismiss (rejected:
a timer on a credential is FR-259's anti-pattern in reverse — shown for a time nobody chose).

---

## Decision 37 — `PasswordInput` is a `components/ui/` input that owns its reveal state and re-masks on its own form's submit

*(Increment 2026-09-15 — the sign-in password's show/hide control. FR-276.)*

**Decision.** A new `components/ui/password-input.tsx`, beside `currency-input.tsx`: the INPUT and its
toggle, no label, no field wrapper — the caller keeps its own (`SignInField` in
`components/auth/staff-sign-in-form.tsx`). It renders a `relative` wrapper holding the `<input>` and a
`type="button"` toggle positioned at the right edge, and accepts every `<input>` prop plus `ref`.

- **Reveal state is internal**, starting masked (`type="password"`). The toggle switches `type` between
  `password` and `text`; its accessible name follows the state — **"Show password"** / **"Hide password"**
  — with an `Eye` / `EyeOff` glyph marked `aria-hidden`. No `aria-pressed`: a changing name already says
  what pressing will do, and both at once would announce the state twice.
- **Re-masking is intrinsic.** An effect subscribes to the NATIVE `submit` event of `input.form` and
  sets the state back to masked. React's `onSubmit` and react-hook-form's `handleSubmit` call
  `preventDefault`, which does not stop the native event reaching a listener on the same element, and an
  Enter-key submit fires it too. So any form that adopts the component gets FR-276's rule without wiring
  it, and the sign-in form needs no change beyond swapping the element.
- **The ref is merged.** react-hook-form's `register` hands a callback ref; the component needs its own to
  find `.form`. React 19 passes `ref` as an ordinary prop, so a small inline merge assigns both — no new
  dependency, and no helper exists in the tree to reuse.
- **Mobile keyboards must not edit a revealed password.** `autoCapitalize="none"`, `autoCorrect="off"` and
  `spellCheck={false}` are set ALWAYS, not only while revealed: a field switched to `type="text"` on
  Android and iOS otherwise capitalises the first letter and autocorrects the rest, and a 12-character
  password from an unambiguous alphabet (FR-036a) is exactly what autocorrect "fixes". Caller props may not
  override them.
- **`autoComplete` passes through.** The sign-in form's `current-password` keeps password managers working
  whichever way the field is showing.

**Why `ui/` and not `auth/`.** FR-276 asks for a component a form can ADOPT; the profile page declined it
for now, but the placement should not make a second caller reach into `auth/`. `currency-input.tsx` is
the precedent: an entry behaviour shared as an input, with the field left to the caller.

**Alternatives considered.** A controlled `revealed` prop with the form resetting it on submit (rejected:
the re-mask rule would live in every caller, and FR-276 makes it the component's). A timer (declined at
clarification). A toggle written into `staff-sign-in-form.tsx` (rejected by FR-276 itself). Wrapping in
`Field` (not applicable here — `SignInField` labels by `htmlFor`, so the button is never inside a
`<label>`; but a future caller using `Field` would meet Decision 35's trap, and the component's doc
comment must say so).

---

## Decision 38 — The acceptance suite finds the password FIELD by exact label, because the toggle's name contains "password"

**Decision.** The four acceptance lookups `form.getByLabel(/password/i)` —
`frontend/__test__/support/staff.ts:540` (`signInAs`), `support/journey.ts:434`,
`specs/admin-console.spec.ts:78`, `specs/admin-event.spec.ts:65` — become
`form.getByLabel("Password", { exact: true })`.

**Why this is not optional.** Playwright's `getByLabel` matches an element's `aria-label` as well as its
`<label>`, and `/password/i` matches "Show password". Two matches are a strict-mode violation, so
**every browser scenario that signs anyone in would fail at the fill**, across the whole suite — and fail
at a line that reads like a broken form rather than like an ambiguous locator.

**Why the locator changes and the button's name does not.** "Show password" is the name a screen-reader
user needs out of context; "Show" alone does not say what it shows. The unit tests are already safe —
Testing Library's `getByLabelText("Password")` matches exact strings by default — which is why only the
acceptance tier moves.

**Alternatives considered.** Name the button "Show" (rejected above). `getByRole("textbox")` (rejected: a
masked field has NO textbox role, so the locator would find it only while revealed).
