# Implementation Plan: Event-Scoped RBAC, Tenant & Booth Point Capture

**Branch**: `027-event-rbac-visitor-points` | **Date**: 2026-08-31 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/027-event-rbac-visitor-points/spec.md`

## Summary

Replace the single `admins` table with a general RBAC model, introduce Tenant and Booth as
event-owned organisations with their own staff, and add an append-only visitor-points ledger fed
by three sources — a tenant sale, a booth award, and an admin adjustment. Five role-prefixed
surfaces (`/tenant`, `/game-master`, `/gate-keeper`, `/admin`, `/super-admin`) replace today's
single admin console, which relocates wholesale to `/super-admin` and is re-laid out as a sidebar
dashboard.

The technical approach is deliberately conservative about what is new. Two new Go domains
(`auth`, `points`) join the closed set Constitution v6.8.0 opened for them; everything else
reuses what exists — bcrypt for passwords, the `pkg/cache` injection pattern for the leaderboard's
derived totals, `@zxing/browser` for the operator scanners, and the existing `go-run`-from-source
acceptance rig. Exactly one new external dependency is admitted: an S3-compatible object store,
for payment-proof images that the database deliberately never sees. See
[research.md](./research.md) for the five decisions that were open at planning time.

## Technical Context

**Language/Version**: Go 1.24 (backend), TypeScript 5 on Bun (frontend), PostgreSQL 16

**Primary Dependencies**: Echo v4, `sqlc`, `pgx`, `golang-jwt/jwt/v5`, `golang.org/x/crypto/bcrypt`,
`redis/go-redis/v9`; Next.js 16 App Router, React 19, TanStack Query, React Hook Form, Zod,
shadcn/ui (`base-nova`, `neutral`, CSS variables), `@zxing/browser`. **New**: one
`github.com/minio/minio-go/v7` (see research.md, decision 1) and the shadcn components
`sidebar`, `sheet`, `separator`, `input-otp`, `sonner`.

**Storage**: PostgreSQL is the source of truth for every datum, without exception — Constitution
Principle XI makes the points ledger authoritative and its cached totals derived. Redis holds the
derived per-email totals for the leaderboard. The object store holds payment-proof images and
nothing else.

**Testing**: three tiers, unchanged. Go unit + database-backed (`backend/scripts/test.sh`);
frontend unit/component colocated beside the files they target (`bun run test:unit`); the
Playwright acceptance suite (`frontend/__test__/`) as the whole-system gate, run in both cache
modes and both throttling modes.

**Target Platform**: Linux server via Docker Compose; operator surfaces target mid-range mobile
browsers with camera access over HTTPS.

**Project Type**: Web application — Go modular-monolith API plus a Next.js application server.

**Performance Goals**: operator scan-to-ready under 3 s and a full tenant sale under 45 s on a
four-year-old Android over 5 Mbps/100 ms (spec SC-001 to SC-003); a credited award visible in the
ranking within 5 s (SC-004, FR-132).

**Constraints**: no cache or gateway call between `BEGIN` and `COMMIT` of a points-writing
transaction (Principles IV, XI); the transaction amount is never persisted anywhere, logs and
traces included (FR-090); Redis unreachable must degrade the ranking read only, never block an
award (FR-137); no guest-facing path may depend on the object store.

**Scale/Scope**: one event with tens of tenants and booths, hundreds of operators, tens of
thousands of visitors; 126 functional requirements across 7 user stories; 2 new backend domains,
5 frontend route groups, ~6 new tables, 1 new infrastructure component.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against **v6.9.0**, which was amended for this feature (spec D-01). The four rules that
blocked it are resolved by amendment, not by exemption — so there are no violations to justify
and **Complexity Tracking is empty**.

| Principle | Verdict | How this plan satisfies it |
|---|---|---|
| **I. Modular Monolith** | PASS | New logic lands in `internal/auth/` and `internal/points/`, both admitted by v6.8.0. `cmd/api/architecture_test.go:18`'s list is extended in the same change. |
| **II. Domain Isolation** | PASS | No domain imports another. `points` reaches ticket/holder data through an injected interface wired in `cmd/api/adapters.go`, exactly as `order` reaches `event` today. |
| **III. DTO Isolation** | PASS | Each new domain defines its own `dto.go`; no `sqlc` struct is returned on the wire or written to the cache. |
| **IV. Transactional Integrity** | PASS | The award-limit check, the transaction/award row and the ledger row commit in one transaction. No network or cache call sits inside it — the cached total is adjusted after commit (FR-135). The purchase journey is untouched: FR-102 forbids it from moving points at all. |
| **V. Payment Gateway Abstraction** | N/A | This feature opens no payment session and calls no gateway. Tenant "payment" is a photograph of a QRIS receipt, not a transaction this system processes. |
| **VI. Guest-First MVP Scope** | PASS | Points, leaderboard and multi-organizer are admitted by the v6.8.0 carve-out and stay inside it — nothing spendable, no monetary value on a point, no visitor account, no second tenancy. The guest journey remains reachable without an account (FR-040). |
| **VII. Cache as Disposable Read Accelerator** | PASS | Two distinct uses, both through injected interfaces. The existing `cache.Lists` gains the brand-colour write path's invalidation (FR-058). The new per-email totals are the surface v6.9.0 added to the enumerated list, with its four constraints honoured: adjust after commit, rebuildable from the ledger, reconcilable, ledger wins. |
| **VIII. End-to-End Acceptance Coverage** | PASS | See the mandatory block below. |
| **IX. Request Throttling** | PASS | Staff sign-in surfaces are throttled with their own switches and env-settable thresholds defaulting to shipped values; lockout is mandatory here because the operator secret is short (FR-032, A-21). |
| **X. Frontend Rendering & Data Boundary** | PASS | Route entry points server-rendered; mutations are server actions; the credential is in a script-unreadable cookie with origin verification; the operator's address is forwarded (FR-033). The one browser destination that is not this application is the object store, admitted by v6.8.0 and bounded to a server-minted, single-object credential. |
| **XI. Points as an Append-Only Ledger** | PASS | The ledger is the record and a balance is its sum; entries are never edited; three sources only; the purchase journey moves none; every entry names its author; the amount is never persisted; concurrency is enforced by the database. |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** Yes.
      `frontend/__test__/specs/admin-console.spec.ts` must change — every admin path moves under
      `/super-admin` and the console is re-laid out (FR-038, FR-039, SC-013). Capability parity is
      required; markup parity is not, so selectors will move.
      `cache-refresh.spec.ts` must cover the brand-colour write path's invalidation (FR-058).
      `guest-purchase.spec.ts` and `free-registration.spec.ts` must pass **unchanged** — that is
      the evidence for FR-103 and SC-017, that no purchase transition moves points.
- [x] **New user-visible flows and the scenarios covering them.** Four new spec files:
      `staff-rbac.spec.ts` (username sign-in, role separation, cross-tenant refusal, revocation
      taking effect on the next request), `tenant-pos.spec.ts` (scan → amount → proof → confirm →
      credited balance, invalid ticket, below-minimum refused at the API, rejected file, cancelled
      confirmation), `booth-awards.spec.ts` (award, per-ticket limit refusal, unlimited, the
      5-tickets-one-email and 5-tickets-five-emails cases, deactivated booth), and
      `event-admin.spec.ts` (tenant/booth creation with users, point config, ledger filtering,
      admin adjustment, leaderboard window exclusion).
- [x] **Is it a bugfix in a covered flow?** No — this is new behaviour, so the
      fails-before-the-fix rule does not apply.
- [x] **Does anything change behaviour under `E2E_CACHE_ENABLED=false`?** Yes, and it must not
      change *outcomes*. With the cache off, the leaderboard reads a ledger aggregate and returns
      the identical ranking (FR-136, SC-022); awarding is unaffected (FR-137, SC-023). Both modes
      are required to pass, as are both throttling modes.

Each new spec file needs its own `CLIENT_SUBNETS` entry in `frontend/__test__/support/env.ts` —
the map currently ends at `shell-correspondence: 18`, so these take **19–22**. Reusing an existing
identity would make an unrelated scenario fail with "Too many attempts."

## Project Structure

### Documentation (this feature)

```text
specs/027-event-rbac-visitor-points/
├── plan.md              # This file
├── spec.md              # 217 FRs (3 withdrawn), 24 SCs, 38 assumptions
├── research.md          # Phase 0 output — 14 decisions, added per increment
├── data-model.md        # Phase 1 output — tables, keys, constraints, state
├── quickstart.md        # Phase 1 output — how to run and validate the feature
├── contracts/           # Phase 1 output — API surface per role prefix
└── checklists/
    └── requirements.md  # Spec quality checklist, 15/16 — the open item is FR-216's period
```

### Source Code (repository root)

```text
backend/
├── cmd/api/
│   ├── main.go                     # wires the two new domains and five route groups
│   ├── adapters.go                 # cross-domain interfaces (Principle II)
│   └── architecture_test.go        # domain list extended to include identity, points
├── internal/
│   ├── identity/                   # NEW — users, roles, permissions, assignments, auth
│   │   ├── authsql/  queries/  # sqlc
│   │   ├── dto.go  handler.go  middleware.go  jwt.go
│   │   ├── repository.go  service.go
│   │   └── organisation.go         # Tenant and Booth (see research.md decision 4)
│   ├── points/                     # NEW — balances, ledger, awards, ranking
│   │   ├── pointssql/  queries/
│   │   ├── dto.go  handler.go  repository.go  service.go
│   │   ├── ledger.go  ranking.go
│   │   └── config.go               # per-event point configuration
│   ├── admin/                      # RETAINED; its auth role is absorbed by identity
│   ├── event/  order/  payment/  ticket/  notification/
├── migrations/
│   ├── 000019_rbac_auth.up.sql / .down.sql
│   ├── 000020_tenant_booth.up.sql / .down.sql
│   ├── 000021_visitor_points.up.sql / .down.sql
│   └── 000022_event_brand_and_point_settings.up.sql / .down.sql
└── pkg/
    ├── cache/                      # Lists unchanged; Totals added (research.md decision 2)
    └── objectstore/                # NEW — presigned credentials, swept orphans

frontend/
├── app/
│   │  # A route group in parentheses does NOT appear in the URL, so each group pairs
│   │  # with a literal segment of the same name. This is the existing convention:
│   │  # (admin)/admin/events/page.tsx serves /admin/events today.
│   ├── (super-admin)/super-admin/  # NEW — receives today's (admin)/admin/** ; serves /super-admin/*
│   ├── (admin)/admin/              # REBUILT for the event-scoped Admin ; serves /admin/*
│   ├── (tenant)/tenant/            # scanner, transaction form, confirmation ; /tenant/*
│   ├── (game-master)/game-master/  # scanner, award confirmation ; /game-master/*
│   ├── (gate-keeper)/gate-keeper/  # sign-in and landing only (spec A-02) ; /gate-keeper/*
│   ├── (visitor)/                  # UNTOUCHED — no literal segment; the guest journey is the root
│   └── api/
├── components/
│   ├── <audience>/<domain>/        # audience set grows from {admin,public} to five
│   ├── ui/                         # + sidebar, sheet, separator, input-otp, sonner
│   └── layout/
├── lib/server/                     # the single module permitted to call the API
├── schema/                         # Zod schemas shared by server actions
└── __test__/
    ├── specs/
    │   ├── staff-rbac.spec.ts      # NEW    ├── booth-awards.spec.ts   # NEW
    │   ├── tenant-pos.spec.ts      # NEW    └── event-admin.spec.ts    # NEW
    └── support/env.ts              # CLIENT_SUBNETS 19–22

