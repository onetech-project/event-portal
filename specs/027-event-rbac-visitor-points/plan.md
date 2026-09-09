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
├── spec.md              # 126 FRs, 24 SCs, 35 assumptions
├── research.md          # Phase 0 output — the five decisions open at planning time
├── data-model.md        # Phase 1 output — tables, keys, constraints, state
├── quickstart.md        # Phase 1 output — how to run and validate the feature
├── contracts/           # Phase 1 output — API surface per role prefix
└── checklists/
    └── requirements.md  # Spec quality checklist, 16/16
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

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. The four constitutional conflicts this feature raised were resolved by amendment
(v6.8.0 and v6.9.0) with their rationale recorded in the constitution's own Sync Impact Reports,
rather than carried here as per-feature exemptions. Nothing in this plan asks for relief from a
rule that still stands.