docker-compose.yml                  # + object store node (spec D-04, A-16)
SCHEMA.md                           # updated in the same commit as each migration (D-02)
ARCHITECTURE.md                     # component audience set widened beyond {admin,public}
```

**Structure Decision**: Web application — the existing Go modular monolith plus the Next.js
application server, both extended in place. No new deployable unit. The two new backend domains
sit beside the existing six under `internal/`, and the five frontend route groups are the ones
spec 026's layout contract anticipated (three exist as empty untracked directories;
`(super-admin)` does not exist yet and must be created — spec A-15).

## Post-Design Constitution Re-check

Re-evaluated after Phase 1. **Still PASS on all eleven principles**, with three points the design
sharpened rather than weakened:

- **Principle IV / XI (no network call in a transaction)** got *stronger*, not merely satisfied.
  Minting an upload credential is pure HMAC over a JSON document when the object-store client
  carries an explicit region — so a handler physically cannot dial the store mid-transaction. The
  guarantee is structural rather than a rule someone must remember (research.md decision 1).
- **Principle VII (fail-open) does NOT extend to authorization.** The staff middleware fails
  **closed**: a resolver error is 401/503, never an allow. These are opposite defaults living in
  one codebase, so the middleware's doc comment must say which applies and why (decision 4).
- **Principle VII's enumerated-surface rule bites in a useful place.** Caching the per-request
  actor resolution is the obvious future optimisation and is forbidden twice over — it is both the
  FR-031 bug and an unlisted cacheable surface. Recorded in the code, not just here.

No new violations. **Complexity Tracking remains empty.**

## Increment — Admin booth management (2026-09-07)

Spec sessions of 2026-09-07 added **FR-186**, **FR-187** and **FR-188**, revised **FR-123**,
**FR-124** and **FR-182**, and the surfaces they describe are the last admin console screens this
feature owes. This section is the plan for that increment only; everything above it stands.

### What ships

| Surface | State today | After |
|---|---|---|
| `/admin/booths` | `BoothManager`: a `<ul>` of Cards showing Award, Limit and **Points awarded**, an inline form, a labelled search box, a detached pager | The tenant list exactly: `ServerDataTable`, Booth / Status badge / Booth number / View, an unlabelled search box and a **status filter** |
| Create booth | Inline form with Name, **Code**, three independent inherit controls | A dialog: Name, one **Use Special Points** switch over `Point` and `Limit` (number **/** period). No code field |
| `/admin/booths/[id]` | Does not exist | Detail page: header + **Activity** and **Team & Access** tabs |
| Booth award history | No endpoint, no screen | One row per award — visitor handle, email, points — with a **remove** action |
| `/admin/booths/[id]/users` | A creation-only staff screen | **Deleted**, with the three staff components it was the last caller of (FR-182) |

### Technical Context — delta only

**Storage**: one new column. `visitor_point_ledger.reverses_ledger_entry_id UUID` — nullable,
self-referencing, `ON DELETE RESTRICT` like every other FK on that table, with a **partial unique
index** `WHERE reverses_ledger_entry_id IS NOT NULL`. Migration **000032**; `SCHEMA.md` moves in
the same commit. No new table, no new infrastructure, no new dependency.

*The index is partial rather than a bare column `UNIQUE` on purpose.* PostgreSQL 16 defaults to
`NULLS DISTINCT`, so a plain `UNIQUE` would already admit unlimited NULLs — but three existing
migrations (`permissions_method_path_key`, `user_roles_one_active_per_user`,
`uploads_one_live_brand_asset`) each argue in a comment that relying on that "reads as working
while meaning nothing". This follows the house style rather than the language default.

**New frontend dependency**: the shadcn **Switch** primitive. `components/ui/` has `checkbox.tsx`
and no `switch.tsx`. Added with `bunx --bun shadcn@latest add switch`, never by hand — the
generator emits dependency files a copy misses, and whatever it reports as *updated* gets diffed.

**Two domains, one screen.** `/admin/booths` CRUD stays in `internal/auth`; the Activity list and
the removal are ledger operations and belong in `internal/points`. That is not a new rule — it is
the precedent `/admin/tenants/:id/transactions` set, whose own comment says *"routes describe
surfaces, not package boundaries"*. `ListBooths`'s comment records that an earlier version of this
very screen was reverted for reading a points-owned table from `auth`.

**Unknowns**: none. No `NEEDS CLARIFICATION` remains; the five clarification questions of
2026-09-07 closed the open decisions and [research.md](./research.md) decisions 6 and 7 record the
two that needed argument.

### Constitution Check — re-run against v8.0.0

The plan above was checked against v6.9.0. The constitution has since moved to **8.0.0**
(7.0.0 → 8.0.0 on 2026-09-04, Principle XI's amount bullet). Re-checked for this increment:

| Principle | Verdict | How this increment satisfies it |
|---|---|---|
| **I. Modular Monolith** | PASS | No new domain. Booth CRUD extends `auth`, the ledger read and reversal extend `points`. |
| **II. Domain Isolation** | PASS | `points` never imports `auth`; the Activity query reads `visitor_point_ledger` and joins `booths` **for reading**, which II permits (its JOIN ban is scoped to write/update). `auth` continues to reach point totals through the injected `OrgPoints`. |
| **III. DTO Isolation** | PASS | A new `BoothAward` DTO in `points`; no `sqlc` row on the wire. |
| **IV / XI (transaction integrity)** | PASS | Cited as **XI invoking IV**, which is the accurate reading — IV's own text is written about the booking and checkout order-writing transactions. XI restates it for points: no network and no cache call between `BEGIN` and `COMMIT`. The reversal does one `Credit` inside `db.InTx`; `ranking.Apply` and `announce` are two **separate** `db.AfterCommit` hooks, so a Redis failure in the first cannot suppress the second. |
| **V. Payment Gateway** | N/A | No gateway call. A booth award carries no money at all. |
| **VI. Guest-First MVP Scope** | PASS | Inside the 6.8.0 points carve-out; no guest-facing change. |
| **VII. Cache** | PASS **by not caching** | The cacheable surfaces are a **closed enumeration** — `events`, `ticket_types`, packages, `orders`, `attendees`, `genders`, `master_social_media`, plus the per-email point totals admitted by 6.9.0. Booths, tenants, the ledger and the Activity list are **absent**. So the new list endpoint gets **no cache layer and no invalidation hook**; writing one would need an amendment, not a review. The only cached thing this increment moves is the per-email total, adjusted after commit. |
| **VIII. End-to-End Acceptance** | PASS | See the block below. |
| **IX. Request Throttling** | PASS | No new throttle class; the new spec file still claims its own `CLIENT_SUBNETS` entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | Both routes are server-rendered entry points; all four mutations (create, edit, deactivate/reactivate, remove award) are `"use server"` actions that authorise themselves — hiding the remove button is not enforcement. Activity rows carry a visitor email, so failures on that page log ids, never row content. |
| **XI. Append-Only Ledger** | PASS | Adding a column is not editing history. The column is written **only on INSERT** — a backfill is forbidden by XI and would abort on the `BEFORE UPDATE OR DELETE` trigger anyway. The reversal reuses `ADMIN_ADJUSTMENT`, one of the four closed sources, so no fifth source and no amendment. Double-removal is refused **by the unique index**, which is XI's own "enforced by the database, never by a read-then-write". |
| **XII. Visitor-earned points** | PASS, **with one trap named** | XII requires the **ledger** to show the original entry and its correction both. FR-186 requires the **Activity list** to hide a reversed award. Those are different surfaces and only stay compatible if the exclusion lives in the Activity query. Putting it in a shared repository or DTO filter would silently break the ledger view — recorded here because it would not fail a test. |

**Amendment required: none.** Three things would trigger one and are all out of scope: caching any
booth surface, introducing a fifth ledger source, or adding a second reader of a tenant
transaction amount. Note also that "no awarded-point totals" is **FR-124's product decision, not a
constitutional one** — XI's aggregate ban is about money, and the leaderboard is itself a point
aggregate. Do not justify the omission by citing XI.

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** Partly, and less than it
      looks. `booth-awards.spec.ts` **never opens a browser** — no scenario takes the `page`
      fixture — so the editor rewrite breaks nothing there. What it does touch is
      `createBooth()` in `__test__/support/staff.ts`, which sends `code: unique("booth")`; if the
      code becomes generated, that helper changes and its 12-plus call sites across
      `booth-awards`, `event-admin` and `staff-rbac` keep working unchanged.
- [x] **New user-visible flows and the scenarios covering them.** Every surface here is new
      behaviour with **zero** existing coverage — no spec navigates to `/admin/booths` at all.
      A new `booth-management.spec.ts` takes `CLIENT_SUBNETS` entry **25** (24, `operator-scan`,
      is the highest in use; `clientIdentity` is typed on that map, so a missing entry is a
      compile error, not a silent pooling). A new file rather than an extension of
      `event-admin.spec.ts`: that file is already 43 KB and holds exactly one browser scenario, so
      the six browser-driven scenarios here would dominate a file that is otherwise an API suite. It covers: the status filter narrowing both the rows
      **and the reported total**, and ignoring an unrecognised value; creating a booth with no
      code field; the override switch round-tripping all three columns and returning them to
      inherited; the Activity list; removing an award; and the double-removal refusal.
- [x] **Is it a bugfix in a covered flow?** No — new behaviour, so the fails-before-the-fix rule
      does not apply. The scenarios are still written before the screens and confirmed red.
- [x] **Does anything change behaviour under `E2E_CACHE_ENABLED=false`?** No. Nothing here is
      cached (Principle VII above), so both modes are identical. Both throttling modes likewise —
      the file needs no skip guard.

**This increment writes the first browser-driven admin *detail* page scenarios in the suite.**
The tenant detail page, its tabs and its header controls have no browser coverage at all — only
the API behind them plus one link assertion on the list. The nearest patterns to copy are
`admin-console.spec.ts:745-764` for driving a `SearchParamSelect` (`getByLabel("Status")` then
`getByRole("option")`, because the control draws no visible label and Base UI's `Select.Value`
renders the raw value) and `event-admin.spec.ts:1044-1058` for `signInAs` — which must wait for
`/\/admin\/tenants/`, since `/admin` is a prefix that redirects.

**Three assertions worth writing because they catch the specific mistakes this increment invites:**

1. `total === items.length` in every filter mode. Filtering after paging leaves the pager
   promising a count it never delivers.
2. After a removal, award the same ticket at the same booth again and expect the **same 409** as
   `booth-awards.spec.ts:187`. That is the assertion that proves `booth_ticket_awards` was not
   touched.
3. The booth words. FR-188 forbids three specific pieces of copy the design carries — a page title
   reading "Tenant Management", a description ending "interacting with this tenant", and a name
   field labelled "Tenant Booth". Asserting the booth wording catches the copy-paste directly.

### Work, by layer

**Migration 000032 — `booth_award_reversal`.** One `ALTER TABLE … ADD COLUMN`, one partial unique
index, one-line permission `VALUES` tuples, and an explicit grant to roles 3 and 5. Three details
that are load-bearing rather than stylistic:

- The permission `VALUES` tuple stays on **one physical line**, and the reason is not the one the
  repo currently gives. `000031`'s comment says the parser's regex "has no `(?s)` flag" — but
  `cmd/api/permissions_test.go`'s pattern contains no `.` at all, so that flag is irrelevant to it
  and `[^']*` matches newlines happily. What actually breaks on a wrapped tuple is the literal
  `\('` and the literal `, ` separators the regex expects. Same conclusion, different mechanism;
  the migration comment is wrong and should not be copied forward.
- The grant is **explicit**. Migration 000019's folder-wide `SELECT` ran once and does not
  retroactively grant folder 6. A route with a permission but no grant is unreachable for
  everyone, Super Admin included, and the seeder guard still passes.
- The seeded `path` is the **registered Echo pattern**, parameters intact
  (`/api/v1/admin/booths/:id/awards`), because `Authorize` matches on `c.Path()`.

The down file reverses in exact order — `role_permissions`, then `permissions`, then
`DROP INDEX IF EXISTS`, then `DROP COLUMN IF EXISTS` — dropping a permission before its grants
fails on the FK.

**Backend — `auth`.** Four small changes, three of them mechanical:

- `ListBooths` gains the two `is_active` lines `ListTenants` already has, in the **WHERE**, so
  `count(*) OVER ()` counts the filtered set; `sqlc generate`; `Service.ListBooths` passes
  `IsActive`; `listBooths` calls the existing `bindStatus`. A frontend-only status filter would
  change the address and return identical rows — the API ignores unrecognised parameters, so it
  fails silently rather than loudly.
- `CreateBooth` stops requiring a code. `generateTenantCode`/`slugify` in `tenant_code.go` become
  a shared generator taking a fallback prefix (`"booth"` instead of the literal `"tenant"`), and
  `CreateBooth` gains `CreateTenant`'s retry-on-`23505` loop against `booths_event_id_code_key`.
  Without this the dialog posts an empty code and every create is refused with
  `{"code":"required"}`.
- The booth **list** projection drops `Points`, and with it the `TotalsByBooth` call (FR-124). The
  detail response keeps the award fields — the header's override flag is exactly
  `award_override !== null`, and Edit needs the rest.
- `validateAward` needs **no change**. It already refuses `0` for `FIXED`, already refuses a limit
  under `INHERIT`/`UNLIMITED`, and already restricts the period to the four stored values — so
  FR-187's "switch on, empty Limit" must send `award_limit_mode: "UNLIMITED"` with
  `award_limit: null`, never `0`.

**Backend — `points`.** Two new routes on the named `staffAPI` group. What the seeder guard
actually keys on is the **named variable** — it carries a second regex matching
`staffAPI.GET("…")` directly in `main.go`, so a `Register*Routes` wrapper is house style rather
than the detection mechanism. A route hung on an inline `e.Group(...)` is what goes unseen, and
the guard then reports green while it goes unchecked:

- `GET /api/v1/admin/booths/:id/awards` — `TenantTransactionsPage`'s shape with
  `l.source = 'BOOTH_AWARD' AND l.booth_id = @booth_id` and
  `NOT EXISTS (SELECT 1 FROM visitor_point_ledger r WHERE r.reverses_ledger_entry_id = l.id)`,
  the same `LATERAL` handle resolution, `count(*) OVER () AS matched`, `ILIKE` over handle and
  email, `ORDER BY created_at DESC, id`.
- `POST /api/v1/admin/booths/:id/awards/:entry_id/reverse` — **POST, not DELETE.** Nothing is
  deleted; an append is what happens, and the file's verb vocabulary has no `DELETE` in it. The
  service does one `repo.Credit` inside `db.InTx` with `Source: ADMIN_ADJUSTMENT`, the negated
  delta, the ticket carried, the acting admin as author, and the new `Reverses` field set.

  **It deliberately does not copy `VoidSale`'s lock-then-check.** There is no row to lock and no
  flag to read. The insert is allowed to hit `23505` on the partial unique index, and that is
  translated to a `409`.

  **`points` cannot recognise a `23505` yet, and the house answer is a fifth local copy.** Principle
  II bars importing `auth`, but this is not a new problem and the codebase has already answered it:
  `event`, `order` and `ticket` each declare their own `const uniqueViolation = "23505"`, and
  `auth` wraps it in an `isUniqueViolation` helper. `points` and `pkg/` handle `pgconn.PgError`
  nowhere. Follow the convention — a local constant and predicate in `points` — rather than
  lifting the shared version into `pkg/db` here. Four copies is a real argument for `pkg/db`, and
  a fifth strengthens it; but that refactor touches four domains and belongs in its own change,
  not inside a booth-management increment.

`AppendLedgerEntry` gains a 14th parameter, `points.Entry` a field, and `Repository.Credit` the
mapping — every existing credit path (sale, award, adjust, void) passes it as NULL. `sqlc.yaml`
needs no edit; its `schema` is the whole `migrations` directory, and a nullable uuid types as
`uuid.NullUUID`.

**A new refusal needs four edits, not one, or the admin never reads it.** The `apperr` constant is
a *string*; the wire code is a separate integer from the mapping in `apperr.go`, mirrored in
`frontend/lib/server/api.ts`, and only then admitted to `SPEAKABLE_CODES` in
`frontend/lib/server/action-result.ts`. Miss any of the four and a correctly-refused second
removal surfaces as "Something went wrong. Please try again." `CodeSaleAlreadyVoided` is the
worked example to follow end to end.

**The Activity row needs its own DTO.** `LedgerEntry` carries the email but no handle, and the
handle is not a column — both existing username-bearing queries resolve it with a
`LEFT JOIN LATERAL` over attendees/ticket_types/orders that picks the same winner
`HandlesForEmails` does (FR-169). The Activity query copies that lateral; a new `BoothAward` type
sits beside `BoothRow` in `types/points/admin.ts`.

**Frontend.** The tenant surfaces are the template throughout, file for file:

| New | Modelled on |
|---|---|
| `booths/page.tsx` (rewrite) | `tenants/page.tsx` — reads `status` separately for the control, passes the whole `Page<BoothRow>` |
| `components/admin/organisation/booth-list.tsx` | `tenant-list.tsx` — `ServerDataTable`, columns with sorting off, `Badge` success/destructive, a `View` link with an sr-only name |
| `components/admin/organisation/booth-form.tsx` | `tenant-form.tsx` — one component for create and edit, bordered header and footer bars, `showCloseButton={false}` |
| `booths/[id]/page.tsx` | `tenants/[id]/page.tsx` — fetch the booth, `notFound()` on failure (**not** the `redirect` the deleted users page used), then `Promise.all` both tabs |
| `components/admin/booth/booth-detail-header.tsx` | `tenant-detail-header.tsx` — plus the override flag; no status badge |
| `components/admin/booth/booth-detail-tabs.tsx` | `tenant-detail-tabs.tsx` |
| `components/admin/booth/booth-activity-table.tsx` | `tenant-sales-table.tsx` — columns as a **function** because the remove action needs callbacks |
| `components/admin/booth/booth-staff-table.tsx` | `tenant-staff-table.tsx` — three read-only columns |
| `services/points/reverse-booth-award.ts` | `void-sale.ts` — the one action shape that calls `revalidatePath`, because a reversal moves a balance and a ranking, not just a row |

Deleted with the users page (FR-182): `booth-staff.tsx`, the already-orphaned `tenant-staff.tsx`,
`staff-manager.tsx`, their tests, `createTenantUser`/`createBoothUser`, the `route-modes.json` pin,
and three entries in the frontend client-component census. `/admin/booths/[id]` gains a pin of its
own as `dynamic`, or `bun run build:check` fails. `check-census.mjs` explains its callback-prop
rule using `booth-staff.tsx` as the worked example and needs a different one.

Four frontend traps, each of which fails quietly rather than loudly:

- **`PERIOD_LABELS` is shared** with the point-settings form, which reads "Once, for the whole
  event / Per day / Per week / Per month". The booth dropdown's wording — "Unlimited (no reset) /
  Daily / Weekly / Monthly" — comes from the **clarification of 2026-09-07**, not from FR-187,
  which fixes only the four stored values and forbids a fifth. Editing the shared map in place
  silently restyles a screen this increment never touched, so the booth dialog gets its own map.
  No test pins either wording.
- **`status` must arrive as `undefined`, never `""`** — `SearchParamSelect` falls back to its
  `__all__` sentinel only on a nullish value, so an empty string leaves the trigger blank.
- **Component tests must mock `useSearchParams`** alongside `useRouter` and `usePathname`. Bun's
  `mock.module` replaces the module for the whole test process, so a missing export surfaces as an
  unhandled error in a *neighbouring* file rather than a failure in the one that caused it. All
  seven tests in `booth-manager.test.tsx` are rewritten in this change.
- **`GET /admin/booths/:id` returns `staff_count: 0` and `points: "0"`** regardless of reality —
  `boothResponse()` omits both, unlike `listBooths`. FR-124 forbids the total anyway; the point is
  not to put a "N staff" line on the header expecting a real number.

**Two inherited limitations, both accepted rather than discovered later.** The booth detail's
tabs share one `query`/`page`/`limit` namespace and keep the active tab out of the URL, exactly as
the tenant page does — so an Activity search re-pages Team & Access, and which tab is open is
neither shareable nor reload-stable. And `ConfirmDestructiveDialog` has no `tone` prop, so a booth
**Reactivate** wears the destructive warning triangle. Tenant reactivation is the only such site
today, which makes booth Reactivate the **second**; the code's own comment sets *three* as the
moment to revisit, so this is the point where a `tone` prop becomes arguable, not required.

`describeAward`, `describeLimit` and `PERIOD_SUFFIX` lose their only production consumer when the
list stops showing award and limit. They do not fail — they simply stop describing anything that
ships, along with their five tests, and go.

### What the contract file did and did not get

`contracts/http-api.md` had drifted several increments behind the branch: the tenant void, both
tenant Overview reads, the `?status` filter and the FR-174 `page`/`limit`/`query` rename all
shipped without touching it, and `grep -i void` over the whole file returned nothing.

**Repaired, because this increment's rows would otherwise reference conventions the file does not
contain:** the booths row's superseded "each override is clearable back to inheriting the event",
which FR-187 replaced; a paging, search and filtering section stating `page`/`limit`/`query`,
clamp-don't-refuse, the response envelope, and `?status`'s three states including that an
unrecognised value is ignored rather than refused; and a note that the two `.../users` routes now
have no console screen behind them.

**Left alone, deliberately:** the missing tenant void and Overview rows. They are real drift and
worth a pass, but they are another increment's omission and repairing them here would mix an
unrelated correction into a change whose diff should be readable as booth management. Recorded so
the choice is visible rather than accidental.

### Post-design constitution re-check

Re-evaluated after the design above. **Still PASS on all twelve principles.** Three points the
design sharpened:

- **Principle VII binds by exclusion here, which is the easy direction to get wrong.** The obvious
  instinct on a new admin list is to reach for `cache.Lists` because every neighbouring list uses
  it. Booths are not on the enumerated surface list, so the correct action is to write no cache
  code at all — and the absence needs a comment, or someone adds it later as an optimisation.
- **The unique index is not a nicety, it is the refusal.** FR-186's double-removal guard and
  Principle XI's "enforced by the database, never by a read-then-write" are the same sentence seen
  from two sides. An application-side "has this been reversed?" check would pass review and fail
  the principle.
- **Principle XII's obligation survives on a surface this increment does not build.** The ledger
  view must keep showing a reversed award and its correction; only the Activity list hides the
  award. Nothing tests that today, which is exactly why it is written down here.

No new violations. **Complexity Tracking remains empty.**

## Increment — Admin user management (2026-09-08)

The spec session of 2026-09-08 added **FR-189** to **FR-197**, revised **FR-191** and **FR-192**,
reconciled **FR-048** and **FR-125** to a typed username, and added acceptance scenarios 15–22 to
User Story 5. This section is the plan for that increment only; everything above it stands.

**This increment closes the gap FR-182 opened and the booth increment widened.** Since 2026-09-07
the console can create no staff account at all — both organisation staff pages were deleted and
their creation moved to a screen that did not exist. That screen is this one.

### What ships

| Surface | State today | After |
|---|---|---|
| `/admin/user-management` | Does not exist | List + 4-step create wizard + edit dialog + delete confirm |
| `/super-admin/user-management` | Does not exist | The SAME surface, wider permission: every event, an **Event** column and filter, **Admin** in the role picker |
| `/super-admin/admins` | `AdminCreator` — a create-only Admin screen, `max-w-md`, one form | **Deleted**, with `admin-creator.tsx` and its test. The last creation-only staff screen; the same argument that removed the tenant and booth ones (FR-182) |
| `GET /admin/users` | Event-scoped; filters `tenant_id`/`booth_id`; returns ids, not names; no last-active; no status filter | Adds `role`, `status`, assignment **names**, `last_active`; excludes soft-deleted |
| `GET /super-admin/users` | Does not exist | Cross-event list, `event_id` filter, event named per row |
| `PATCH /admin/users/:id` + super-admin twin | Does not exist | Edit: identifier, phone, role-and-scope move (FR-193, FR-195) |
| `DELETE /admin/users/:id` + super-admin twin | Does not exist | Soft delete (FR-192) |
| `POST /admin/users` + super-admin twin | Three creates by scope (`tenants/:id/users`, `booths/:id/users`, `gate-keepers`) | One create taking role + scope, so one wizard hits one endpoint |

### Technical Context — delta only

**Storage**: TWO migrations, and the order between them is load-bearing.

- **000033 — `username_only_signin`** *(the 2026-09-08 identity reversal)*: backfills
  `users.username` from the email local part for every row without one, makes it NOT NULL, merges
  `contact_email` into `email` and drops it, drops `users_email_key`, drops the
  `users_exactly_one_identifier` CHECK.
- **000034 — `staff_soft_delete`**: adds `users.deleted_at TIMESTAMPTZ`, nullable, no default.

**000033 runs FIRST**, because 000034's `deleted_at IS NULL` predicate joins user queries that
000033 rewrites. `SCHEMA.md` moves in the same commit as each. No new table, no new infrastructure,
no new dependency.

**The `username` unique index stays FULL, and that is the requirement rather than an omission.**
Making it partial (`WHERE deleted_at IS NULL`) would free a deleted account's username for reuse,
which FR-192 forbids: the ledger still points at the original holder, and handing their sign-in
name to somebody else makes the audit trail read as one person. *(This said "the unique indexes on
`username` and `email`" until 2026-09-08. `users_email_key` is dropped by 000033 — `email` is no
longer unique at all, so there is one index left to get wrong, not two.)* This is the
opposite of the partial-index house style `000032` follows, so it needs saying out loud — the
column comment must carry the reason or a later reader will "fix" it.

**Why the delete is soft at all, recorded because it is not obvious from the screen.** Every
column naming a user as an author is `NOT NULL … ON DELETE RESTRICT`: `tenant_transactions.recorded_by`,
`visitor_point_ledger.created_by`, `uploads.created_by`, `user_roles.user_id`. PostgreSQL refuses
to delete a cashier who has recorded one sale. The alternatives were nulling those columns —
which contradicts FR-113 and weakens Principle XI, so it needs a constitution amendment — or
snapshotting a name onto every authored row. `deleted_at` needs neither and every FK stays
`RESTRICT`.

**No new frontend dependency.** `components/ui/` already has `dialog`, `select`, `input`, `field`,
`label`, `badge`, `tabs`, `switch`, `table` and `data-table/`. The four-step wizard is composition
inside the existing `dialog.tsx` — a stepper primitive would be a new component for one caller.

**One domain, no cross-domain read.** All of it is `internal/auth`: `users`, `user_roles`,
`tenants`, `booths`, `sessions` and `roles` are all auth-owned. `points` is untouched — this is
the first admin console increment that needs no `points` work at all, unlike the booth one.

**Session revocation needs no cache hook, and this was checked rather than assumed.**
`session.go:30` records that Redis *may* cache a session and deliberately does not, because
resolving the actor already costs the round trip a cache would save. So FR-026's "PostgreSQL and
cache in the same operation" has no cache half to satisfy: `DeleteUserSessions` inside the
transaction *is* the whole revocation, exactly as `ResetPassword` already does it
(`lifecycle.go:206-218`). No `AfterCommit` hook, and no Principle IV/XI tension to resolve.

**Deactivate keeps behaving differently from delete, deliberately.** `SetUserActive` does NOT end
sessions — its comment explains that the middleware resolves `UserIsActive` on every request, so
the next one is refused anyway, and one mechanism checked in one place beats two. Delete and the
role-move DO end them, because neither is a flag the middleware already reads.

**Unknowns**: none. One was open — which identifier field the edit dialog shows — and it was
resolved twice on 2026-09-08: first by [research.md](./research.md) decision 8 (render it
conditionally), then by withdrawing the condition entirely. FR-007 now puts **every** role on a
username and removes `contact_email`, so the field is always Username and decision 8 is superseded.

**That reversal adds migration 000033 to this increment, ahead of the soft-delete one.**
`users.username` becomes NOT NULL and gains a
value for every existing Super Admin, derived from their email local part; `users.email` loses its
UNIQUE and stops being a credential; `contact_email` is dropped after its data merges into `email`;
and `users_exactly_one_identifier` is dropped. It is **breaking for existing Super Admins** — their
password still works but what they type to sign in changes, and nothing emails them (A-17).

### Constitution Check — re-run against v8.0.0

| Principle | Verdict | How this increment satisfies it |
|---|---|---|
| **I. Modular Monolith** | PASS | No new domain. Every table this touches is already owned by `internal/auth`. |
| **II. Domain Isolation** | PASS | Nothing imports `points`, and `points` imports nothing here. The assignment names come from `tenants`/`booths`, which `auth` already owns and already joins for the tenant and booth lists. |
| **III. DTO Isolation** | PASS | `StaffResponse` gains fields; no `sqlc` row reaches the wire. The create response keeps disclosing the password exactly once (FR-045) and gains nothing else. |
| **IV / XI (transaction integrity)** | PASS, **and cheaply** | The move and the delete each do their writes plus `DeleteUserSessions` in one `db.InTx`. No Redis call and no gateway call inside, because there is no session cache to call (`session.go:30`). |
| **V. Payment Gateway** | N/A | No money anywhere in this increment. |
| **VI. Guest-First MVP Scope** | PASS | Inside the 6.8.0 carve-out; no guest-facing route changes. |
| **VII. Cache** | PASS **by not caching** | The cacheable surfaces are a closed enumeration and `users` is absent from it. The list gets **no cache layer and no invalidation hook**; adding one would need an amendment, not a review. |
| **VIII. End-to-End Acceptance** | PASS | See the block below. |
| **IX. Request Throttling** | PASS | No new throttle class. The new spec file claims `CLIENT_SUBNETS` entry **26**. |
| **X. Frontend Rendering & Data Boundary** | PASS, **with the trap named** | Both pages are server-rendered; every mutation is a `"use server"` action that authorises itself. FR-189 says this explicitly: an Admin's row controls render unavailable AND the API refuses the write regardless of what the screen drew. Greying a button is not enforcement, and this is the one increment where the requirement says so in its own text. |
| **XI. Append-Only Ledger** | PASS | Nothing here writes the ledger. The soft delete exists **because** of XI — a hard delete would have to null `visitor_point_ledger.created_by`, and an entry that no longer names its author is what FR-113 and XI forbid. |
| **XII. Visitor-earned points** | N/A | No visitor and no point movement in this increment. |

**Amendment required: none.** Two things would trigger one and are both out of scope: caching any
user surface, and making the identifier indexes partial so a deleted account's username can be
reissued.

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** Yes, and this is the
      risk in the increment. `__test__/support/staff.ts` arranges every operator the suite uses
      through `POST /admin/tenants/:id/users`, `POST /admin/booths/:id/users` and
      `POST /admin/gate-keepers`. Those three endpoints are consolidated into one
      `POST /admin/users`. **They MUST NOT be deleted in this change**: `booth-awards`,
      `tenant-pos`, `staff-rbac`, `event-admin` and `operator-scan` all arrange through the
      helper, and rewriting the helper and the screens in one commit means a failure cannot be
      told apart from a broken fixture. The new endpoint lands first, the helper moves to it in
      the same change, and the three old routes are retired in a **separate** one.
- [x] **New user-visible flows and the scenarios covering them.** Every surface is new with zero
      existing coverage — no spec navigates to `/admin/user-management`, and `/super-admin/admins`
      has none either. A new `user-management.spec.ts` takes `CLIENT_SUBNETS` entry **26**
      (25, `booth-management`, is the highest in use; `clientIdentity` is typed on that map, so a
      missing entry is a compile error rather than silent pooling). It covers spec scenarios
      15–22: the delete surviving a cashier with sales, the move keeping the username and killing
      the session, the unsubmittable role-without-assignment, an Admin's own row editable while
      another Admin's is not, a Super Admin editing an Admin and being refused their own delete,
      generate-then-cancel leaving the old password alive, generate-then-save killing it, and the
      username-collision refusal.
- [x] **Is it a bugfix in a covered flow?** No — new behaviour, so the fails-before-the-fix rule
      does not apply. The scenarios are still written first and confirmed red.
- [x] **Does anything change behaviour under `E2E_CACHE_ENABLED=false`?** No. Nothing here is
      cached, so both modes are identical, and both throttling modes likewise — no skip guard.

**Three assertions worth writing because they catch the mistakes this increment invites:**

1. **Delete a cashier who has recorded a sale, then read the tenant Overview.** The sale must
   still be there and still name them. This is the assertion that proves the delete is soft; a
   hard delete would have failed at the FK instead, which is a different and much louder failure.
2. **Move a Game Master to a tenant, then replay their old session.** It must be refused. The
   move is the only write in this increment whose session-ending half can be dropped without any
   test noticing — the screen looks right either way.
3. **Sign in as an event Admin and `PATCH` another Admin directly, bypassing the screen.** It must
   be refused. FR-189's controls are drawn unavailable, so a UI-only test passes against an API
   that permits it.

### Work, by layer

**Migration 000034 — `staff_soft_delete`** *(this section said 000033 until 2026-09-08, when the
identity reversal took that slot; both files are new — the repo tops out at `000032` — so nothing
is renamed on disk, and this one runs second)*. One
`ALTER TABLE users ADD COLUMN deleted_at
TIMESTAMPTZ`, no index (no read filters on it beyond `IS NULL`, which every user query gains and
which the `username` unique index already serves for the identifier path — `email` has none after
000033), and
the permission `VALUES` tuples for the new routes — each on **one physical line**, per the
house rule `000031` and `000032` both follow. Grants are explicit to roles 3 and 5; folder 6's
original `SELECT` ran once and does not retroactively grant a permission added later.

**Backend (`internal/auth`).**

- `deleted_at IS NULL` joins **every** existing user read — the roster, `listStaff`, sign-in,
  actor resolution, and the tenant/booth Team tabs. Missing one leaves a deleted account able to
  sign in, which is the failure mode this column exists to prevent.
- `POST /admin/users` — one create taking `{ role, tenant_id | booth_id | none, username,
  display_name, email, phone }`. `CreateUserRequest` already carries a typed `Username`
  (`lifecycle_handler.go:52`), so FR-194 needs no change there; the role and scope are what is new.
- `PATCH /admin/users/:id` — identifier, phone, and the role-and-scope move. The move rewrites
  `user_roles` and calls `DeleteUserSessions`, both in one `db.InTx`.
- `DELETE /admin/users/:id` — sets `deleted_at`, deletes sessions, same transaction.
- `listStaff` gains `role` and `status` filters and returns assignment **names** and `last_active`
  from `sessions`. The status filter follows the tenant and booth precedent exactly: absent means
  all, an unrecognised value is **ignored not refused**, and the predicate runs in SQL beside the
  search so `total` counts the filtered set.
- Super Admin twins under `/super-admin/users`, taking an explicit `event_id` where the Admin's
  version reads it from the credential — the shape FR-043 and the contract already describe.
- **The refusals FR-189 and FR-197 require are handler-level, not middleware-level**, because they
  depend on the *subject's* role and on whether the subject is the caller. The permission tree
  cannot express "any Admin except yourself".

**Frontend.**

- `app/(admin)/admin/(workspace)/user-management/page.tsx` and the `(super-admin)` twin, both
  server components reading through `adminFetch`. **The super-admin page needs `await connection()`**
  — `admins/page.tsx` carries a long comment explaining why: the Super Admin console has no
  `BrandedWorkspace` wrapper to opt the subtree out of prerendering, so without it Next prerenders
  the route, the API answers 401, and the **build** dies. Any new super-admin page reading through
  `adminFetch` needs the same line.
- One shared `components/admin/users/` tree, rendered by both pages with a permission prop. Not
  two implementations — FR-191 says so, and FR-036's five sign-in screens are the precedent.
- Every new `"use client"` file goes in the census in `frontend/AGENTS.md`;
  `scripts/check-census.mjs` compares it against the tree and exits non-zero on disagreement.
- `services/admin/staff.ts` gains the edit and delete actions and loses `createAdmin` when
  `/super-admin/admins` goes.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gains the new routes and **loses the note it
carries today** — the paragraph beginning "The two `.../users` routes above have no console screen
behind them", which records the accepted gap this increment closes. Leaving it would leave the
contract asserting the opposite of what ships.

What it does **not** get: a request/response body for every route. The file is a route-and-purpose
table, not a schema dump; the three fields the edit takes are named because the identifier one is
conditional, and that is the part a reader gets wrong.

### Post-design constitution re-check

Unchanged from the pre-design check above: **PASS on all twelve, no amendment required.** The
design added no cache, no domain, no ledger source and no second reader of a transaction amount.
The one thing worth re-stating after design is Principle X: three of the eight acceptance
scenarios assert an API refusal rather than a hidden control, because FR-189 and FR-197 are
authorisation rules whose screen half is a courtesy.

## Increment — The create wizard ends at Confirm (2026-09-09)

The spec session of 2026-09-09 added **FR-210**, annotated **FR-045**, and retired the earlier
statement that the post-creation screen "shrinks to confirming the username". This section is the
plan for that increment only; everything above it stands.

**It is a frontend-only increment.** No migration, no endpoint, no DTO, no dependency. That is
worth stating up front because every increment above it moved the database, and a reader skimming
for the schema change here will not find one.

### What ships

| Surface | State today | After |
|---|---|---|
| The wizard after a successful **Create User** | A fifth screen: "The account is created and can sign in now", a readonly Username field, a destructive password warning, and a **Done** button | The dialog **closes**. A toast reads "User created" over "`<username>` can sign in now." The roster refreshes exactly as it already does |
| Account Settings step (`GeneratedPasswordField`) | Muted caption — "A secure password has been generated for this user." plus " Copy it to continue." while unlocked | The drawing's **destructive** warning: "Warning: Ensure you copy this password. It will not be shown again." (node 1439-3886) |
| `createdUsername` state | Drives that screen, the suppressed step counter in the header, and the footer's single **Done** button | **Gone.** Success calls `reset()` then `onCreated()`; the footer is unconditionally Back / Next-or-Create |
| A **failed** create | Dialog stays open on Confirm carrying `message` | Unchanged, and now load-bearing — it is the only branch that keeps the dialog |
| `user-management.spec.ts` | Opens the wizard to measure its layout at 320/375/768px and nothing else | Gains a scenario that walks all four steps and asserts closed + toast + new roster row |

### Technical Context — delta only

**Storage**: none. No migration, so no `SCHEMA.md` companion commit.

**Backend**: none. `POST /admin/users` and its super-admin twin are unchanged, and the create
response still discloses the initial password exactly once — FR-045's server half was never what
this increment touches.

**No new dependency, and no new wiring.** `sonner` is a dependency already and `<Toaster
position="top-center" richColors closeButton />` is mounted for the whole staff shell at
`components/layout/staff-theme.tsx:43`. `GeneratedPasswordField` in this very tree already calls
`toast.success` on copy, so the surface being changed is itself the proof the toast renders here.

**No census entry moves.** `scripts/check-census.mjs` compares `frontend/AGENTS.md` against the
`"use client"` tree and exits non-zero on disagreement — but this increment adds and deletes no
file. Both components are already client components and stay that way.

**No `CLIENT_SUBNETS` entry.** The new scenario lives in the existing `user-management.spec.ts`,
which already holds entry **26** (`__test__/support/env.ts:389`). A new spec file would have
needed one; extending an existing file does not, and putting the scenario anywhere else would have
cost an entry for no reason.

**Unknowns**: none. The one open question — where the retired screen's warning goes — was settled
against the drawing rather than by argument: node 1439-3886 already draws it under the password
field, in the destructive colour, and the code carries a neutral caption there instead. The design
was re-read on 2026-09-09 rather than recalled from the 2026-09-08 session, because that session
recorded the caption and the node now shows the warning.

**The trap this increment sets, named because it is invisible on screen.** `submit()`'s success
path must call `reset()` as well as `onCreated()`. Today `finish()` does both and the **Done**
button is what invokes it; deleting the screen deletes the only caller. Drop `reset()` and
everything still looks correct — the dialog closes, the toast fires, the row appears — until the
admin presses **Add user** again and lands on Confirm, holding the previous person's name, role and
a password that belongs to an account that already exists.

### Constitution Check — re-run against v8.1.0

*(v8.0.0 in the increment above; 8.1.0 added Principle VIII's "Who runs what" and left the other
twelve untouched. Principle XIII is listed because the table above it predates it.)*

| Principle | Verdict | How this increment satisfies it |
|---|---|---|
| **I. Modular Monolith** | N/A | No Go code changes. No domain gains or loses anything. |
| **II. Domain Isolation** | N/A | Same reason. Nothing crosses a domain because nothing touches one. |
| **III. DTO Isolation** | PASS | No DTO changes. The create response is read exactly as it already is — the increment consumes `credential.username`, a field the contract already publishes. |
| **IV / XI (transaction integrity)** | N/A | No write path, no transaction, no cache call, no gateway call. |
| **V. Payment Gateway** | N/A | No money. |
| **VI. Guest-First MVP Scope** | PASS | Admin console only; no guest-facing route is touched. |
| **VII. Cache** | PASS **by not caching** | `users` is not on the enumerated cacheable surfaces and gains nothing here. No invalidation hook, because there is nothing to invalidate. |
| **VIII. End-to-End Acceptance** | PASS | See the block below — this is the substantive row. |
| **IX. Request Throttling** | PASS | No new throttle class and no new spec file, so no new `CLIENT_SUBNETS` entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | The wizard is already `"use client"` inside a server-rendered page, and `createUser` remains the `"use server"` action that authorises itself. Removing a screen moves no data across the boundary and removes no refusal — the retired screen enforced nothing. |
| **XI. Append-Only Ledger** | N/A | Nothing writes the ledger. |
| **XII. Visitor identity** | N/A | No visitor, no points. |
| **XIII. The Session Is the Authority** | N/A | No session is created, read, cached or ended. The created account's own sessions do not exist yet. |

**Amendment required: none.** Nothing here asks for relief from any rule.

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** *Partly, and the shape of
      the gap matters.* `user-management.spec.ts:541` opens this wizard — but only to measure that
      it fits a phone at 320 and 375px and that its step labels return at 768px. It never advances
      a step and never submits. So the flow is covered at its first screen and nowhere after, which
      means the behaviour being changed is entirely outside what the suite currently sees.
- [x] **New user-visible flows and the scenarios covering them.** One new scenario in the existing
      `user-management.spec.ts`, reusing `CLIENT_SUBNETS` entry 26 and the `anEventWithACashier`
      /`signInAs` helpers the file already uses. It walks Basic Info → Role & Access → Account
      Settings (copying the password) → Confirm → **Create User**, then asserts the dialog is gone,
      the toast names the account, and the roster carries the new row.
- [x] **Is it a bugfix in a covered flow?** No — a deliberate behaviour change. The fails-first
      discipline still applies in a specific form worth naming: the scenario is written and
      confirmed **RED against the current code**, where it fails because the dialog is still open
      showing the retired screen. A scenario authored after the screen is deleted can pass without
      ever having observed the change.
- [x] **Does anything change behaviour under `E2E_CACHE_ENABLED=false`?** No. Nothing here is
      cached, so both modes are identical. Both throttling modes likewise — no skip guard, no
      `retryOn429`.

**Three assertions worth writing because they catch the mistakes this increment invites:**

1. **Press Add user again after a success.** The wizard must open on **Basic Info** with empty
   fields. This is the only assertion that observes `reset()`, and dropping `reset()` is the one
   mistake here that leaves every visible symptom looking correct — see the trap named above.
2. **Assert the toast's TEXT, not merely that the dialog closed.** The dialog closes on Escape and
   on Cancel too, so "no dialog" is satisfied by an abandoned wizard. The toast is what
   distinguishes a create that happened from one that did not.
3. **Assert the warning on Account Settings and that Next is still refused before copying.** The
   caption being replaced is the same `<p>` that carries the " Copy it to continue." hint, so a
   careless replacement deletes the gate's only affordance while leaving the gate itself in place —
   a Next button that is disabled for no stated reason.

### Work, by layer

**Frontend, and nothing else.**

- `components/admin/users/create-user-wizard.tsx` — delete the `createdUsername` state and its
  line in `reset()`, the header's conditional step counter, the success branch (the
  `space-y-3` block), and the footer's `createdUsername ? … : …` split, which collapses to the
  Back / Next-or-Create row it already contains. `submit()`'s success path calls `reset()` and
  `onCreated()` and raises the toast; `finish()` goes with the button that called it. The doc
  comment's account of a post-creation screen is rewritten rather than left — it is the file's own
  explanation of a shape that no longer exists.
- `components/admin/users/generated-password-field.tsx` — the caption `<p>` becomes the drawing's
  warning in `text-destructive`. The " Copy it to continue." hint folds into it: the warning
  already says to copy, and two sentences telling the reader to copy is what the design replaced.

  **The component also LOSES its `taken` prop, which this section did not foresee.** That prop
  existed only to append the hint while the step was locked. Once the warning is unconditional —
  and it must be, because the password is unrecoverable whether or not it has been copied — the
  field has nothing left to say about `taken`, and an unused destructured prop is a lint failure
  rather than a stylistic choice. The gate was always the caller's: `answered.password` reads the
  wizard's own state. The caller and the field's test drop the prop with it.
- `components/admin/users/create-user-wizard.test.tsx` — add: closes and toasts on success; opens
  clean on the next Add user; keeps the dialog open, with its reason, when the create fails.

  **This section originally said "there is nothing to adapt: the suite never asserted on the
  retired screen". That was WRONG, and the correction is the useful part.** Two existing tests
  fail against the change and both should: `confirms the username without repeating the password`
  drove the wizard to the retired screen and asserted its readonly username field and its
  `/cannot be shown again/` warning — it is deleted, its surviving half (the secret is not
  repeated after the account exists) folded into the new "returns to an empty Basic Info" test,
  because that property outlives the screen that used to hold it. And `generates the password on
  the Account Settings step` asserted the neutral caption by its text, so it moves to the warning.
  The mistake was trusting a grep for the screen's *other* sentences.

  One further adaptation the plan did not predict: Bun pins a `mock()`'s type to its initial
  implementation, so the shared `createUser` mock had to be annotated `Promise<NewUserResult>`
  before `mockImplementationOnce` could return a failure outcome.
- `components/admin/users/generated-password-field.test.tsx` — assert the warning's wording, its
  destructive treatment, and that it SURVIVES a copy. The copy-gate's refusal is asserted in the
  wizard's own file, where the state that drives it lives — it was never this component's.
- `frontend/__test__/specs/user-management.spec.ts` — the new scenario described above.
- `specs/027-event-rbac-visitor-points/quickstart.md` — scenario 10's "Finish the wizard" row,
  which still describes the password appearing at the end of the wizard. It was already stale
  against the 2026-09-08 reversal and is now wrong twice over.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets **nothing**, and the absence is the record:
no route, request field, response field or permission changes in this increment. The username the
toast names is `credential.username`, which the create response already returns and the contract
already documents. A reader who expects an increment to move the contract should stop looking here.

### Post-design constitution re-check

Unchanged from the pre-design check: **PASS on all thirteen, no amendment required.** Design added
no cache, no domain, no ledger source, no session mechanism and no endpoint. The only row that
moved from "N/A" thinking to a real obligation is Principle VIII, and it moved because the flow
turned out to be uncovered past its first screen rather than because the change is large.

## Increment — Point Management (2026-09-09)

The spec session of 2026-09-09 added **FR-211 to FR-219**, withdrew **FR-068** and **FR-079**,
revised **FR-066, FR-073, FR-074, FR-080, FR-085, FR-087, FR-103, FR-119** and inverted **A-23**.
This section is the plan for that increment only; everything above it stands.

**It is the widest increment since the feature's first, and unlike the three above it, it MOVES
THE DATABASE.** Migration `000039`, a `SCHEMA.md` companion commit, a new table, a dropped column,
sqlc regeneration, a changed wire payload, two rewritten screens and a re-parented route. A reader
who skims the last increment's "frontend-only, no migration" and assumes the same here will be
wrong about every layer.

### What ships

| Surface | State today | After |
|---|---|---|
| Tenant pricing | One rule: `floor(amount ÷ step) × pointsPerStep`, in two columns | Two modes in **one JSONB document**, `event_point_settings.tenant_rule`. `MULTIPLY` is that rule; `CONDITIONS` is a rule list resolved by **highest matching reward** (FR-213). Both branches persist; `mode` selects |
| The settings table | `event_point_settings`, holding `username_prefix` among the point rules | **Same name, kept deliberately.** `username_prefix` **moves to `events`**, leaving every remaining column a points setting (clarification of 2026-09-09) |
| Minimum transaction | A column, a validator, a wire field on scan, an API refusal, a disabled submit | **Gone at every layer.** Any positive amount is accepted; `0` and negative are refused as malformed (FR-080 revised) |
| Social-media settings | Nowhere — spec 028 named a setting and no surface | Two columns on `event_point_settings`, seeded, validated, edited here (FR-216). Spec 028 reads them |
| `/admin/point-settings` | One `max-w-xl` form of seven fields | **Point Management**: three cards, a mode toggle, a rule table, an explicit Apply/Discard bar (FR-217) |
| Admin sidebar | Leaderboard Management, Tenant Management, Booth Management, Branding · System: User Management, Points, Points history, Your password | FR-218's list: …, **Event Management** · System: User Management, **Point Management**, **Visitor History**. Branding and Your password leave the rail |
| `/admin/brand` | The branding page | Re-parented to `/admin/event`; the old path stops being a live entrance |
| Handle prefix | Editable on the point settings form | **Column kept, editor removed** (FR-219). A recorded gap, not a deletion |

### Technical Context — delta only

**Storage**: migration **`000039_point_management`** — `000038_repair_in_place_permission_seeds`
is the current head. It moves `username_prefix` to `events`; adds `tenant_rule` JSONB,
`social_points_per_upload` and `social_upload_limit`; **copies `step_amount` and `points_per_step`
into the document**; then drops those two, `min_transaction_amount` and `username_prefix`. **The
up-file order is load-bearing** — two steps read columns a later step drops. **`SCHEMA.md` changes
in the same commit**: section 24's columns and its "the multiple rule, and the only rule" comment,
plus the `events` table gaining the prefix.

**The table is NOT renamed.** `event_settings` was considered and rejected — the name is what
carries Principle XI's severability signal, and moving the one column that did not fit is cheaper
than spending it.

**No `tenant_point_rules` table.** The child table planned earlier on 2026-09-09 was withdrawn the
same day (research Decision 12, superseded). One JSONB column replaces it, the mode column and the
two `MULTIPLY` columns.

**The `NOT NULL` backfill is why the three new columns carry defaults.** `ADD COLUMN … NOT NULL
DEFAULT …` populates existing rows in one statement, which is what keeps FR-074's "seeded
complete" true for events that already exist. A nullable column plus a later `UPDATE` would leave
a window in which an event has no configuration — the state FR-074 exists to forbid.

**sqlc**: `backend/internal/points/queries/points.sql` changes, so `pointssql/points.sql.go` is
**regenerated, never hand-edited**. Two queries move: `Settings` and `SaveSettings`. There is no
rule read or rule write; the document rides on the settings row. **`internal/order` regenerates
too** — `order.sql:522` subqueries `event_point_settings.username_prefix` and must read
`events.username_prefix` instead; `internal/testsupport` carries the same subquery.

**`tenant_rule` generates as `[]byte`.** The `pg_catalog.numeric → decimal.Decimal` override in
`sqlc.yaml` maps columns and cannot reach inside a JSONB document, so `repository.go` unmarshals
into a typed struct at its boundary — the place every other row-to-domain mapping already happens.
`payments.raw_response` is the precedent to copy.

**Backend**: `internal/points`, plus a query change in `internal/order` and `internal/testsupport`
for the moved prefix, plus the `events` column in `internal/event`. No new domain and no new
cross-domain import — `cmd/api/architecture_test.go` stays green, and the prefix move **removes** a
reach-across rather than adding one: `internal/order` stops subquerying a points table.

**No new permission rows, and this is worth checking rather than assuming.** The rule set and the
social settings ride on `GET/PUT /api/v1/admin/point-settings`, seeded by
`backend/migrations/000019_rbac_auth.up.sql:332-333`. Event Management re-parents a *page* over the existing `admin/brand`
permissions. Nothing here adds an API route, so nothing here needs a grant — which matters because
a new staff route without a permission row is **dead, not open**, and the grant is never
retroactive.

**No new dependency.** `decimal.Decimal` prices the rules as it prices everything else; the rule
table renders with components already vendored.

**No new `CLIENT_SUBNETS` entry.** The new scenarios extend `event-admin.spec.ts` (entry **22**)
and `tenant-pos.spec.ts` (entry **20**), both of which already hold one. A new spec file would
have cost an entry for nothing.

**Census**: `scripts/check-census.mjs` compares `frontend/AGENTS.md` against the `"use client"`
tree and exits non-zero on disagreement. This increment **adds client components** (the mode
toggle, the rule table) and **moves a route directory**, so the census entry moves with them.
Unlike the last increment, this one cannot skip that step.

**Unknowns**: **none.** The one open item — the social-media limit's period — was **settled on
2026-09-09**: the limit is **daily**, the period is **fixed**, and spec 028's FR-024 is updated to
match. The design states "per day" twice and draws no selector, which is a fixed period rather than
an unstated one. No period column: `PeriodStart(PeriodDay, …)` in
`backend/internal/points/period.go` already supplies the midnight Asia/Jakarta boundary.

**Three traps, named because each one leaves the visible behaviour looking correct.**

1. **`config.go`'s header comment is already a lie, and this increment rewrites the file around
   it.** It says "the amount is a PARAMETER here and a field nowhere… `tenant_transactions` has no
   amount column". FR-090 was revised on 2026-09-02 and `tenant_transactions.amount` has existed
   since. Editing `PointsFor` without fixing the comment above it leaves a file whose own
   explanation contradicts `SCHEMA.md` section 26 — and the next reader trusts the comment.
2. **`PointsFor` must not sort.** The `max` over matching rules is a loop with no early exit. A
   sort plus "take the first" produces the same answer today and reads like precedence, and the
   next person to touch it "corrects" the sort direction.
3. **The migration must copy before it drops.** Step 3 of the up file reads `step_amount` and
   `points_per_step` into `tenant_rule`; step 4 drops them. Reorder them, or omit the copy, and
   every existing event silently reverts to the Rp10.000→10 default — a data loss that presents as
   a migration that ran cleanly. **No mode-switching scenario catches this**, because those start
   from a rule the test itself just set; it needs its own check against an event configured
   *before* the migration ran — quickstart scenario 16.

   *This replaces the trap the earlier draft named — a `PUT` omitting the inactive mode's columns.
   That failure is no longer reachable: both branches live in one document, so there is no payload
   that can drop one and no code path that can forget to write it. Folding the modes together did
   not merely simplify the schema; it removed a class of bug.*

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | How this increment satisfies it |
|---|---|---|
| **I. Modular Monolith** | PASS | Everything backend lives in `internal/points`. No new domain, no new binary. |
| **II. Domain Isolation** | **PASS, and it improves.** | The tenant rule is a column on a table `points` already owns, read only through its repository. Nothing imports another domain. **Moving `username_prefix` to `events` REMOVES an existing reach-across**: `internal/order` and `internal/testsupport` stop subquerying a points table to generate a visitor handle and read a column on `events` instead. |
| **III. DTO Isolation** | PASS | `tenant_rule` is a wire shape in `handler.go`, mapped to and from `points.Settings`. The sqlc `[]byte` does not escape the repository, and the domain struct does not reach the wire. **The JSONB document is the one place a wire shape and a storage shape are deliberately identical** — that is a convenience, not a licence to pass the wire struct into the repository; the mapping stays explicit so the two can diverge. |
| **IV. Transactional Integrity** | **PASS, and it is the substantive row.** | Rule resolution happens in **Go, before `db.InTx` opens** — verified at `service.go:279-291`, where settings are read and `PointsFor` is called before line 294. The save is now a **single `UPDATE`** of one row, which is simpler than the delete-and-reinsert the child table needed and removes the possibility of a half-written rule set. No cache call and no gateway call between `BEGIN` and `COMMIT`. |
| **V. Payment Gateway** | N/A | No money moves. Thresholds are configuration an admin typed, not a payment. |
| **VI. Guest-First MVP Scope** | PASS | Admin console and the tenant till. No guest route is touched; the purchase journey still moves no points (FR-103). |
| **VII. Cache** | PASS, **with one duty to honour** | `event_point_settings` is not on the enumerated cacheable surfaces and gains nothing here. The one cached surface this feature owns — per-email totals and the ranking — is untouched: changing how a sale is *priced* does not change how an awarded point is *counted*. **`events` IS a cached surface, but the prefix does not join its invalidation duty** — verified rather than assumed: no query in the codebase uses `SELECT *`, so a new column reaches no cached DTO, and the prefix's consumer reads it by explicit subquery at ticket issue. No new cacheable surface, and no new invalidation. The duty would attach only if someone later adds the prefix to the public event DTO. |
| **VIII. End-to-End Acceptance** | PASS | See the block below. |
| **IX. Request Throttling** | PASS | No new throttle class, no new spec file, no new `CLIENT_SUBNETS` entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | The page stays server-rendered; the cards are `"use client"` inside it, as the current form already is. `savePointSettings` remains the `"use server"` action that authorises itself. |
| **XI. Append-Only Ledger** | **PASS, and severability gets STRONGER.** | *The amount rule*: the sale amount still reaches exactly one column (`tenant_transactions.amount`) and one reader (the tenant Overview list). **`tenant_rule` stores thresholds an admin typed, not any sale's amount** — that distinction is what keeps it from being a second reader. No ledger entry gains a field, and no point source changes. *Severability*: the rename that would have weakened it was rejected, and moving `username_prefix` to `events` leaves `event_point_settings` holding **nothing but points settings** — so "delete the domains and the tables" is more exactly true after this increment than before it. |
| **XII. Visitor identity** | PASS | `social_upload_limit` is the cap Principle XII calls "the only control on the self-service source", and it is now unambiguous: **a daily allowance**, refilling at midnight Asia/Jakarta (FR-216, settled 2026-09-09). This increment stores and validates it; **spec 028 enforces it atomically**, and that division is stated in FR-216 rather than assumed. Storing a cap is not enforcing one, and nothing here may be mistaken for the enforcement. A daily cap is a weaker per-event bound than a lifetime one — accepted, because it is what the design specifies and because an admin adjustment remains the remedy for abuse. |
| **XIII. The Session Is the Authority** | N/A | No session is created, read, cached or ended. |

**Amendment required: none.** Principle XI's four sources are unchanged — FR-103's "only three"
was a stale sentence corrected against the constitution, not a request for relief.

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** **Yes, and the covered
      part is exactly the part being changed.** `tenant-pos.spec.ts:104` asserts a below-minimum
      sale is refused at the API — that scenario becomes wrong, not merely stale, and must invert
      to assert `Rp1` is accepted. `frontend/__test__/support/staff.ts:254` sends
      `min_transaction_amount` on every `setPointSettings` call, so the helper changes for every
      spec that uses it. The point-settings **screen** is covered nowhere — `grep` for
      `point-settings` across `specs/` returns only that helper.
- [x] **New user-visible flows and the scenarios covering them.** In `event-admin.spec.ts`
      (entry 22): both modes priced end to end, the `max` resolution with several rules matching,
      the empty rule list, a mode switch that preserves both sides, Apply/Discard, and the FR-218
      rail. In `tenant-pos.spec.ts` (entry 20): the inverted minimum scenario. Quickstart
      scenarios 11 to 15 are the manual form of the same checks.
- [x] **Is it a bugfix in a covered flow?** No — a deliberate behaviour change, so the
      fails-first discipline applies in its specific form: **the inverted `tenant-pos` scenario is
      written and confirmed RED against the current code**, where `Rp1` is refused by the floor. A
      scenario authored after the column is dropped passes without ever having observed the change.
- [x] **Does anything change behaviour under `E2E_CACHE_ENABLED=false`?** No. Nothing here is
      cached, so both modes are identical, and likewise both throttling modes — no skip guard, no
      `retryOn429`.

**Three assertions worth writing because they catch the mistakes this increment invites:**

1. **Reverse the rules on screen and re-price the same sale.** The answer must not change. This
   is the only assertion that observes "row order carries no meaning", and a first-match
   implementation passes every other rule test in the suite.
2. **Switch mode, apply, switch back, and read the step amount.** The only assertion that observes
   trap 3 above; every other symptom of that bug looks like a form that did not repopulate.
3. **Record a sale between an edit and the Apply.** It must price by the old configuration. This
   is what distinguishes an explicit-commit form from one that saves per field — and a per-field
   save looks completely correct until two admins edit at once.

### Work, by layer

**Database**

- `backend/migrations/000039_point_management.{up,down}.sql` — the four steps of data-model.md's
  migration section, in that order. The down file reverses them and **says in a comment that
  restoring `min_transaction_amount` restores the column and not the values**.
- `SCHEMA.md` — section 24's table, its "the multiple rule, and the only rule" comment, and the
  `min_transaction_amount` comment, and its `username_prefix` row; the `tenant_rule` document
  documented on that table; and `events` gaining the prefix. Same commit as the migration.

**Backend (`internal/points`)**

- `queries/points.sql` — `Settings` and `SaveSettings` lose `min_transaction_amount`,
  `step_amount`, `points_per_step` and `username_prefix`, and gain `tenant_rule` and the two social
  columns. No table is renamed, so no query changes target. **No rule queries** — the document rides on the row.
  Then `sqlc generate`.
- `config.go` — `Settings` drops `MinTransactionAmount`, `StepAmount`, `PointsPerStep` and
  `UsernamePrefix`, and gains `TenantRule` (a typed struct: `Mode`, `Multiply{Amount, Point}`, `Conditions[]{Operator,
  Amount, Point}`, all `decimal.Decimal`), `SocialPointsPerUpload` and `SocialUploadLimit`.
  `PointsFor` branches on `TenantRule.Mode`: `MULTIPLY` keeps the existing arithmetic against
  `Multiply.Amount`/`.Point`; `CONDITIONS` loops for the maximum matching reward, returning
  `decimal.Zero` when nothing matches. **The file header is rewritten** — see trap 1.
- `settings.go` — `SettingsWrite` follows; `ValidateSettings` drops the minimum's refusal **and the
  prefix's** (`usernamePrefixPattern` and `DefaultUsernamePrefix` leave this package with the
  column) and gains FR-214's, naming `tenant_rule.conditions[i].operator` and friends, and refusing
  an incomplete document (a `mode` whose branch is absent). `SaveSettings` becomes a **single row
  `UPDATE`** — the rule needs no separate write. `SeedEventSettings` relies on the column DEFAULT
  rather than composing a document in Go, so there is one definition of the seeded rule.
- `service.go` — `RecordSale`'s floor check at line 286 becomes a zero-or-negative refusal. The
  `PointsFor` call at 291 is unchanged in shape and now mode-aware by virtue of the settings it
  reads.
- `handler.go` — `ScanResponse` loses `MinTransactionAmount`, and `scan()` loses the settings read
  that existed only to fill it. The settings request and response structs take the new payload
  (contract, above).
- `repository.go` — `Settings` unmarshals `tenant_rule` from `[]byte` into the typed struct, at
  the boundary where every other row-to-domain mapping happens. A malformed document is a repository
  error, not a zero value: silently returning an empty rule would price every sale at zero and look
  like a configuration mistake.
- **`internal/event`** keeps reaching the point settings only through the `SeedEventSettings`
  interface it declares at `service.go:61`, and now owns `events.username_prefix` — its column, its
  validation, and its editor when FR-219's Event Management is built.
- **`internal/order` and `internal/testsupport`** — the visitor-handle subquery moves from
  `event_point_settings.username_prefix` to `events.username_prefix`. `order/repository_test.go:639`
  seeds the prefix through `event_point_settings` and must seed it on `events` instead.
- Go tests: `config_validation_test.go` (the minimum's cases go, FR-214's arrive, including the
  incomplete-document refusal), `point_settings_seed_test.go` (its `MinTransactionAmount.IsPositive()`
  assertion becomes the seeded document and the two social columns), a new table test hammering
  `PointsFor` across both modes — several matches, none, empty, mixed operators, and the
  `15000/19999/20000` rounding trio — and a **round-trip test for the document**: marshal, store,
  read, unmarshal, and assert the decimals are identical. That is the test the child table would
  have got for free from `sqlc`, and it is the one thing JSONB genuinely costs.

**Frontend**

- `types/points/admin.ts` — `PointSettings` follows the payload and **loses `username_prefix`**;
  new `TenantRuleMode`, `TenantRuleOperator` (the five ASCII symbols), `TenantRule` (the nested
  document, mirroring the contract exactly).
- `schema/points/settings.ts` — `settingsProblems` drops `min_transaction_amount` **and
  `usernamePrefix`** (the field is no longer on this payload at all — it moved to `events`), and
  gains the rule and social validations, keyed per rule index so the screen can put each objection
  on its row. The prefix's `^[A-Za-z0-9_-]{1,20}$` rule is not deleted but **relocated**, to
  whatever validates the event form when FR-219's Event Management is built; until then the column
  DEFAULT and its CHECK are the only enforcement, which is sufficient because nothing can write it.
- The rule row's operator select renders `≥` and `≤` for `>=` and `<=`; the **value** is always the
  ASCII symbol. Rendering and storage differ here on purpose, and the mapping lives in one place.
- `services/admin/point-settings.ts` — the new payload. It sends the **whole `tenant_rule`
  document** every time, including the branch the mode does not select: the server refuses a
  partial document rather than merging it (contract), and the screen already holds both because it
  read both.
- `components/admin/settings/` — the form becomes three cards, a mode toggle, a rule table with
  add and per-row delete, and a dirty-state Apply/Discard bar. The minimum and prefix fields go.
- `app/(admin)/admin/(workspace)/point-settings/page.tsx` — title **Point Management**, and the
  `mx-auto max-w-xl` wrapper goes: admin pages fill the workspace (2026-09-04 clarification).
- `app/(admin)/admin/(workspace)/brand/` → `…/event/` — the route move. `/admin/brand` must not
  survive as a second entrance.
- `components/admin/admin-shell.tsx` — FR-218's `LINKS`, exactly. Branding and Your password
  leave; Event Management arrives; Story Management does **not** (no screen).
- `components/layout/sidebar-shell.tsx` — the profile footer card gains an optional password
  destination, **passed as a prop and supplied only by `AdminShell`**. The Super Admin's rail is
  governed by FR-134 and its own list, not FR-218, and giving the shared footer an unconditional
  password link would hand that console two routes to one screen.
- `components/tenant/transaction/transaction-form.tsx` and `visitor-card.tsx` — the minimum and
  its disabled-submit reason go.
- Unit tests: `admin-shell.test.tsx` (its label list is FR-218's and currently asserts three
  labels that no longer exist), `point-settings-form.test.tsx`, `settings.test.ts`,
  `point-settings.test.ts`, `transaction-form.test.tsx`, `visitor-card.test.tsx`.
- `frontend/AGENTS.md` — the census, for the added client components and the moved route.

**Acceptance**

- `__test__/support/staff.ts` — `setPointSettings` drops `minTransactionAmount` and gains the mode,
  the rules and the social values. Its options type makes `minTransactionAmount` **required**, so
  removing it touches **11 call sites across 5 spec files**: `tenant-pos` (5), `operator-scan` (2),
  `booth-awards`, `event-admin`, `user-management` (1 each), plus the helper. This is the
  increment's widest edit and the cheapest one to get wrong quietly.

  **Remove the field rather than accepting and ignoring it.** Keeping it optional would let all 11
  sites compile untouched, at the price of a helper that takes a minimum and silently discards it
  — which is exactly how the next reader concludes the floor still exists.
- `__test__/specs/tenant-pos.spec.ts` — the inverted scenario, written RED first.
- `__test__/specs/event-admin.spec.ts` — the new scenarios listed under Principle VIII.

**Spec-adjacent**

- `specs/028-visitor-leaderboard/spec.md` — FR-037 and FR-039 now point at a surface that exists.
  FR-024's period is the open item; this increment does not settle it and must not appear to.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets a **new payload section** for
`GET/PUT /api/v1/admin/point-settings` — the first time this feature has revised a payload rather
than added a route. It documents the whole-set replace, the both-modes-always-sent rule, the
per-rule refusal shape, and the removal of `min_transaction_amount` from the scan response.

It gets **no new route, and no new permission row**. That absence is the record: an increment this
wide adding zero endpoints is the evidence that the social settings and the rule set were folded
into the configuration that already existed rather than given surfaces of their own.

### Post-design constitution re-check

**PASS on all thirteen, no amendment required** — unchanged from the pre-design check, with two
rows that firmed up rather than moved:

- **Principle IV / XI (transaction integrity)** went from "must verify" to verified: the design
  keeps rule resolution outside `db.InTx` because `RecordSale` already reads settings before it
  opens, so no new round trip lands under the balance row lock.
- **Principle XII** gained a stated boundary it did not have before the design: this increment
  *stores* the submission cap and spec 028 *enforces* it. Writing that down is what stops the cap
  from being assumed enforced by whoever ships the visitor flow.

Design added no cache, no domain, no ledger source, no session mechanism, no endpoint and no
permission. It added one table, three columns, and removed one.

## Increment — Visitor History, read-only (2026-09-10)

The spec session of 2026-09-10 added **FR-221** and amended **User Story 6 scenarios 1, 3, 5 and
7**. This section is the plan for that increment only; everything above it stands.

**It is the NARROWEST increment this feature has had, and the shape of the work is unusual: it is
mostly DELETION.** No migration, no new table, no new column, no new route, no new permission, no
new dependency, no new component. One query gains a join and loses a search term; one screen is
rebuilt on a component that already exists; one dialog and one wire field are removed. A reader who
pattern-matches on the last increment — "it MOVES THE DATABASE" — will over-prepare for this one.

**The screen already exists and already ships.** `/admin/ledger` has been in the rail since
FR-218 (2026-09-09). What it never had was a requirement describing it, which is how it drifted into
a card list with a write dialog while the design drew a read-only table. FR-221 is that requirement
arriving late, and the work is bringing the screen to it.

### What ships

| Surface | State today | After |
|---|---|---|
| `/admin/ledger` | A `max-w-3xl` card list, one `Card` per movement, `ListPagination` | A **`ServerDataTable`** of six columns, filling the workspace, with the shared pager (FR-221) |
| Adjusting a balance | `AdjustDialog` in the page header | **Deleted from this screen.** *(Corrected 2026-09-10: this read "has no screen — accepted, not a gap". FR-223 gives it one, on the LEADERBOARD. Visitor History stays read-only.)* |
| Viewing a proof | A per-row button minting a presigned read | **Deleted from this screen.** Unchanged on the tenant Overview, where `receipt-dialog.tsx` already calls the same route (FR-094) |
| Search | The visitor's `email` **or** the adjustment `reason` | The visitor's **`username` or `email`** (FR-174), placeholder "Search by name or email" |
| Username | Not selected by `ListEventLedger` at all | Joined from `attendees.username` by email, the lateral subquery three queries in `points.sql` already use |
| `source` on screen | "Sale" / "Booth award" / "Adjustment" | "Shopping" / "Game" / "Adjustment" (FR-221). **Story is not rendered** — no source produces it |
| The rule in force, and the reason | Two more lines in the card | A **muted second line in the `ACTIVITY` cell** — the applied rule on a sale, the reason on an adjustment |
| `has_proof` on the wire | Read by the proof button | **Removed** — see the delete-or-keep rule below |

### Technical Context — delta only

**Storage**: **NO MIGRATION.** `000039_point_management` remains the head. `visitor_point_ledger`
already carries every fact the six columns show, and `SCHEMA.md` is untouched — the repository rule
is that it moves with a migration, and there is none. An increment that changes a screen's whole
shape without touching the schema is the evidence that the ledger was modelled correctly the first
time.

**sqlc**: `queries/points.sql` changes, so `pointssql/points.sql.go` is **regenerated, never
hand-edited**. Exactly two queries move — `ListEventLedger` and `CountEventLedger` — and **they must
move together**. Their comment already says why: *"Kept beside it so a filter added to one and not
the other shows up as a count that disagrees with the rows rather than as silently missing pages."*
Changing the search predicate in one and not the other produces a pager that promises rows the
list will not serve.

**The username join is COPIED, not invented.** `points.sql` already reaches `attendees.username` by
email through a lateral subquery in three places — the leaderboard, the booth Activity list and the
tenant sales list. `ListEventLedger` gets the fourth instance of that exact shape, and
`COALESCE(h.username, '')::text` is what keeps sqlc typing it non-nullable.

**Backend**: `internal/points` only. No new domain, no new cross-domain import,
`cmd/api/architecture_test.go` stays green.

**No new permission row, and no new route.** `GET /admin/ledger` and its `ledger.read` grant already
exist. `POST /admin/points/adjust` and `GET /admin/ledger/:id/proofs` are **untouched** — only their
callers change. This matters more than usual here, because the increment *removes* two console
affordances: if a later change tries to restore one, the endpoints and grants are still in place and
nothing needs re-seeding. A staff route without a permission row is dead rather than open, and the
grant is never retroactive — so leaving them alone is the cheap, correct choice.

**No new `CLIENT_SUBNETS` entry.** The new scenarios extend `event-admin.spec.ts` (entry **22**),
which already holds one.

**Census**: `frontend/AGENTS.md` lists `components/admin/ledger/` with two entries. `adjust-dialog.tsx`
**leaves the census** with the file. `ledger-table.tsx` **stays on it** but its justification changes —
it no longer holds state or a transition, and what earns `"use client"` is the render functions in its
column definitions, which cannot cross the server boundary. `leaderboard-table.tsx`'s entry already
records exactly that transition and is the wording to follow. `scripts/check-census.mjs` exits
non-zero on disagreement, so this is not optional.

**No new dependency.** `ServerDataTable`, `createColumnHelper`, `SearchParamInput`, `initialsOf` and
the pager are all vendored and all already used by `booth-activity-table.tsx`.

**The page-size selector costs nothing.** The design's "Show 8" is already implemented —
`data-table-pagination.tsx:230` renders `Show {pageSize}` behind `aria-label="Rows per page"`. It
arrives with `ServerDataTable` and must not be rebuilt.

**Unknowns**: **none.**

**Three traps, named because each leaves the visible behaviour looking correct.**

1. **`ListEventLedger` and `CountEventLedger` drift apart.** The search predicate lives in both. Add
   `username` to the list and forget the count, and the header reads "50 movements" over a table that
   can only ever show the ones matching an email — the pager offers pages that come back empty. It
   presents as a paging bug, not a search bug, and the tell is that it only appears when the box has
   text in it.
2. **`manualPagination` on a hand-rolled table.** `ServerDataTable` sets it, `pageCount`, and the
   page state as one unit precisely because getting it wrong pages *the page the server already
   chose* — 8 rows of 8, with a pager that claims 50. Building the table on bare `DataTable` to "keep
   it simple" is how that happens. Use `ServerDataTable`.
3. **Deleting `AdjustDialog` while leaving `readListPage`'s `email` parameter behind.** The `email`
   filter is an EXACT match the screen sets when an admin opens one visitor, and it is separate from
   `query` on purpose (`ledger.go:29-34`). It has no control of its own on this screen and never
   did — it arrives from a link. Removing it along with the dialog silently breaks the only path
   that opens one visitor's history, and nothing on the page looks different.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | How this increment satisfies it |
|---|---|---|
| **I. Modular Monolith** | PASS | One query change in `internal/points`. No new domain, no new binary. |
| **II. Domain Isolation** | PASS | The username join reads `attendees` — the same table `points` already joins in three queries — through its own repository. Nothing imports another domain. |
| **III. DTO Isolation** | PASS | `LedgerRow` gains `Username`; the handler maps it to the wire struct as it maps every other field. `has_proof` leaves both. No sqlc type escapes the repository. |
| **IV. Transactional Integrity** | **N/A, and worth saying why.** | This increment writes NOTHING. It is a read path end to end — no `db.InTx`, no quota lock, no balance row touched. It is the first increment of this feature with no write at all. |
| **V. Payment Gateway** | N/A | No money moves. |
| **VI. Guest-First MVP Scope** | PASS | Admin console only. No guest route is touched. |
| **VII. Cache** | PASS | The ledger is **not** a cached surface and gains nothing here. The one cached surface this feature owns — per-email totals and the ranking — is untouched: this increment reads history and never writes a point. No new cacheable surface, no new invalidation duty. |
| **VIII. End-to-End Acceptance** | PASS | See the block below. |
| **IX. Request Throttling** | PASS | No new throttle class, no new spec file, no new `CLIENT_SUBNETS` entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | The page stays a **server component** — the filters live in the address, so the read stays on the server and a filtered view is shareable. `ledger-table.tsx` is `"use client"` only for its column render functions. Removing `AdjustDialog` removes the page's only `"use server"` write action; nothing replaces it. |
| **XI. Append-Only Ledger** | **PASS, and this is the substantive row.** | *No entry is written, updated or deleted by anything in this increment.* The two console affordances that DID write — the adjustment and, indirectly, nothing else — move to surfaces that append compensating entries exactly as before (FR-184, FR-186). **The amount rule holds**: the sale amount still reaches one column and one reader, and this screen shows no figure derived from it. `applied_step_amount` and `applied_points_per_step` appear on screen, and they are **configuration an admin typed**, not any sale's amount — the same distinction `tenant_rule` was cleared under in the last increment. |
| **XII. Visitor identity** | PASS | The screen displays `attendees.username`, the display handle, beside the address that keys the balance. It creates no identity, grants no access and enforces no cap. |
| **XIII. The Session Is the Authority** | PASS | The event is taken from the session and is not addressable (FR-109), which is what makes another event's ledger unreachable rather than merely unlinked. |

**Amendment required: none.** No principle is stretched; two are satisfied more cleanly than before,
because the increment removes writes rather than adding them.

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** **The API is covered; the
      SCREEN is not.** `event-admin.spec.ts:826, 848, 863` read `/admin/ledger` through the
      `ledgerEntries` helper at `support/staff.ts:395`, and adjustment is exercised at
      `event-admin.spec.ts:451` against `POST /admin/points/adjust`. **No spec navigates to the page** —
      `grep` for a `goto` at `/admin/ledger` across `__test__/` returns nothing. That is the good news
      for the deletion and the bad news for the rewrite: removing `AdjustDialog` breaks no coverage
      *because there is none*, and FR-110 to FR-114 stay verified at the API throughout.
- [x] **New user-visible flows and the scenarios covering them.** In `event-admin.spec.ts` (entry 22),
      the screen gets its first UI coverage: the six columns present with a sale, an award and an
      adjustment on the page; the search matching a username and an email and **not** matching a
      reason; the applied rule and the reason each rendering under the right activity; the empty
      state; and the absence of any adjust control or proof action. Quickstart scenarios 17 to 19 are
      the manual form of the same checks.
- [x] **Is it a bugfix in a covered flow?** No — a deliberate behaviour change. The fails-first
      discipline still applies in its specific form: **the search scenario is written and confirmed
      RED against the current code**, where typing a username matches nothing and typing a reason
      matches a row. Authored after the query changes, it would pass without ever having observed the
      change.
- [x] **Does anything change behaviour under `E2E_CACHE_ENABLED=false`?** No. The ledger is not
      cached, so both modes are identical; likewise both throttling modes — no skip guard, no
      `retryOn429`.

**Three assertions worth writing because they catch the mistakes this increment invites:**

1. **Search for a word that appears only in an adjustment's reason.** It must return NOTHING. This is
   the only assertion that observes the search set actually narrowed; every other search test passes
   against the old predicate too.
2. **Search with the pager visible, then read the total.** The count and the rows must agree. This is
   the only assertion that observes trap 1, and it needs more than one page of data to fail.
3. **Put a sale, a booth award and an adjustment on one page, then read the `ACTIVITY` column.** The
   sale shows its applied rule, the adjustment shows its reason, the award shows neither. Three row
   types in one assertion is what catches a second line rendered unconditionally, which looks correct
   on any single-source fixture.

### Work, by layer

**Database**

- **Nothing.** No migration, no `SCHEMA.md` change. Stated rather than omitted, because every other
  increment in this plan has one and its absence is a fact about this design.

**Backend (`internal/points`)**

- `queries/points.sql` — `ListEventLedger` gains the `attendees.username` lateral subquery and
  selects `COALESCE(h.username, '')::text AS username`. Its search predicate changes from
  `email OR reason` to `email OR username`. **`CountEventLedger` takes the identical predicate in the
  same edit** (trap 1). Then `sqlc generate`.
- `ledger.go` — `LedgerRow` gains `Username string` and **loses `HasProof`**. The `LedgerFilter`
  comment above `Query` is rewritten: it currently says the free-text search is *"the visitor's
  address or the reason an admin typed"*, which becomes wrong in this edit and is exactly the kind of
  comment the next reader trusts.
- `handler.go` — the ledger response struct gains `username` and **drops `has_proof`** (line 658 and
  its mapping at 693). `entryProofs` and its route are **untouched**.
- Go tests: `ledger_test.go` — its `HasProof` assertion at line 265 goes; new cases for the username
  join (an entry whose email has an attendee row, and one that does not, which must render an empty
  string rather than fail to scan) and for the changed search predicate, including the negative case
  that a reason no longer matches.

**Frontend**

- `types/points/admin.ts` — `LedgerEntry` gains `username: string` and **loses `has_proof`**.
  `ProofLink` stays: the tenant Overview still uses it.

  **The delete-or-keep rule this increment applies, because it cuts both ways here.** `has_proof` is
  removed and `balance_after` is kept, though both become unread by this screen. `has_proof` exists
  **only to say whether a control should be offered** — keeping it is how the next reader concludes
  the proof action still exists on this surface. `balance_after` is a **ledger fact** (FR-104 requires
  it recorded, FR-106 makes it the reconciliation anchor) and implies no affordance. Remove the field
  that implies a control; keep the field that states a fact.
- `components/admin/ledger/adjust-dialog.tsx` and `adjust-dialog.test.tsx` — **DELETED.**
- `components/admin/ledger/ledger-table.tsx` — rewritten on `ServerDataTable`, taking
  `booth-activity-table.tsx` as its template: `createColumnHelper`, `enableSorting: false` on every
  column, `initialsOf` for the avatar, `emptyContent` for the empty state. Six columns in the drawn
  order. `POINTS` renders the signed delta in the brand accent (`text-primary`), never `destructive` —
  a negative delta is an ordinary correction, not a refusal. The proof button, its `useState`,
  its `useTransition` and its `StatusAlert` all go; so does the `proofsForEntry` import.
- `services/admin/ledger.ts` — **`adjustBalance` is DELETED; `proofsForEntry` STAYS.** Verified rather
  than assumed, and the two go opposite ways: `adjustBalance`'s only caller is `adjust-dialog.tsx`, so
  it dies with the dialog, taking `AdjustInput`, `AdjustResult` and its cases in `ledger.test.ts`.
  `proofsForEntry` has a **second** caller at `tenant-sales-table.tsx:64` — `receipt-dialog.tsx`
  receives `proofs` as a prop and fetches nothing itself — so it stays exactly where it is, in a file
  named for the ledger, serving a tenant screen. Leave it there: the route it calls is
  `/admin/ledger/:id/proofs`, and the module is named after the endpoint rather than the screen.
- `app/(admin)/admin/(workspace)/ledger/page.tsx` — the `AdjustDialog` import and element go; the
  `mx-auto w-full max-w-3xl` wrapper goes (admin pages fill the workspace, 2026-09-04); the standalone
  `SearchParamInput` and `ListPagination` are replaced by the table's own header and pager. **The
  `email` search parameter stays** (trap 3). `PageHeading` keeps the title **Visitor History** and a
  subtitle; the `{page.total} movements` line goes — the pager already says "Showing 1 to 8 of 50".
- Unit tests: `ledger-table.test.tsx` rewritten against the new columns, including the three-row-type
  `ACTIVITY` case and the empty state.
- `frontend/AGENTS.md` — the census: `adjust-dialog.tsx` removed, `ledger-table.tsx`'s justification
  reworded to the render-functions-only form.

**Acceptance**

- `__test__/support/staff.ts` — `ledgerEntries` at line 395 is unchanged in shape; its callers read
  fields that still exist. If a helper asserts `has_proof`, it moves with the field.
- `__test__/specs/event-admin.spec.ts` — the scenarios listed under Principle VIII, the search one
  written RED first. This is where the screen gets its first UI coverage.

**Spec-adjacent**

- Nothing. Spec 028 reads no ledger surface.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets a **revised payload note** for
`GET /api/v1/admin/ledger`: the row gains `username`, loses `has_proof`, and the declared search set
becomes username-or-email. It gets **no new route, no new permission row, and no change to
`POST /admin/points/adjust` or `GET /admin/ledger/:id/proofs`**, both of which keep working exactly
as documented.

That absence is the record. An increment that rebuilds a screen and removes two of its controls while
changing **one** endpoint's response by two fields is the evidence that the capability was never in the
screen — it was in the API the whole time, and what moved was who offers it.

### Post-design constitution re-check

**PASS on all thirteen, no amendment required** — unchanged from the pre-design check, with two rows
that firmed up:

- **Principle IV** moved from "N/A" asserted to N/A verified: the design opens no transaction
  anywhere, because the increment deletes the page's only write action and adds none.
- **Principle XI** gained a stated boundary: `applied_step_amount` and `applied_points_per_step` are
  now rendered on screen, and the design records *why that is not the amount rule leaking* — they are
  configuration an admin typed, not any sale's figure. Writing that down is what stops the next
  reviewer from reading a number beside a sale as a price.

Design added no cache, no domain, no ledger source, no session mechanism, no endpoint, no permission,
no table and no column. It removed one dialog, one wire field and two console affordances.

## Increment — Adjustment moves to the leaderboard (2026-09-10)

FR-223, from the clarification session of 2026-09-10, which also amends **FR-111** (reason
`MAY` → `MUST`) and **REVERSES** part of **FR-221**. Story: **US6** — the admin's correction path.
Ids resume at **T462**.

**This reverses a decision taken earlier the same day, and the reversal is the point of the
section.** FR-221 deleted `AdjustDialog` and recorded the capability as deliberately screenless:
*"a free-hand balance edit detached from the sale or award that went wrong is the one correction
nothing can be checked against."* That objection stands and is not withdrawn — what changed is
**where the edit sits.** On the ledger it floated free of any figure. On the leaderboard it is
attached to the number an admin is looking at and arguing about.

**Visitor History gets nothing back.** It remains read-only exactly as FR-221 describes. This is a
move to a third place, not a restoration of the second.

### What ships

| Surface | State today | After |
|---|---|---|
| Adjusting points | No console surface at all (FR-221 deleted `AdjustDialog`) | A dialog on the **leaderboard**: `···` menu on table rows, **pencil** on the top-3 podium |
| The input | — | A **+/− selector** and a POSITIVE value box. The typed number is the DELTA, never a new total. *(Presentation revised 2026-09-10 by the design update — see the increment below; the model is unchanged.)* |
| The reason | Optional (FR-111) | **REQUIRED**, refused by the screen AND the endpoint |
| `POST /admin/points/adjust` | `{email, delta, reason}`, zero refused | **Unchanged in shape.** Gains one refusal: a blank reason |
| `adjustBalance` | Deleted in T450 | Returns, as `services/points/adjust-visitor-points.ts` — beside `reverse-booth-award.ts`, not back in the ledger module |

### Technical Context — delta only

**Storage**: **NO MIGRATION.** `visitor_point_ledger.reason` already exists and is already nullable;
required-ness is a validation rule, not a column change. Making it `NOT NULL` was considered and
**rejected**: entries written before today legitimately have none, and a backfill would invent
reasons that nobody gave. `SCHEMA.md` is untouched.

**The delta model is what makes this increment small.** An earlier draft of this session had the
dialog set a NEW TOTAL (design node `1568-31132`). Withdrawn — see the clarification for the four
problems it created. Against a delta: no target to miss, no read-modify-write race on a live board,
no new endpoint field, and no subtraction under the balance row lock. **The stored entry is exactly
what the admin typed, signed.**

**Backend**: `internal/points` only, and only a validation line plus a comment. `Adjust` already
runs inside `db.InTx` and already calls `s.ranking.Apply` **after commit** — verified at
`ledger.go:193-217` — so the cached ranking updates itself and this increment adds **no new cache
duty** and no work under the row lock.

**No new route, no new permission.** `POST /admin/points/adjust` and its `points.adjust` grant have
existed since `000019_rbac_auth.up.sql`; Admin (role 3) and Super Admin (role 5) both hold folder 4.
Nothing here is a new staff route, so nothing needs seeding — which matters, because a route without
a permission row is dead rather than open and the grant is never retroactive.

**No new `CLIENT_SUBNETS` entry** — the scenarios extend `event-admin.spec.ts` (entry **22**).

**Census**: `frontend/AGENTS.md` gains the dialog and whatever row/podium control carries it. This
increment ADDS client components, so a census reporting no change means a step was skipped.

**Unknowns**: none.

**Four traps, each of which leaves the screen looking correct.**

1. **The `+` default is a known, accepted exposure — do not "fix" it silently.** The selector
   defaults to `+` by decision (clarification 2026-09-10), against the recommendation. An admin
   meaning to deduct 500 who does not touch the selector ADDS 500: a 1,000-point error carrying a
   valid author and a valid reason, indistinguishable in the ledger from a deliberate entry. It is
   recorded in the spec as accepted. A future change may revisit it; this increment must not.
2. **The value box must refuse a minus sign.** The sign comes from the selector and nowhere else.
   Allowing `-5` under a `−` selector gives "deduct 5" two encodings and `−(−5)` no defensible
   reading. Refuse at the field, and refuse again where the delta is composed.
3. **A CLOSED window makes the board not move, and that is correct.** The entry carries today's
   time; a window that has ended excludes it, so the balance changes and the ranking does not. It
   MUST NOT be backdated to make it count — `ranking.go:43` uses `LastAt` as FR-129's tie-break, so
   a window-end stamp would hand that visitor the latest possible in-window instant and lose them
   every tie. A scenario asserting "the board changed" will fail correctly on such an event.
4. **`event-admin.spec.ts` already sends `reason: ""` to this endpoint** — written in Phase 28's
   T455 to prove the capability survived FR-221. That call starts returning 400 the moment the
   reason becomes required. It is a REAL assertion about a real rule, so it moves to a non-blank
   reason rather than being deleted.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | How this increment satisfies it |
|---|---|---|
| **I. Modular Monolith** | PASS | One validation line in `internal/points`. No new domain. |
| **II. Domain Isolation** | PASS | No new cross-domain import. The existing `Tickets` interface still answers FR-114's holds-a-ticket check. |
| **III. DTO Isolation** | PASS | `AdjustRequestBody` is unchanged in shape; the refusal is a validation, not a field. |
| **IV. Transactional Integrity** | PASS, **verified rather than asserted** | `Adjust` opens `db.InTx`, credits through the same `repo.Credit` the till and booth use, and calls `ranking.Apply` **after commit**. This increment adds nothing inside the transaction — no cache call, no gateway call, no extra read under the balance row lock. |
| **V. Payment Gateway** | N/A | No money moves. |
| **VI. Guest-First MVP Scope** | PASS | Admin console only. |
| **VII. Cache** | PASS, **no new duty** | The ranking is the one cached surface this feature owns, and the adjustment path already updates it after commit. No new cacheable surface. Awarding still does not depend on the cache (Principle XI's fail-open rule): the ledger write commits whether or not Redis is reachable. |
| **VIII. End-to-End Acceptance** | PASS | See below. |
| **IX. Request Throttling** | PASS | No new throttle class, no new spec file, no new subnet entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | The leaderboard page stays server-rendered; the dialog is `"use client"`; the write is a `"use server"` action that authorises itself. No browser fetch to a non-application endpoint. |
| **XI. Append-Only Ledger** | **PASS, and it is the substantive row.** | An adjustment is one of the four permitted sources and the set is unchanged. Every entry stays append-only, names its author, and carries today's time. **The reason becoming REQUIRED strengthens the audit trail** the principle exists to protect: "an entry that cannot be attributed to someone is not an audit trail", and an adjustment is the one movement built from nothing but judgement. **Backdating is refused**, so no entry's time is a fiction. |
| **XII. Visitor identity** | PASS | No identity is created or asserted. The dialog names a visitor by the handle the board already shows. |
| **XIII. The Session Is the Authority** | PASS | The event and the acting admin both come from the session; `email` names the target, never the event. |

**Amendment required: none.**

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** **Yes, and one assertion inverts.** `event-admin.spec.ts:451`
      adjusts with a reason and stays green. Phase 28's T455 call sends `reason: ""` and must become
      a real reason — that is a behaviour change, so the fails-first discipline applies to it in its
      specific form: assert the BLANK reason is refused, and confirm that refusal red first.
- [x] **New user-visible flows and their scenarios.** In `event-admin.spec.ts` (entry 22): the row
      menu and the podium pencil both open the dialog; `+` adds and `−` deducts, and the board moves
      by exactly the typed amount; Save is refused with no reason; the value box refuses a minus
      sign; and the adjustment appears in Visitor History as an `Adjustment` row with its reason
      under the activity (FR-221's second line).
- [x] **Bugfix in a covered flow?** No — a deliberate behaviour change.
- [x] **Behaviour under `E2E_CACHE_ENABLED=false`?** The ranking IS cached, so this is the one
      increment in a while where both modes matter: with the cache off the board must still move by
      the typed amount, read straight from the ledger. No skip guard; the scenario is identical in
      both modes and that is the assertion.

**Three assertions worth writing because they catch what this design invites:**

1. **Deduct on an event with a CLOSED window.** The balance moves; the board does NOT. This is the
   only assertion that observes trap 3, and it is the one a reader is most likely to "fix" into a
   bug report.
2. **Open the dialog, deduct 500, and read the ledger's sign.** `−500`, not `+500`. The `+` default
   means an omitted click produces the opposite entry, and every other assertion in the set passes
   against a control stuck on `+`.
3. **Adjust from the PODIUM.** The design draws the control only on table rows; the podium pencil is
   this spec's addition, so nothing but a scenario keeps it from being dropped as "not in the design".

### Work, by layer

**Database** — nothing. No migration, no `SCHEMA.md` change.

**Backend (`internal/points`)**

- `handler.go` — `adjust` refuses a blank or whitespace-only reason, alongside the existing zero
  refusal, naming the `reason` field so it lands on the input rather than in a banner. The existing
  comment ("what is NOT checked: magnitude, sign, or a cap") stays true and must not be edited — the
  reason is not a cap.
- `ledger.go` — `AdjustRequest.Reason`'s doc comment says optional; it becomes required. Cheap, and
  it is the comment the next reader trusts over the handler.
- **Note, not a task:** the adjust response builds a `LedgerEntryResponse`, which gained `username`
  in Phase 27 and is left empty here. Harmless — the caller re-reads the board — but do not "fix" it
  by joining the handle on a write path.
- Go tests: a blank reason and a whitespace-only reason are both refused; a real reason still
  commits; zero is still refused.

**Frontend**

- `services/points/adjust-visitor-points.ts` — **new**, the `"use server"` action. Beside
  `reverse-booth-award.ts`, NOT back in `services/admin/ledger.ts`: that module is named for the
  `/admin/ledger/:id/proofs` endpoint and serves the tenant Overview. `adjustBalance` was deleted
  from it in T450 and does not return there.
- `components/admin/leaderboard/adjust-points-dialog.tsx` — **new**. The `+/−` selector (defaulting
  to `+`), a positive-only value box, a required reason, Cancel/Save. Refuses Save with no reason
  and with a non-positive value. *(Presentation revised 2026-09-10 — the updated design adds a
  current-points line, splits Action and Amount into two labelled fields, and makes the reason a
  multi-line box. See the increment below.)*
- `leaderboard-table.tsx` — the `···` row menu carrying Adjust.
- `leaderboard-podium.tsx` — the pencil on each of the three cards.
- `leaderboard-view.tsx` — owns the dialog's open state and passes the handler to both children.
- Unit tests for the dialog (sign composition, the blank-reason refusal, the minus-sign refusal) and
  for both control placements.
- `frontend/AGENTS.md` — the census gains the new client components.

**Acceptance**

- `__test__/specs/event-admin.spec.ts` — T455's `reason: ""` call becomes an assertion that a blank
  reason is REFUSED, plus the scenarios listed above.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets **one refusal added** to
`POST /api/v1/admin/points/adjust` — a blank reason — and a correction to the sentence saying the
endpoint "has no console caller after this change", which FR-223 makes false.

It gets **no new route, no new field, no new permission**. An increment that restores a deleted
capability to a different screen while changing the endpoint by exactly one refusal is the evidence
that the capability was always in the API, and that FR-221 moved a control rather than a power.

### Post-design constitution re-check

**PASS on all thirteen, no amendment.** Two rows firmed up: **Principle IV** from asserted to
verified (`ranking.Apply` runs after commit, so nothing new lands under the row lock), and
**Principle XI** gained a strengthening rather than a concession — a required reason makes the one
judgement-built movement in the ledger explain itself.

Design added no table, no column, no migration, no endpoint, no permission, no cache and no ledger
source. It added one refusal, one dialog and two places to open it.

## Increment — The adjustment dialog, matched to the updated design (2026-09-10)

FR-223's dialog paragraph, rewritten by the clarification of 2026-09-10 against design node
`1568-31132` **as redrawn**. Story: **US6**. Ids resume at **T475**.

**FRONTEND ONLY, AND SMALLER THAN ANY INCREMENT SO FAR.** No migration, no API change, no contract
change, no new permission, no new dependency, no new component file. One dialog, its test, and the
two call sites that must now hand it one more value.

**THE MODEL IS UNCHANGED — this is presentation.** The typed number is still a DELTA, the sign still
comes from the selector, the reason is still required at the screen AND the endpoint, and a closed
window still leaves the ranking unmoved. Nothing in `internal/points` moves. A reader who sees a
design increment and expects the arithmetic to have shifted will be looking for a change that is not
here.

### What ships

| Element | Built in Phase 29 | After |
|---|---|---|
| Current points | *absent* | **"Current points: N"** above the fields — the figure from the row or podium card it was opened from |
| Field labels | one `Value` label spanning both controls | **`Action`** and **`Amount`**, separately labelled |
| Selector text | bare `+` / `−` | **"Plus (+)"** / **"Minus (−)"** |
| Placeholders | none | "Enter amount"; "Explain why points are changing…" |
| Reason label | `Reason` | **"Reason for adjustment"**, with the required marker |
| Reason control | single-line `Input` | **`Textarea`** |

### Technical Context — delta only

**Nothing new is built.** `Textarea` exists at `components/ui/textarea.tsx`; `Field` already renders
the mandatory marker from a `required` prop (spec 011 US1-AS3) and already announces it to assistive
technology, so the design's red asterisk is a prop rather than markup.

**The one structural change is the TYPE.** `AdjustTarget` is `{ email, username }` today and gains
`points`. Both call sites already hold it — the table row has `row.original.points` and the plinth
has `standing.points`, both from `Standing.points` — so nothing is fetched, derived or joined to
show it. That is the whole reason this figure is cheap: it is already on screen behind the dialog.

**CURRENT POINTS IS THE LEADERBOARD FIGURE, NOT THE BALANCE, AND THE DISTINCTION IS THE ONE THING
THIS INCREMENT COULD GET WRONG.** Both are sums of that email's ledger entries on that event; the
ranking additionally bounds them by `leaderboard_from`/`leaderboard_to` (FR-127). Those columns are
nullable with no default, so on most events the two are the SAME NUMBER and a wrong implementation
looks perfectly correct — until an admin narrows the window with "Set Event Time", which is a button
on this very screen. Taking `points` from the row the dialog was opened from is what makes this
right by construction: there is no second value to fetch and therefore none to fetch wrongly.

**A SNAPSHOT, not a live figure.** The value is whatever the row held when the dialog opened. The
board carries an open SSE stream and moves during an event; a number changing under an admin
mid-edit is worse than one a moment stale. Correctness does not depend on it — the amount typed is a
delta, so a movement arriving between open and Save changes the outcome by that movement rather than
by an error. **Do not wire this to the stream.**

**Census**: no change expected. `adjust-points-dialog.tsx` is already listed; nothing gains or loses
`"use client"`.

**Unknowns**: none.

**Three traps.**

1. **The green.** The design paints the figure green. Points elsewhere in this console render in the
   brand accent (`text-primary`) and refusals in `destructive`; a third colour arrives here. Use the
   existing `--success` token rather than a literal, so an event's brand cannot collide with it, and
   do not "correct" the other point figures to match.
2. **`Field required` renders the marker — do not hand-write an asterisk.** A literal `*` in the
   label text is not announced as required, which is the half of the design that matters and the
   half that is invisible when you look at the screen.
3. **The reason becoming a `Textarea` changes how tests reach it.** `getByRole("textbox")` still
   matches, but anything asserting on an `<input>` will not. The unit tests query by accessible name
   and should survive; the acceptance spec fills by role and should too — verify rather than assume,
   because a locator that silently matches the WRONG box is how the amount ends up in the reason.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I / II / III** | PASS | No backend change at all; no domain, no DTO, no import moves. |
| **IV. Transactional Integrity** | N/A | This increment writes nothing. `Adjust` is untouched. |
| **V. Payment Gateway** | N/A | No money moves. |
| **VI. Guest-First MVP Scope** | PASS | Admin console only. |
| **VII. Cache** | PASS | Reads no cached surface it was not already reading — the figure comes from the row already rendered. **Nothing subscribes to the stream**, deliberately. |
| **VIII. End-to-End Acceptance** | PASS | See below. |
| **IX. Request Throttling** | PASS | No new class, spec file or subnet entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | `leaderboard-view.tsx` stays a SERVER component; the dialog remains `"use client"` and its write remains a `"use server"` action. |
| **XI. Append-Only Ledger** | PASS | No entry, source, author or timestamp rule changes. The dialog now DISPLAYS a derived total; it stores nothing new. |
| **XII / XIII** | PASS | No identity asserted, no session mechanism touched. |

**Amendment required: none.**

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** Yes — `event-admin.spec.ts` drives this dialog end to end.
- [x] **New scenarios.** The current-points line is asserted to show the figure the row showed, and
      — the assertion that earns its keep — **to equal the row's value on an event with a NARROWED
      window**, which is the only condition under which reading the balance instead would differ.
- [x] **Bugfix?** No. A presentation change to a shipped screen.
- [x] **Cache-off mode?** Unchanged behaviour; the figure comes from the rendered row either way.
      Worth one run because the ranking is this feature's cached surface, not because this increment
      is expected to differ.

### Work, by layer

**Database / Backend / Contracts** — **nothing.** Stated rather than omitted: the endpoint, the
ledger and `SCHEMA.md` are untouched, and `contracts/http-api.md` needs no revision because no
payload moves.

**Frontend**

- `components/admin/leaderboard/adjust-points-dialog.tsx` — `AdjustTarget` gains `points`; the
  current-points line; `Action` and `Amount` as two `Field`s; "Plus (+)" / "Minus (−)" on the
  selector; both placeholders; the reason as a `Textarea` in a `Field` marked `required` and
  relabelled "Reason for adjustment".
- `leaderboard-table.tsx` — the row menu passes `points: row.original.points`.
- `leaderboard-podium.tsx` — the plinth passes `points: standing.points`.
- `adjust-points-dialog.test.tsx` — the figure renders; the selector reads "Plus (+)"; the reason is
  reachable and still gates Save. The existing sign-composition and positive-only assertions must
  keep passing unchanged — they are about the model, which this increment does not touch.
- `frontend/AGENTS.md` — no census change expected.

**Acceptance**

- `__test__/specs/event-admin.spec.ts` — the current-points assertions above, added to the existing
  adjustment scenarios rather than as a new describe block.

### What the contract file did and did not get

**Nothing, and that is the record.** A design revision that changes six things on screen and zero
fields on the wire is the evidence that FR-223 put the model in the right place: the endpoint took
`{email, delta, reason}` before the redraw and takes exactly that after it.

### Post-design constitution re-check

**PASS on all thirteen, no amendment.** One row worth restating: **Principle VII** — the temptation
this design introduces is to keep the current-points figure live by subscribing to the leaderboard
stream. The design does not ask for it, the delta model does not need it, and doing so would put a
second live consumer on a cached surface to display a number that is already on the page behind the
dialog.

Design added no table, column, migration, endpoint, permission, cache or component. It added one
field to a type and six pieces of presentation.

## Increment — A deduction may not take a balance below zero (2026-09-11)

FR-110 amended and FR-223 revised by the clarification of 2026-09-11 (design node `2398-2992`).
Story: **US6**. Ids resume at **T482**.

**THIS ONE REMOVES A FREEDOM THE SPEC ARGUED FOR, and that is the whole character of it.** FR-110
read *"any amount, in either direction, with no cap … and no restriction on magnitude"*, and
`TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign` exists to assert that ABSENCE — including that a
balance may go negative while still equalling the ledger sum. **That test inverts.** An increment
that deletes an assertion written to protect a decision needs the decision's reasoning in front of
it, which is why this section restates it rather than linking to it.

**A-31 PREDICTED THIS AND PRESCRIBED THE FIX.** *"If negative balances are unacceptable in practice
the fix is to REFUSE the adjustment at write time, not to clamp the total — and that is a one-line
change to FR-110, not a redesign."* That is exactly the shape being built. **Principle XI is not
weakened**: a refusal means the entry is never written, which is a different thing from clamping a
stored balance. Nothing is adjusted after the fact and FR-106's invariant is untouched.

**"A BALANCE NEVER GOES NEGATIVE" IS NOT TRUE AND MUST NOT BE ASSERTED.** Voiding a sale (FR-184)
and removing a booth award (FR-186) both append compensating negatives without checking the total.
Extending the rule to them was offered and DECLINED (2026-09-11): a void refused because of something
that happened after the sale is a worse failure than a negative balance. The rule holds on the
adjustment path and nowhere else, and the leaderboard's tolerance of negative totals stays
load-bearing.

### What ships

| Surface | State today | After |
|---|---|---|
| `POST /admin/points/adjust` | Refuses a zero delta and a blank reason; magnitude unrestricted | **Also refuses a deduction greater than the balance** — `400` naming the `amount`/`delta` field |
| The dialog's "Current points" | The in-window leaderboard figure | **The BALANCE**, so the number shown is the number the cap uses |
| The dialog's guard | Save disabled on a blank reason / non-positive amount | **Also** on a deduction exceeding the figure, with the design's warning and the Amount field marked invalid |
| `Standing` on the wire | `rank, email, username, points, last_at` | **`+ balance`** |
| `TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign` | Asserts a balance MAY go negative | **Inverted**: a deduction past zero is refused; positive magnitude stays unrestricted |

### Technical Context — delta only

**Storage**: **NO MIGRATION.** `visitor_point_balances` already holds the figure and `BalanceFor`
already reads it. `SCHEMA.md` untouched.

**THE BALANCE RIDES THE ROUND TRIP THAT ALREADY HAPPENS — this is the design decision of the
increment.** `LeaderboardView` calls `withHandles` on **both** branches, cached and uncached, because
the Redis sorted set holds no handles; the code says so at `ranking.go:126` — *"a bounded lookup over
one page of addresses, not an aggregate."* `HandlesForEmails` becomes a query returning the handle
**and** the balance per address, so the board gains the figure in the SAME round trip it already
makes. No new route, no new permission row, no migration, no extra query on the hot read.

**The alternative — a `GET /admin/points/balance` fetched when the dialog opens — was rejected**, and
the reason is worth having: a new staff route needs a seeded permission or it is DEAD rather than
open (FR-015, enforced by the seeder guard test), so it costs a migration. It also gives the dialog a
loading state before it can validate, which means Save flickers between enabled and disabled on a
control whose whole job is refusing the wrong number.

**No new cacheable surface.** The balance is read from Postgres per page, never written to the sorted
set. Adding it there would put a second derived total in the accelerator and give it its own
invalidation duty, for a number one dialog reads.

**Backend**: `internal/points` only. The refusal joins the two already in `Adjust` — zero delta and
blank reason — so it holds for every caller rather than only for HTTP, which is where those two were
moved to on 2026-09-10 after a service-level test walked straight past the handler's guard.

**Unknowns**: none.

**Four traps.**

1. **The check must read the balance INSIDE the transaction, under the same row lock `Credit`
   takes.** Reading it before `db.InTx` opens leaves a window in which a concurrent award or void
   moves the balance between the check and the write — and the whole point of this rule is that the
   stored balance never lands below zero. The lock already exists; the read must be inside it.
2. **The dialog's figure is a SNAPSHOT and the endpoint's is not.** An admin can be refused for an
   amount the screen accepted, because points moved while the dialog was open. That is correct and
   the refusal must say so in words an admin can act on — not "Something went wrong".
3. **"Must not EXCEED" means equality is allowed.** Deducting exactly the balance lands on zero and
   is legitimate. An off-by-one here refuses the most common correction of all: taking a visitor back
   to nothing.
4. **`TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign` inverts — do NOT delete it.** Its positive
   half still holds: a 1,000,000-point credit is still unrestricted. Only the negative half changes.
   Deleting the test would lose the assertion that magnitude is uncapped upward, which nothing else
   makes.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I. Modular Monolith** | PASS | One refusal and one query in `internal/points`. |
| **II. Domain Isolation** | PASS | `visitor_point_balances` is this domain's table; no new import. |
| **III. DTO Isolation** | PASS | `Standing` gains a field; the sqlc row does not escape the repository. |
| **IV. Transactional Integrity** | **PASS, and it is the substantive row.** | The new read happens INSIDE `db.InTx`, under the row lock `Credit` already takes — it is a read of the row being written, not extra work beside it. No cache call and no gateway call enters the transaction. Trap 1 is the failure this row exists to prevent. |
| **V. Payment Gateway** | N/A | No money moves. |
| **VI. Guest-First MVP Scope** | PASS | Admin console only. |
| **VII. Cache** | PASS | **No new cacheable surface.** The balance is read from Postgres on the per-page lookup that already runs on both branches; it is never written to the sorted set and gains no invalidation duty. |
| **VIII. End-to-End Acceptance** | PASS | See below. |
| **IX. Request Throttling** | PASS | No new class, spec file or subnet entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | The figure arrives with the server-rendered page; nothing new is fetched from the browser. |
| **XI. Append-Only Ledger** | **PASS, and the reasoning must be recorded.** | A refusal prevents an entry from existing; it does NOT clamp a stored total. FR-106's invariant — balance equals the sum of its entries — is exactly as true after this change, which is the distinction A-31 drew when it prescribed refusal over clamping. No source, author or timestamp rule changes. |
| **XII / XIII** | PASS | No identity asserted, no session mechanism touched. |

**Amendment required: none.** Principle XI is unaffected; FR-110 is a requirement, not a principle,
and it is amended in the spec.

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** Yes, and one Go assertion INVERTS — the fails-first discipline
      applies in its specific form: assert the refusal and see it RED before the check lands.
- [x] **New scenarios.** The dialog refuses a deduction past the balance with the design's warning
      and a disabled Save; the endpoint refuses the same directly; deducting EXACTLY the balance is
      accepted and lands on zero.
- [x] **Bugfix?** No — a deliberate removal of a permitted behaviour.
- [x] **Cache-off mode?** Unchanged: the balance comes from Postgres either way. Worth one run
      because the board is this feature's cached surface, not because a difference is expected.

**Three assertions worth writing:**

1. **Deduct EXACTLY the balance.** Accepted, and the balance lands on zero. This is the boundary
   trap 3 names, and it is the correction an organiser makes most often.
2. **Deduct one more than the balance.** Refused, at the endpoint directly — not only through the
   screen, or the test proves the guard rather than the rule.
3. **Void a sale that takes a balance negative.** Still ACCEPTED. This is the assertion that keeps
   the declined scope honest: without it, somebody later reads the adjustment rule as a system
   invariant and "fixes" void to match.

### Work, by layer

**Database** — nothing. No migration, no `SCHEMA.md` change.

**Backend (`internal/points`)**

- `queries/points.sql` — `HandlesForEmails` becomes a handle-and-balance lookup (a `LEFT JOIN` onto
  `visitor_point_balances`, keyed `(event_id, email)` per FR-109), so the page gains the figure in
  one round trip. `BalanceFor` — written "for the adjustment screen" and never wired — is used by
  the service check, or removed if the in-transaction read supersedes it. Then `sqlc generate`.
- `ledger.go` — `Adjust` gains the refusal, beside the zero and blank-reason checks, **inside
  `db.InTx`** and after the row lock is taken (trap 1). The refusal names its field and says plainly
  that the deduction exceeds the current total.
- `ranking.go` — `withHandles` carries the balance through; `Standing` gains `Balance`.
- `handler.go` — the leaderboard row response gains `balance`.
- Go tests: `TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign` INVERTS (trap 4 — keep the positive
  half); new cases for exactly-the-balance accepted, one-past refused, and a **concurrent** case if
  it can be written cheaply — the row lock is what makes the rule hold and nothing else asserts it.

**Frontend**

- `types/points/admin.ts` — `Standing` gains `balance`.
- `adjust-points-dialog.tsx` — `AdjustTarget.points` becomes the balance (the field can keep its
  name or be renamed to `balance`; the plan does not care which, only that the SOURCE changes); the
  deduction guard, the design's warning, and `aria-invalid` on the Amount field.
- `leaderboard-table.tsx`, `leaderboard-podium.tsx` — pass `balance` rather than `points`.
- Unit tests: the guard, the boundary (exactly the balance is allowed), and the warning's wording.
- `frontend/AGENTS.md` — no census change expected.

**Acceptance**

- `__test__/specs/event-admin.spec.ts` — the three assertions above.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets **one refusal** added to
`POST /api/v1/admin/points/adjust` and **one field** added to the leaderboard row. It gets no new
route and no new permission — which is the record that the balance was routed through a lookup that
already ran rather than through a new endpoint that would have needed seeding.

### Post-design constitution re-check

**PASS on all thirteen, no amendment.** Two rows carry the weight: **Principle IV**, because the
check is only correct inside the existing transaction, and **Principle XI**, because refusing an
entry and clamping a total are different acts and only the second would breach it.

Design added no table, column, migration, endpoint, permission or cache. It added one refusal, one
joined column, and one field on a DTO — and it removed a freedom the spec had defended.

## Increment — The profile page (2026-09-11)

FR-224, FR-225, FR-226 and FR-227, added by the clarification of 2026-09-11 (design node
`1603-3433`). Story: **US5**. Ids resume at **T493**. Migration head moves to **`000040`**.

**THIS IS THE FIRST INCREMENT THAT BUILDS A SCREEN THE SPEC ALREADY ASSUMED EXISTED.** FR-219 moved
"Your password" out of the Admin's rail on 2026-09-09 and sent it "to the **profile** — the footer
card already carrying the signed-in user". There was no profile. `AdminShell` has been passing
`profileHref="/admin/password"` ever since, so the footer card has been a link to a bare form
wearing the word "profile" in a comment. This increment builds the page that sentence described.

**THE DESIGN IS OUT OF DATE IN ONE SPECIFIC, LOAD-BEARING WAY.** Node `1603-3433` draws
`admin@vapefest.my` where the identity sits, because it was drawn before 2026-09-08 — when the
Super Admin's email WAS their sign-in credential. FR-007 withdrew that and migration 000033 dropped
the unique index behind it. Matching the drawing literally would ship a profile page that cannot
tell a user the name they sign in with. **FR-224 adds a Username row the design does not have**, and
that addition is a correction, not a liberty.

**THE SESSION DOES NOT CARRY WHAT THIS PAGE RENDERS, AND THAT IS THE DESIGN PROBLEM OF THE
INCREMENT.** `ActingContext` holds `UserID`, `DisplayName`, `OrganisationName`, `Role`, `ScopeKind`,
the three scope ids and `BrandPrimaryColor`. The cookies `startSession` writes hold the token, a
workspace label, the brand colour, the organisation name and an expiry. **Username, email, the event
NAME and `password_changed_at` are in none of them.** Four of the page's six facts have no source.

### What ships

| Surface | State today | After |
|---|---|---|
| `/admin/profile` | Does not exist | **Two cards** — Profile Information, Password & Security (FR-224) |
| `/super-admin/profile` | Does not exist | **The same page**, same component |
| `/admin/password` | A bare `ChangePasswordForm` page | **DELETED** (FR-227). `profileHref` retargets to `/admin/profile` |
| `/super-admin/password` | A page AND a rail entry | **DELETED**, rail entry removed, footer card gains a `profileHref` |
| `GET /api/v1/auth/me` | Does not exist | **New**, in the authenticated folder, held by all five roles |
| `users.password_changed_at` | Does not exist | **New column**, stamped by every write to `password_hash` (FR-226) |
| `POST /api/v1/auth/password` | `{current_password, new_password}` → 204 | **Unchanged on the wire**; also stamps the new column |
| The change-password UI | Two typed fields on their own page | **A collapsible**: typed current password + READONLY generated new password, reroll, copy, FR-210 warning, confirm dialog (FR-225) |

### Technical Context — delta only

**Storage**: **MIGRATION `000040`**, and it carries TWO things — the column and a permission row.
`SCHEMA.md` moves in the same commit (the standing rule, D-02).

**THE PROFILE READ IS A NEW ENDPOINT, AND THE THREE ALTERNATIVES WERE ALL WORSE.**
`GET /api/v1/auth/me` returns `username`, `display_name`, `email`, `role`, the scope's NAME and
`password_changed_at`.

- **Widening the session cookie** — put the six facts in cookies at sign-in, render from them, no
  endpoint. **Rejected by Principle XIII outright**: only a session's existence and expiry may be
  cached, and roles and scope must be read fresh on every protected request. It also breaks on its
  own terms — `password_changed_at` changes DURING the session, so the page would show yesterday's
  date immediately after a change and keep showing it until the user signed out and in again.
- **Reusing `GET /api/v1/admin/users/:id`** — the user-management read, with the id from
  `ActingContext`. Rejected: it is a MANAGEMENT payload behind the Staff-management permission, the
  Super Admin's equivalent lives on a different path, and one page would then have two data sources
  chosen by workspace. It also cannot serve the three roles that will eventually want a profile.
- **Widening the sign-in response** — same staleness defect as the cookie, and it would put profile
  facts on the one response that must stay about credentials.

`/auth/me` costs a permission row, which is exactly why it is cheap HERE and was expensive in the
2026-09-11 balance increment: `RegisterAuthenticatedRoutes` already exists as a folder — *"what a
signed-in user may do to their own account, whatever their role. Held by all five roles, which is
why it is its own permission folder rather than an exemption"* — and `000040` is already being
written for the column. One migration, two seeds.

**Backend**: `internal/auth` only. No other domain is touched and no domain imports another.

**Frontend**: the page is a **server component** that calls the one server-side API module; the
collapsible is a client component; Save is a **server action**. The generated password is produced
in the BROWSER (FR-196's mechanism, third caller) and reaches the server only when the action runs.

**Unknowns**: none. The clarification session of 2026-09-11 closed all four.

**Seven traps.**

1. **`password_changed_at` MUST NOT BECOME A SECOND REVOCATION MECHANISM.** This is the trap of the
   increment. Principle XIII names it almost exactly — *"No second mechanism (an epoch counter, a
   denylist, a **version column**) may be introduced"* — and a nullable timestamp recording when a
   password changed is a version column wearing a display label. Nothing may compare a session's
   `created_at` against it. Sessions end by DELETION, in `EndOthersFor`, and by nothing else. The
   column is for rendering one row on one screen.
2. **The reset path is a different function and will be forgotten.** `ChangePassword` lives in
   `service.go`; `ResetPassword` lives in `lifecycle.go` and generates its own value. FR-226 says
   EVERY write to `password_hash` stamps the column. Stamping one and not the other produces a
   profile that says "Never changed" about an account an admin re-credentialled this morning —
   which is the exact lie the column exists to prevent.
3. **Stamp it in the SAME `UPDATE` as the hash, not in a second statement.** Two statements can
   diverge under failure and give a stamp with no matching hash change, or the reverse.
4. **`GET /auth/me` without its seed is DEAD, not open.** The middleware fails closed, so an
   unseeded route is refused for everyone including the Super Admin. FR-015's seeder guard test
   compares the router against the seed **in both directions**, so this fails the build rather than
   the browser — provided the seed lands in `000040`.
5. **Deleting `/admin/password` and retargeting `profileHref` are ONE change.** Ship the deletion
   without the retarget and the Admin's footer card — the only route to the password screen since
   FR-218 — is a 404. The Super Admin's is the mirror image: its rail entry must go AND
   `console-shell.tsx` must start passing a `profileHref`, which it does not today.
6. **`SidebarShell` renders `workspace`, and `AdminShell` hardcodes it to `"Event Admin"`.** The
   footer card shows a ROLE LABEL today, not a person. The design shows a name over a scope. Either
   the card starts rendering the signed-in user's name — which needs the same `/auth/me` facts — or
   it keeps the label and only the profile page shows the name. **Pick deliberately and say so in
   the code**; the `context` prop exists, is documented as "the event, usually", and is passed by
   nothing but a unit test.
7. **"Last changed" must be re-read after a successful change, not patched in the client.** The
   card sits on the same page as the form that changes it. Revalidate the server component; do not
   write `new Date()` into local state, or the rendered date and the stored one drift the moment a
   write partly fails.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I. Modular Monolith** | PASS | One endpoint, one column, one service change — all in `internal/auth`. |
| **II. Domain Isolation** | PASS | `users` is `auth`'s own table. No new cross-domain import; `cmd/api/architecture_test.go` unaffected. |
| **III. DTO Isolation** | PASS | A new `ProfileResponse`; the sqlc row does not escape the repository. |
| **IV. Transactional Integrity** | PASS | The stamp rides the existing password `UPDATE` (trap 3), not a second statement. `EndOthersFor` keeps its current placement. No cache call and no gateway call enters a transaction. |
| **V. Payment Gateway** | N/A | No money moves. |
| **VI. Guest-First MVP Scope** | PASS | Staff console only; no guest surface touched. |
| **VII. Cache** | PASS | **No new cacheable surface.** `/auth/me` reads PostgreSQL per request and is never cached — which Principle XIII requires rather than merely permits. |
| **VIII. End-to-End Acceptance** | **PASS, and it is the row that costs work.** | See below — the flow has NO coverage today. |
| **IX. Request Throttling** | PASS | No new throttle class and no new threshold. The route joins the authenticated group, which already carries one. A new spec file needs a `CLIENT_SUBNETS` entry — a suite rule, not a limiter change. |
| **X. Frontend Rendering & Data Boundary** | **PASS, and substantive.** | The page is server-rendered through the single server-side API module; the browser never addresses the ticketing API. The change is a **server action** validating against the shared schema. The generated password exists in the browser before it is committed — the same trade FR-210 already accepted for the create wizard, and no new boundary crossing: nothing is sent until Save. |
| **XI. Append-Only Ledger** | N/A | No points move. |
| **XII. Visitor Identity** | N/A | Staff accounts. |
| **XIII. The Session Is the Authority** | **PASS, and this is the row to read twice.** | Three separate rules bite. (a) `password_changed_at` MUST NOT become a second revocation mechanism — the principle names "a version column" explicitly (trap 1). (b) Identity facts MUST NOT be cached into the session cookie; roles and scope are read fresh, which is why `/auth/me` exists at all. (c) The password change keeps ending sessions by DELETION and by nothing else. |

**Amendment required: none.** Every rule that bites is one this plan obeys rather than one it needs
relief from. FR-050 is unchanged; FR-110-style amendments are not in play.

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** **No — and that is the finding.** Nothing in
      `frontend/__test__/specs/` exercises the self-service password change. `grep` for
      `admin/password`, `super-admin/password`, "Your password" and `changePassword` across
      `specs/` and `support/` returns **nothing**. FR-050 has shipped without acceptance coverage.
- [x] **New user-visible flow?** Yes. Principle VIII's "it arrives with coverage" clause applies in
      its strict form: there is no existing spec to extend, so one is **created**.
- [x] **New spec file** — `frontend/__test__/specs/profile.spec.ts`, with a `CLIENT_SUBNETS` entry
      (`"profile": 28`, the next free octet) in `frontend/__test__/support/env.ts`. Without the
      entry its scenarios share an allowance with another file's.
- [x] **Bugfix?** No. But trap 1 describes a defect that would be invisible in testing and severe in
      production, so it gets an assertion of its own rather than a comment.
- [x] **Cache-off mode?** No difference expected — nothing here is cached — but the run is worth one
      pass because the page is reached from a shell that renders on every console route.

**Five assertions worth writing:**

1. **A full change, end to end.** Sign in, open `/admin/profile`, expand the collapsible, generate,
   confirm the dialog, save. The password changes AND — the half that is easy to skip — **the
   session is still good**: the next navigation works without signing in again. That is FR-050's
   "every OTHER session" made observable, and it is what the 2026-09-11 clarification chose.
2. **A second browser is signed out.** Two contexts, same account. Change in one; the other's next
   request is refused. Without this, assertion 1 alone is satisfied by an implementation that ends
   no sessions at all.
3. **"Last changed" moves, and "Never changed" is a real rendered state.** A freshly seeded account
   shows "Never changed"; after the change the row shows a date. This is the only thing that catches
   trap 2's half-stamped variant from the outside.
4. **An admin RESET also moves it.** Reset another user's password through user management, then
   read that user's profile. This is trap 2 directly, and it is the assertion most likely to be left
   out because it spans two screens.
5. **The deleted routes are dead ends.** `/admin/password` and `/super-admin/password` answer the
   site's 404 inside the console chrome — `dead-ends.spec.ts` already owns that shape — and the
   footer card and the Super Admin's rail point at the profile instead. This is trap 5 from the
   outside.

### Work, by layer

**Database**

- `backend/migrations/000040_profile_page.up.sql` / `.down.sql` — add `users.password_changed_at
  TIMESTAMPTZ` (nullable, **no backfill**, with the column comment carrying FR-226's reason and
  trap 1's prohibition), and seed the `GET /api/v1/auth/me` permission under the existing
  authenticated folder, granted to **all five roles**. The down migration drops both.
- `SCHEMA.md` — the column, in the same commit. Its comment must say what NULL means ("never changed
  since issue", not "unknown") and that nothing may authorize against it.

**Backend (`internal/auth`)**

- `queries/*.sql` — a profile read returning username, display name, email, role, the scope's NAME
  and `password_changed_at`; the password `UPDATE`s gain `password_changed_at = now()` **in the same
  statement** (trap 3). Then `sqlc generate`.
- `dto.go` — `ProfileResponse`. Nullable email and nullable timestamp stay nullable on the wire; the
  frontend decides how absence renders, not the API.
- `handler.go` — `g.GET("/auth/me", h.profile)` in `RegisterAuthenticatedRoutes`, beside
  `/auth/password` and `/auth/logout`.
- `service.go` — `ChangePassword` stamps the column. `EndOthersFor` is **unchanged** (trap 1).
- `lifecycle.go` — `ResetPassword` stamps it too (trap 2).
- Go tests: the stamp lands on both paths; `/auth/me` answers for each of the five roles; and an
  explicit assertion that **a session created before `password_changed_at` still authenticates** —
  the executable form of trap 1.

**Frontend**

- `app/(admin)/admin/(workspace)/profile/page.tsx` and
  `app/(super-admin)/super-admin/(workspace)/profile/page.tsx` — server components, both rendering
  one shared component.
- **DELETE** `app/(admin)/admin/(workspace)/password/` and
  `app/(super-admin)/super-admin/(workspace)/password/` (FR-227).
- `services/auth/profile.ts` — the server-side read.
- `components/shared/profile/` — the two cards. Profile Information renders Username, Name, Email
  (a plain hyphen `-` with an accessible label when absent, FR-205), Committee Position as an FR-202-coloured badge, plus avatar initials,
  display name and the scope sub-line (absent for a Super Admin).
- `components/shared/change-password-form.tsx` — becomes the collapsible's body: current password
  typed, new password **readonly + reroll + copy**, FR-210's warning, and a confirm dialog before
  submit. `confirm-destructive-dialog.tsx` already exists and is the likely host.
- **`proposePassword` is IMPORTED, not written** — `frontend/lib/admin/propose-password.ts` is
  already a shared module with its own test, already used by `create-user-wizard.tsx` AND
  `edit-user-dialog.tsx`. FR-225 calls the profile "FR-196's mechanism, now its third caller", and
  the mechanism is already shared; only the caller is new. Its 12-character ambiguity-free alphabet
  is fixed by FR-036a and must not be widened here.
- **`GeneratedPasswordField` is generalised, not forked.** It already renders the readonly value,
  the reroll and the copy — but inside `WizardField`, under the label "System generated password",
  which is a wizard's vocabulary on a profile page. Parameterise the label and wrapper, or lift the
  inner control out.
- `components/admin/admin-shell.tsx` — `profileHref="/admin/profile"`; resolve trap 6 explicitly.
- `components/super-admin/admin/console-shell.tsx` — drop the "Your password" rail entry, pass a
  `profileHref`.
- Unit tests: the "Never changed" and hyphen renders, the confirm dialog's wording (it must NOT
  promise a re-login), the reroll, and the Super Admin's absent scope line.

**Acceptance**

- `frontend/__test__/support/env.ts` — `"profile": 28` in `CLIENT_SUBNETS`.
- `frontend/__test__/specs/profile.spec.ts` — assertions 1–4.
- `frontend/__test__/specs/dead-ends.spec.ts` — assertion 5.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets **one new route** — `GET /api/v1/auth/me` —
and **one new permission leaf** in the authenticated folder, held by all five roles. It also gets a
note on `POST /api/v1/auth/password` recording that the wire shape is UNCHANGED and that the
endpoint now stamps `password_changed_at`.

It gets **no new admin or super-admin route**, which is the record that the profile was routed
through the one folder every role already holds rather than built twice per workspace — and no
change to the sign-in response, which is the record that profile facts were deliberately kept off
the credential payload.

### Post-design constitution re-check

**PASS on all thirteen, no amendment.** Two rows carry the weight: **Principle XIII**, because a
timestamp recording password changes is one careless `WHERE` clause away from being the forbidden
second revocation mechanism, and **Principle VIII**, because this increment discovered that FR-050
has been shipping without acceptance coverage and closes that gap rather than inheriting it.

Design added one column, one endpoint, one permission row and one migration; it deleted two pages
and one nav entry. It added no table, no cache surface, no throttle class and no cross-domain import.

**One gap ships open, deliberately** (spec, Out of Scope): Tenant, Game Master and Gate Keeper still
have no route to a password screen, so FR-050 remains unsatisfied for three of five roles after this
change. `/auth/me` is built to serve them when that is fixed; this increment does not fix it.

## Increment — Event management refactor (2026-09-11)

FR-228 through FR-233, plus the amendments to FR-218 and FR-219, added by the clarification session
of 2026-09-11. Stories: **US4**, extended. Ids resume at **T511**. Migration head moves to
**`000041`**.

**THIS INCREMENT SHIPS IN TWO WAVES AND THE FIRST IS INDEPENDENTLY SHIPPABLE.** Wave 1 is the fee
model — a migration, a booking-path query, two fee surfaces. Wave 2 is the information architecture —
the Super Admin's list, the Admin's direct-to-detail entry, the tab set, and the two new list pages.
They share no schema and only one screen (the Fee tab), so wave 1 can merge alone. **Wave 1 changes
how money is computed on the guest purchase journey, which is the most heavily covered flow in the
product; wave 2 touches no guest surface at all.** That asymmetry is the reason to separate them, and
it is the single most important sentence in this increment.

**THE FEE DOMAIN IS `internal/order`, NOT `internal/event`.** `fees` and `order_fees` were created by
migration 0010 for the booking path and the handlers live in `internal/order/admin_handler.go`
(`g.GET("/fees")`, `g.POST("/fees")`). Adding `fees.event_id` therefore puts an events foreign key in
the order domain's table. **That is a schema relationship, not an import**, and Principle II is about
imports: `internal/order` already relates to `events` through `ticket_types` and reaches the event
domain through the `EventProvider` interface it declares itself. **No new cross-domain import is
introduced and none may be** — `cmd/api/architecture_test.go` would fail, and the provider pattern in
`internal/order/event_provider.go` is the established answer if a read is ever genuinely needed.

**THE BOOKING PATH ALREADY KNOWS THE EVENT, WHICH IS WHY THIS IS CHEAP.** `BookingRequest.EventID` is
required and validated in `internal/order/dto.go`, so `computeFeeLines` is one query change away from
being event-aware. Nothing needs to derive an event from an order — which matters, because
**`orders` carries no `event_id` column** and the only path from an order to its event is
`order_items → ticket_types → events`.

### What ships

**Wave 1 — fees gain a scope**

| Surface | State today | After |
|---|---|---|
| `fees` table | Global master; `name` globally `UNIQUE` | **`event_id UUID NULL`** — NULL is global, set is event-scoped. Two **partial** unique indexes replace the one (FR-228) |
| The two seeded rows | `PPN` 11%, `Admin Fee` Rp1200 | **Stay, as GLOBAL rows.** Nothing is copied per event |
| Booking fee read | `ListActiveFeesTx` — every active row | **Scoped union**: active globals ∪ active fees of the booking's event, globals positioned first |
| `/super-admin/fees` | The only fee surface | **Global fees only.** Keeps its sidebar entry; it is the sole editor of PPN (FR-228) |
| Event detail → Fee tab | Does not exist | **New.** Event rows editable; global rows shown **read-only for BOTH roles** |
| `GET/POST /api/v1/admin/fees` | Do not exist | **New**, scoped to the caller's own event from the session |
| A new event's pricing | n/a | `subtotal + active global fees` — **not** subtotal alone |
| `order_fees` | Per-order snapshot | **Unchanged.** Still not a foreign key onto the master row |

**Wave 2 — the information architecture**

| Surface | State today | After |
|---|---|---|
| `/super-admin/events` | A list | **A `DataTable`** — name, quota, start/end, open-public-page control — under summary cards (FR-232, FR-233) |
| `/super-admin/events/[id]` | One long page: editor, content, ticket types, packages, danger zone | **Summary cards + 7 tabs** (FR-230). Delete moves to the header |
| `/admin/event` | The branding form only | **The same detail page**, entered directly, no list step (FR-232) |
| Ticket types & packages | Two sections | **One table** with a `Type` column reading `Package` or `Single` (FR-230) |
| T&C / activities / guest stars / guidelines | Four editors | **One tab** (FR-230) |
| `/super-admin/social-media` | Standalone page | Reachable as the event's **Social media tab**; the standalone page is out of scope here and is NOT deleted by this increment |
| `/admin/orders`, `/admin/attendees` | Do not exist | **New pages**, single-event, no event column or filter (FR-231) |
| The Admin's sidebar | 8 entries | **10** — MAIN MENU gains Orders and Attendees (FR-218, amended) |
| Visitor handle prefix | No console editor (FR-219's accepted gap) | **The Prefix tab.** The gap closes (FR-219, amended) |
| Delete event | A danger zone on the detail page | **A header control with the shared alert dialog, Super Admin only** (FR-229) |

### Technical Context — delta only

**Storage**: **TWO MIGRATIONS, one per wave.** `000041` carries the `fees.event_id` column, the index
swap and the four `/admin/fees` seeds; `000042` carries wave 2's 34 permission rows and no schema.
`SCHEMA.md` moves with `000041` (D-02); `000042` touches no table.

*(Corrected during implementation. This said one migration carrying every seed, which cannot work:
`cmd/api/permissions_test.go` checks routes against seeds in BOTH directions, so a seed whose route
is not yet mounted fails the build — exactly the state wave 1 would ship in. A plan that splits
delivery must split its seeds the same way.)*

**THE INDEX SWAP IS THE MIGRATION'S ONLY IRREVERSIBLE-FEELING STEP AND IT MUST COME FIRST.**
`fees.name` is `VARCHAR(100) NOT NULL UNIQUE` today. The order is: add the column, **drop
`fees_name_key`**, create `UNIQUE (name) WHERE event_id IS NULL` and
`UNIQUE (event_id, name) WHERE event_id IS NOT NULL`, then index `fees(event_id)`. A migration that
adds the column and leaves the old constraint standing admits no event fee named `PPN` anywhere, and
fails on the first one rather than at deploy time.

**No data moves.** The two seeded rows already have `event_id IS NULL` the moment the column exists
with no default, so "they become global" costs zero statements. This is the whole benefit of the
two-scope decision over the copy-per-event model it superseded.

**Backend**: `internal/order` (fees, orders list), `internal/event` (event and content routes
re-mounted for the Admin). **No domain imports another**; the Admin's scope arrives from
`auth.ActingContext.EventID`, resolved by middleware already in place.

**THE ADMIN'S EVENT ROUTES ARE THE SAME HANDLERS ON A SECOND MOUNT POINT, WITH THE SCOPE RESOLVED
DIFFERENTLY.** `eventAdminHandler.RegisterAdminRoutes(adminAPI)` mounts event CRUD on
`/api/v1/super-admin` today. The Admin gets an `/api/v1/admin` registration of the same methods where
the event id is **forced from `ActingContext.EventID`** instead of read from the path, query or body.
Duplicating the handlers per workspace is the alternative and is rejected: two copies of event
validation drift, and the drift is invisible until one workspace accepts something the other refuses.

**Route shape stays FLAT.** `internal/event/admin_handler.go` records that ticket-type routes are
flat per PRD.md §1.5, which is LOCKED — `/admin/ticket-types` with `event_id` in the query or body,
never `/admin/events/:id/ticket-types`. **Fees follow the same convention**: scope is carried in the
body and the DTO, not in the path. `POST /super-admin/fees` with `event_id` present creates an event
fee and absent creates a global one; `GET /super-admin/fees?event_id=…` returns that event's rows
**plus** the globals, each carrying `scope` and `editable`. The Admin's `/admin/fees` accepts no
`event_id` at all and MUST refuse a body that carries one.

**Frontend**: the detail page is a **server component** reading `searchParams` for the active tab;
each tab's editor is a client island only as far as its own interaction needs, which is what
[the existing detail page](../../frontend/app/\(super-admin\)/super-admin/\(workspace\)/events/\[id\]/page.tsx)
already does with `EventEditor`, `EventContentManager` and the two inventory sections. Writes are
**server actions**. The four list surfaces use `components/ui/data-table`.

**Unknowns**: none. The clarification session of 2026-09-11 closed all seven, including the one
`MAY` the first draft of FR-228 contained.

**Ten traps.**

1. **`UNIQUE (event_id, name)` ALONE DOES NOT CONSTRAIN THE GLOBAL ROWS.** In PostgreSQL `NULL` is
   never equal to `NULL`, so a composite unique index admits any number of global rows named `PPN` —
   each of which is then applied to **every booking on every event**. Two partial indexes are
   required. This is the defect most likely to reach production, because it is invisible until a
   second global fee is created with the same name and then silently double-charges everywhere.
2. **An event fee named for an active global fee double-charges, and nothing downstream catches it.**
   The union applies both, `order_fees` freezes whatever was computed, and the order carries two
   `PPN` lines. It MUST be refused at write time on both fee surfaces — the Admin's and the Super
   Admin's — and the check is a query against the global rows, not a uniqueness constraint, because
   the two rows legitimately differ in `event_id`.
3. **THE SCOPED READ MUST STAY ONE QUERY ON THE BOOKING TRANSACTION.** `ListActiveFeesTx` is called
   inside the quota-lock transaction precisely so it does not take a second pool connection while row
   locks are held. Two scopes MUST NOT become two round trips, and neither may become a cache read:
   **no cache call inside an order-writing transaction** (AGENTS.md, Things that bite; Principle IV).
   One `WHERE event_id IS NULL OR event_id = $1` does it.
4. **`resetDatabase` TRUNCATES `fees`, SO THE ACCEPTANCE SUITE HAS NO GLOBAL FEES BY DEFAULT.**
   `guest-purchase.spec.ts` already knows this — its fee scenario calls `createFee` rather than
   relying on the seed, with a comment saying exactly why. The consequence for this increment is
   that **`createFee` in `__test__/support/api.ts` must gain a scope argument**, and SC-026's
   "a global fee reaches an event created afterwards" assertion must seed the global itself. A helper
   that keeps posting scopeless bodies will keep passing while proving nothing about the new model.
5. **`cmd/api/permissions_test.go` COMPARES ROUTES TO SEEDS IN BOTH DIRECTIONS.** Every route added
   here — and there are many — is dead without a seed row, and a seed with no route fails the build
   too. The middleware fails closed, so an unseeded route is refused **for everyone, including the
   Super Admin**. Budget the seed block in `000041` as real work, not as a footnote.
6. **DELETING AN EVENT IS ALREADY RESTRICTED BY THE SCHEMA AND THE HEADER CONTROL MUST SAY SO.**
   `ticket_types.event_id` is `ON DELETE RESTRICT`, so an event with ticket types cannot be deleted
   and the API answers a refusal, not a success. `fees.event_id` joins the cascade side (`ON DELETE
   CASCADE`) and `order_fees` is not a foreign key at all, so **past orders keep their frozen lines
   through an event delete**. The dialog must present the RESTRICT refusal as a reason, not as a
   generic failure.
7. **A SECOND WRITE PATH TO `events` IS A SECOND PLACE TO FORGET CACHE INVALIDATION.** The public
   event payload is cached (spec 023). The Super Admin's event update invalidates it today; the
   Admin's new update route reaches the same rows and MUST invalidate identically. Principle VII's
   duty attaches to the write, not to the workspace.
8. **FEES MUST NOT ENTER A CACHED EVENT DTO.** `SCHEMA.md`'s `username_prefix` comment states the
   rule this increment must not break — *"NOT in any cached DTO, and that is what keeps it out of
   Principle VII's invalidation duty… Adding it to the public event DTO is the change that would
   attach the duty."* The Fee tab reads fees through the fee endpoint. Folding them into the cached
   event payload to save a request would attach an invalidation duty to every fee edit.
9. **THE ADMIN'S ORDERS LIST MUST REUSE THE EXISTING `event_id` FILTER, NOT A NEW JOIN.**
   `internal/order/admin_handler.go` already reads an optional `event_id` (lines 97 and 120) and the
   join through `order_items → ticket_types` already exists behind it. The Admin's list is that same
   query with the id forced from the session. Writing a second join is how the two lists come to
   disagree about what "an order on this event" means.
10. **THE TAB MUST LIVE IN THE URL OR THE ADMIN'S WHOLE WORKSPACE IS ONE UNADDRESSABLE SCREEN.**
    FR-230 requires it and FR-222 is why it matters: `/admin` redirects to the event detail, so
    without a tab parameter an Admin cannot link a colleague to the Tickets tab, cannot reload onto
    it, and cannot go back to it. It also makes every acceptance scenario navigate by clicking rather
    than by `goto`.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I. Modular Monolith** | PASS | Two existing domains change. No new domain, no new deployable, no new process. |
| **II. Domain Isolation** | **PASS, and this is the row to read twice.** | `fees` lives in `internal/order` and gains a foreign key onto `events`. **A schema relationship is not an import** — `internal/order` already relates to `events` through `ticket_types`, and where it needs event *behaviour* it declares `EventProvider` itself (`internal/order/event_provider.go`). No `import` of `internal/event` may be added; `cmd/api/architecture_test.go` enforces it and would fail the build. The Admin's scope arrives from `auth.ActingContext`, which the composition root already resolves. |
| **III. DTO Isolation** | PASS | `FeeResponse` gains `scope` and `editable` — both computed at the boundary from `event_id` and the caller's role, neither stored. sqlc rows stay in the repository. |
| **IV. Transactional Integrity** | **PASS, and substantive.** | The scoped fee read stays **one query on the booking transaction** (trap 3). No cache call and no gateway call enters a transaction. The quota `UPDATE`'s row lock is held no longer than it is today. |
| **V. Payment Gateway** | N/A | The gateway still receives one `total_amount`. How that total was computed is upstream of the abstraction and does not cross it. |
| **VI. Guest-First MVP Scope** | PASS | No guest surface is added or removed. The breakdown the guest already sees keeps its shape — **what changes is which rows populate it**, which is a data change, not a scope expansion. |
| **VII. Cache** | **PASS, with two traps.** | Fees are read on the booking transaction and are **not cached** — keep it that way (trap 3) and keep them **out of the cached event DTO** (trap 8), which is the rule `SCHEMA.md` already states for `username_prefix`. The Admin's new event-update route reaches cached rows and MUST invalidate exactly as the Super Admin's does (trap 7). |
| **VIII. End-to-End Acceptance** | **PASS, and it is by far the most expensive row.** | Wave 1 changes money on the guest purchase journey. See below. |
| **IX. Request Throttling** | PASS | No new throttle class and no new threshold. Two new spec files need `CLIENT_SUBNETS` entries or their scenarios share an allowance with another file's. |
| **X. Frontend Rendering & Data Boundary** | PASS | The detail page and the four lists are **server components**; writes are **server actions** validating against the shared schema. The browser never addresses the ticketing API. The active tab is a `searchParams` read, which is a request-time read on a page that already has one. |
| **XI. Append-Only Ledger** | N/A | No points move. |
| **XII. Visitor Identity** | **PASS, with a fact worth recording.** | The Prefix tab writes `events.username_prefix`, and handles are stamped **at slot creation**. Editing the prefix therefore does **not** restamp existing `attendees.username` values, so an event that changes it will hold handles of two shapes. That is correct — a handle already shown to a visitor must not change under them — but it MUST NOT be "fixed" later by a backfill, and no code may assume one event has one prefix in its data. |
| **XIII. The Session Is the Authority** | PASS | The Admin's event scope is read from the session on every request, never from a client-supplied `event_id`. `/admin/fees` MUST refuse a body carrying one rather than honouring it. |

**Amendment required: none.** Every rule that bites is one this plan obeys.

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** **Yes — three of them, and one is the guest purchase journey.**
      Wave 1 changes which fee rows price a booking, and `guest-purchase.spec.ts` asserts the
      subtotal-then-total presentation with a fee it creates itself. `admin-console.spec.ts` drives
      `/super-admin/fees` and asserts the paging control on four list routes including
      `/super-admin/events`. `event-admin.spec.ts` (79 KB) navigates the event detail page that
      wave 2 turns into tabs.
- [x] **Behaviour change means suite change, in the same commit.** `event-admin.spec.ts` and
      `event-social.spec.ts` change shape wholesale — every interaction with the detail page now
      goes through a tab. `admin-console.spec.ts` changes where fees are reached from.
      `shell-correspondence.spec.ts` asserts the Admin's rail, which gains two entries (FR-218).
- [x] **New user-visible flows?** Yes, four: the Admin's event detail entry, `/admin/orders`,
      `/admin/attendees`, and the Fee tab at both scopes. **Two new spec files**, each with a
      `CLIENT_SUBNETS` entry in `frontend/__test__/support/env.ts` — `"event-fees": 29` and
      `"admin-event": 30`, the next free octets after `profile: 28`.
- [x] **Bugfix?** No. But traps 1 and 2 describe defects that are invisible in a passing suite and
      wrong in production, so each gets an assertion rather than a comment.
- [x] **Cache-off mode?** Worth one pass. Trap 7 is a cache-invalidation change on a new write path,
      and the cache-off run is where a missing invalidation stops being masked.
- [x] **The spec gap the clarify pass flagged is closed here.** `checklists/requirements.md`
      unchecked *"All acceptance scenarios are defined"* and *"User scenarios cover primary flows"*
      because FR-228–FR-233 arrived without them. The assertions below are those scenarios; the
      checklist items go back to checked when `spec.md`'s User Scenarios section carries them.

**Nine assertions worth writing:**

1. **A global fee reaches an event created afterwards.** Seed a global fee, THEN create an event,
   then book on it. The global line is on the order. This is the whole case for the two-scope model
   over the copy-per-event one it superseded, and no existing scenario can catch it because
   `resetDatabase` truncates `fees` (trap 4).
2. **Two events with different event fees price the same basket differently**, and neither carries
   the other's line. SC-026's core.
3. **An event with no fees of its own still charges the globals** — `total_amount` is
   `subtotal + globals`, not `subtotal`. The assertion that would have failed under the superseded
   model.
4. **A second global fee named `PPN` is refused.** Trap 1 from the outside: without the partial
   index this succeeds, and every event silently double-charges from that moment.
5. **An event fee named for an active global fee is refused**, on both the Admin's surface and the
   Super Admin's. Trap 2.
6. **An Admin cannot touch a global fee.** The Fee tab renders them without controls, AND a direct
   `PATCH`/`DELETE` with a valid Admin credential naming a global id is refused. SC-027's second
   half — and the screen half alone is not evidence.
7. **An Admin cannot delete their own event**, by control or by endpoint, and the endpoint refusal
   uses **their own event's id** so it cannot be mistaken for cross-event scoping. SC-027's first
   half.
8. **The Admin lands on their event detail with no list step**, the tab is in the URL, and a reload
   onto a deep tab link works. FR-222, FR-230, trap 10.
9. **The revenue card excludes a free registration** from both figures, and the two figures differ
   by exactly the order's frozen `order_fees` sum. SC-028 — the assertion needs one settled purchase
   and one free registration on the same event, which `free-registration.spec.ts` already knows how
   to arrange.

### Work, by layer

**Database**

- `backend/migrations/000041_event_scoped_fees.up.sql` / `.down.sql` — in this order: add
  `fees.event_id UUID NULL REFERENCES events(id) ON DELETE CASCADE`; **drop `fees_name_key`**; create
  `UNIQUE (name) WHERE event_id IS NULL` and `UNIQUE (event_id, name) WHERE event_id IS NOT NULL`;
  index `fees(event_id)`; seed the permission rows for every route added below. No data statement —
  the seeded rows become global by having no `event_id` (trap 1, and the "no data moves" note above).
  The down migration must restore the single unique constraint, which **fails if any event fee
  duplicates a global name** — say so in the file rather than letting a rollback fail mysteriously.
- `SCHEMA.md` — the column, both partial indexes, and a comment recording why the composite index
  alone is wrong. Same commit (D-02). The `fees` block's "Admin-managed at `/admin/fees`" line is
  corrected to `/super-admin/fees`, global scope only.

**Backend — `internal/order`**

- `queries/*.sql` — the booking read becomes `WHERE is_active AND (event_id IS NULL OR event_id = $1)`,
  ordered globals-first then `position`. The two admin fee lists (global; event-union). The
  name-collision check against active globals. Then `sqlc generate`.
- `service.go` — `computeFeeLines` is unchanged arithmetic; only its input set changes. The call site
  passes the booking's `EventID`, which `BookingRequest` already carries.
- `dto.go` — `FeeResponse` gains `scope` (`GLOBAL`/`EVENT`) and `editable`, both computed at the
  boundary. Fee write DTOs gain an optional `event_id` on the Super Admin's surface and **reject**
  one on the Admin's (Principle XIII).
- `admin_handler.go` — `/super-admin/fees` becomes global-scoped by default and accepts
  `?event_id=…` for the union read; create/update/delete resolve scope from the body. New
  `/admin/fees` registration on `staffAPI` with the event forced from `ActingContext.EventID`.
- The orders list gains an Admin mount that forces `event_id` from the session — **reusing the
  existing optional filter** (trap 9), not a new join.
- Go tests: the union read; globals-first ordering; both collision refusals; an Admin write naming a
  global id refused; an Admin body carrying `event_id` refused; and a booking on an event with no
  fees of its own charging `subtotal + globals`.

**Backend — `internal/event`**

- An `/api/v1/admin` registration of the event, content, social, ticket-type and package routes,
  with the event id forced from `ActingContext.EventID` — **the same handler methods**, a different
  scope resolver (see Technical Context). The Super Admin's registration is untouched.
- The Admin registration MUST NOT include event **create** or **delete** (FR-229, FR-042).
- The attendees list gains its Admin mount, scoped the same way.
- Go tests: an Admin reaching another event's id is refused; the Super Admin's behaviour is unchanged.

**Backend — `cmd/api`**

- `main.go` — the new `staffAPI` registrations, beside the existing `pointsHandler.RegisterAdminRoutes(staffAPI)` block.
- `permissions_test.go` passes only when every new route has a seed in `000041` and vice versa
  (trap 5). Expect this to be the first thing that fails.

**Frontend**

- `app/(super-admin)/super-admin/(workspace)/events/page.tsx` — `DataTable`, summary cards, the
  open-public-page control distinct from the row's own navigation (FR-232).
- `app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx` — summary cards + the 7-tab shell,
  `searchParams`-driven; the header gains the delete control and loses the danger zone.
- `app/(admin)/admin/(workspace)/event/page.tsx` — the same detail shell, event from the session, no
  Fee tab, no delete control.
- `app/(admin)/admin/(workspace)/orders/` and `.../attendees/` — new pages, `DataTable`, **no event
  column and no event filter** (FR-231).
- `components/shared/event-detail/` — the tab shell (sub-sidebar ≥ lg, tabs below), and the tab
  bodies. `EventEditor`, `EventContentManager`, `EventDangerZone`, `TicketTypesSection` and
  `PackagesSection` are **moved and re-parented, not rewritten**; the two inventory sections merge
  into one table with a `Type` column.
- `components/shared/event-detail/fee-tab.tsx` — one component for both roles: globals read-only,
  event rows editable. The role difference is the tab's presence, not its contents (FR-228).
- `components/admin/admin-shell.tsx` — two new MAIN MENU entries (FR-218).
- Unit tests: the `Type` column's two values; the read-only global row rendering no controls; the
  summary card's two labelled revenue figures at ~400px; the tab shell's URL round-trip.

**Acceptance**

- `frontend/__test__/support/env.ts` — `"event-fees": 29`, `"admin-event": 30` in `CLIENT_SUBNETS`.
- `frontend/__test__/support/api.ts` — **`createFee` gains a scope argument** (trap 4); add an
  attendee/order arrangement helper only if one is missing.
- `frontend/__test__/specs/event-fees.spec.ts` — assertions 1–6.
- `frontend/__test__/specs/admin-event.spec.ts` — assertions 7–9.
- `guest-purchase.spec.ts`, `admin-console.spec.ts`, `event-admin.spec.ts`, `event-social.spec.ts`,
  `shell-correspondence.spec.ts` — updated in the same commit as the behaviour they cover.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets the Admin's event-management surface —
event read/update, content, social, ticket types, packages, fees, orders and attendees, all under
`/api/v1/admin` and all scoped from the session — plus `scope` and `editable` on the fee payload and
the `?event_id=` union read on `/super-admin/fees`.

It gets **no `POST /api/v1/admin/events` and no `DELETE /api/v1/admin/events/:id`**, which is the
record that FR-229 and FR-042 were honoured in the route table rather than in a handler check. It
gets **no nested `/events/:id/fees` path**, which is the record that PRD.md §1.5's flat convention
was followed. And it gets **no change to the booking or checkout request shapes** — per-event fees
are resolved server-side from an `event_id` the request already carried, so no guest-facing contract
moves at all.

### Post-design constitution re-check

**PASS on all thirteen, no amendment.** Three rows carry the weight: **Principle II**, because
putting an `events` foreign key in the order domain's table is one careless `import` away from a
violation; **Principle VII**, because this increment adds a second write path to cached event rows
and a new payload that must stay out of the cached DTO; and **Principle VIII**, because wave 1
changes how money is computed on the most heavily covered flow in the product.

Design added one column, two partial indexes, one migration, one new list-shaped payload field pair
and about two dozen re-mounted routes. It added no table, no domain, no cache surface, no throttle
class, no gateway change and no cross-domain import.

**Two things ship open, deliberately.** `/super-admin/social-media` survives as a standalone page
even though social media is now also a tab — removing it is not in this increment's scope and the
spec does not require it. And an event that edits its visitor handle prefix keeps its existing
attendee handles, so one event can hold handles of two shapes (Principle XII row); that is correct
behaviour, not debt to be backfilled away.

## Increment — The Attendance Overview (2026-09-14)

The attendees page, rebuilt from design node `2460-1445`. Story: **US4**, scenarios 58–66. Ids
resume at **T738**.

**TWELVE REQUIREMENTS FROM ONE DAY, SETTLED IN TWO PASSES.** FR-260 to FR-265 were clarified from a
written description; FR-266 to FR-271 later the same day, once the design itself was read. The
second pass supersedes parts of the first — the column set, the "Ticket List" heading, the card
labels — and the spec keeps both with the supersession recorded in place. **Plan against the second
pass.** A reader implementing FR-261's column list will build the wrong table.

**IT IS THE FIRST INCREMENT HERE TO TOUCH THE GATE.** Every previous one moved console surfaces.
This one adds a column only the admission path can write, which reaches the ticket domain, the actor
plumbing in `cmd/api`, and — the part that is easy to miss — a cache the admission path has never
invalidated.

**IT ALSO INHERITS TWO PRE-EXISTING DEFECTS IT CANNOT ROUTE AROUND.** Both are recorded in full
below: the attendee list goes stale after every scan, and the event-options route handler discards
the paging and search its own hook sends. Neither was introduced here; both stand between this
design and a working screen.

### What ships

| Element | Today | After |
|---|---|---|
| Rows | every attendee slot, including bookings that never settled | **issued tickets only** (FR-266) |
| Columns | Name, Email, Ticket type, Order, Status, Origin | **Attendee** (name + ticket code), **Ticket**, **Scan Time**, **Email**, **Scanner**, **Status** (FR-267) |
| Ticket cell | the ticket type's name | **"Bundle"** or **"Single"**, nothing else (FR-267) |
| Who admitted it | *recorded nowhere* | **`tickets.validated_by`**, stamped at admission (FR-268) |
| When it was admitted | inferred from `updated_at` | **`tickets.validated_at`**, stamped once (FR-263) |
| Sort | order date, name, id | **`validated_at DESC NULLS LAST`**, then issue date, name, id (FR-263) |
| Filters | search, event *(Super Admin, eager prop)* | search, **type**, **status**, **scanner**, event — **every one a lazy combobox** (FR-262, FR-268, FR-269) |
| Search matches | name, email, order number | **name and ticket code only** (FR-270) |
| Summary cards | Ticket holders / Admitted / Not yet admitted / Revoked | **Total Tickets / Checked In / Not Checked In / Revoked** (FR-260) |
| Status wording | badge says `USED`, card says "Admitted" — **already disagreeing** | one vocabulary, one module (FR-267) |
| Page header | "Attendees" | **"Attendance Overview"**, a `Total Registrations — {event} — {period}` caption, and a date-range picker (FR-264, FR-271) |
| Sidebar entry | "Attendees" | **"Attendance Overview"**, same route (FR-271) |
| Date pickers | `DateTimePicker` + `DateTimeRangePicker` | **one component**, four call sites migrated (FR-265) |

### Technical Context — delta only

**One migration, `000051`.** Two columns on `tickets` — `validated_at TIMESTAMPTZ` and
`validated_by UUID REFERENCES users(id) ON DELETE RESTRICT` — plus the index the new sort needs.
**No backfill of either.** `updated_at` is not a safe source for `validated_at`: revocation moves it
too, so a backfill would date a revoked ticket's admission to the moment it was withdrawn. Nobody
recorded the scanner at all. `SCHEMA.md` changes in the same commit (repo rule). The seeded
`master_ticket_status` vocabulary does **not** change — the design draws a fourth badge and the
master list holds three.

**THE ACTOR DOES NOT REACH THE ADMISSION PATH TODAY, AT ANY LAYER — THAT IS THE STRUCTURAL CHANGE.**

- `MarkTicketUsed` (`internal/ticket/queries/ticket.sql:45`) takes the code alone.
- `Repository.MarkUsed` (`repository.go:98`) passes the code alone.
- `Service.MarkUsed` (`service.go:227`) and `Service.MarkUsedAtGate` (`service.go:307`) hold no
  actor; the `Service` struct (`service.go:34`) has no user-id field of any kind.
- `Handler.markUsed` (`handler.go:118`) never consults the echo context.
- `ticket.GateActor` (`handler.go:43`) is `func(echo.Context) (uuid.UUID, bool)` and yields the
  **event id only**, by deliberate design — the comment at `handler.go:37-42` records that only the
  event is taken because *"whether this account MAY admit was already settled by the authorization
  middleware."* That reasoning remains correct for **authorization** and is now insufficient for
  **recording**.
- At `cmd/api/main.go:825-831` the adapter calls `auth.ActorFrom(c)` and returns `*actor.EventID`.
  **`actor.UserID` is right there and is thrown away** (`internal/auth/dto.go:64`).

So the type widens to yield the user id, and the Super Admin's console — which has **no actor
resolver at all** — gains one on the established `order.ActorResolver` / `points.ActorResolver`
pattern (`cmd/api/adapters.go:146`, `:168`). **This is Principle II's prescribed shape**: a func type
declared by the consuming domain and satisfied in the composition root. `architecture_test.go`
forbids the shortcut — `internal/ticket` may not import `internal/auth`.

**Wiring only the gate leaves every Super Admin admission with a NULL scanner**, which reads on
screen as "nobody scanned it" rather than "a super admin did", and no test that drives only the gate
would catch it.

**`internal/ticket/queries/ticket.sql:45` CARRIES A COMMENT THAT EXPIRES HERE.** It reads
*"updated_at records when the ticket was consumed — SCHEMA.md is LOCKED and the tickets table has no
used_at column."* Both halves stop being true with this migration. Correct it in place, or the next
reader concludes the column they are looking at cannot exist.

**The DTO's `UsedAt` switches source** — `repository.go:76` maps `UsedAt: row.UpdatedAt` and must
read `validated_at` (FR-263). That value is not display-only: it is interpolated into the gate's
refusal for an already-used ticket (`alreadyUsedMessage(detail.UsedAt)`, `service.go:326`). **For
tickets admitted before this migration `validated_at` is NULL**, so the refusal must still read
truthfully when it is absent rather than printing a zero time.

**PRE-EXISTING DEFECT 1 — THE LIST GOES STALE AFTER EVERY SCAN. Principle VII, and this increment
fixes it.** `grep -rn "cache" internal/ticket/*.go` returns nothing outside tests: the ticket domain
holds no cache reference at all. `AttendeesAdminKey` (`pkg/cache/surfaces.go:231`) sits in
`Scope: Orders()`, a generation counter invalidated only by order, registration and payment writes.
Admission flips `ticket_status`, which is a **column on that cached list**, and invalidates nothing.
The staleness is real today and has been invisible because the column changes rarely and nobody
looked. **FR-263 makes it a guaranteed, visible failure**: SC-036 measures that an admitted ticket
moves to the top of the list, and with the cache on it will not. Admission must invalidate
`cache.Orders()` **after commit** — `cache.Through` refuses to run inside a transaction
(`pkg/cache/through.go:30`), which is the guard rail, not a workaround.

**PRE-EXISTING DEFECT 2 — THE EVENT-OPTIONS ROUTE DISCARDS ITS OWN QUERY STRING, AND FR-269 WALKS
INTO IT.** `app/api/super-admin/events/options/route.ts:16` is `export async function GET()` — it
takes no `request` and forwards nothing. `useAdminEventOptions` (`hooks/admin/useAdminEventOptions.ts:52-61`)
carefully builds `page`, `limit` and `query`; all three are dropped. With ten or more events
`getNextPageParam` never returns `undefined`, so each scroll appends the whole catalogue again, and
the typed term never reaches the API. Its own test (`route.test.ts:26-29`) asserts the broken call.
**FR-269 turns the Super Admin's event filter into `EventCombobox`, so this must be fixed first** —
otherwise the increment ships a filter that duplicates its options as you scroll.

**PRE-EXISTING DEFECT 3 — THE SCREEN ALREADY CONTRADICTS ITSELF ON STATUS WORDING.** `StatusBadge`
renders the **raw status string** as its child (`status-badge.tsx:183`); `VISUALS` (`:72-88`) maps
status to `{variant, Icon}` and carries **no label field at all**. Meanwhile
`attendee-admission-cards.tsx:5-9` holds a competing `ADMISSION_LABELS` map reading "Admitted" /
"Not yet admitted". So today a row's badge says `USED` while the card above it says "Admitted".
FR-267 puts one vocabulary in the shared module, which means **adding a label to `StatusVisual`** and
changing exactly two call sites. A third copy of the vocabulary lives at
`lib/list-summary/empty-summaries.ts:36`.

**The list flips its join direction, and its count must flip with it.** `ListAttendeesAdmin`
(`internal/order/queries/order.sql:367`) is attendee-first with `LEFT JOIN tickets`, and its doc
comment at `:379-395` **emphatically instructs that the join stay LEFT**. FR-266 reverses that
instruction; the comment must be rewritten, not merely contradicted. Three consequences:

- `CountAttendeesAdmin` (`:350`) carries the paired instruction *"Keep the two WHERE clauses
  identical"* — it changes in lockstep or the pager claims rows the list cannot produce.
- **The list and the summary converge.** `CountAttendeesByTicketStatusAdmin` (`:866`) is already
  `INNER JOIN tickets` because it counts holders; once the list is too, the deliberate asymmetry its
  doc comment records **ceases to exist** and both should say so.
- The `is_registration` EXISTS subquery (`:398-402`) can go with the Origin column FR-267 deletes.

**Event scoping does not run through an `event_id` column.** `attendees` has none;
`ticketTypeScope` (`admin_service.go:277`) translates `EventID` into a `[]ticket_type_id` through the
event domain, and `forceEventScope` (`admin_handler.go:114`) overwrites the query param from the
session and fails closed. **The new filters must compose with that, not replace it.**

**Cross-domain read JOINs grow by one — and it is a first.** `internal/order`'s SQL already reaches
`ticket_types`, `packages`, `events`, `tickets` and `master_ticket_status`, sanctioned in the file
itself (`order.sql:62`: *"Principle II permits that on a READ"*). It has **never** joined `users`.
The scanner's display name makes that the first order→auth SQL join in the domain. It is a read, and
Principle II binds write/update operations — but `architecture_test.go` inspects **Go imports only**
and cannot see it, so the judgement is recorded here rather than delegated to a test.

**The summary is not cached and needs no cache work** — there is no summary family in
`surfaces.go`'s closed set. The **list** key grows by five dimensions: `type`, `status`,
`scanned_by`, `start_date`, `end_date`. **`Family` and `Scope` do not change** — the constitution's
family set is closed and `attendees` is already in it.

**THE SCANNER OPTIONS LOOK LIKE A REUSE AND ARE NOT — see research Decision 25.**
`GET /api/v1/super-admin/users` (`lifecycle_handler.go:456`) already answers "gate keepers at event
Y, searchable and paged" via `role_id=4&event_id=…`. It is also granted to **role 5 alone**
(`migrations/000034_staff_soft_delete.up.sql:70-71` grants it `WHERE r.id = 5`), so an event Admin
calling it gets a 403 — and granting it to them would hand a single-event operator a cross-event
roster of every account in the system. **The event-scoped twin cannot return the other half of the
set either**: FR-268's options include every Super Admin, whose assignment is `GLOBAL` with a NULL
`event_id`, so `ListStaff`'s `ur.event_id = $1` filter excludes them by construction. Two roles
cannot be fetched by one existing call, and cannot be fetched by two either, because the Admin holds
neither route that returns the second. **A dedicated
`GET /api/v1/{admin,super-admin}/attendees/scanners` is therefore the only shape that does not move
a permission boundary.** Gate Keeper is role 4, Super Admin role 5
(`migrations/000019_rbac_auth.up.sql:40-52`, mirrored at `internal/auth/lifecycle.go:46-47`).

**No date picker in the tree is wired to a URL parameter.** All six call sites of the two pickers are
form fields with local state. FR-264's header range needs a new URL-owning adapter; the template is
`event-filter.tsx:40-61` — the half that owns the address — wrapped around the merged picker.

**The query key's `scope` is appended in three places** — `useAdminAttendees.ts:27`, admin
`page.tsx:85`, super-admin `page.tsx:94`. Any key change touches all three, or the server's
dehydrated entry stops matching the client's key and the table silently refetches.

**Census.** `bun run census` is a checked gate (`frontend/AGENTS.md:186`). Two entries leave —
`date-time-picker.tsx`, `date-time-range-picker.tsx` (`AGENTS.md:403-404`) — one replaces them, and
the scanner filter adds a client component. Reseed with `--write`; let the diff be read.

**Throttling.** A new acceptance spec file needs its own `CLIENT_SUBNETS` entry
(`__test__/support/env.ts:373`); the next free fourth octet is **31**.

**Permission seeding, if an options route is added.** `name` is `"<METHOD> <path-without-/api/v1/>"`,
`path` is the echo pattern; **each `VALUES` tuple must stay on one physical line** — the parser in
`permissions_test.go` does not survive a wrapped tuple — the group must be mounted on a **named**
variable, and the `notYetRegistered` exemption map must stay empty. An unseeded staff route is a 403
for everyone, Super Admin included.

**Unknowns**: none. The scanner-options shape was the one open question and **research Decision 25
settles it** — a dedicated options route per workspace, for the permission reason above rather than
for tidiness.

### Ten traps

1. **The stale list.** Above. The only one that makes a shipped requirement silently untrue. Verify
   with `E2E_CACHE_ENABLED` both ways; a green cache-off run proves nothing about it.
2. **Half the scanners.** Wiring the gate and not the Super Admin's console leaves NULLs that read as
   data loss.
3. **The broken options route.** Fix before adopting `EventCombobox`, and fix its test with it.
4. **The LEFT-join instruction.** `order.sql:379-395` tells the next reader to keep the join LEFT.
   Rewrite it; a contradicted comment is worse than none.
5. **`CountAttendeesAdmin` in lockstep.** Its own comment says so.
6. **`UsedAt` is a message, not just a cell.** NULL for pre-migration tickets; the refusal must read.
7. **Four shipped acceptance scenarios break BY DESIGN**, and each must be updated here rather than
   found by the maintainer's run: `admin-event.spec.ts:317` asserts the heading `"Attendees"`;
   `admin-event.spec.ts:463` asserts the card labels *Ticket holders* / *Admitted* / *Not yet
   admitted* **and asserts that an unsettled booking appears in the list** — FR-266 removes that row,
   so the scenario's subject changes, not just its strings; `admin-console.spec.ts:166` asserts the
   sidebar marker `"Attendees"`; `admin-console.spec.ts:1124` reaches the search box by the
   placeholder `/part of a name/` and then asserts the row reads `"Registered"`, a column FR-267
   deletes. Two unit tests go the same way: `attendee-admission-cards.test.tsx:23-32` and
   `status-badge.test.tsx`.
8. **The date-picker merge reaches three forms this increment otherwise never touches** —
   `event-form.tsx:341`, `ticket-form-dialog.tsx:230,260`, `package-form-dialog.tsx:228` — plus
   `event-time-dialog.tsx:113,121`. FR-265 requires behaviour preserved at each. A regression there
   is a date field on a form nobody changed, which is the hardest kind to attribute.
9. **"Bundle" is a label; `package` is the value.** FR-262 keeps the URL value while the control
   reads "Bundle". Renaming the parameter breaks saved links and disagrees with the schema.
10. **The summary's date-window exception.** With a range applied, *Not Checked In* reads 0 and
    Total = Checked In + Revoked (FR-264). That looks like a bug to anyone who has not read the
    requirement, and a later "fix" would break SC-039.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I. Modular Monolith** | PASS | No new domain. The admission write stays in `ticket`; the list read stays in `order`. |
| **II. Domain Isolation** | PASS | The actor reaches the ticket domain through a **func type declared there and satisfied in `cmd/api`** — the constitution's named remedy, and the only one `architecture_test.go` permits. The new `users` JOIN is a **read**; the rule binds write/update operations. Recorded rather than assumed, because it is the domain's first order→auth join and no test can see it. |
| **III. DTO Isolation** | PASS | The row gains fields on the domain's own `AttendeeSummary` (`dto.go:435`); no sqlc struct reaches the wire, and `architecture_test.go` forbids a transport file importing `ordersql` regardless. |
| **IV. Transactional Integrity** | PASS | The guarded single-statement `UPDATE` keeps its shape and gains two SET columns, so two simultaneous scans still cannot both succeed. **No cache call inside it** — invalidation runs after commit. |
| **V. Payment Gateway** | N/A | No money moves. |
| **VI. Guest-First MVP Scope** | PASS | Console and gate only. No guest surface changes; the QR still encodes the bare code. |
| **VII. Cache** | **PASS, BY REPAIR** | `attendees` is an enumerated cacheable surface. The key grows by five dimensions; Family and Scope untouched. **This increment closes a live invalidation gap rather than opening one.** Kill switch unaffected; both modes must run. |
| **VIII. End-to-End Acceptance** | PASS | See below — the row carrying the most work. |
| **IX. Request Throttling** | PASS | No new class or threshold. One new `CLIENT_SUBNETS` entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | Both pages stay server components reading through `lib/server/api`; the table, filters and picker are the client islands they already were. Scanner options are fetched from **this application's own route handler**, never the ticketing API. |
| **XI. Append-Only Ledger** | PASS | No entry, source, author or timestamp changes. Admission still credits nothing — FR-102's list of what mutates points is untouched. |
| **XII. Visitor Identity** | PASS | The handle leaves this table (FR-267) and stays on the leaderboard and the ledger. How a handle is asserted or stamped does not change. |
| **XIII. The Session Is the Authority** | PASS | The Admin's scoping still comes from the credential through `forceEventScope`, never from a query parameter. The scanner filter narrows **within** that scope and cannot widen it. |

**Amendment required: none.**

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** Yes, two — the attendees page (`admin-event.spec.ts`,
      `admin-console.spec.ts`) and gate admission (`gate-keeper.spec.ts`, `operator-scan.spec.ts`).
- [x] **Updated in the same change.** The four scenarios and two unit tests in trap 7 — as subject
      changes where FR-266 removes a row they assert on, not as string edits.
- [x] **New scenarios**, in a new `attendance-overview.spec.ts` (subnet 31): US4 §61–66 — tickets-only
      rows, the design's columns with a real scanner name, the lazy combobox filters, the narrowed
      search with the Orders-page recovery route intact, and the rename.
- [x] **Bugfix?** **Yes, and it must be seen red first**: the cache invalidation gap. Arrange a cached
      list, admit a ticket through the real API, assert the row moves to the top. Against the unfixed
      code **with the cache on**, that fails.
- [x] **Cache-off mode?** Required, and load-bearing rather than routine here: the fix above is
      invisible with the cache off.

### Work, by layer

Three waves. **Wave 1 ships alone and is worth doing first** — it closes the invalidation gap and
starts recording who admits tickets, both true improvements before any pixel moves.

**Wave 1 — the admission record**

- `backend/migrations/000051_ticket_validation.{up,down}.sql` — the two columns, the FK, the sort
  index. No backfill.
- `SCHEMA.md` — the `tickets` block (§7); a note under `master_ticket_status` (§30) that the
  vocabulary is unchanged. **Same commit as the migration.**
- `internal/ticket/queries/ticket.sql:45` — `MarkTicketUsed` takes the actor and sets both columns;
  **the expired comment corrected**.
- `internal/ticket/handler.go` — `GateActor` widens; `RegisterAdminRoutes` gains a resolver.
- `internal/ticket/service.go`, `repository.go` — the actor threaded through both admission paths;
  `UsedAt` reads `validated_at`; the already-used message survives a NULL.
- `cmd/api/main.go:825` and the admin mount — satisfy both from `auth.ActorFrom`.
- **Invalidate `cache.Orders()` after commit** on both paths.
- Go tests: stamped once; revocation does not move it; NULL renders; **both roles record**.

**Wave 2 — the list**

- `internal/order/queries/order.sql` — `ListAttendeesAdmin` ticket-first, new columns, five new
  filters, new ORDER BY, `is_registration` dropped; `CountAttendeesAdmin` in lockstep;
  `CountAttendeesByTicketStatusAdmin` narrowed by the same filters except status; all three doc
  comments rewritten.
- `internal/order/admin_service.go` — `AttendeeFilter` (`:95`) gains the new fields;
  `paging()`/cache key updated; `ticketTypeScope` composition preserved.
- `internal/order/dto.go:435` — `AttendeeSummary` reshaped.
- `internal/order/admin_handler.go:383` — the new query parameters, under `forceEventScope`.
- `pkg/cache/surfaces.go:231` — `AttendeesAdminKey` grows by five dimensions;
  `surfaces_keys_test.go` extended so two filter combinations cannot collide.
- `GET /api/v1/{admin,super-admin}/attendees/scanners` (research Decision 25), **each mount's
  permission seeded** — one `VALUES` tuple per physical line, mounted on a named group.
- `contracts/http-api.md` — the revised row, the filters, the options shape.

**Wave 3 — the page**

- Fix `app/api/super-admin/events/options/route.ts` and its test **first**.
- One date-picker component replacing two (FR-265); all four call sites migrated, behaviour
  preserved; a new URL-owning range adapter for the header.
- Both pages: heading, caption, header range; the super-admin page drops its eager
  `adminFetch<EventOption[]>("/super-admin/events/options")` prop.
- `attendee-table.tsx` — six columns, four comboboxes, the new placeholder.
- `attendee-admission-cards.tsx` — four cards, the design's captions, labels sourced from the shared
  module.
- `status-badge.tsx` — a label on `StatusVisual`; `ADMISSION_LABELS` deleted; both call sites moved.
- `admin-shell.tsx:133`, `console-shell.tsx:80` — the entry renamed, route unchanged, **order left
  alone** (FR-271).
- `types/order/order.ts:124` — `AttendeeSummary` reshaped in step with the DTO.
- `frontend/AGENTS.md` — census reseeded, diff reviewed.

**Acceptance**

- `__test__/support/env.ts:373` — `CLIENT_SUBNETS` gains `"attendance-overview": 31`.
- `__test__/specs/attendance-overview.spec.ts` — new, US4 §61–66.
- `admin-event.spec.ts`, `admin-console.spec.ts` — the four scenarios in trap 7.
- The cache-gap regression scenario, seen red before the fix.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets the revised
`GET /api/v1/{admin,super-admin}/attendees` — the new row fields (`ticket_code`, `validated_at`,
`scanner`), the five new filter parameters, the narrowed search set — and the scanner-options shape
once chosen.

It gets **no change to `POST /gate/tickets/:code/use` or `POST /admin/tickets/:code/use`**. Both
record a new fact about the admission and neither changes its request or its response. That is the
record that FR-268 was implemented by widening an **injected actor** rather than by adding a user id
to a request body, where a client could have supplied someone else's.

It gets **no new status value**. The design draws a fourth badge; the master list holds three, and a
contract inventing `NOT_ATTENDED` would have made the seeded vocabulary a lie.

### Post-design constitution re-check

**PASS on all thirteen, no amendment.** Three rows carry the weight. **Principle VII**, because this
increment's most consequential finding is an invalidation gap that predates it — the cache has been
serving stale admission state on a surface the constitution explicitly admits, and the new sort is
merely what makes it visible. **Principle II**, because the honest way to get an actor into the
ticket domain looks harder than importing `auth`, and because the first order→auth SQL join lands in
a place no test can police. **Principle VIII**, because four shipped scenarios and two unit tests
stop being true by design, and a change that leaves them to the maintainer's run has not met the
gate.

Design added two columns, one migration, one index, five cache-key dimensions and one component —
and **removed** three: two date pickers become one, the `is_registration` subquery goes, and a
duplicated status vocabulary collapses into the module that already owned it. It added no table, no
domain, no cache family, no throttle class, no status value and no gateway change.

## Increment — Refusals stay on the scanner, and earning ends with the leaderboard (2026-09-14)

Three defects reported against the operator workspaces, clarified the same day into FR-151 (revised),
FR-146 (revised), **FR-274** and **FR-275**. Stories: **US8** scenarios 1, 2, 4, 7; **US2** §12;
**US3** §12. Ids resume at **T784**. Decisions: research **28–33**.

**ALL THREE ARE BUGFIXES IN COVERED FLOWS, SO ALL THREE NEED A SCENARIO SEEN RED FIRST** (Principle VIII).
They are not features that happen to fix something; each is a shipped behaviour an operator hit:

1. **The gate renders every ticket it can read.** `gate-keeper/(workspace)/[code]/page.tsx:36-44`
   redirects only when the read *throws*. A used, revoked or wrong-date ticket reads back `200` with
   `admissible: false` (`internal/ticket/service.go:494-495`) and the status panel renders — so every
   scan navigates, whatever its answer.
2. **A refused QR is read in a loop.** The bounce-back reopens the camera on all three workspaces
   (`scan-workspace.tsx:207-208`); the refused QR is still in frame; the screen remounts, so the
   `announced` ref (`:171`) guards nothing; the Toaster is in the persistent layout
   (`staff-theme.tsx:43`), so the toasts stack.
3. **Points are earned after the leaderboard closes.** Neither scan nor either write reads
   `leaderboard_from`/`leaderboard_to`. The credit lands, moves a balance, and is excluded from the
   ranking by `points.sql:226-227` — a credit nobody is competing for.

### What ships

| Element | Today | After |
|---|---|---|
| Gate: refused scan | status panel renders ("Already admitted", "Not valid", "not admissible right now") | **stays home**, toast naming the reason (FR-151) |
| Gate: wrong-date toast | *none* | **"not valid yet" / "expired" + the admission window** (FR-151) |
| Gate read `GET /gate/tickets/:code` | `admissible` only | + **`refusal`**, **`admits_from`**, **`admits_until`** (Decision 29) |
| Gate: admit | button → inline "Let them through." → "SCAN THE NEXT TICKET" | **confirm dialog → success dialog → 3 s → home, camera CLOSED** (FR-151, FR-146) |
| Gate: refused admit | toasts the write's RFC3339 message | **re-reads the page**, which redirects with the legible toast (Decision 30) |
| Gate: arrival | camera resumes when permission granted | **"SCAN TICKET NOW"**, like the till and booth; `resumeOnArrival` deleted (Decision 33) |
| Bounce-back address | `?invalid=CODE`, `?notAdmitted=CODE` | **`?refused=<reason>&code=CODE&t=<ms>`** + `at` / `from` / `until` (Decision 28) |
| Same refused QR in frame | re-read every round trip, toasts stack | **ignored 3 s**; a repeat **updates its toast in place** (FR-274, Decision 32) |
| Tenant/booth outside leaderboard window | credited | **refused at scan and at write**, `409015` / `409016` carrying the window (FR-275, Decision 31) |
| Confirmation dialog | till-only `ConfirmSaleDialog` | **`OperatorConfirmDialog`** shared by till and gate (Decision 33) |

### Technical Context — delta only

**No migration. No new table, column, index, domain, cache surface or throttle class.** Two error codes
(`409015 LEADERBOARD_NOT_OPEN`, `409016 LEADERBOARD_CLOSED`), one SQL query, three response fields, one
extracted component, one hook option.

**THE WINDOW IS CHECKED BY POSTGRES `now()`, AND AT THE WRITE AS THE FIRST STATEMENT OF THE TRANSACTION —
Decision 31, and the one choice here that is easy to get subtly wrong.** A ledger entry's time is
`created_at DEFAULT now()` (`migrations/000021_visitor_points.up.sql:162`); `now()` is the transaction's
start instant. A guard inside that transaction evaluates the window at exactly the instant the entry
carries. A Go `time.Now()` before `BEGIN` does not, and the points domain has no injectable clock to test
it with anyway (`points/service.go:21-47`; `time.Now()` is called directly at `:435`, `:527`). The bounds
are the ranking's: **half-open `[from, to)`**, NULL unlimited (`points.sql:226-227`,
`ranking_redis.go:111`, `TestTheWindowIsHalfOpen` at `ranking_test.go:121`). **The gate's ADMISSION window
is inclusive at both ends** (`ticket/service.go:248-263`) — two windows, two boundary rules, both correct
for what they measure; do not "harmonise" them.

**Where each check goes.**

- `ResolveTicket` (`points/service.go:158`) — AFTER the ticket resolves (`:159-171`, so an unrecognised
  code is still `404`, FR-078, FR-142) and BEFORE `requireAdmitted` (`:173`): both scans reach it (tenant
  `handler.go:111`; booth via `ResolveForAward` `:415`), and `RecordSale` calls it at `:293`. *(Corrected at
  analysis: the draft put the window before the lookup, which answered a non-ticket QR with "points have
  closed".)*
- `RecordSale` — the guard as the first statement in `db.InTx` (`:311`), before `RecordTenantSale` (`:317`).
- `AwardPoints` — the guard as the first statement in `db.InTx` (`:533`), before `ClaimBoothAward` (`:536`).
  It does not call `ResolveTicket`; `requireAdmitted` stays at `:502`.
- **Never in `repo.Credit`** (`repository.go:101`): `Adjust` (`ledger.go:179`, `:241`) shares it, and admin
  adjustments are exempt (FR-275; the 2026-09-10 decision).

**The tenant scan regains a read it gave up.** `handler.go:97-98` records dropping the settings read from
"the hottest operator path". `LeaderboardWindowState` is a PK read of `event_point_settings`; it is the
price of refusing at the scan, and it is stated here so nobody removes it a second time for the same
reason.

**Refusal payloads.** `apperr.Conflict(...).WithData(map{"from","to"})` (`apperr.go:343`); the envelope's
`data` reaches the frontend as `ApiError.data` (`lib/server/api.ts:136`). Register both codes in `Numeric`
(`apperr.go:170`, the warning at `:124-128`), in `API_CODES` (`lib/server/api.ts:45`) and in
`SPEAKABLE_CODES` (`lib/server/action-result.ts:94`).

**The gate read gains nothing to fetch.** `Detail` already carries the type's `EventStart`/`EventEnd`
(`ticket/dto.go:46-47`, `ticket.sql:22`). `refusal` follows `Validate`'s precedence (`service.go:203-231`):
used, then revoked, then window.

**THE REMOUNT IS INFERRED, NOT PROVEN — verify it before relying on it.** Next 16.3.3 keys a page segment
without its search params (`layout-router.js:549`), so `/tenant` and `/tenant?refused=…` share a key. The
reported loop fits only a remount through `RedirectErrorBoundary`; on a 3xx-replay path nothing remounts
and `leaving.current` (`scan-workspace.tsx:195`, never reset) would block all later decodes instead. **The
design works on either path** (Decision 32 keeps its memory in the address), but the red-first acceptance
scenario is what settles which path the current bug takes — watch it fail and read how.

**The ignore must sit in the hook, not the callback.** `useQrScanner` stops the camera *before* calling
`onDecode` (`useQrScanner.ts:386-392`). A predicate evaluated in `ScanWorkspace`'s callback would drop the
code and leave a stopped camera behind a live-looking frame.

**Toasts.** No toast in the tree passes an `id` today. sonner 2.0.8 updates in place on a repeated id
(`node_modules/sonner/dist/index.mjs:195-198`). Whether an in-place update re-animates is not stated in
the source read — check it in the browser, since "does not flicker" is the whole complaint.

**Dates in toasts** use `formatDateTime` (`lib/format.ts:107`) in the device's zone. The product has no
per-event timezone; see Decision 28 for why that is accepted rather than pinned.

**Pre-existing drift this increment corrects because it walks through it:**

- `SCHEMA.md`'s `event_point_settings` block (`:908`) **omits `leaderboard_from`, `leaderboard_to` and their
  CHECK**, which migration `000021:54-59` created and `points.sql:7` reads. FR-275 makes them an enforcement
  input. Documentation only — no migration, so the same-commit rule is not engaged, but "absolute source of
  truth" is.
- `contracts/http-api.md:553-556` still says the gate keeper's console is out of scope (A-02, reversed
  2026-09-02). There is **no section** for `GET /gate/tickets/:code` at all.
- `contracts/http-api.md:169-181` documents the tenant scan as a `200` carrying `valid`/`invalid`; the code
  answers `404` and `409012` (`points/service.go:161,170,229`).
- `pkg/apperr/apperr_test.go:73`'s registry table stops at `409011`; `409012`–`409014` already exist
  untested. Extend it through `409016`.
- `cmd/api/adapters.go:191-194` says the adapter does not forward admission; `:238` does. Correct it in
  passing — it describes the exact field `requireAdmitted` reads.

**Unknowns**: none blocking. Two things are **verified in the browser rather than decided**: the remount
path (above) and whether sonner's in-place update re-animates.

### Nine traps

1. **Guard in `Credit`.** It would refuse admin adjustments after close, reversing a decision with its own
   clarification entry. The guard lives in `ResolveTicket`, `RecordSale` and `AwardPoints` only.
2. **Go's clock at the write.** Correct 99.99% of the time and wrong exactly at 16:00, which is the only
   moment anyone checks.
3. **Harmonising the two windows.** Admission is `[start, end]`; the leaderboard is `[from, to)`.
4. **Ignoring the code in `onDecode`.** Dead camera, live-looking frame.
5. **Toasting AND refreshing a refused admit — or neither.** Decision 30 refreshes on a refusal; the home
   toasts. A panel that also toasts immediately shows the refusal twice — the flicker this increment exists
   to remove. A panel that NEVER toasts is silent when the re-read disagrees with the write and the page
   renders the panel again (FR-152). The panel toasts only in that second case.
6. **The success dialog's `onDone` lands on a resuming home.** `resumeOnArrival` must go from the gate's
   `page.tsx:31`, or the dialog drops the gate keeper into a viewfinder (FR-146) and the admitted QR, still
   in frame, is read straight back as "already used".
7. **The page's catch-all.** `[code]/page.tsx` on all three workspaces catches EVERY error and redirects as
   not-recognised (`gate :36-40`). Map `404001` → `not_found`, the two window codes and `409012` to their
   reasons, and let anything else reach the workspace error boundary rather than tell an operator a real
   ticket does not exist because the API returned a 500. Deliberately small; do not grow it into a general
   error-mapping layer.
8. **Four shipped tests break BY DESIGN** and change in this commit, not in the maintainer's run:
   `gate-keeper.spec.ts:45` asserts the camera resuming on arrival (`:72-75`); `operator-scan.spec.ts:325`
   asserts `?invalid=scan`; `scan-workspace.test.tsx:268` ("reopens for the gate") and `:281-290` (the
   bounce-back names); `admission-panel.test.tsx:64`, `:82`, `:98`, `:123` assert status states and a
   button that no longer exist.
9. **The till and booth pages already map `409012`** (`tenant [code]/page.tsx:54`, `game-master
   [code]/page.tsx:54`). The new reasons join that mapping; they do not replace it.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I. Modular Monolith** | PASS | No new domain. Window refusal in `points`; gate refusal in `ticket`. |
| **II. Domain Isolation** | PASS | No cross-domain call added. `ResolveTicket` already reaches the ticket domain through the injected `HolderOf`; the window is the points domain's own table. |
| **III. DTO Isolation** | PASS | `GateTicket` is the ticket domain's own DTO (`service.go:441`); no sqlc row reaches the wire. The new query's row maps to a points-domain struct. |
| **IV. Transactional Integrity** | PASS | The write guard is a database statement, the FIRST in its transaction, taking no lock and preceding every statement that does. No network call, no cache call between `BEGIN` and `COMMIT`. A refusal rolls back everything, allowance claim included. |
| **V. Payment Gateway** | N/A | No money moves. |
| **VI. Guest-First MVP Scope** | PASS | Staff surfaces only. No guest path changes; the QR still encodes the bare code. |
| **VII. Cache** | PASS | No surface added or keyed differently. The gate read and the point settings are uncached today (`pkg/cache/surfaces.go:24-60` has no family for either) and stay so. A refused write invalidates nothing because it commits nothing. |
| **VIII. End-to-End Acceptance** | PASS | Three bugfixes, three red-first scenarios, four by-design test changes (trap 8). See below. |
| **IX. Request Throttling** | PASS | No class, threshold or route added. **A repeated refused QR now costs one lookup per 3 s instead of one per round trip** — a real reduction in operator-path load. No new spec file, so no `CLIENT_SUBNETS` entry. |
| **X. Frontend Rendering & Data Boundary** | PASS | Reads stay in server components (the three `[code]` pages); the admit and both writes stay server actions. The redirect depends on domain data and is issued by the page that holds it, as the principle directs. The bounce address carries display instants, never authority (Decision 28). |
| **XI. Append-Only Ledger** | PASS | Refusing a credit writes nothing; no entry, source or author changes. The four-source set is unchanged. **"Awarding MUST NOT depend on the cache"**: the window is read from PostgreSQL, uncached. **Concurrency**: the window is evaluated at the transaction's own instant, and the award limit's database enforcement is untouched. |
| **XII. Visitor Identity** | N/A | Not touched. Spec 029's self-service submission — the fourth ledger source — is **not** brought under FR-275 by this increment; FR-275 names the till and the booth. Recorded so its absence reads as a scope decision. |
| **XIII. The Session Is the Authority** | PASS | The event whose window is read comes from the session (`ResolveTicket`'s `eventID`), never from the request. |

**Amendment required: none.**

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** Yes — ticket validation at the gate (explicitly covered), and the operator
      scan and award flows (`operator-scan.spec.ts`, `tenant-pos.spec.ts`, `booth-awards.spec.ts`).
- [x] **Updated in the same change.** Trap 8's four.
- [x] **Bugfix scenarios, each seen red against the unfixed code:**
  1. *Gate, wrong date* (`gate-keeper.spec.ts`): an issued ticket whose type's window is moved into the
     future through `updateTicketTypeWindow` (`support/api.ts:400-432`); `browserSeeing(code)`
     (`support/qr-video.ts:121-140`); press "SCAN TICKET NOW"; assert the URL returns to `/gate-keeper`
     and a toast says "not valid yet" with the window. **Red today**: the panel renders at
     `/gate-keeper/CODE`.
  2. *The loop* (`operator-scan.spec.ts`): an unknown code held in frame — the Y4M fake camera loops the
     same QR (`qr-video.ts:36-63`); count requests to `/tenant/CODE` and visible toasts over **4.5 s** from
     the first refusal. Assert **exactly two requests, the second no sooner than 3 s after the first, and
     never more than one visible toast**. The second request is load-bearing: a frozen scanner also makes
     one request and one toast, so "one of each" would pass against a broken camera *(corrected at
     analysis)*. **Red today**: several of both inside the first 3 s. Read how it fails — it settles the
     remount question.
  3. *Leaderboard closed* (`tenant-pos.spec.ts`, `booth-awards.spec.ts`, API-level): set a window that
     ended an hour ago through `PUT /admin/leaderboard` (as `event-admin.spec.ts:572-577` does); an
     admitted ticket; assert the scan refuses `409016` with the window in `data`, the sale and the award
     refuse, the balance is unchanged; reopen the window and award once more to prove the allowance was
     not consumed; and `POST /admin/points/adjust` still succeeds while closed. **Red today**: the scan
     answers `200`.
- [x] **New user-visible flow?** The gate's confirm → success → home sequence, covered in
      `gate-keeper.spec.ts` with a decoded scan.
- [x] **Not relocated upward.** The window BOUNDARY (half-open, scan-inside-then-write-after) is pinned in the
      Go DB-backed tier, deterministically: scan with the window open, move the window closed through
      `SetLeaderboardWindow`, then write — no sleeping. The suite has no clock control
      (`__test__/support` has none; windows are computed relative to `Date.now()`, `api.ts:89-94`).
- [x] **Both cache modes, both throttling modes**: unaffected in principle, still the maintainer's run.

### Work, by layer

Three waves, each independently shippable. *(Order corrected 2026-09-14 at task generation. The draft
put earning first, but FR-275's pages emit refusal reasons only the new bounce address can carry, so the
address lands first. Deleting `resumeOnArrival` sits with the success dialog: removed any earlier, the gate
would land closed after a "SCAN THE NEXT TICKET" press that still exists.)*

**Wave 1 — one bounce address, and a scanner that remembers what it refused (FR-274, Decision 28)**

- `hooks/scan/useQrScanner.ts` — the `accept` option, consulted before the stop. Tests: a rejected frame keeps
  scanning; a different code is accepted at once.
- `components/operator/scan-workspace.tsx` — `?refused=<reason>&code=&t=`; ONE effect keyed on `t` resets
  `leaving` and records `refusedAt` (Decision 32, so each refusal re-arms whether or not Next remounts);
  one reason → copy map; toasts with
  `id`; the 3 s predicate from `?code=`; `resumeWhenGranted` true whenever `refused` is present.
  `scan-workspace.test.tsx` and `.toast.test.tsx` rewritten against the new names, with
  `jest.setSystemTime` for the interval (the pattern at `expiry-countdown.test.tsx:91`).
- Tenant, booth and gate `[code]/page.tsx` — `?invalid=` / `?notAdmitted=` become `not_found` /
  `not_admitted`, each redirect carrying `t=<Date.now()>`; trap 7's narrowed catch.

**Wave 2 — earning ends with the leaderboard (FR-275)**

- `internal/points/queries/points.sql` — `LeaderboardWindowState(event_id)`: both bounds plus
  `not_yet_open`/`closed` against `now()`, half-open; regenerate `pointssql`.
- `internal/points/repository.go` — the method, available on the tx-bound repository (`WithTx`).
- `internal/points/service.go` — `requireLeaderboardOpen` beside `requireAdmitted`; called in
  `ResolveTicket` between the ticket lookup and `requireAdmitted`, and as the first statement inside
  `RecordSale`'s and `AwardPoints`'s transactions.
- `pkg/apperr/apperr.go` — `CodeLeaderboardNotOpen` `409015`, `CodeLeaderboardClosed` `409016`, in the const
  block and `Numeric`; `apperr_test.go`'s table extended `409012`–`409016`.
- `cmd/api/adapters.go:191-194` — the stale comment corrected.
- Go tests, a new `internal/points/leaderboard_window_test.go` on the existing fixture (`repository_test.go:92`,
  `setWindow` at `ranking_test.go:63`): not-open and closed refuse the scan with the window in `Data`; a
  refused sale writes nothing; a refused award consumes no allowance; NULL bounds never refuse; `from` admits,
  `to` refuses; **open at the scan, closed at the write, refused**; an adjustment after close succeeds.
- `SCHEMA.md` — the two columns and their CHECK documented in the `event_point_settings` block.
- Frontend: `API_CODES` and `SPEAKABLE_CODES` gain both codes; the tenant and booth `[code]` pages map them to
  `leaderboard_not_open` / `leaderboard_closed` with `from`/`until` from `ApiError.data`;
  `transaction-form.tsx` and `award-panel.tsx` **refresh on those two codes** rather than toasting (Decision
  30's reasoning: the re-read produces the one legible wording).

**Wave 3 — the gate refuses on the scanner and ends the way the till does (FR-151, FR-146)**

- `internal/ticket/service.go` — `GateTicket` gains `Refusal`, `AdmitsFrom`, `AdmitsUntil`; `LookupAtGate`
  fills them with `Validate`'s precedence; `Admissible` derived from `Refusal`. Tests in `gate_test.go`: one
  per refusal, the window always present, used-before-window precedence.
- `frontend/types/gate/admission.ts` — `GateTicket` in step.
- `gate-keeper/(workspace)/[code]/page.tsx` — redirect on `refusal` with `?refused=…&code=…&t=…` and `at` /
  `from` / `until`.
- `components/operator/confirm-dialog.tsx` — `OperatorConfirmDialog`, extracted from the till's; its own test.
- `components/tenant/transaction/confirm-dialog.tsx` — a wrapper; **its test unchanged** is the proof the
  extraction preserved the till.
- `components/gate-keeper/admission-panel.tsx` — status states and "SCAN THE NEXT TICKET" removed; "ADMIT
  VISITOR" → confirm → admit → `OperatorSuccessModal` → `router.replace("/gate-keeper")`; `router.refresh()`
  on a refusal, toast only on a non-refusal failure — plus Decision 30's fallback: the write's message is
  held before the refresh and toasted if the refreshed page still renders the panel. Test rewritten.
- `gate-keeper/(workspace)/page.tsx:31` — `resumeOnArrival` removed, and the prop deleted from
  `ScanWorkspace` in the same change, since the gate was its only caller.
- `frontend/AGENTS.md` — census reseeded (`bun run census --write`): one new client component, and the
  `admission-panel.tsx` and `scan-workspace.tsx` entries revised. Diff read.

**Acceptance**

- `gate-keeper.spec.ts` — `:45` rewritten (lands closed); scenario 1 (wrong date, red first); used-ticket toast
  with its time; confirm → success → closed camera.
- `operator-scan.spec.ts` — `:325` to `?refused=not_found&code=scan&t=<digits>`; scenario 2 (the loop, red first).
- `tenant-pos.spec.ts`, `booth-awards.spec.ts` — scenario 3 (red first).
- Run scoped, and name them: `bun run test:e2e -- specs/gate-keeper.spec.ts specs/operator-scan.spec.ts
  specs/tenant-pos.spec.ts specs/booth-awards.spec.ts specs/admin-console.spec.ts`. **`admin-console.spec.ts`
  is in the list because Wave 3 edits `internal/ticket/service.go`, which also holds the Super Admin's
  `Validate` and `MarkUsed`** — ticket validation is a flow the constitution names as covered, and "the file
  whose flows its change touched" includes that one *(added at analysis)*. **Not the gate** — the full run,
  both cache modes and both throttling modes, is the maintainer's.

### What the contract file did and did not get

[contracts/http-api.md](./contracts/http-api.md) gets:

- a **new** section for `GET /api/v1/gate/tickets/:code` — it never had one — with `refusal`, `admits_from`,
  `admits_until`;
- the gate write's refusals **documented as they already are** (`404001`, `409011` for used and revoked,
  `400001` for the window) — undocumented until now, and deliberately not changed (Decision 29);
- `409015` / `409016` with their `data` on the tenant scan, the booth scan, the sale and the award;
- the tenant scan section **corrected** to the `404` / `409` answers the code gives;
- the stale "out of scope" `/gate-keeper` paragraph replaced.

It gets **no change** to `POST /admin/points/adjust` — exempt from FR-275 by decision — and none to the Super
Admin's validation or mark-used endpoints.

### Post-design constitution re-check

**PASS on all thirteen, no amendment.** Two rows carry the weight. **Principle IV/XI**, because the only
correct place for the leaderboard check is inside the crediting transaction, and the codebase's own comment
(`points/service.go:303-306`) warns against putting work there — the design answers that comment rather
than ignoring it: the guard is first, lock-free and a database statement. **Principle VIII**, because all
three changes are bugfixes in covered flows, and one of them (the loop) is only reproducible with a real
camera feed holding a real QR — exactly the defect the suite exists for, and exactly the one a unit test
would approximate and miss.

Design added two error codes, one query, three response fields, one hook option and one extracted component
— and **removed** a prop with no caller, two bounce parameters folded into one set, three panel states and a
button. It added no table, no migration, no domain, no cache surface, no throttle class and no gateway change.

## Increment — A copy label that stays put, and the edit dialog's password (2026-09-15)

Two small frontend changes, clarified the same day into **FR-259** (a new sub-bullet) and **FR-196**
(revised). Ids resume at **T825**. Decisions: research **34–36**. **No backend, API, schema, cache or
throttle change** — `contracts/http-api.md` and `data-model.md` are untouched, and that absence is the
record that neither change reaches the wire.

**BOTH ARE FIXES, NOT FEATURES, AND ONE OF THEM IS A REQUIREMENT THAT WAS NEVER MET.**

1. **A copy label that never resets.** `ticket-row-actions.tsx:52` reads `copied` from
   `useCopyToClipboard`, and nothing clears it. After one copy, every later opening of that row's menu
   read "Link copied" with a tick — however long ago, whatever the clipboard held since. The toast has
   been the report since 2026-09-14.
2. **An edit dialog with no copy control.** FR-196 has required "a copy control and a regenerate
   control" since 2026-09-08. `edit-user-dialog.tsx:203-229` draws a readonly `Input`, a "Generate
   another" link and its own warning — no copy button at all — so an admin could save a password they
   were given no way to take. The create wizard and the profile page already share
   `GeneratedPasswordControl`; this dialog is the surface that forked.

### What ships

| Element | Today | After |
|---|---|---|
| Ticket row Copy link after a copy | tick + "Link copied", indefinitely | **copy icon + "Copy link", always** (FR-259) |
| Edit dialog, before generating | "User forgot their password?" + "Generate new password" | unchanged |
| Edit dialog, after generating | readonly input + "Generate another" + own warning | **`GeneratedPasswordControl`**: value, reroll, copy, the shared warning (FR-196, Decision 35) |
| Label over the password | `Field` label | **a plain heading in `Field`'s typography** — not `Field`, which wraps buttons in a `<label>` (Decision 35) |
| Save Changes with a proposal | always enabled | **disabled until the password is taken** (copied or refused); reroll re-locks (FR-196) |
| After a save that changed the password | banner on the roster repeating the password | **toast "Password changed" naming the username, no password** *(Decision 36, FLAGGED)* |

### Technical Context — delta only

**Frontend only**: two client components, one of them's parent, and their tests.

**`useCopyToClipboard` stays in `ticket-row-actions.tsx`.** Only its `copy` boolean is read now. Removing
the hook would lose the absent/refused-clipboard handling the refusal toast depends on (Decision 34).
The `Check` import goes if nothing else in the file uses it.

**`Field` cannot wrap the shared control.** It nests children in a `<label>` (`components/ui/field.tsx`);
the control holds a reroll button and a copy button, and a label around buttons makes the row a click
target for the first one — pressing near the value would reroll. `change-password-form.tsx:139-151`
documents the same trap and uses a plain heading. So does this.

**The gate is the wizard's, restated, not imported.** `create-user-wizard.tsx` keeps `taken` in its own
state and passes `onTaken`/`onReroll` (`:350-358`); the control fires `onTaken` on a success AND on a
refusal (`generated-password-control.tsx:62-75`). The dialog does the same with its own `taken`.

**The dialog is remounted per user** (`user-management.tsx` keys it; the dialog's own comment at `:63-76`).
So `taken` resets with it — an admin who copies a password for one account and opens another starts
locked-free again, with nothing proposed.

**Decision 36 adds a toast to `user-management.tsx`**, which imports `sonner` for the first time, and
removes `issued` (`:79`, `:111-122`). `onSaved(password?)` keeps its signature; the roster stops
rendering the value and needs only whether one was sent, plus the username.

**Census.** No file gains or loses `"use client"`. The entries for `edit-user-dialog.tsx` and
`user-management.tsx` in `frontend/AGENTS.md` describe what changes (the proposed-password state, the
banner) and are revised by hand; `bun run census` still passes untouched.

**Throttling.** No new spec file — `user-management.spec.ts` (subnet 26) and `admin-event.spec.ts`
(subnet 30) are extended.

**Unknowns**: none.

### Five traps

1. **`Field` around the control.** It looks like "the same field treatment" and it makes the whole
   password row a reroll button.
2. **Removing `useCopyToClipboard` from the ticket row** along with the label. The refusal toast needs the
   boolean.
3. **Gating Save when nothing was proposed.** An edit that corrects a phone number must stay one press.
4. **Forgetting to re-lock on reroll.** Copy one password, reroll, save — the account gets the second
   password and the admin holds the first. The wizard's comment names this exact failure.
5. **The banner and the toast both.** If Decision 36 is taken, the password leaves the page entirely;
   leaving the banner in beside a new toast shows the credential AND claims it is gone.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I–V** | N/A | No backend, transaction, gateway or domain change. |
| **VI. Guest-First MVP Scope** | PASS | Staff console only. |
| **VII. Cache** | N/A | Nothing read or written differently. |
| **VIII. End-to-End Acceptance** | PASS | Both are behaviour changes on console flows with acceptance coverage (`admin-event.spec.ts`'s Copy link scenario; `user-management.spec.ts`'s account scenarios), extended in the same change. See below. |
| **IX. Request Throttling** | N/A | No route. |
| **X. Frontend Rendering & Data Boundary** | PASS | Both are client islands already; the save stays `updateUser`, a server action that authorizes itself. The password still travels only in that action's body — it now reaches the page in fewer places, not more (Decision 36). |
| **XI–XIII** | N/A | No points, visitor identity or session change. |

**Amendment required: none.**

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** The admin console — the ticket table's Copy link and the user roster.
- [x] **Bugfix scenarios, each seen red first:**
  1. *The label* (`admin-event.spec.ts`, beside the Copy link scenario at `:1697`): copy, reopen the same
     row's menu, assert the item still reads "Copy link". **Red today**: it reads "Link copied".
  2. *The copy control* (`user-management.spec.ts`): open Edit, press "Generate new password", assert a
     "Copy password" button exists and Save Changes is disabled; press copy, assert Save is enabled; save
     and sign in with the copied password (read back from the clipboard, as the wizard scenario at `:682`
     grants it). **Red today**: there is no copy button, and Save is enabled.
- [x] **Not relocated upward.** The re-lock on reroll, the refused-clipboard unlock and the unchanged
      phone-only save are unit-tier (`edit-user-dialog.test.tsx`), where the clipboard can be refused.
- [x] **Both cache and throttling modes**: unaffected; the maintainer's run.

### Work, by layer

**Wave 1 — the copy label (FR-259, Decision 34)**

- `components/shared/event-detail/ticket-row-actions.tsx` — the item renders `Copy` + "Copy link"
  unconditionally; `copied` unread; the comment at `:103-119` rewritten (it describes the label as
  stale-but-harmless, which it is no longer allowed to be).
- `ticket-row-actions.test.tsx` — a successful copy leaves the item reading "Copy link" when the menu is
  reopened; the existing toast tests stand.
- `admin-event.spec.ts` — scenario 1 above.

**Wave 2 — the edit dialog's password (FR-196, Decisions 35 and 36)**

- `components/admin/users/edit-user-dialog.tsx` — `GeneratedPasswordControl` under a plain heading;
  `taken` state; Save gate; the file's doc block updated.
- `edit-user-dialog.test.tsx` — the control appears only after Generate; Save disabled with a proposal
  until copied; a refused copy unlocks; reroll re-locks; a save with no proposal is ungated; the proposal
  still reaches `updateUser` only on save (the existing `:124` stands).
- `components/admin/users/user-management.tsx` — *(Decision 36)* `issued` banner removed; toast on a save
  that changed the password. Its test, if it asserts the banner, moves with it.
- `user-management.spec.ts` — scenario 2 above.
- `frontend/AGENTS.md` — the two census entries' reasons revised.

**Acceptance** — `bun run test:e2e -- specs/admin-event.spec.ts specs/user-management.spec.ts`, scoped and
named. Not the gate.

### Post-design constitution re-check

**PASS, no amendment.** Principle VIII is the only row with work in it, and both scenarios fail against
today's build for the reason they name. Design removed a flag read, a forked password control, a private
warning sentence and a banner that put a credential on the page; it added one state and one toast.

## Increment — The sign-in password's show/hide control (2026-09-15)

One frontend change, clarified the same day into **FR-276**. Ids resume at **T837**. Decisions: research
**37–38**. **No backend, API, schema, cache, throttle or route change** — `contracts/http-api.md` and
`data-model.md` are untouched.

**A feature, not a fix** — so Principle VIII asks for coverage arriving with it rather than a red-first
scenario — **with one trap that is not a feature at all**: the new button's name contains the word the
whole acceptance suite uses to find the password field (Decision 38).

### What ships

| Element | Today | After |
|---|---|---|
| Sign-in password field (all five workspaces) | a plain masked `<input>` | **`PasswordInput`**: the same field plus an eye button at its right edge (FR-276) |
| Starting state | masked | masked |
| Toggle name | — | **"Show password"** / **"Hide password"**, following the state |
| After pressing "Let's get started!" | — | **masked again**, success or refusal (FR-276) |
| Profile "Current password" | plain masked input | **unchanged** (declined at clarification) |
| Acceptance password lookups | `getByLabel(/password/i)` ×4 | **`getByLabel("Password", { exact: true })`** (Decision 38) |

### Technical Context — delta only

**One new client component**, `components/ui/password-input.tsx`, with its colocated test; one caller
changed, `components/auth/staff-sign-in-form.tsx`. `"use client"` is earned by state, an effect (the form
submit subscription) and an event handler — census entry required, and `bun run census --write` will leave
a TODO to replace with that reason.

**The label is already safe for a button.** `SignInField` associates by `htmlFor` with a SIBLING
`<label>` (`staff-sign-in-form.tsx:230-236`), so the toggle is never inside a label — Decision 35's trap
does not arise here. The component's doc comment says so, for the next caller who might wrap it in `Field`.

**Layout.** `SignInField` already positions the leading lock icon absolutely inside a `relative` row. The
component's own `relative w-full` wrapper sits inside that row; the input keeps `FIELD_CLASS` (`pl-11`) and
gains right padding for the button (`pr-11`), and the button sits `absolute right-4`, `#9ca3af` like the
lock.

**Re-masking** listens to the native `submit` of `input.form` (Decision 37). The sign-in form's
`handleSubmit` calls `preventDefault` in React; the native listener still fires. The effect subscribes on
mount and unsubscribes on unmount — the component can outlive a form re-render but not its own element.

**The ref.** `{...register("password")}` passes a callback ref and `name`, `onChange`, `onBlur`. The
component forwards all props to the input and merges `ref` with its own (React 19 `ref` as a prop).

**Unknowns**: none.

### Four traps

1. **The locator.** Leave any `getByLabel(/password/i)` and every signed-in browser scenario fails at the
   fill with a strict-mode violation. There are exactly four (Decision 38); `grep -rn "getByLabel(/password"
   frontend/__test__` must return nothing when this is done.
2. **Autocorrect on reveal.** A field switched to `type="text"` on a phone capitalises and autocorrects. Set
   `autoCapitalize="none"`, `autoCorrect="off"`, `spellCheck={false}` permanently, after the caller's props.
3. **A toggle that submits.** A `<button>` inside a form defaults to `type="submit"`; pressing the eye would
   sign in. `type="button"`, and a unit test pins it.
4. **Re-masking only on success.** A successful sign-in navigates away; the case FR-276 exists for is the
   REFUSAL, where the form stays on screen. The test must drive a refusal.

### Constitution Check — re-run against v8.1.0

| Principle | Verdict | Why |
|---|---|---|
| **I–V, VII, IX, XI–XIII** | N/A | No backend, cache, throttle, points, visitor-identity or session change. |
| **VI. Guest-First MVP Scope** | PASS | Staff sign-in only; the guest journey has no password. |
| **VIII. End-to-End Acceptance** | PASS | Auth is a covered flow. The feature arrives with a scenario, and the four locators that would otherwise break the suite change in the same commit. See below. |
| **X. Frontend Rendering & Data Boundary** | PASS | The toggle changes an input's `type` in the browser and nothing else. The credential still travels only through the sign-in server action; `method="post"` on the form (the FR-016 hydration guard) is untouched. |

**Amendment required: none.**

**End-to-end acceptance (Principle VIII):**

- [x] **Touches a covered flow?** Yes — staff sign-in, on every workspace.
- [x] **New behaviour arrives with coverage** (`staff-rbac.spec.ts`, subnet 19): on a sign-in screen, type a
      wrong password, press "Show password" and assert the field reads it back as text; press "Let's get
      started!", assert the refusal alert AND that the field is masked again (`type="password"`) with the
      toggle reading "Show password".
- [x] **Suite change in the same commit**: the four locators (Decision 38). Not a behaviour change — the
      tests would break without it.
- [x] **Not relocated upward**: toggling, `type="button"`, the always-on autocorrect attributes and the ref
      reaching react-hook-form are unit-tier (`password-input.test.tsx`, `staff-sign-in-form.test.tsx`).

### Work, by layer

- `components/ui/password-input.tsx` — the component (Decision 37).
- `components/ui/password-input.test.tsx` — starts masked; toggles type and name; the button is
  `type="button"` and does not submit; re-masks on its form's submit; passes `autoComplete` and other props
  through; always sets the three keyboard attributes; forwards `ref` (a callback ref receives the input).
- `components/auth/staff-sign-in-form.tsx` — the password `<input>` becomes `<PasswordInput>` with the same
  `id`, `placeholder`, `autoComplete`, `className={FIELD_CLASS}` and `{...register("password")}`.
- `components/auth/staff-sign-in-form.test.tsx` — the existing `getByLabelText("Password")` tests stand; add:
  typing then submitting a refused attempt leaves the field masked; the typed value still reaches `signIn`
  (the ref merge did not detach react-hook-form).
- Acceptance — the four locators; the new `staff-rbac.spec.ts` scenario.
- `frontend/AGENTS.md` — census reseeded with the component's reason.

**Run** `bun run test:e2e -- specs/staff-rbac.spec.ts specs/admin-console.spec.ts specs/admin-event.spec.ts`
— the new scenario, and two of the specs whose own sign-in lookups change. `support/journey.ts`'s lookup is
`AdminConsole.signIn`, used by `admin-console`, `attendance-overview`, `dead-ends`, `free-registration` and
`hydration`; `admin-console.spec.ts` in the run above exercises it. Scoped, not the gate.

### Post-design constitution re-check

**PASS, no amendment.** The design adds one component and removes nothing; its only reach beyond the
sign-in form is four test locators, changed because the component's accessible name would otherwise
break every browser sign-in in the suite at once.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. The four constitutional conflicts this feature raised were resolved by amendment
(v6.8.0 and v6.9.0) with their rationale recorded in the constitution's own Sync Impact Reports,
rather than carried here as per-feature exemptions. Nothing in this plan asks for relief from a
rule that still stands.
