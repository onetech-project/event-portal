---

description: "Task list for Event-Scoped RBAC, Tenant & Booth Point Capture"
---

# Tasks: Event-Scoped RBAC, Tenant & Booth Point Capture

**Input**: Design documents from `specs/027-event-rbac-visitor-points/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/http-api.md](./contracts/http-api.md),
[quickstart.md](./quickstart.md)

**Tests**: Go unit + database-backed tests and frontend unit/component tests are **not optional in
this repository** — AGENTS.md keeps all three tiers, and Constitution Principle VIII makes the
Playwright acceptance suite a merge gate. They are therefore included as tasks, not offered.

**Organization**: Grouped by user story so each is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7, matching spec.md's user stories

## Path Conventions

Web application: `backend/` (Go modular monolith) and `frontend/` (Next.js App Router), per
plan.md's Structure Decision. Migrations in `backend/migrations/`, acceptance specs in
`frontend/__test__/specs/`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dependencies and environment the rest of the work assumes.

- [X] T001 Add the S3-compatible object store as a single node in `docker-compose.yml`, beside postgres/redis/mailpit, with a bucket-create init step
- [X] T002 [P] Add object-store settings (endpoint, access key, secret, bucket, region, TLS flag) to `backend/pkg/config/config.go` and `backend/.env.example`, rejecting invalid values at startup
- [X] T003 Add `github.com/minio/minio-go/v7` **together with T027**, not before it — `go mod tidy` removes a module nothing imports, so adding the dependency ahead of the first import silently drops it (and `go get` alone drifts unrelated transitive versions). Sequence: write `backend/pkg/objectstore/` with its real imports, then `go mod tidy`, then `go mod vendor` (this machine has a git-ignored `backend/vendor/`, so a dependency change leaves the local build inconsistent until it is refreshed)
- [X] T004 [P] Add shadcn `sidebar`, `sheet` and `separator` to `frontend/components/ui/`
- [X] T005 [P] Add shadcn `input-otp` to `frontend/components/ui/input-otp.tsx` for the 6-digit PIN sign-in (research.md decision 5)
- [X] T006 [P] Add shadcn `sonner` to `frontend/components/ui/sonner.tsx` for the "Invalid Ticket" toast
- [X] T007 [P] Add object-store and staff-auth env to `frontend/.env.example`, `frontend/.env.e2e` and `frontend/.env.e2e.example`
- [X] T008 Extend `CLIENT_SUBNETS` in `frontend/__test__/support/env.ts` with `staff-rbac: 19`, `tenant-pos: 20`, `booth-awards: 21`, `event-admin: 22`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, both new domains, the shared middleware, and the frontend route-group
relocation. Nothing in Phase 3+ can begin until this is done.

**⚠️ CRITICAL**: No user story work can start before this phase completes.

### Schema

- [X] T009 Write `backend/migrations/000019_rbac_auth.up.sql` / `.down.sql` — `roles` (human-readable `name`, **no `label`**), `sessions` (no `token_epoch` on `users`), `permissions` (`id, name, parent_id, method, path, description, created_at, updated_at`, with a CHECK that `(method IS NULL) = (path IS NULL)` and UNIQUE on non-NULL `(method, path)`), `role_permissions`, `users`, `user_roles`; migrate `admins` rows to `users` as Super Admins keeping bcrypt hashes, seeding `display_name` and `is_active` (FR-012); drop `admins`; the down migration restores table and rows
- [X] T010 Write `backend/migrations/000020_tenant_booth.up.sql` / `.down.sql` — `tenants` and `booths`, with `booths.award_override` (NULL = inherit) and `booths.award_limit` (NULL = unlimited), and a CHECK that the limit is NULL or ≥ 1
> **⚠️ T011 AND T056 ARE SUPERSEDED by the 2026-09-02 clarification and must be redone.**
> `proof_uploads` becomes `uploads`: `transaction_id` → `ref_id` (UUID, **no FK**, NULL until the
> owning change is saved), a new `type_id` → `master_upload_type` (seeded ids a schema contract,
> shaped after `master_social_media`), `tenant_id` becomes nullable, and a partial unique index on
> `(type_id, ref_id)` for the brand types alone enforces FR-064. **Migration 000021 is edited in
> place** — the table has never shipped — so every development database needs a down-then-up
> through it, verified against real PostgreSQL. `SCHEMA.md` moves in the same commit.
> Access policy is derived from the type in application code and is **never** a column here and
> never a field on `master_upload_type` (FR-094). Sequenced before Phase 6, whose brand-asset
> upload is the second consumer of this table.

- [X] T011 Write `backend/migrations/000021_visitor_points.up.sql` / `.down.sql` — `event_point_settings`, `visitor_point_balances`, `visitor_point_ledger`, `tenant_transactions`, `booth_ticket_awards`, `proof_uploads`; indexes per data-model.md — **superseded by T076a/T076b**, which rewrite this migration to create `master_upload_type` and `uploads` instead
- [X] T012 Write `backend/migrations/000022_event_brand_and_point_settings.up.sql` / `.down.sql` — nullable `events.brand_primary_color`, `logo_object_key` and `banner_object_key` (retaining `banner_url` as the fallback), and seed `event_point_settings` for every existing event
- [X] T013 Update `SCHEMA.md` in the **same commit** as T009–T012 (D-02), documenting explicitly that `booths.award_override` NULL means *inherit* while `booths.award_limit` NULL means *unlimited* (research.md decision 3) — **superseded by T081c**, which replaces the second meaning with an `award_limit_mode` column once the event setting becomes an inherited global
- [X] T014 Add `queries/` SQL and regenerate `sqlc` for `backend/internal/auth/authsql/` and `backend/internal/points/pointssql/`

### Backend foundations

- [X] T015 Extend the domain list in `backend/cmd/api/architecture_test.go:18` with `auth` and `points`, and confirm the test still passes
- [X] T016 Seed `roles` and `permissions` in `backend/migrations/000019_rbac_auth.up.sql` — five human-readable role names, one leaf per route from `contracts/http-api.md`, grouped under folders
> **T017 cannot be meaningful until T030 lands.** The guard compares registered routes
> against seeded permissions, but the console's 51 routes are registered today as
> `/admin/*` and seeded as `/api/v1/super-admin/*` — T030 is what relocates them. Written
> before T030, every one of those routes is "pending" and the test asserts nothing.
> **Do T030 first, then T017.** `run()` in `cmd/api/main.go` is also one 476-line function
> with no extractable route-registration step, so the guard reads route literals from
> source, on the precedent of `TestCompositionRootInstallsAnIPExtractor` in the same file.

- [X] T017 Write the seeder guard in `backend/cmd/api/permissions_test.go` — compare `e.Routes()` against the seeded permission rows **in both directions**, so an unseeded route and a stale seed each fail the build (FR-015)
- [X] T018 [P] **PART DONE** — `dto.go` and `repository.go` are written (the latter already carries T021's `ResolveActor`). `service.go` and `handler.go` are deliberately NOT stubbed: they arrive with T043/T045, and an empty placeholder file is worse than none. Create `backend/internal/auth/` skeleton — `dto.go`, `repository.go`, `service.go`, `handler.go` — with no cross-domain imports
- [X] T019 [P] **PART DONE** — `dto.go` is written, including `Settings.PointsFor` (the multiple rule) and the deliberate absence of any field holding a transaction amount. Create `backend/internal/points/` skeleton — `dto.go`, `repository.go`, `service.go`, `handler.go`, `ledger.go`, `ranking.go`, `config.go`
- [X] T020 Implement session issue/resolve/revoke in `backend/internal/auth/session.go`, plus a JWT in `jwt.go` whose payload carries only the session id — the token grants nothing on its own and its expiry is a ceiling, never a grant (FR-027). Keep the HS256-only and expiration-required hardening from `backend/internal/admin/jwt.go`
- [X] T021 Implement `ResolveActor` in `backend/internal/auth/repository.go` — one indexed query joining users → user_roles → roles → role_permissions → permissions with LEFT JOINs to tenants/booths, returning the role's granted **(method, path)** pairs as a flat set (folders are never granted)
- [X] T022 Implement `Authenticate` and `Authorize` middleware in `backend/internal/auth/middleware.go` — resolve before business logic, refuse on inactive user, inactive org, epoch mismatch or claim/row disagreement; authorize by matching the request's method and Echo `c.Path()` (the **route pattern**, not the URL) against the actor's granted set; **fail closed** and document that caching this read is forbidden (research.md decision 4)
- [X] T023 [P] Write Go tests for the middleware in `backend/internal/auth/middleware_test.go` covering revocation taking effect on the next request, epoch mismatch, inactive org, and resolver error → 401/503 never allow
- [X] T024 [P] Add the `Ranking` interface and `NoOp` to `backend/pkg/cache/ranking.go`, beside the existing `Lists` — sorted-set operations `Lists` cannot express
> **T025 deviates from research.md decision 2 in one respect, deliberately.** The `:epoch`
> INCR fence is NOT implemented. The window bounds are already in the key, so a window
> change needs no invalidation, and `Drop` is handed the exact window to remove — which
> leaves the fence with one job nothing asks for: dropping every window of an event without
> enumerating them. Implementing it would put an epoch read in front of every ranking
> operation, buying a round trip on the read path for a caller that does not exist. The
> reasoning is recorded in `pkg/cache/ranking_redis.go`; if that caller appears, the fence
> is the right answer then.

- [X] T025 Implement the Redis `Ranking` store in `backend/pkg/cache/ranking_redis.go` — window bounds in the key, `:m` marker, `:z` ZSET, `:t` tie-break hash, `:epoch` fence, TTL never refreshed on write (research.md decision 2)
- [X] T026 [P] Write `backend/pkg/cache/ranking_test.go` against `miniredis` covering empty-window materialisation, out-of-window entries dropped, and a window change producing a different key
- [X] T027 Create `backend/pkg/objectstore/` — the `Proofs` interface, the minio-go implementation using `PresignedPostPolicy` with `SetKey`/`SetContentType`/`SetContentLengthRange`, an explicit region so minting does zero network I/O, and a `NoOp` sibling (research.md decision 1)
- [X] T028 [P] Write `backend/pkg/objectstore/objectstore_test.go` asserting the minted policy pins key, content type and a 5 MB ceiling, and that minting issues no network call
- [X] T029 Add the points→ticket cross-domain interface to `backend/cmd/api/adapters.go` so `points` reads ticket and holder data without importing `internal/ticket` (Principle II)
- [X] T030 Wire the five route groups in `backend/cmd/api/main.go` — `/tenant`, `/game-master`, `/gate-keeper`, `/admin`, `/super-admin` — behind one `Authenticate`+`Authorize` pair, and register the existing admin handlers under `/super-admin`
- [X] T031 Report the object store in `backend/cmd/api/ops.go`'s health handler as **degraded**, never failing, when unreachable — matching how the cache is already reported
- [X] T032 Add staff sign-in throttling and account lockout to `backend/cmd/api/main.go` with their own switches and env-settable thresholds defaulting to shipped values (FR-032, Principle IX)

### Frontend foundations

> **T041 was already satisfied before spec 027 and was verified rather than built.**
> `frontend/lib/server/api.ts` already forwards the operator's address as a single-entry
> `X-Forwarded-For`, and `cmd/api/main.go` already installs `echo.ExtractIPFromXFFHeader`
> gated on `TrustedProxyCIDRs`, so the assertion is accepted only from the application
> server. `internal/auth/handler.go` reads it through `c.RealIP()` when opening a session.

> **T040 found a gap it does not close.** `endSession` deletes the cookies but does not
> revoke: there is no `POST /api/v1/auth/logout`, so a token copied before sign-out works
> until it expires. That WAS unavoidable when the token was stateless; spec 027 made the
> session the authority, so it is now merely unbuilt. The stale comment claiming otherwise
> is corrected in `lib/server/session.ts`. Worth its own task.

> **T034 left a document behind, found in Phase 4.** `frontend/AGENTS.md`'s
> "client-component census" lists every `"use client"` file with the capability that earns
> it — and the relocation renamed every directory it names without touching it.
> Measured 2026-09-02: **104** files carry the directive against the **65** claimed, and
> `app/(admin)/`, `components/admin/` and `components/public/` are all gone. Nothing
> enforces the list, which is exactly why it rotted silently.
>
> Marked stale in place, with the measurement, so nobody trusts it; the Phase-4 entries
> added below it are correct. Regenerating it properly needs a capability audit of 104
> files AND something that fails when it drifts again — a list no test reads will rot a
> second time. Worth its own task.


- [X] T033 Relocate the console: `frontend/app/(admin)/admin/**` → `frontend/app/(super-admin)/super-admin/**`, and the group-level `(admin)/error.tsx` and `(admin)/loading.tsx` → `(super-admin)/`. **Both the group and the literal segment rename**, so the 9 existing pages move from `/admin/*` to `/super-admin/*` (FR-035, FR-036). `(super-admin)` does not exist yet (spec A-15); commit a real file in each empty route group, since Git ignores empty directories
- [X] T034 Move `frontend/app/api/admin/**` to `frontend/app/api/super-admin/**` and `frontend/components/admin/**` to `frontend/components/super-admin/**`, updating every import
- [X] T035 [P] Build the shared sidebar dashboard shell in `frontend/components/layout/sidebar-shell.tsx` using the shadcn sidebar from T006
- [X] T036 Apply the sidebar shell in `frontend/app/(super-admin)/super-admin/layout.tsx` — the relocated console chrome — rendering in the design-system default palette, since a Super Admin acts on no single event and has no brand colour (FR-134, A-29)
- [X] T037 [P] Implement `brandStyleSheet(hex | null): string` in `frontend/lib/event/brand.ts` — six tokens on `body`, `--primary-foreground` computed by WCAG luminance, strict `#RRGGBB(AA)` validation before interpolation (research.md decision 5)
- [X] T038 [P] Write `frontend/lib/event/brand.test.ts` covering the unset case returning `""`, and computed foreground against `#ffff00`, `#000080`, `#808080`
- [X] T039 Add per-prefix route protection to `frontend/proxy.ts` so a request for a workspace the role does not own is refused before any markup, data or code is transmitted (FR-037)
- [X] T040 Extend `frontend/lib/server/` — the single module permitted to call the API — with the staff session cookie (script-unreadable, same-site) and origin verification on every staff write (FR-034)
- [X] T041 Forward the operator's originating address in `frontend/lib/server/api.ts`, and accept that assertion only from the application server in `backend/internal/auth/middleware.go` (FR-033, Principle X)
- [X] T042 Update `frontend/__test__/specs/admin-console.spec.ts` for the relocated paths — every `/admin/*` URL becomes `/super-admin/*`, and selectors move with the sidebar re-layout. Capability parity is required; markup parity is not (SC-013)

**Checkpoint**: Schema, both domains, the shared middleware, the object store, the ranking cache and the relocated console are in place. User stories can now proceed in parallel.

---

> **T043–T046 were pulled forward from Phase 3 by T030, and `internal/admin` is gone.**
> T030 moves the console behind the new `Authenticate`/`Authorize` pair, and the old admin
> JWT carries `sub=adminID` with no session — so it stops working the moment the console
> moves. Bolting two more interfaces onto a domain whose every part was already superseded
> would have been the wrong repair: `internal/admin` held a login, a JWT and a middleware,
> and `auth` replaces all three. The domain is deleted, `admin` is out of the closed domain
> list, and the transitional `admin.Accounts` adapter went with it.
>
> Sign-in is now `POST /api/v1/auth/login`, taking a username OR an email and returning the
> acting context. Its 12 lost tests are replaced by 14 in `internal/auth/service_test.go`.
> T047–T053 (the per-role sign-in PAGES and the branding) are untouched and remain Phase 3.

## Phase 3: User Story 1 — Scoped staff sign-in and role routing (Priority: P1) 🎯 MVP

**Goal**: A person with a role signs in and lands in exactly the workspace that role owns, and nowhere else.

**Independent Test**: One event, two tenants, one booth, one user under each. Sign in as each; confirm each reaches only its own workspace, cross-tenant access is refused, and a revoked role is refused on the very next request.

- [X] T043 [P] [US1] Implement username and email sign-in in `backend/internal/auth/service.go` — username for Tenant/Game Master/Admin/Gate Keeper, email for Super Admin only, comparing against a dummy bcrypt hash on a miss so a refusal discloses nothing (FR-016 to FR-018)
- [X] T044 [P] [US1] Write `backend/internal/auth/service_test.go` covering wrong-identifier-kind refusal, inactive user, inactive org, and constant-time-ish miss behaviour
- [X] T045 [US1] Implement `POST /api/v1/auth/login` in `backend/internal/auth/handler.go` returning the acting context — role, event with brand colour, and tenant or booth — never a chooser (FR-021, FR-022)
- [X] T046 [US1] Implement `POST /api/v1/auth/password` for self-service password change, deleting every other session that user holds in the same transaction (FR-050)
- [X] T047 [P] [US1] Build the tenant sign-in page at `frontend/app/(tenant)/tenant/login/page.tsx` using `input-otp` for the PIN, server-rendered
- [X] T048 [P] [US1] Build the game-master sign-in page at `frontend/app/(game-master)/game-master/login/page.tsx`
- [X] T049 [P] [US1] Build the admin sign-in page at `frontend/app/(admin)/admin/login/page.tsx` (FR-120)
- [X] T050 [P] [US1] Build the gate-keeper sign-in and landing pages at `frontend/app/(gate-keeper)/gate-keeper/` — sign-in and landing only, no domain routes (A-02)
- [X] T051 [US1] Implement the sign-in server action in `frontend/lib/server/auth.ts`, validating against a shared Zod schema in `frontend/schema/auth.ts` and returning field-level errors
- [X] T052 [US1] Apply per-event branding in `frontend/app/(tenant)/tenant/layout.tsx` and `frontend/app/(game-master)/game-master/layout.tsx` via `brandStyleSheet` (FR-056)
- [X] T053 [US1] Add structured logging for every authorization decision in `backend/internal/auth/middleware.go`, carrying route, outcome and correlation id and **no** names, emails, usernames or credentials (FR-118)

**Checkpoint**: Sign-in and role separation work end to end for all five roles.

---

> **T051's file path was not followed, deliberately.** The task names
> `frontend/lib/server/auth.ts`, but the frontend's own contract (AGENTS.md, spec 026 FR-006)
> says `lib/server/` is the module permitted to CALL the API and that server actions live
> under `services/`. The action is therefore `services/auth/sign-in.ts`; the shared schema is
> at `schema/auth.ts` as the task specifies.

> **FR-120 was stale and is corrected in spec.md.** It said the Admin signs in with "an email
> address and password", which predates the clarification moving every role except Super
> Admin onto usernames. A-21 had already flagged the sentence; the `users` CHECK makes an
> email-identified Admin impossible, so it could never have worked.

> **The PIN input hardcodes six digits while FR-019 makes the minimum configurable.** The
> operator design specifies a 6-digit PIN and T047 specifies `input-otp`, so that is what
> shipped — but a deployment raising the minimum makes the input refuse a credential the
> server accepts. A-21 already records the underlying decision as unmade; the tension is
> marked in `components/auth/staff-sign-in-form.tsx` where it would bite.

> **T052 branded the tenant and game-master workspaces only, as specified.** The Gate Keeper
> is event-scoped too and arguably wants the same treatment; its landing page is currently
> unbranded and statically rendered. Worth a decision rather than an assumption.

## Phase 4: User Story 2 — Tenant cashier records a sale (Priority: P1)

**Goal**: A cashier scans a ticket, enters an amount, attaches a proof, confirms, and the visitor's balance moves.

**Independent Test**: One event, tenant, cashier, point settings and issued ticket. Drive scan → amount → proof → confirm in a browser and verify the balance and ledger moved by the amount the rule predicts, attributed to the tenant.

> **The seeder guard nearly missed these three routes.** They were first mounted on an
> inline `e.Group("/api/v1", staffAuth...)` rather than the named `staffAPI`, and
> `permissions_test.go` derives which routes are permissioned from those variable NAMES — so
> it reported green while three new routes went unchecked. Mounted on `staffAPI` the ratchet
> fired immediately and named all three as stale pending entries. Mount on a named group.

- [X] T054 [P] [US2] Implement ticket resolution in `backend/internal/points/service.go` — valid/invalid only, scoped to the caller's event, deliberately ignoring the admission window (FR-076, A-07)
- [X] T055 [US2] Implement `GET /api/v1/tenant/scan/:ticket_code` in `backend/internal/points/handler.go`, returning holder name, ticket id and email (FR-077)
- [X] T056 [US2] Implement `POST /api/v1/tenant/upload-credential` returning a presigned POST policy from `pkg/objectstore`, writing a `proof_uploads` intent row (FR-092, FR-093) — **superseded by T076e/T076f**, which make it an `uploads` row carrying `type_id = TENANT_PROOF` and a NULL `ref_id`
- [X] T057 [US2] Implement the point rule `floor(amount ÷ step) × pointsPerStep` in `backend/internal/points/config.go`, with the amount **validated then discarded — never persisted, not even to a log or trace** (FR-066, FR-090)
- [X] T058 [P] [US2] Write `backend/internal/points/config_test.go` pinning FR-067's arithmetic: Rp10.000→10, Rp12.000→10, Rp20.000→20, Rp25.000→20
- [X] T059 [US2] Implement `POST /api/v1/tenant/transaction` — refuse below the configured minimum independently of the browser (FR-080), then write the transaction row, claim the named uploads, write the ledger entry and move the balance in **one** transaction with no cache or network call inside it (FR-086)
- [X] T060 [US2] Adjust the cached per-email total in `backend/internal/points/service.go` **after** the transaction commits and outside it (FR-135, Principle XI)
- [X] T061 [P] [US2] Write `backend/internal/points/repository_test.go` (database-backed) covering all-or-nothing rollback, and concurrent credits to one email all landing (FR-107)
- [X] T062 [P] [US2] Generalise the existing `@zxing/browser` scanner from `frontend/components/super-admin/ticket/qr-scanner.tsx` (path corrected — `components/admin/` was relocated to `components/super-admin/` by T038) into `frontend/components/shared/ticket-scanner.tsx` with keyboard entry as an equal path — do not add a second scanning library
- [X] T063 [US2] Build the tenant scanner screen at `frontend/app/(tenant)/tenant/scan/page.tsx` with the "SCAN TICKET NOW" control (FR-075)
- [X] T064 [US2] Build the transaction form at `frontend/app/(tenant)/tenant/transaction/page.tsx` — visitor identity with the email behind an expand toggle rendering a placeholder when absent (FR-077), Rupiah amount, submit disabled below the minimum with the reason shown (FR-079)
- [X] T065 [US2] Build the "Select Document" uploader in `frontend/components/tenant/transaction/proof-uploader.tsx` — camera or gallery, JPG/JPEG/PNG only, 5 MB max, rejected with the reason before submission (FR-081, FR-082); POST multipart with all fields first and `file` last, setting no `Content-Type` header
- [X] T066 [US2] Implement the confirmation dialog in `frontend/components/tenant/transaction/confirm-dialog.tsx` with the exact strings "SEND & GIVE POINTS", "Confirm sale of Rp[amount] and award points to [visitor name]?", "Not anymore" and "Sure, let's go!" (FR-083)
- [X] T067 [US2] Implement the success modal in `frontend/components/tenant/transaction/success-modal.tsx` with the exact string "The transaction has been saved and the points have been credited to the visitor's account", returning to the scanner (FR-085, FR-088)
- [X] T068 [P] [US2] Write `frontend/components/tenant/transaction/amount-field.test.tsx` and `proof-uploader.test.tsx` for the minimum gate and the type/size rejection

**Checkpoint**: A sale credits points end to end, with no amount stored anywhere.

> **Three things this phase settled that were not in the task list.**
>
> 1. **The scan response now carries `min_transaction_amount`.** FR-079 requires the till
>    to disable submission with a stated reason below the event's floor, and nothing
>    exposed the floor to a browser. It rides on the scan rather than on a settings
>    endpoint of its own: read at the moment a sale starts (so an admin's edit reaches the
>    next SALE, not the next sign-in), and adding no route means adding no permission to
>    seed and nothing for the seeder guard to ratchet.
> 2. **`TicketGate` was rebuilt on the shared scanner and `qr-scanner.tsx` deleted.**
>    T062 says "generalise", and leaving the door on its own copy would have been
>    duplicating it. The door's e2e scenarios pass unmodified, which is the evidence that
>    capability was preserved; two accessible names (`Validate ticket`, `Check ticket`)
>    are load-bearing for `admin-console.spec.ts` and were kept deliberately.
> 3. **Main-API throttling in the acceptance suite is now OFF by default** (an outstanding
>    instruction from the 2026-09-01 session that had not been carried out). The rig on
>    8102 still throttles and `rate-limit.spec.ts` is unchanged; `E2E_RATE_LIMIT_ENABLED=false`
>    still verifies Principle IX's kill switch. A full run went 6.2m → 4.9m.
>
> **Acceptance coverage for this story is T120**, not omitted — `tenant-pos.spec.ts`, with
> its `CLIENT_SUBNETS` entry already seeded by T008. Constitution Principle VIII is
> satisfied by the plan placing it in Phase 9 rather than by a justification for skipping.

---

## Phase 5: User Story 3 — Booth operator credits a fixed award (Priority: P2)

**Goal**: A booth operator scans a ticket and awards the booth's fixed value, bounded by the booth's own per-ticket limit.

**Independent Test**: One booth with a limit of 1 and one issued ticket. Award once (credited), award again (refused naming the limit, ticket still valid), award from a second booth (credited).

- [X] T069 [US3] Implement the guarded claim in `backend/internal/points/queries/points.sql` (the phase-2 foundation already wrote it there; a second file for one statement would have split the domain's queries for no gain) — `INSERT … ON CONFLICT (booth_id, ticket_id) DO UPDATE … WHERE award_limit IS NULL OR awarded_count < award_limit RETURNING awarded_count`, zero rows meaning refused (research.md decision 3)
- [X] T070 [US3] **(amended by T081g/T081h — the claim is now per period)** Wire `ClaimBoothAward` in `backend/internal/points/repository.go`, mirroring `event.CheckAndDeductQuota`'s shape, returning `ErrAwardLimitReached` on zero rows
- [X] T071 [P] [US3] **(extended by T081i — the guarantee is now per period)** Write a database-backed concurrency test in `backend/internal/points/awards_test.go` — 10 concurrent awards against a limit of 1 credit exactly one; the same statement with an unlimited booth credits all 10 (SC-010)
- [X] T072 [US3] Implement `GET /api/v1/game-master/scan/:ticket_code` returning booth name, award, `limit.max_per_ticket`, `limit.already_awarded` and derived `games_played` (FR-097)
- [X] T073 [US3] Implement `POST /api/v1/game-master/award` — no amount, no override, no file; claim, credit, write the ledger entry attributed to the user **and** the booth, refuse at the limit with `409` naming it while the ticket still resolves valid (FR-098 to FR-100)
- [X] T074 [P] [US3] Build the booth scanner at `frontend/app/(game-master)/game-master/scan/page.tsx` reusing the shared scanner from T062
- [X] T075 [US3] Build the award confirmation at `frontend/app/(game-master)/game-master/award/page.tsx` showing visitor, ticket, booth name, award and games played
- [X] T076 [US3] Surface the at-limit refusal in `frontend/components/game-master/award/limit-notice.tsx` as a message naming the limit — distinct from "Invalid Ticket", since the ticket is valid (FR-100)

**Checkpoint**: Booth awards work, and the per-booth per-ticket limit holds under concurrency.

> **A latent defect the generated code introduced, caught before it shipped.**
> `ClaimBoothAward` was written as `$3::int IS NULL OR ...`, and a bare cast makes sqlc
> generate a **non-nullable** `int32`. "Unlimited" is SQL NULL, so it became
> unrepresentable in Go — and the nearest stand-in, `0`, INVERTS the guard:
> `0 IS NULL OR awarded_count < 0` is false, so an unlimited booth would have refused
> every award after the first. Fixed with `sqlc.narg('award_limit')`, and the mutation was
> applied to confirm the test catches it (1 credited instead of 10).
>
> **A test that did not bite, reported rather than trusted.** SC-010 names "10 concurrent
> awards against a limit of 1", and that scenario **passes against a read-then-write
> implementation** — measured, three runs out of three. With a limit of one, the first
> commit makes every later read observe the allowance already spent, so a broken
> implementation looks correct. `TestAFiniteLimitAdmitsExactlyThatMany` (limit 3) is the
> one that fails, admitting all 10. Both are kept, and `awards_test.go`'s header records
> which mutation each catches so nobody deletes the limit-of-3 case as redundant.
>
> **Two things outside the task list.** The award contract takes a `ticket_id`, which
> needed a by-id holder lookup the ticket domain did not have (`GetTicketHolderByID`,
> reached through the same injected interface — Principle II is intact). And
> `components/tenant/scan/tenant-scanner.tsx` became `components/shared/scan-screen.tsx`:
> the booth's scan screen differed from the till's by a DESTINATION and nothing else,
> which is the near-copy `TicketScanner`'s own note warns about one level down.
>
> **A consent defect in ANOTHER spec's flow, found by this phase's config change and
> fixed.** Turning main-API throttling off made the suite denser, and
> `guest-purchase.spec.ts`'s "resizing re-measures overflow in both directions" started
> failing 1–2 runs in 6. It was not a flake. `TermsViewer` routed its IntersectionObserver
> straight into `fire()`, which asks only "does this overflow" and never "is the reader at
> the bottom". Instrumented and caught in the act: `via: io, scrollTop 0, clientHeight 475,
> scrollHeight 481` — six pixels of overflow clears the 4px tolerance, the 1px sentinel
> inside the bottom padding intersects at `threshold: 0`, and a guest who had not scrolled
> a pixel had the terms box ticked for them. The same class of defect the TOLERANCE comment
> already describes, one size up again.
>
> Fixed by routing the observer through `evaluate()`, which costs FR-046 nothing — reaching
> the end IS the position check being satisfied. Pinned deterministically in a new
> `components/terms/terms-viewer.test.tsx` (confirmed RED against the unfixed code with the
> exact captured measurements), and the acceptance scenario went from 1–2 failures in 6 to
> 96/96 across 16 repeats. The untested baseline shrank by one.

> **409010 is the new envelope code** for a spent allowance — a conflict, not a 404 or a
> 403, and in `SPEAKABLE_CODES` so its message (which names the booth and the limit)
> reaches the operator instead of a generic line.

---

## Phase 5b: Foundational — the shared `uploads` table (blocks US4's branding)

**Why here.** The 2026-09-02 clarification generalises `proof_uploads` into one `uploads` table
so brand assets share it. It is foundational rather than a user story: it changes a table two
stories already write to, and Phase 6's branding is its second consumer. Sequenced after Phase 5
because the till and the booth are already green against the old shape and this must not be
interleaved with unfinished feature work.

**Numbering.** `T076a`–`T076h`, not `T130+`. Task ids are execution order, and this work runs
between T076 and T077; the suffix convention is the one the spec already uses for `FR-005b-i` and
`FR-024f`. Renumbering 53 pending tasks would have invalidated every reference in this file.

**Independent Test**: A tenant sale still attaches several proofs; an event accepts a banner and a
logo through the same mechanism; replacing either leaves no object behind; an unclaimed row of any
type is swept; and a proof is readable only by staff of the event resolved from its transaction.

- [X] T076a Rewrite `backend/migrations/000021_visitor_points.up.sql` / `.down.sql` — add `master_upload_type` (smallint identity, **fixed seeded ids as a schema contract**, `code`/`name`/`is_active`/`created_by='SYSTEM'`, shaped after `master_social_media` in `000018`), and rename `proof_uploads` to `uploads`: `transaction_id` → `ref_id` UUID **with no FK**, new `type_id SMALLINT NOT NULL REFERENCES master_upload_type`, and **`event_id` and `tenant_id` DROPPED** — `ref_id` is the table's only identifier and means *what claimed this*, never *who owns this*. Edited in place, not a new migration — the table has never shipped (FR-091)
- [X] T076b Add the two indexes and the constraint to `backend/migrations/000021_visitor_points.up.sql` — `(type_id, ref_id)` for reading an owner's uploads as a set, a partial index on `ref_id IS NULL` for the sweeper, and a **partial UNIQUE index on `(type_id, ref_id)` restricted to the brand types** where `ref_id IS NOT NULL`, which is FR-064 made a database constraint. It MUST NOT cover `TENANT_PROOF`: one sale carries several proofs
- [X] T076c Update `SCHEMA.md` in the **same commit** as T076a/T076b — replace the `proof_uploads` section with `uploads`, add `master_upload_type`, and state that `ref_id` carries no FK and that the lost `ON DELETE RESTRICT` is the accepted price
- [X] T076d Verify `000021` **down → up → down** against real PostgreSQL and confirm the seeded `master_upload_type` ids match the schema contract after a fresh up; every development database needs this cycle
- [X] T076e [P] Rename the statements in `backend/internal/points/queries/points.sql` — `CreateProofUpload` → `CreateUpload` (taking `type_id`, leaving `ref_id` NULL), `ConsumeProofUploads` → `ClaimUploads` (setting `ref_id`), `DeleteOrphanProofUploads` → `DeleteOrphanUploads` (keyed on `ref_id IS NULL`, purpose-blind) — then regenerate sqlc and check the generated parameter for `ref_id` is nullable, as the `sqlc.narg` lesson from T069 requires
- [X] T076f Update the call sites in `backend/internal/points/repository.go`, `service.go` and `handler.go` for the renamed columns and the new `type_id`, keeping `RecordSale`'s all-or-nothing claim intact (FR-086). `CreateUpload` **stops taking an event and a tenant** — both are still needed to build the object key, so they move to `objectstore.UploadSpec` alone and are no longer persisted as columns
- [X] T076g Implement the type→prefix map in `backend/pkg/objectstore/objectstore.go` — `TENANT_PROOF` to the private `proofs/` prefix, `EVENT_BANNER` and `EVENT_LOGO` to the public-read `brand/` prefix. **Derived from the type in code; never a column on `uploads` and never a field on `master_upload_type`** (FR-094)
- [X] T076h [P] Write `backend/pkg/objectstore/visibility_test.go` asserting no upload type maps to a prefix it should not — a table-driven sweep over **every** seeded type, so a type added later without a prefix decision fails rather than defaulting. The failure this guards is a payment proof served publicly
- [X] T076i [P] Extend `backend/internal/points/repository_test.go` (database-backed) — one transaction still claims several proofs, a second live brand row for one `(type_id, ref_id)` is refused by the index, and `ref_id IS NULL` sweeps rows of every type. Confirm the unique-index test fails with the index dropped before trusting it
- [X] T076j Resolve the owning event for authorization in `backend/internal/points/service.go` now that no column carries it — for a brand asset `ref_id` **is** the event; for a proof reach it through the transaction. It MUST NOT be parsed out of the object key: the key exists to be unguessable and to select a prefix, and parsing it for authorization would make a naming change a privilege change (FR-093, FR-094). Blocks T099

**Checkpoint**: One table serves proofs and brand assets, the till and booth suites are still
green, and the acceptance suite passes unchanged — nothing user-visible moved.

> **Editing an applied migration in place has a transition cost, and it bit immediately.**
> The first `migrate down` failed: the down script now drops `uploads`, but every development
> database still held `proof_uploads` with its foreign key to `tenant_transactions` — so the
> drop of that table was refused, and because golang-migrate runs a down file **atomically**,
> the whole migration rolled back and left the database `20 (dirty)`. Fixed by adding a
> transitional `DROP TABLE IF EXISTS proof_uploads;` to the down script, marked for removal once
> this branch merges. Verified afterwards as down → up → down → up with no leftovers and the
> seeded ids stable.
>
> **Two truncation lists had to learn the new name, and both are traps.**
> `internal/testsupport` and `frontend/__test__/support/db.ts` each truncate `proof_uploads`.
> Worse, the Go one made the earlier suite pass for the WRONG REASON: the test database had not
> been re-migrated, so `internal/points` reported green while every query hit a table that no
> longer existed in the schema under test. `./scripts/setup-test-db.sh` is the step that was
> missing. `master_upload_type` is now exempt from both lists — it is migration-seeded master
> data, and `RESTART IDENTITY` in the e2e one would have reset the very ids that are the schema
> contract.
>
> **The claim is scoped by type, not only by id.** Upload ids are opaque UUIDs, so without
> `AND type_id = $4` a sale handed a banner's id would consume it: the banner would vanish from
> the event and reappear as a payment proof, with nothing reporting an error.
> `TestASaleCannotClaimABrandAssetsUpload` pins it.
>
> **Both new test suites were mutated before being trusted.** Making `TENANT_PROOF` public fails
> `TestOnlyBrandAssetsArePublic`; adding a fourth type with no policy fails
> `TestEverySeededTypeHasADeliberateStoragePolicy`; dropping `uploads_one_live_brand_asset` fails
> `TestASecondLiveBrandAssetIsRefused`.

---

## Phase 6: User Story 4 — Admin configures tenants, booths, rules and branding (Priority: P2)

**Goal**: An event admin creates the organisations and sets the rules the operator flows run on.

**Independent Test**: Create a tenant and a booth, change the step amount and brand colour, then run one sale and one award and confirm both follow the new configuration.

- [X] T077 [P] [US4] Implement tenant CRUD in `backend/internal/auth/organisation.go` and `GET/POST/PATCH /api/v1/admin/tenants[/:id]`, confined to the caller's event (FR-044, FR-121)
- [X] T078 [P] [US4] **(amended by T081j — mode, period and INHERIT)** Implement booth CRUD and `GET/POST/PATCH /api/v1/admin/booths[/:id]`, including `award_override` and `award_limit` with unlimited expressible, the limit **copied** from the event default at creation (FR-071, FR-123)
- [X] T079 [US4] **(amended by T081j — `default_award_period`)** Implement `GET/PUT /api/v1/admin/point-settings` with validation refusing a zero/negative step, negative points-per-step, negative minimum, negative award, or a limit neither unlimited nor ≥ 1 — naming the offending field (FR-073)
- [X] T080 [US4] Implement `PUT /api/v1/admin/brand`, invalidating every cached list holding that event **after** the transaction commits and outside it (FR-058, A-27)
- [X] T081 [P] [US4] Write `backend/internal/points/config_validation_test.go` for each refusal in FR-073
### Phase 6a: the award limit gains a reset period (2026-09-02 clarification)

**Why here.** It changes what T084 and T085 must display, so it precedes them; and it changes
work already marked done — T069/T070/T071 (the guarded claim), T073 (the refusal message),
T078 (booth CRUD) and T079 (point settings). Numbered `T081a`–`T081j` so it sits in execution
order between T081 and T082 without renumbering 47 pending tasks.

**Independent Test**: A booth limited to 2 per DAY refuses the third award today and grants a
third tomorrow; a booth on LIFETIME behaves exactly as it does now; ten concurrent awards against
"1 per DAY" credit exactly one.

- [X] T081a Extend `backend/migrations/000020_tenant_booth.up.sql` / `.down.sql` — `booths` gains `award_limit_mode VARCHAR(10) NOT NULL DEFAULT 'INHERIT'` (CHECK `INHERIT`/`UNLIMITED`/`FIXED`) and `award_period VARCHAR(10)` (NULL = inherit; CHECK `LIFETIME`/`DAY`/`WEEK`/`MONTH`). Rewrite `award_limit`'s CHECK: NULL unless the mode is FIXED, ≥ 1 when set. **The NULL that used to mean "unlimited" now means "not applicable"** (FR-071)
- [X] T081b Extend `backend/migrations/000021_visitor_points.up.sql` — `event_point_settings` gains `default_award_period VARCHAR(10) NOT NULL DEFAULT 'LIFETIME'`, and `booth_ticket_awards` gains `period_start DATE NOT NULL` **inside the primary key** `(booth_id, ticket_id, period_start)`. A new period is a new row, which is what makes the reset need no scheduled job (FR-071)
- [X] T081c Update `SCHEMA.md` in the **same commit** as T081a/T081b — the three new columns, the widened primary key, and an explicit note that `award_override` NULL and `award_period` NULL both mean *inherit* while `award_limit` NULL means *read the mode*
- [X] T081d Verify `000020` and `000021` down → up → down against real PostgreSQL, and confirm a seeded event still reads `LIFETIME` with a limit of 1 — the pre-existing behaviour must survive the migration unchanged
- [X] T081e [P] Implement period arithmetic in `backend/internal/points/period.go` — `PeriodStart(kind, at) time.Time` returning the Asia/Jakarta calendar day the period opens: `DAY` the day itself, `WEEK` the Monday, `MONTH` the 1st, `LIFETIME` a fixed sentinel so it is one row like the rest. **Load the location explicitly**; the server runs `TZ=UTC` and deriving this from the process clock puts the boundary at 07:00 local (FR-071)
- [X] T081f [P] Write `backend/internal/points/period_test.go` — the boundary at 23:59:59 and 00:00:01 WIB falling in different days, a Sunday and the following Monday falling in different weeks, the last and first of a month, a UTC instant of 17:30 (00:30 WIB next day) landing on the LATER day, and LIFETIME constant for every input. Confirm each fails with the location swapped to UTC before trusting it
- [X] T081g Resolve the limit at READ time in `backend/internal/points/repository.go`'s `GetBoothAwardConfig` — mode `INHERIT` takes the event's limit and period, `UNLIMITED` ignores both, `FIXED` uses the booth's. The award value already resolves this way; the limit now matches it (FR-070)
- [X] T081h Widen the guarded claim in `backend/internal/points/queries/points.sql` — `ON CONFLICT (booth_id, ticket_id, period_start)`, with `period_start` computed by the caller from T081e. The statement keeps its shape: **the verdict is still the returned row count**, and no count is read into Go first (FR-101, SC-010)
- [X] T081i Extend `backend/internal/points/awards_test.go` — a limit of 2 per DAY refusing the third today and granting a third at tomorrow's period, LIFETIME unchanged from today's behaviour, ten concurrent awards against "1 per DAY" crediting exactly one, and a booth inheriting the event's period following an event-level change. Confirm the reset test fails with `period_start` dropped from the conflict target
- [X] T081j Carry the period through the API and the refusal — `award_limit_mode` and `award_period` on booth create/update (`backend/internal/auth/organisation.go`, with INHERIT expressible so an override can be cleared), `default_award_period` on point settings with FR-073 validation, and FR-100's message naming the period: "5 today", never "5"

**Checkpoint**: A periodic limit resets on its boundary, LIFETIME behaves as before, and the
concurrency guarantee holds within a period.

> **sqlc cannot type a CASE, and both workarounds are wrong in opposite directions.** Resolving
> the inherited limit in SQL emitted `interface{}` uncast and a **non-nullable `int32`** cast —
> the second destroying the NULL that means UNLIMITED, which is the identical inference trap that
> made an unlimited booth refuse every award after the first (T069). The query now returns the
> three RAW parts and `resolveLimit` applies FR-070 in Go, where the nullability is honest and a
> test can reach it without a database.
>
> **That turned last phase's seam into a fix.** `auth` was reading `event_point_settings` to
> resolve the award. It no longer reads it at all: the rule lives where it is ENFORCED, and the
> admin screen asks `points` for it through `OrgPoints.AwardConfigs` — the same route the totals
> already took. One resolution, one place, so the screen cannot state an allowance the booth does
> not honour. `GetDefaultAwardLimit` and its query are gone with the copy-at-creation behaviour.
>
> **Two tests failed on the new CHECK, and both were right to.** A booth seeded with a number but
> no mode is refused — a number under INHERIT or UNLIMITED would be silently ignored, and an admin
> who saw it saved would believe it applied. And `TestABoothInheritsTheEventAwardWhenItOverrides
> Nothing` asserted the limit came back nil; under inheritance it correctly returns the event's 1,
> because nil means UNLIMITED and this booth said no such thing.
>
> **Mutations run before trusting the tests.** Collapsing every period to one bucket fails
> `TestAPeriodicLimitResetsOnItsBoundary` and `TestTheDayBoundaryIsJakartaNotTheServerClock`;
> swapping the zone to UTC fails four of the six period tests. The Jakarta case that matters most
> is the pair of claims at 16:00Z and 18:00Z — one day apart in WIB, the same day in UTC.

---

- [X] T082 [US4] Build the admin sidebar dashboard at `frontend/app/(admin)/admin/layout.tsx` using the shell from T035, branded via `brandStyleSheet` (FR-119)
- [X] T083 [P] [US4] Build tenant management at `frontend/app/(admin)/admin/tenants/page.tsx` showing **accumulated points only — no revenue, no monetary figure anywhere** (FR-122, SC-016)
- [X] T084 [P] [US4] Build booth management at `frontend/app/(admin)/admin/booths/page.tsx` showing awarded-point totals, the award in force, and the current limit **with its reset period** (FR-124). Each of the three overrides must show whether it is set here or inherited — "10, inherited" and "10, set here" are different states, and an editor rendering them identically cannot clear one (FR-123)
- [X] T085 [P] [US4] Build the point-settings screen at `frontend/app/(admin)/admin/point-settings/page.tsx`, including the global reset period every booth inherits (FR-071)
- [X] T086 [P] [US4] Build the brand-colour control at `frontend/app/(admin)/admin/brand/page.tsx`

> **The seeder guard was checking the wrong prefix, and it could have passed the wrong thing.**
> `registeredRoutes` keyed its group map on the FUNCTION NAME alone, and `RegisterAdminRoutes` is
> now defined by six handlers — event, order, ticket, notification and payment on `adminAPI`,
> auth and points on `staffAPI`. Last one parsed won, so US4's routes were checked against
> `/api/v1/super-admin/admin/tenants` and reported unpermissioned. The false failure is the
> benign direction: the same collision can produce a false PASS, a route checked under the other
> group's prefix and matching a permission governing a different URL. Now keyed by
> **(package, function)**.
>
> Fixing it broke two more cases the old regex had covered, both caught by direction 2 rather
> than by inspection: `event.NewHandler(…).RegisterPackageRoutes(adminAPI)` has no variable
> receiver, and `RegisterBrandRoutes(staffAPI, actor)` takes a second argument. Both now handled,
> and an unattributable registration fails loudly instead of being skipped.
>
> **`auth` reads `event_point_settings`, which `points` owns.** Principle II holds — no Go import
> crosses, and `architecture_test.go` passes — but a table read does. It is deliberate and the
> precedent runs the other way too: `points`' `GetBoothAwardConfig` joins `booths`. Resolving the
> award in Go from two round trips instead would put the rule in two places, and the failure when
> they drift is a management screen showing an award the booth does not grant. Recorded in
> `organisation.sql` rather than left for someone to discover.
>
> **FR-073 is five rules, not one rule five times.** Only the step amount must be positive;
> points-per-step, the minimum and the booth award may all be zero, and a nil award limit is
> unlimited. `config_validation_test.go` therefore tests the PERMITTED cases too — a validator
> demanding "greater than zero" everywhere would pass every refusal test while making three
> legitimate configurations unsaveable.

> **A named refusal that rendered nowhere.** `savePointSettings` mapped the API's field names
> onto camelCase form names, but the screen and its own validator both key by the API's names — so
> a refusal filed under `stepAmount` was looked up as `step_amount`, found nothing, and the
> submission looked like it had silently failed. The mapping is removed: `actionFailure`'s map is
> for forms named in the interface's vocabulary, and neither `saveTenant` nor `saveBooth` uses one
> either. Caught by the form test, not by inspection.
>
> **`mock.module` replaces a module for the whole test PROCESS, and Bun shares one across files.**
> `admin-shell.test.tsx` mocked `next/navigation` with only `usePathname`, which broke every
> neighbour importing `useRouter` — surfacing as "Export named 'useRouter' not found", four files
> away from the cause. Every `next/navigation` mock in this feature now exports both, with a note
> saying why. Worth knowing before adding the next one.
>
> **`PATCH` was missing from `lib/server/api.ts`'s method union.** The contract specifies partial
> updates for tenants and booths, and PUT would say the opposite.
>
> **`describeLimit`/`describeAward` carry the "inherited" suffix**, which is FR-123 rather than
> decoration: "10, inherited" and "10, set here" are the same figure meaning different things, and
> an editor that renders them identically cannot be used to clear one.

**Checkpoint**: An admin can stand up an event's tenants, booths, rules and branding.

---

## Phase 7: User Story 5 — Creating and retiring staff and organisations (Priority: P2)

**Goal**: Accounts are created directly with credentials handed over, and can be retired.

**Independent Test**: As Super Admin create an Admin; as that Admin create a tenant user; sign in as it; change its password; deactivate the tenant; confirm the user is refused.

- [X] T087 [US5] Implement direct account creation in `backend/internal/auth/service.go` — no invitation, no token, no expiry, **no email sent anywhere** (FR-041, A-17)
- [X] T088 [US5] Implement `POST /api/v1/super-admin/admins`, the one action reserved to Super Admin (FR-042)
- [X] T089 [US5] Implement the Super Admin superset — every `/admin` user-management route on every event, with an explicit `event_id` (FR-043)
- [X] T090 [US5] Implement `POST /api/v1/admin/tenants/:id/users`, `/booths/:id/users` and `/gate-keepers`, issuing a globally unique username and an initial password **disclosed exactly once** (FR-045, FR-048, FR-049)
- [X] T091 [US5] Implement `POST /api/v1/admin/users/:id/reset-password`, deleting every session that user holds in the same transaction so an open workspace stops on its next request (FR-051)
- [X] T092 [US5] Implement deactivation for users, tenants and booths in `backend/internal/auth/service.go`, scoped by role, leaving history readable (FR-053, FR-054)
- [X] T093 [P] [US5] Write `backend/internal/auth/lifecycle_test.go` covering username global uniqueness, the once-only password disclosure, cross-event refusal, and a deactivated org refusing its users
- [X] T094 [P] [US5] Build user management under tenants and booths at `frontend/app/(admin)/admin/tenants/[id]/users/page.tsx` and `frontend/app/(admin)/admin/booths/[id]/users/page.tsx`, surfacing the issued credential exactly once (FR-125)
- [X] T095 [P] [US5] Build admin creation at `frontend/app/(super-admin)/super-admin/admins/page.tsx`
- [X] T096 [US5] Build `frontend/components/shared/change-password-form.tsx`, shared across all five workspaces, and state on every sign-in surface that a forgotten password is reset by an admin — no dead "forgot password" link (FR-020, FR-050)

> **A prerendered page that failed the whole build.** `/super-admin/admins` reads through
> `adminFetch`, but `readSessionToken` CATCHES the "outside a request scope" error and returns
> null — deliberately, so a module importing it at build time does not fail the build. The cost:
> nothing marked the route dynamic, Next prerendered it, the API answered 401, and the build died.
> The `/admin` pages avoid this by ACCIDENT — their layout wraps `BrandedWorkspace`, which reads a
> cookie without a catch and opts the subtree out. The Super Admin console has no such wrapper
> because that role wears no event's colour. Fixed with an explicit `await connection()`, and the
> comment says every future super-admin page reading through `adminFetch` needs the same line.
>
> **The seeder guard caught a route I invented.** `GET /admin/users` — the roster both management
> screens read — had no seeded permission, which would have made it unreachable for everyone
> including a Super Admin, since the middleware fails closed. Seeded in 000019 with a note saying
> the guard is why.
>
> **`console-shell.test.tsx` pins the exact destination list** and failed on the two entries US5
> adds. That is the test doing its job; the list is updated with a reason rather than loosened.
>
> **FR-051's substance is the session deletion, not the hash.** A signed-in workspace never
> presents the password again, so changing the hash alone leaves the person whose credential was
> just reset working indefinitely. Mutating the deletion away fails
> `TestAResetEndsEverySessionThatUserHolds` — verified, not assumed.
>
> **FR-045 is asserted as an ABSENCE in three places**: no password field on any input struct
> (`Object.keys(body)` compared exactly), no plaintext column, and no credential on a roster. A
> creator-chosen password would be one the creator both knows and picked.

**Checkpoint**: The full staff population can be created, credentialled and retired without touching the database.

---

## Phase 8: User Story 6 — Admin reviews the point ledger (Priority: P3)

**Goal**: Every point movement is visible, attributable and correctable.

**Independent Test**: Run several sales and awards, open the history, confirm every movement is listed and attributed and that filtering by visitor sums to their balance.

- [X] T097 [US6] Implement `GET /api/v1/admin/ledger` with filters by visitor email, tenant, booth and source, scoped to the caller's event, returning **no transaction amount** — none is stored (FR-108)
- [X] T098 [US6] Implement `POST /api/v1/admin/points/adjust` — any amount, either direction, no cap, optional reason, refused for an email holding no ticket on the event (FR-110 to FR-114)
- [X] T099 [US6] Implement staff read-back of a proof in `backend/internal/points/handler.go` via a short-lived presigned GET from `pkg/objectstore`, restricted to staff of the owning event resolved by T076j — never by reading a column that no longer exists, and never by parsing the object key (FR-094)
- [X] T100 [P] [US6] Write `backend/internal/points/ledger_test.go` asserting entries are never updated or deleted, a correction is a new compensating entry, and the balance always equals the ledger sum
- [X] T101 [P] [US6] Build the ledger view at `frontend/app/(admin)/admin/ledger/page.tsx` with the filters, the applied rule shown per movement, and the proof retrievable
- [X] T102 [US6] Build the adjustment control in `frontend/components/admin/ledger/adjust-dialog.tsx` with its optional reason, showing the reason on the movement when supplied (FR-111)

> **sqlc's nullability inference bit a third time, and the fix was a better design.** The ledger
> row first carried a `proof_id` from a correlated subquery — typed NON-nullable, so the scan would
> have failed on the first booth award, which has no proof at all. A `LEFT JOIN LATERAL` was typed
> the same way. Rather than fight it further the proof moved to an on-demand lookup, which is what
> FR-094 wanted anyway: a presigned read is SHORT-LIVED, so minting one per row would issue dozens
> that expire before anyone clicks.
>
> **The seeder guard caught another invented route.** `GET /admin/ledger/:id/proofs` had no seeded
> permission. It got its OWN rather than folding into the ledger read: seeing that a sale happened
> and seeing the customer's payment screenshot are different disclosures.
>
> **FR-114's check belongs to the ticket domain, not this one.** "Does this address hold a ticket
> here" reads `tickets`/`attendees`/`ticket_types`, so it goes through the injected `Tickets`
> interface as `HoldsTicketAt` — the same route `HolderByID` takes. Written case-insensitively
> against the canonical form, because the ledger keys on that: a case-sensitive check would refuse
> an adjustment for a balance that demonstrably exists.
>
> **FR-110 is tested as an ABSENCE of a limit.** Any amount, either direction, no cap — so a test
> asserting a maximum would assert the opposite of the requirement. What IS asserted: the balance
> may go negative and still equal the ledger sum, because clamping at zero would break the
> invariant Principle XI turns on.

**Checkpoint**: Disputes can be settled and mistakes corrected, with history intact.

---

## Phase 9: User Story 7 — Admin runs the leaderboard (Priority: P3)

**Goal**: A ranking over a configurable window, derived from the ledger and merely accelerated by the cache.

**Independent Test**: Credit three visitors inside a window and one outside it; confirm the order, the exclusion, and that changing the window re-orders without altering any balance.

- [X] T103 [US7] Add the leaderboard window (start, end) to `event_point_settings` and `GET/PUT /api/v1/admin/leaderboard` (FR-126, FR-130)
- [X] T104 [US7] Implement ranking derivation from the ledger in `backend/internal/points/ranking.go`, keyed on email, counting only entries inside the window (FR-127, FR-128)
- [X] T105 [US7] Implement deterministic tie-breaking via the `:t` companion hash carrying the ledger entry's own `occurred_at` — never `time.Now()` (FR-129)
- [X] T106 [US7] Implement the incremental cache update after commit and the ledger-aggregate fallback in `backend/internal/points/ranking.go`, for when the cache is absent or unreachable (FR-135 to FR-137)
- [X] T107 [US7] Implement `POST /api/v1/super-admin/points/reconcile`, recomputing totals from the ledger and reporting drift (FR-138)
- [X] T108 [P] [US7] Write `backend/internal/points/ranking_test.go` covering out-of-window exclusion, a window change re-deriving without touching balances, and the ledger fallback returning the identical order
- [X] T109 [P] [US7] Build leaderboard management at `frontend/app/(admin)/admin/leaderboard/page.tsx` with the ranking and the duration control, and an explicit empty state (FR-133)

> **The seeder guard's `notYetRegistered` list is now EMPTY** — its stated goal, reached. Every
> seeded permission names a registered route and every registered route has a permission, with no
> exceptions on either side. The list is kept (empty) rather than deleted: a future spec seeds
> before it builds, and removing it would leave the next person weakening direction 2 instead.
>
> **T105 was already done.** The `:t` companion hash carrying the ledger entry's own `occurred_at`
> was built in Phase 2 with `pkg/cache/ranking_redis.go`; this phase added the DOMAIN-side ordering
> that has to agree with it — `sortStandings`, points descending then earlier-first then email, so
> the order is total. Two viewers of a tie must see the same thing whichever path served them.
>
> **Every ranking test runs with NO cache.** `noRanking.Materialised` is always false, so the
> suite exercises the LEDGER FALLBACK — the authoritative path. A suite reading from a warm cache
> would be testing the copy. `TestTheLedgerFallbackReturnsTheSameOrderAsTheCache` then holds the
> two to each other by feeding the fallback's own output back as the cached answer.
>
> **Backdating a ledger entry needs the trigger disabled**, which is the append-only rule working:
> the test says so explicitly rather than quietly using a back door. Mutations verified — reversing
> the tie-break fails `TestATieBreaksByWhoReachedItFirst`; ignoring the window fails both
> window tests.

**Checkpoint**: All seven stories are independently functional.

---

## Phase 10: Polish & Cross-Cutting Concerns

- [X] T110 [P] Update `ARCHITECTURE.md` — the frontend component audience set grows from `{admin, public}` to the five role audiences
- [X] T111 [P] Update `frontend/AGENTS.md` and `README.md` with the new route groups and the object-store dependency
- [X] T112 Document every new throttle and lockout switch in `backend/.env.example` and `README.md` with its default **and what disabling it leaves exposed** (Principle IX)
- [X] T113 Verify no transaction amount reaches any log, metric or trace — audit the emitters in `backend/internal/points/` and `backend/pkg/observability/`, not just the schema (FR-090, SC-006)
- [X] T114 Implement the orphan sweeper for `uploads` in `backend/internal/points/sweeper.go` — one rule for every type, keyed on `ref_id IS NULL`, shaped after `backend/internal/payment/sweeper.go`, **deleting the object** and not merely marking the row
- [X] T115 Add projection-lag and cache-vs-ledger sampling metrics to `backend/pkg/observability/`
- [X] T116 Implement the expired-session sweeper in `backend/internal/auth/sweeper.go`, shaped after `backend/internal/payment/sweeper.go`
- [X] T117 Implement event brand-asset upload and replacement in `backend/internal/event/assets.go` — the same presigned POST policy as proofs and **the same `uploads` table** (`type_id` = `EVENT_BANNER` or `EVENT_LOGO`, `ref_id` = the event id, written only on save), writing to the public-read prefix; replacement deletes the superseded row in the same transaction and its object after commit, which the partial unique index from T076b enforces (FR-059 to FR-064). Depends on Phase 5b
- [X] T118 Configure the object store's bucket policy in `docker-compose.yml`'s init step: public **read** on the brand-asset prefix only, **listing disabled**, no public write — an enumerable bucket would expose every payment proof (FR-061)

**End-to-end acceptance (Constitution Principle VIII) — NOT optional.**

- [X] T119 [P] Write `frontend/__test__/specs/staff-rbac.spec.ts` — username sign-in, role separation, cross-tenant refusal, revocation refused on the next request, deactivated tenant refusing its users
- [X] T120 [P] Write `frontend/__test__/specs/tenant-pos.spec.ts` — a sale through to a credited balance, FR-067's arithmetic, invalid ticket, below-minimum refused **at the API**, rejected file, cancelled confirmation
- [X] T121 [P] Write `frontend/__test__/specs/booth-awards.spec.ts` — award, at-limit refusal, unlimited, 5 tickets one email, 5 tickets five emails, deactivated booth
- [X] T122 [P] Write `frontend/__test__/specs/event-admin.spec.ts` — tenant and booth creation with users, point settings, ledger filtering, an admin adjustment, and a leaderboard excluding an out-of-window movement
- [X] T123 Extend `frontend/__test__/specs/cache-refresh.spec.ts` for the brand-colour write path's invalidation (FR-058)
- [X] T124 Confirm `free-registration.spec.ts` passes **unmodified**, and that `guest-purchase.spec.ts` passes with **exactly one** deletion: its public ticket-lookup scenario, which FR-140 removes. Every other scenario in it must be untouched — that is what still makes it the evidence for FR-103 and SC-017. **A diff touching anything else in that file means the guest journey regressed and was edited to hide it.**

  **Verified 2026-09-02** by diffing both files against their pre-feature state:
  - `guest-purchase.spec.ts`: **-25 / +17**, and the diff is exactly the ticket-lookup
    scenario replaced by a comment recording why. No other line changed.
  - `free-registration.spec.ts`: **one line**, `/admin/packages` → `/super-admin/packages`
    in a setup call. Not "unmodified" as written, and stated rather than waved through: it
    is the console relocation's route rename, in ARRANGEMENT rather than in anything the
    scenario asserts. The guest journey it proves is untouched.
- [X] T125 Run the full suite green: `cd frontend && bun run test:e2e`
- [X] T126 Run it again with the cache off: `cd frontend && E2E_CACHE_ENABLED=false bun run test:e2e`
- [X] T127 Run it again with throttling off: `cd frontend && E2E_RATE_LIMIT_ENABLED=false bun run test:e2e`
- [X] T128 Run the lower tiers: `cd backend && ./scripts/test.sh ./...` and `cd frontend && bun run test:unit`
- [X] T129 Walk the eight validation scenarios in `specs/027-event-rbac-visitor-points/quickstart.md` against a running stack

  **Done 2026-09-02, and turned into COVERAGE rather than a one-off walk.** Each scenario is
  now asserted by a test that runs every time, which is worth more than having watched it
  work once:

  | # | Scenario | Where it is proved |
  |---|---|---|
  | 1 | Role separation holds (US1) | `staff-rbac.spec.ts` — 11 scenarios |
  | 2 | A sale credits points (US2) | `tenant-pos.spec.ts` — FR-067's arithmetic end to end |
  | 3 | The API enforces the minimum itself (FR-080) | `tenant-pos.spec.ts` — refused at the API, with nothing credited |
  | 4 | An invalid ticket goes no further (FR-078) | `tenant-pos.spec.ts` — unknown code, and another event's ticket |
  | 5 | The booth limit counts tickets, not people (A-34) | `booth-awards.spec.ts` — two tickets on one address, both earn |
  | 6 | Points survive the purchase journey untouched (FR-103) | `guest-purchase.spec.ts` passing with one deletion (T124) |
  | 7 | The leaderboard is a cache, not a second truth (FR-136–139) | `event-admin.spec.ts` — flush, identical order, reconcile to zero |
  | 8 | An admin can fix a mistake, and it shows (US6) | `event-admin.spec.ts` — the adjustment is a new entry, the original intact |

  Scenario 7's *"stop Redis entirely"* half stays in the Go tier, where `brokenRanking` drives
  the fail-open path across `awards_test.go` and `repository_test.go`: stopping a container
  mid-suite would take every other scenario down with it, and the guarantee — a sale commits
  with the cache unreachable — is the same one either way.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies
- **Foundational (Phase 2)**: depends on Setup — **blocks every user story**
- **US1 (Phase 3)**: depends on Foundational only
- **US2 (Phase 4)**: depends on Foundational; needs US1's sign-in to be exercised in a browser
- **US3 (Phase 5)**: depends on Foundational; shares the scanner built in T065
- **US4 (Phase 6)**: depends on Foundational; US2 and US3 run on seeded config without it
- **US5 (Phase 7)**: depends on Foundational; a fixture can stand in for it earlier
- **US6 (Phase 8)**: depends on Foundational; meaningful once US2 or US3 has written entries
- **US7 (Phase 9)**: depends on Foundational; meaningful once entries exist
- **Polish (Phase 10)**: depends on every story that is being shipped

### Critical path

T014 → T019 → T024 → T025 → T033 → T046 → T048 — schema, then the resolver, then the middleware, then routing, then sign-in. Everything else hangs off it.

### Within each story

Models → repository → service → endpoint → UI → tests. Database-backed tests need their migration; component tests need their component.

### Parallel opportunities

- T007–T012 (Setup) are independent files
- T021/T022 (domain skeletons), T027/T030 (cache and object store) are independent packages
- Once Phase 2 closes, **US1–US7 can be staffed in parallel** — they touch different route groups and different domain files
- T119–T122 are four separate spec files and can be written concurrently; they must then run in one suite

---

## Parallel Example: Phase 2 foundations

```bash
# Independent packages, no shared files:
Task: "Create backend/internal/auth/ skeleton"           # T021
Task: "Create backend/internal/points/ skeleton"             # T022
Task: "Add Ranking interface to backend/pkg/cache/"          # T027
Task: "Create backend/pkg/objectstore/"                      # T030
Task: "Implement brandStyleSheet in frontend/lib/event/"     # T040
```

---

## Phase 11: User Story 8 — The Gate Keeper validates tickets (Priority: P2)

**Added 2026-09-02 by clarification.** This supersedes A-02, which deferred the gate keeper's
console. The deferral collapsed the moment the public ticket page was removed: with FR-140 in
force the Gate Keeper is the *only* party who can validate a ticket, so a Gate Keeper without a
console is an event that cannot admit anyone.

**Independent test criteria**: a Gate Keeper signs in, scans a valid ticket for their own event
and sees it admitted; scans it again and is refused with the time of first use; scans a ticket
belonging to another event and is refused; and no unauthenticated caller can look a ticket up.

**Removal first — it is what makes the rest necessary.**

- [X] T130 Delete `frontend/app/(visitor)/tickets/` entirely (`page.tsx`, `loading.tsx`, `[code]/page.tsx`, `[code]/loading.tsx`) and the `VerifyCard` component and tests that served only it (FR-140)
- [X] T131 Remove the "Validate a ticket" entry from the visitor header navigation, and update `shell-correspondence.spec.ts`, which asserts the nav's contents
- [X] T132 Remove the public `GET /tickets/:code` route and its `lookup` handler from `backend/internal/ticket/handler.go`, keeping `POST /admin/tickets/:code/use` (FR-140)
- [X] T133 Remove that endpoint's throttle allowance from `backend/pkg/config/throttle.go` and `.env.example`, and delete its case from `frontend/__test__/specs/rate-limit.spec.ts` — **a throttle entry for a route that no longer exists is a config that silently means nothing** (Principle IX)
- [X] T134 Delete `event-social.spec.ts`'s two `page.goto("/tickets")` navigations, replacing the surface they used to reach the social links through if they cover nothing else

**The gate keeper's console.**

- [X] T135 Add `POST /gate/tickets/:code/use` to `backend/internal/ticket/handler.go`, mounted on the named `staffAPI` group, scoped to the actor's event: a ticket outside it is **404, not 403** (FR-142) — disclosing that a code exists elsewhere is the leak
- [X] T136 [P] Seed its permission row in `backend/migrations/000019_rbac_auth.up.sql` for the Gate Keeper role — `cmd/api/permissions_test.go` fails the build until this exists
- [X] T137 Extend the ticket domain's mark-used path so an already-used ticket is refused **with its `used_at`**, and a revoked one refused as revoked (FR-143). Add the API code and its `SPEAKABLE_CODES` entry in `frontend/lib/server/api.ts`
- [X] T138 Build `frontend/app/(gate-keeper)/gate-keeper/scan/page.tsx` on the **shared** `components/shared/ticket-scanner.tsx` and `scan-screen.tsx` from Phase 4 — one scanner, one set of camera-permission behaviours (FR-144). A second scanner implementation is the failure mode this task exists to prevent
- [X] T139 [P] Add `frontend/services/gate/validate.ts` and the result surfaces: admitted, already used (with the time), wrong event, revoked
- [X] T140 Make the gate-keeper landing page route to the scanner rather than presenting a placeholder (FR-144)

**Acceptance (Principle VIII).**

- [X] T141 Write `frontend/__test__/specs/gate-keeper.spec.ts` — sign-in, a valid scan admitting a ticket, the **second** scan refused with the time of first use, a ticket from another event refused as not found, and a deactivated gate keeper refused. Needs its own `CLIENT_SUBNETS` entry in `frontend/__test__/support/env.ts`
- [X] T142 Add a scenario asserting the removed lookup is gone: an unauthenticated `GET /api/v1/tickets/:code` for a **known-good code** returns 404. Asserting a made-up code 404s would pass against the endpoint still being there
- [X] T143 Confirm `admin-console.spec.ts`'s Super Admin validation scenarios still pass — FR-142 keeps that capability, and its coverage is the evidence.

  **Verified 2026-09-02.** Not "unmodified": the file changed by **31 lines**, and every one
  is a rename — `/admin/*` → `/super-admin/*` from the console relocation, `admin_session` →
  `staff_session`, and the login screen's label and button from the sign-in rework. **No
  behavioural assertion changed**, and no validation scenario changed at all beyond the paths
  it navigates. The capability is intact and still covered.

---

## Phase 12: Sign-in, corrected and matched to the design

**Added 2026-09-02 by clarification, and complete.** Recorded because it began as a
cosmetic request and uncovered a defect: the Tenant and Game Master sign-in screens rendered
a six-slot, digits-only PIN entry while the API issues a twelve-character alphanumeric
password. Those two roles could not type their own credential — two of the five workspaces
were unreachable through the UI, and no test noticed because none signed in through the
browser as either role.

- [X] T144 Delete the `secret: "pin" | "password"` variant from `staff-sign-in-form.tsx` and the `input-otp` dependency with it — the component fitted the mockup's "6-digit PIN" placeholder and not the system (FR-036a)
- [X] T145 Prove the defect first: a test typing the API's real 12-character output into the field, red before the fix
- [X] T146 Match the design (node 628-9458): the dark card, the crimson accent, the uppercase labels, the leading icons, and "Let's get started!"
- [X] T147 Keep one login route per workspace so each names the role it admits, sharing one component that differs by one sentence (FR-036)
- [X] T148 Make every login route **static**, reading `next` and `reason` in the browser behind a Suspense boundary — they were all dynamic (FR-036b)
- [X] T149 Add a `(workspace)` route group to `(admin)`, `(tenant)` and `(game-master)` so the login screen escapes a layout whose cookie read forced dynamic rendering, and whose sidebar wrapped a signed-out visitor in destinations they cannot reach
- [X] T150 Correct every document that described the credential as a 6-digit PIN — `backend/.env.example`, `README.md`, `schema/auth.ts`, and A-21, whose keyspace argument for mandatory lockout no longer holds as written

---

## Phase 13: The operator surfaces, matched to the design

**Added 2026-09-02 by clarification, and complete.** Tenant, Game Master and — after a
second clarification the same day — Gate Keeper, rebuilt from the Figma operator frames.

**The theme.**

- [X] T151 Add the operator token set to `app/globals.css`, declared on `body:has(.staff-theme)` inside `@layer base` so it reaches portalled overlays AND still loses to the unlayered brand rule an event injects on `body` (FR-149)
- [X] T152 `components/layout/staff-theme.tsx` — the marker class, in one place
- [X] T153 Resolve the primary colour from the event, falling back to the design's `#cb1c4f` (FR-148). The existing `brandStyleSheet` needed no change; the default moved into the theme

**The shared operator chrome.**

- [X] T154 Return the organisation's name on the session — `COALESCE` was refused because sqlc infers it non-nullable and the scan then fails for the three roles scoped to no organisation, so two nullable columns are combined in Go (FR-150)
- [X] T155 `OperatorHeader`, naming the ORGANISATION rather than the person, with sign-out
- [X] T156 `ScanPrompt`, `BackHeading`, `VisitorCard` — shared by all three workspaces
- [X] T157 `useQrScanner` + `QrScannerScreen`: camera on arrival, no manual entry, and a `denied` state written to be useful because it is all an operator gets (FR-146, FR-147)
- [X] T158 `useDropZone` — a hook rather than `react-dnd`, whose surface is for dragging elements within a page and would have been a dependency we use almost none of. Counts enter/leave pairs so the highlight does not flicker over its own children

**The routes.**

- [X] T159 `/tenant/[code]` and `/game-master/[code]`, carrying the ticket CODE (FR-145); the query-parameter routes deleted
- [X] T160 `/gate-keeper/[code]` with `GET /gate/tickets/:code` behind it — a READ, so a refresh, a prefetch or a restored tab cannot admit anybody (FR-151)
- [X] T161 A `(workspace)` group for the gate keeper, matching the other two

**Acceptance, which FR-147 made harder rather than optional.**

- [X] T162 Generate a Y4M video of a ticket's QR and feed it to Chromium's fake camera. Removing manual entry removed the suite's only way to reach these flows; this replaces the LENS and nothing else — the real decoder reads a real QR and the real navigation follows
- [X] T163 `operator-scan.spec.ts` proves the camera path once, end to end, and asserts the theme's COMPUTED background — a `:has()` selector fails silently, and only a computed value catches a renamed class
- [X] T164 Move the browser journeys that typed a code onto the camera path or to the API level, where their rules actually live

---

## Phase 14: The leaderboard, matched to the design and paged by the server

**Added 2026-09-04 by clarification.** FR-169 (amended), FR-171 to FR-175.

**One address, one handle.**

- [X] T165 Migration 000027 collapses the handles migration 000025 stamped per attendee ROW onto one per (event, address). `attendees` carries no timestamp, so "earliest" comes through `orders.created_at` with `a.id` breaking the tie — the same winner the other two sites pick
- [X] T166 `UpdateAttendeeDetails` (checkout TX-D) reconciles: the row adopts the handle that address already uses at this event, or keeps its own. It is the FIRST moment the address is known — a slot is created at booking and the identity is filled at checkout. Params became NAMED, because `email` is used three times with a cast and a positional `$4::text` generates as `Column4`
- [X] T167 Blank addresses are NOT merged — they are not one person, the same refusal `PlaceholderEmail` already makes in the ledger
- [X] T168 Migration 000028 indexes `attendees (lower(email))`, REVERSING spec 022's deliberate no-index decision. That decision rested on "no other read filters on the address", which the leaderboard's per-address handle lookup made false. SCHEMA.md records the reversal rather than quietly editing it away

**Searched and paged by the API.**

- [X] T169 `RankLedgerPage`: global ranks via a window function, the handle by LATERAL, the search, the podium skip and `count(*) OVER ()` in ONE statement — a separate count would see a different set of rows if an award landed between the two
- [X] T170 One number, not two: `RANK()` and `ROW_NUMBER()` are identical here because the ordering ends in `email`, which GROUP BY makes unique. Carrying both would invite a reader to believe there is a case where they differ
- [X] T171 `LeaderboardView` returns podium + page + matched. The podium is never narrowed by the search; the table starts at position 4 in every state
- [X] T172 `cache.Ranking` gains `Page` and `Count` so an unfiltered page is still served from the sorted set (FR-171). `Page` reads from 0 every time and slices in Go — a ZSET orders by score alone and FR-129's tie-break needs the rows before the offset to sort past
- [X] T173 ILIKE wildcards are ESCAPED. A filter that returns the WRONG rows is worse than one that returns none
- [X] T174 `HandlesForEmails` resolves the page's handles in one batched lookup, because the sorted set holds none

**The shared paging contract, renamed.**

- [X] T175 `page_size` → `limit`, and `query` added: `httpx.BindPage`/`BindSearch`, `Page[T]`, `useListParams`, `lib/admin/list-params.ts` and every test that asserted the old key. It contradicts no spec text — spec 021 FR-011 requires the page and page size to live in the address and never names the key
- [X] T176 Tenants, booths, org rosters and the ledger all page and search on the server. Each declares its OWN searchable columns in SQL, because "name or code" and "username or display name" are different questions
- [X] T177 `lib/admin/list-page.ts` reads paging, search and filters off the address in ONE place — six screens spelling it separately is how the sixth ends up wrong, silently, because an unrecognised query parameter is ignored rather than refused

**The design.**

- [X] T178 The podium gets its GROUND — a tinted gradient panel per plinth, the piece whose absence made it read as three floating cards. Sized by `inset` rather than a fixed height so it cannot drift from the column
- [X] T179 First place is crowned, second and third carry a SHIELD, both positioned absolutely so they overlap the avatar ring. In flow they would push the avatar down and the intersection would not happen
- [X] T180 The controls and the table share one card (node 1568:30925). The search box used to float over the page ground with nothing tying it to the rows it filters
- [X] T181 `data-table-pagination` rebuilt to the design: bordered square Prev/Next around the page numbers, "Showing X to Y of Z entries" and the size control on the right. Both controls write to the URL — `page` and `limit` — and changing the size resets to page 1
- [X] T182 `useDebounce`, and it is LOAD-BEARING: one query per keystroke is one ledger aggregate per keystroke, and `query` is part of a cached list's key so an undebounced box would cache every prefix somebody typed
- [X] T183 `DataTable` gains `emptyContent`. An empty leaderboard table is usually "only the top three have scored", and a list told "No results." reads as broken when it is simply early

**Verification.**

- [X] T184 Ten Go tests over the paged/searched ranking, plus five over handle reconciliation. Both sets driven RED first by mutation: opening the gate, dropping the escaping, removing the podium skip, and dropping the canonicalisation each killed exactly the tests that name them
- [X] T185 Five acceptance scenarios: the podium/table split, global ranks across pages, a search that leaves the podium alone, a search matching only a podium competitor, and searching by handle. Mutating ranks to per-page killed 3; making the podium follow the search killed 3
- [X] T186 A mutation that matched NOTHING passed silently first time — gofmt had aligned the target string differently. Every mutation script now asserts its target was found before writing
- [X] T187 The COMMIT GATE caught what the test suites could not. Two modules had no test beside them (an untested file drops out of coverage rather than counting as zero, so only that rule can see it), and three unused-import warnings on the booths page were a JSX substitution that had silently not applied — leaving a screen paged by the API with no pager and no search box. The acceptance suite would not have caught it either: no scenario drives that screen through a browser
- [X] T188 The client-component census: `leaderboard-search.tsx`, `data-table-pagination.tsx` and `useDebounce.ts` added with the capability each one claims. `leaderboard-table.tsx`'s existing note was corrected in the same pass — it said "state, an event handler", and the file has held neither since the search and the page moved into the address

---

## Phase 14a: Design corrections, and a feature built then withdrawn (2026-09-04)

**The two CSS bugs, reported from screenshots.** Neither was reachable by any tier
below acceptance: jsdom resolves no Tailwind, so every unit assertion passed while the
screen was unreadable.

- [X] T188a The podium's gradient ground carried `-z-10`. `position: relative` with
  `z-index: auto` does NOT create a stacking context, so the panel escaped upward and
  painted behind the PAGE background — rendering every time, impossible to see. The `li`
  now isolates and painting order does the layering
- [X] T188b The initials and the competitor's name were `text-white`, copied from a
  dark-only design. Staff surfaces carry a light switch (FR-167), so in light theme both
  were white on white. Every colour is a token now
- [X] T188c Acceptance coverage for both, since only real CSS can see them. Colours are
  normalised through a CANVAS: this project's tokens are oklch and Chromium returns
  `lab(2.75 0 0)`, which a `[\d.]+` regex reads as RGB — that mistake reported a contrast
  of 20 for a screen with as much contrast as a screen can have. Verified by
  reintroducing each bug: white-on-white scores exactly 0

**The visitor-blocking feature: built, then withdrawn the same day.** Recorded rather
than deleted, because the reasoning is what matters if it is ever revisited.

- [X] T188d Migration 000029 (`visitor_point_balances.is_active`), a gate on both write
  paths, `PATCH /admin/leaderboard/visitor-status`, and the leaderboard's Status column,
  filter and Block action — ALL REVERTED. Earning is gated by ticket admission (FR-170)
  alone again
- [X] T188e The request that prompted it asked to drop `visitor_point_balances` as "the
  new table". It is not new — migration 000021 created it — and it is load-bearing on the
  WRITE path: `UpsertVisitorBalance` runs inside every credit transaction and its
  `RETURNING balance` is what produces `balance_after`. Dropping it would make every sale
  aggregate the whole ledger inside the transaction holding the balance row lock, which
  Principle IV exists to prevent. The premise was checked before acting, and the table
  stays
- [X] T188f The leaderboard's read path no longer touches that table: handles come from
  `attendees` again, so the ranking's sources are the LEDGER and the Redis sorted set
- [X] T188g **The withdrawn work cited "FR-179" throughout its code and migrations, and
  no such requirement was ever written into the spec** — the number was invented during
  implementation and never recorded. FR-179 is retired UNUSED and must not be reassigned

---

## Phase 15: The live leaderboard (SSE) — COMPLETE

**FR-176 to FR-178.** The finding that shaped it: **Principle VI puts Redis pub/sub out of
scope by name**, alongside "queue systems". SSE is a transport and needs no amendment; the
usual fan-out does.

**The signal.**

- [X] T189 `LiveHub` — an in-process fan-out, subscribe/publish with a depth-1 buffer. The
  send is non-blocking by `select` + `default`: a publish runs after a sale commits, and a
  blocking send would put a cashier's next transaction behind a browser on a train.
  Dropping is CORRECT because the pending signal produces the same re-read
- [X] T190 Published from all THREE write paths — sale, award, adjustment — each registered
  through `db.AfterCommit` SEPARATELY from the ranking-cache update, so a Redis failure
  cannot stop the stream firing
- [X] T191 `GET /admin/leaderboard/stream`, staff-authenticated and event-scoped from the
  session, with a heartbeat comment frame and `X-Accel-Buffering: no`. Migration 000029
  seeds its permission and grants it to the two roles holding folder 4 — the SELECT in
  000019 ran once and does not grant retroactively
- [X] T192 `app/api/admin/leaderboard/stream/route.ts` proxies it same-origin: the session
  is an HTTP-only cookie and `EventSource` cannot set an Authorization header, so the token
  never leaves the server. It pipes the body rather than using `proxyRead`, which awaits a
  JSON body — for a stream, that means waiting for it to end

**The animation.**

- [X] T193 `useRankTransition` — transport-agnostic (FR-178): two rankings in, a diff out.
  The diff is computed during RENDER, not in an effect; a synchronous setState in an effect
  cascades a second render, and the lint rule that refuses it is right
- [X] T194 Row choreography for ranks 4-N and podium promotion, as `motion-safe:` classes
  keyed off the diff. ONE animation per row rather than a hand-run timeline: the rows
  arrive already re-ordered from the server, so what is left to show is where each CAME
  FROM — a timeline would have to hold the old order on screen, displaying a ranking that
  is no longer true
- [X] T195 The podium streams in every view; the table refreshes only when unfiltered on
  page 1, and raises a cue otherwise. A row promoted to the podium leaves the table one
  short until its next fetch — a replacement the client cannot place is worse than a
  briefly short table

**What the tests found.**

- [X] T196 Acceptance: a real sale from a till reaching a real browser through the real
  chain, the cue on a searched view, and a 401 for a session-less stream
- [X] T197 An acceptance run found that `LiveLeaderboard` sat inside the non-empty branch,
  so a leaderboard that started EMPTY opened no stream — the minutes after an event opens,
  when live updates matter most, were exactly when they did not work. Now always mounted,
  and pinned by a unit test asserting the stream opens over the empty state
- [X] T198 A mutation (removing the sale's announce) killed the push scenario but NOT the
  cue scenario — which exposed a second bug: the server's baseline frame, sent on connect
  so a browser can tell a working stream from a broken one, was being treated as a
  MOVEMENT. Every searched page claimed "the ranking has moved" the instant it opened.
  The first frame is now a baseline
- [X] T199 One guarantee is deliberately NOT tested and says so in `live_test.go`: that
  `announce` runs through `db.AfterCommit` rather than bare. No black-box test here can
  tell them apart — every reachable refusal returns before the announce point, and a
  visibility race was tried and passed under mutation, making it a test that could not fail
  for its stated reason. It was deleted rather than kept. The MECHANISM is proven in
  `pkg/cache/safety_test.go`

---

## Phase 16: Tenant management, with its team inside it

**FR-180 to FR-182.** Two designs asked for things the spec forbids, and the resolution
was neither "follow the design" nor "refuse" — see the clarifications.

**The money that is not there.**

- [X] T197 The design's "Revenue Generated" card, per-visitor "Total Spent" column and
  "View Receipt" action are ABSENT, along with the list's TOTAL VISITOR SCANNED column and
  the tenant list's old points figure. Removing every aggregate is what lets FR-090 ("no
  screen may display the amount") and FR-122 ("points only") stand UNAMENDED — the
  acceptance scenario asserting no amount escapes any response is untouched
- [X] T198 `TenantVisitors` reads the LEDGER, not `tenant_transactions`. The amount lives
  on the transaction table; the ledger is a points record with no amount column, so the
  rule holds by construction rather than by a DTO remembering to omit a field
- [X] T199 Two unit tests and one acceptance scenario assert the absence — on the whole
  response, not field by field, because a future field carrying the amount would slip past
  a named-field check

**The screens.**

- [X] T200 `/admin/tenants` keeps its address; the list is identity and a way in. The name
  appears twice per row on purpose: once in the cell, once as the link's screen-reader
  name, so eight "View" links do not all announce themselves identically
- [X] T201 `/admin/tenants/[id]` with Overview and Team & Access tabs. Both tabs are
  fetched together — a tab is not a page, and switching must not cost a round trip
- [X] T202 `TenantForm` extracted and exported: the list creates from it and the detail
  page edits from it, and a copy per screen is how two forms drift apart on validation
- [X] T203 The Team tab is VIEW ONLY (FR-182) — deliberately NOT `StaffManager`, which
  carries reset-password and deactivate. A roster that also administers accounts is two
  screens sharing one table

**Staff contact details.**

- [X] T204 Migration 000030 adds `users.phone`, optional by force: every account predating
  it has none, so NOT NULL could not be added without inventing a value for a real person.
  Unset renders as an em dash with a readable label, never as a blank cell
- [X] T205 The column labelled "Contact email" is `contact_email`, and the sign-in
  identifier is labelled "Username". Calling the latter an email would tell an admin to
  hand out something that will not work (A-19)

**What the tests found.**

- [X] T206 A mutation neutralising the tenant scope (`OR TRUE`) killed both scoping tests.
  The first attempt removed the parameter instead and only broke the build, which is not a
  signal — a mutation must still compile
- [X] T207 An acceptance run caught the live-cue scenario failing: the stream opens in an
  effect after hydration, so a sale recorded too early announced to nobody. Previously the
  ignored baseline frame masked it. `connected` was already computed and unused, so the
  board now SHOWS whether it is live — real product behaviour, and the one thing the suite
  could not otherwise know
- [X] T209 **`ServerDataTable` is the shape seven admin lists now share (FR-183).** The
  tenant list, the tenant Overview and Team tabs, the leaderboard, the attendee list, the
  order list and the fee list were seven near-identical assemblies of a card, a debounced
  search box and a pager; they are one component taking `page`, `columns` and a search
  label. `LeaderboardSearch` is deleted
- [X] T210 **`data-table-pagination` was rebuilt to the design** — bordered square
  Prev/Next as LINKS rather than buttons (a page is an address, so it must be openable in
  a new tab), numbered pages with ellipsis, "Showing X to Y of Z entries" and a size
  select. It carries the address correction `ListPagination` had: an out-of-range `?page=`
  is clamped by the server, and the effect writes the served page back with `replace`, so
  a reload or a shared link does not re-ask for a page that does not exist
- [X] T211 **Five lists were deliberately NOT converted, and `ListPagination` survives.**
  Booths, the ledger, both staff rosters and the super-admin event list are `<ul>` of
  `<Card>` with no `<table>` in them. Converting a card list to a table is a visual
  redesign with no design to follow, so the shape would have been invented here. FR-183 was
  corrected to say so rather than left promising a deletion that did not happen

- [X] T214 **The documented reseed command could not work, in two places.** `frontend/AGENTS.md`
  and `route-modes.json`'s own comment said to run the script directly (`bun scripts/…` and
  `node scripts/…`). Both fail in this Node-free toolchain: the script spawns `next build`,
  whose shebang is `#!/usr/bin/env node`, so it dies with `env: 'node': No such file or
  directory` and then a bare `next build exited 127` — an error naming neither the script nor
  the cause. Only `bun run` puts the local binaries on PATH. Corrected to
  `bun run build:check -- --write` in both. This is the same class of trap as the Node-on-PATH
  one already documented for the acceptance suite

- [X] T215 **`ServerDataTable` takes its header as a NODE (FR-183).** `searchLabel`,
  `searchPlaceholder`, `searchName`, `searchHint`, `query` and `toolbar` left it, and so did
  the surrounding `Card`. What it still guarantees is the wiring seven call sites were getting
  wrong: `manualPagination`, the row count and the page state. Four headers now exist and no
  two are alike — tenant list and leaderboard have a search box alone, the Overview has a
  title and description beside one, Team & Access has a title and no search at all
- [X] T216 **`bg-card` moved from the table WRAPPER to the header ROW**, body on
  `bg-background`, header cells uppercase and letterspaced. A header painted the same tone as
  its rows does not read as a header
- [X] T217 **`SearchParamInput` gained `labelHidden`.** The designs draw a magnifier and a
  placeholder and no label text. A placeholder is not a label — it vanishes on the first
  keystroke — so the label stays in the accessibility tree and only its pixels go, which also
  keeps `getByLabelText` working
- [X] T218 **The roster lost its `Username` column (FR-182).** Three columns as drawn. The
  test asserting four was REWRITTEN rather than deleted: it guarded a real hazard (a staff
  member signs in with a username, so labelling it "email" would hand out something that does
  not work), and what it pins now is that no column here invites that confusion
- [X] T219 **Migration 000031 + `SCHEMA.md`: `voided_at` / `voided_by` on
  `tenant_transactions`,** both-or-neither by CHECK constraint, plus a partial index on the
  live rows and two permission rows. A void needs a marker because "has an adjustment that
  cancels this sale" is not decidable — an admin may adjust by the same figure for an
  unrelated reason
- [X] T220 **`TenantTransactionsPage` returns the AMOUNT (FR-180).** The query it replaces
  kept FR-090 by CONSTRUCTION, reading a ledger with no amount column; this one reads
  `tenant_transactions` deliberately. Principle XI v8.0.0 admits exactly one reader and this
  is it. What still bounds it is the SHAPE: one row per sale, its own figure, `count(*)` over
  ROWS and nothing summed over money
- [X] T221 **`VoidSale` appends, never deletes (FR-184).** A compensating `ADMIN_ADJUSTMENT`
  for minus the sale's points — already one of Principle XI's four sources, so no fifth is
  introduced — under `SELECT … FOR UPDATE`, with `voided_at IS NULL` in the UPDATE as a second
  guard. Two guards because deducting twice what a sale awarded is a loss a visitor can see
  and an admin cannot undo
- [X] T222 **`no_amount_test.go` was NARROWED, not deleted.** The existing sweep enumerates
  shapes by hand, so a new response carrying the figure would have passed it silently by not
  being listed. The exception is now pinned POSITIVELY: a test asserts the tenant sales list
  DOES carry the amount, so losing the permission fails loudly and narrowing it later is a
  deliberate edit
- [X] T223 **The frontend money assertion was INVERTED and its surviving half kept.** The tabs
  test asserted no money on either tab; the Overview must now show a per-sale figure. Deleting
  it would have dropped the half that still holds — no revenue, no total, no average — so it
  asserts the row's own amount is present AND that nothing aggregates
- [X] T224 **A defect the new action test found: 409013 was not speakable.** `actionFailure`
  passes an API message through only for codes in `SPEAKABLE_CODES`, so an admin voiding twice
  would have read "Something went wrong" instead of "already voided, its points were reversed
  then" — the exact failure the backend comment warns about. Registered in both places
- [X] T256 **The tenant list gained a STATUS filter, filtered in SQL (FR-183).** The predicate
  sits beside the search in `ListTenants`, so `count(*) OVER ()` counts the rows the filter
  admits. Mutation-verified: making the predicate admit everything (`OR TRUE`, so it still
  compiles) failed the acceptance scenario
- [X] T257 **`nil` means ALL, and the type carries that.** `ListQuery.IsActive` is a `*bool`
  rather than a `bool`: "no filter chosen" and "filter set to inactive" are different requests,
  and a plain bool's zero value would silently read as "inactive only" — hiding every active
  tenant on a screen nobody had filtered
- [X] T258 **An unrecognised `?status` is IGNORED, not refused.** A filter is a view, not a
  command: answering `?status=nonsense` with an error turns a stale bookmark into a broken page
  instead of an unfiltered one. Four unit tests cover the three states and the fall-through
- [X] T259 **The page needed no change to forward the filter.** `readListPage` already passes
  every parameter through to the API and `readListParams` does not whitelist — its comment even
  anticipates this exact case ("`?status=` is not a status filter — it is an empty box"). Only
  the control and the value it renders were new
- [X] T260 **Three test-authoring mistakes, each caught and each worth the note.** The `All`
  option was hand-rolled with an empty value before spotting `SearchParamSelect` already owns
  `allLabel`; `""` was passed where the component falls back on NULLISH only, so the trigger
  rendered nothing; and `getByLabelText(/status/i)` matched three elements — the field label,
  the trigger's aria-label, and the new Status COLUMN header. Targeted by role instead
- [X] T261 **The acceptance test used PUT where the route is PATCH.** The permission middleware
  refuses an unknown method as 403, which reads like an authorisation problem and is not one —
  worth knowing before diagnosing a future 403 on a route that exists
- [X] T262 **`SearchParamSelect` now renders the selected item's LABEL on its trigger
  (FR-183).** Base UI renders the raw VALUE unless `Select.Value` is handed a function; its
  documentation says so outright. This was a LIVE defect on two screens this spec never
  touched — the super-admin orders and attendees event filters map `{ value: event.id, label:
  event.name }` and have shown an operator a **UUID** since spec 021. The status filters beside
  them hid it for two specs by having a value and a label that are the same string. Fixing the
  shared component repaired both pages without editing either
- [X] T263 **The acceptance scenario was confirmed RED against the unfixed code first**
  (Principle VIII). `admin-console.spec.ts` now arrives at `/super-admin/orders?event_id=…` by
  ADDRESS — the path with no earlier screen to have named the event — and asserts the filter
  says the event's name. Against the pre-fix rendering it failed at exactly that assertion,
  with the error context recording `combobox "Event": cc39e3d3-4544-4151-b895-a706cd73676a`.
  It passes on the fix, and the component's md5 was checked back to its pre-mutation value
- [X] T264 **`label` became OPTIONAL instead of gaining a `labelHidden` flag (FR-183).** The
  `SearchParamInput` analogy was proposed and then rejected mid-implementation: a text box
  hidden from view shows nothing but a placeholder and must keep its label as a prop, while a
  select always shows its current value and always owns exactly one search parameter — which
  already names the axis. So an unlabelled select derives its accessible name from that
  parameter (`status` → "Status", `event_id` → "Event"): one prop rather than two, and no way
  to leave the control anonymous by forgetting the second
- [X] T265 **A test comment asserting a FALSE explanation was corrected with the code.** When
  the trigger rendered `__all__` in a unit test, that was written up as happy-dom failing to
  resolve the label, with a browser said to render it correctly. Wrong twice: the raw value
  renders everywhere, and the sentinel showing through WAS the defect rather than the
  environment. The test now asserts the words an operator sees — "All statuses"
- [X] T281 **The tenant detail header carries NO status badge (FR-180).** Neither "Active" nor
  "Inactive". FR-183's badge requirement is scoped to the LIST and stays there — a list is
  scanned, and a deactivated merchant is the row an organiser hunts for when something stopped
  working. A detail page is read, with the control in reach: the verb "Reactivate" is what says
  the tenant is off
- [X] T282 **No test broke, and that is the finding.** Nothing had ever asserted the header
  badge, so the change was invisible to the suite. What it DID invalidate was prose — a spec
  sentence and two code comments, all written the same day, two of them an hour earlier,
  arguing the Deactivate button should not be red because a badge "two lines above" already was
- [X] T283 **The withdrawn argument was RECORDED, not deleted.** It had been written and acted
  on, so the spec now says so and the button decision rests on the reason that never depended on
  the badge. Deleting it would have left a decision with a rationale that no longer matched the
  screen, and nothing to say why
- [X] T276 **Reactivating a tenant now CONFIRMS, reversing T2xx's own reasoning (FR-185).**
  The earlier decision — deactivate asks, reactivate does not — was recorded in a code comment
  and in FR-185's closing line, and both are now corrected rather than quietly overwritten. The
  reversal stands on the fact that reactivation is not the safe half of a pair: it grants till
  access to every cashier at that tenant, mid-event
- [X] T277 **One dialog, TWO vocabularies.** Title, description, confirm label and pending label
  all switch with the direction. Reusing the deactivation's copy would have told an admin they
  were about to revoke the access they were restoring — worse than no dialog, because it would
  be read and believed. A mutation that reuses each string fails
- [X] T278 **The tone does NOT switch, and that is a chosen cost.** A `tone` prop, with or
  without renaming `ConfirmDestructiveDialog`, was offered and declined: one call site does not
  justify a second shape. So a constructive action wears a destructive warning triangle, and the
  component names an action it no longer only serves. Written down in the component and the
  spec, with the trigger for revisiting it — a third non-destructive confirmation
- [X] T279 **The Deactivate control drops `destructive` for `default`.** The warning belongs in
  the dialog, beside the tenant's name at the moment of the decision, not in a permanently
  tinted button two lines under a status badge in the same tone — two red things left it
  ambiguous which was describing the tenant's state
- [X] T280 **`components/ui/tabs.tsx` imported a package that had been REMOVED.** `cn` was
  dropped from `package.json` and the lockfile while `tabs.tsx` still did `import { cn } from
  "cn"`. `node_modules/cn` is stale-present, so it builds locally and dies on a fresh install or
  in CI — the failure mode that looks like "works on my machine". Repointed to `@/lib/utils`,
  which is what every other component uses. Four mutations on the reactivate guards, all caught,
  restore md5-verified
- [X] T274 **The ACTIVE tab's label is brand (FR-148, FR-166).** `data-active:text-primary` in
  the vendored `ui/tabs.tsx` rather than at the call site: the request was about tabs, not about
  one screen, and `TabsTrigger` has exactly one consumer today. No new plumbing — `--primary` is
  already the app brand on staff surfaces and the event's own colour where `brandStyleSheet`
  redeclares it on `body`, so one token carries both halves
- [X] T275 **BOTH variant chains were changed, and the test pins both.** `dark:data-active:
  text-foreground` was sitting beside the unprefixed rule, and the staff theme is dark by
  default — leaving it would have made the change invisible on every screen anyone sees, while
  passing a test that only checked the unprefixed class. Mutating each chain separately fails
  the test; restores md5-verified
- [X] T269 **`SearchParamInput`'s `label` is optional too, and `labelHidden` is GONE
  (FR-183).** One shape across both filter controls. The three callers that hid a label — the
  tenant list, the leaderboard and the tenant Overview — now pass none
- [X] T270 **The two controls derive a missing name DIFFERENTLY, and the call sites are why.**
  A select's parameter names the axis it filters, so `status` → "Status". Every search box in
  the console owns `query`, so the same rule would have named three different boxes "Query" —
  one of them beside a select called "Status". A search box uses its PLACEHOLDER, which is
  already a written description of what to type and differs per screen, and reaches
  `accessibleName` only when it has no placeholder either
- [X] T271 **The derivation moved to `lib/parameter-name.ts`, because a unit test said so.**
  Filed first under `components/super-admin/admin/`, where `lib/structure.test.ts` refused it:
  "a module under components/ that renders nothing is a helper — file it in lib/" (FR-028f).
  `contract/test-required` then refused it again without a test beside it, on the grounds that
  coverage cannot see an untested module — it drops out of the report rather than counting as
  zero. Both rules were right; the helper now has five cases of its own
- [X] T272 **A mutation exposed DEAD CODE rather than a missing test.** `nameFor` began as
  `label ?? placeholder ?? accessibleName(name)`, and swapping the first two survived every
  test — because the caller is `label ? undefined : nameFor(…)`, so the `label ??` branch is
  unreachable. The fix was to delete the branch, not to write a test for a state that cannot
  occur; the function now takes no `label` at all. Six mutations, all caught, restores
  md5-verified
- [X] T273 **A leaderboard test named the box it was looking for.** `getByRole("searchbox",
  { name: /search the leaderboard/i })` — a name that no longer exists, since that box now
  answers to its placeholder. The guarantee it pins is that a search matching nothing keeps the
  box on screen, so the name was incidental and the assertion moved to the new one, with a note
  saying which rule produces it
- [X] T267 **The acceptance suite caught a live regression that had nothing to do with this
  change (FR-176, FR-177).** Two leaderboard scenarios failed, reproducibly, waiting on
  `[data-live="connected"]`. Commit `7c66179` had hand-commented out the "Live / Connecting…"
  pill — three lines, bundled into the receipt-dialog commit, and the design draws no such
  badge — and that pill was also the ONLY way a test could tell a SUBSCRIBED browser from a
  painted one. A sale announced before the effect runs is a frame nobody is listening for.
  The chrome stays gone; the signal is back as a trailing `<span hidden data-live=…>`, and the
  two assertions moved from `toBeVisible` to `toBeAttached`. Rendered LAST deliberately: as the
  first child of the view's `space-y-6` it would push the podium down by the gap it inserts.
  The stream itself was never broken — both scenarios pass, podium push and cue included
- [X] T268 **The commented-out code was DELETED rather than left commented.** Fifteen lines of
  disabled JSX describing a badge nobody will restore, with a doc comment arguing for its
  necessity, is a reader's trap: the next person to touch this file has to work out whether it
  is pending work or dead. What was worth keeping — WHY a subscription signal exists at all —
  moved to the comment on the element that carries it

- [X] T266 **A mutation SURVIVED and the test was tightened.** Replacing
  `label ? <Field …> : control` with `<Field label={label ?? ""}>` passed all fifteen tests: an
  empty label draws no text, so an "Event is absent from the page" assertion cannot see it —
  while a blank label span still takes its row and pushes the select ~26px out of line with the
  search box beside it. The no-label test now also asserts no `<label>` element exists, and the
  mutation fails. Four other mutations were caught first time; all five restores were md5-verified

- [X] T252 **Sidebar HOVER now uses the brand (FR-166).** Second defect from the same root as
  T233: the vendored `sidebarMenuButtonVariants` styles `hover:bg-sidebar-accent`, and this
  caller styled only the ACTIVE state — so hover had nothing overriding it. Different mechanism
  though: T233's caller had a rule `tailwind-merge` could not reconcile, this one had no rule
  at all. FR-166 now states the general form: override EVERY state a vendored component styles
- [X] T253 **A first attempt relied on `:not()` specificity and was replaced.**
  `not-data-active:hover:` does not share a variant chain with the vendored `hover:`, so
  `tailwind-merge` kept BOTH and the outcome fell to specificity. It resolves correctly today —
  and that is exactly the "the cascade happens to favour us" shape the original bug had. A
  plain `hover:` is deduped instead, so the grey is GONE rather than outranked, and
  `data-active:hover:` restates the current row's fill so it does not dim under the pointer
- [X] T254 **A test assertion reported a failure that was not one.**
  `not.toContain("hover:bg-sidebar-accent")` matched inside
  `data-open:hover:bg-sidebar-accent` — the submenu-open state, a different variant chain that
  legitimately remains. Tokenised on whitespace instead of substring-matching
- [X] T255 **The T251 lesson repeated within the hour, and was caught by its own symptom.** An
  edit script made one successful replacement, hit a failing assert on a later one, and wrote
  nothing — so a change that appeared to be applied was silently absent. The same script had
  also destroyed a comment earlier by blanket-replacing `data-[active=true]:` inside prose that
  existed to CONTRAST the two syntaxes, leaving "`data-active:` and NOT `data-active:`". Both
  repaired; edits are now written one at a time

- [X] T245 **One shared confirmation for everything destructive (FR-185).**
  `components/shared/confirm-destructive-dialog.tsx` — the placement rule's case for a
  component two workspaces need. NOT `components/ui/`, which earns its lint exemptions by
  holding generated primitives and nothing else
- [X] T246 **Replacing `window.confirm` was a TESTABILITY fix, not a restyle.** Playwright
  dismisses native dialogs by default and this suite registers no `page.on("dialog")` handler
  anywhere, so the guards on deleting an event, a ticket type and a package were never
  exercised by a browser test — and no test could prove they refused either
- [X] T247 **Ten call sites, not six.** The clarification excluded content-block removals as
  "unsaved form edits undone by not saving". That was CHECKED during implementation and is
  wrong: `activities-card`, `guidelines-card`, `guest-stars-card` and `social-links-card` all
  call `deleteContentBlock`, a `"use server"` action that persists and revalidates. The spec's
  exclusion was corrected rather than left standing on a false premise. The one genuine
  exclusion is `icon-field`, which calls `onChange("")` on a form value
- [X] T248 **`confirmLabel` has no default, deliberately.** Several of these do not delete
  anything — the tenant one deactivates — and a shared default of "Delete" is exactly how a
  dialog ends up promising an erasure the system never performs. A test records the reason
- [X] T249 **The tenant deactivate dialog was FOLDED IN rather than left beside it.** It was
  the first implementation of this pattern; keeping it would have meant two definitions of one
  thing, which is what a shared component exists to prevent
- [X] T250 **A JSX insertion point was wrong twice, caught by the typechecker both times.**
  Inserting before the last `);` put the dialog OUTSIDE the component's root element, giving
  two siblings with no parent. Reverted from git and redone against the root element's closing
  tag. Worth recording: `rindex("  );")` is not a safe anchor in a JSX file
- [X] T251 **A python edit script lost a replacement it had already made.** It mutated in
  memory and wrote once at the end, so an assert failing on a LATER replacement discarded an
  earlier successful one — the void test silently stayed unchanged and failed. Write per
  replacement, or assert everything before writing anything

- [X] T239 **A tenant's code is GENERATED, never typed (FR-183).** Name slugged plus four
  random digits, retried on a unique violation — three attempts, then an honest error rather
  than a loop. `UNIQUE (event_id, code)` is what makes the retry safe: a pre-check followed by
  an insert is a read-then-write two admins can both pass. Mutation-verified by making the
  suffix constant, which killed the randomness test
- [X] T240 **The code is IGNORED on create and update, not rejected.** A client still sending
  one is harmless; failing a rename over a field the server discards would break the operation
  for no benefit. `UpdateTenant` passes `nil` so the column is untouched
- [X] T241 **Create and edit are one name-only DIALOG** (nodes 1452-4432, 1197-2897). No code
  field — it is generated. No status toggle — a new tenant is active by default and an existing
  one is changed by the header's control, because two ways to change one thing is how they
  disagree. The form no longer POSTS either
- [X] T242 **Deactivating asks first (node 1197-3095), and the dialog says DEACTIVATE.** The
  design's "Delete Tenant?" / "Yes, Delete" are not shipped: `ON DELETE RESTRICT` means nothing
  is removed, so those words would promise an erasure that never happens and leave the tenant
  visibly still listed. Reactivating does NOT confirm — friction on the harmless direction is
  what teaches people to click through the dangerous one
- [X] T243 **`Badge` gained a `success` variant, and status is badged in BOTH directions.** The
  list showed "(deactivated)" beside the name and NOTHING for an active tenant, so a healthy
  list carried no status at all and "active" was indistinguishable from a column that failed to
  render. The variant uses `--success`, which exists precisely so "done" cannot be confused with
  an event's brand colour
- [X] T244 **A list test asserted the modal was broken.** "The button STAYS" held while the form
  opened inline; a modal makes the page behind INERT, so that button is correctly absent from
  the accessibility tree while the dialog is open. Rewritten to assert the pair that matters —
  the dialog opens with its field, and the button returns when it closes

- [X] T235 **The receipt dialog wears node 2149-2459's shell (FR-180).** Header BAR carrying
  the title and the close control, footer bar with a right-aligned Close, the proof in its own
  bordered frame on a lighter ground, `max-w-md` rather than `max-w-2xl`. `DialogContent` needed
  `p-0 gap-0` so the bars reach the edges, and `bg-background` rather than its default
  `bg-popover` — `--popover` and `--card` share a value in the staff theme, so bars and body
  would otherwise be the same tone and the bars would disappear
- [X] T236 **Design greys mapped to TOKENS, not hex.** The node's `#11141d` / `#0b0d14` /
  `#151822` were taken as relationships — raised bar, darker body, lighter frame — and rendered
  as `bg-card`, `bg-background`, `bg-muted`. Hardcoding them is what broke the podium in the
  light theme earlier in this spec
- [X] T237 **A weak test was caught by its own mutation and rewritten.** "Closes when the footer
  button is pressed" clicked the LAST close button on screen; deleting the footer's button left
  the query finding the header's X, which also closes — so it passed while the thing it named
  was gone. Now scoped to `[data-slot="dialog-footer"]`, and re-mutating fails both footer tests
- [X] T238 **The carousel survives the redesign, which the drawing does not show.** Node
  2149-2459 draws the SINGLE-PROOF state — no arrows, no counter — because both are hidden when
  there is nothing to page. Reading that absence as "no carousel" would have restored the defect
  fixed in T229. Asked rather than assumed, after the `h-0` bar in T234 was the same error in the
  opposite direction

- [X] T234 **The active row's leading-edge bar is REMOVED; the design never drew one.** Node
  1244-4670 carries that element at `h-0` — present in the Figma file, zero height, rendering
  nothing. An earlier implementation read the element's EXISTENCE as intent and gave it
  `inset-y-2`. The spec's own prose description of this shell had repeated the mistake and is
  corrected. The reading error worth keeping: a zero-sized node in a design file is not a
  component awaiting dimensions

- [X] T233 **The sidebar's active row rendered GREY instead of the brand colour (FR-148).**
  Not a missing fallback — `--primary` resolved correctly, which the crimson logo in the same
  screenshot proved. `sidebar-shell.tsx` styled the row with `data-[active=true]:bg-primary/10`
  while the vendored `sidebarMenuButtonVariants` uses `data-active:bg-sidebar-accent`. Those
  compile to DIFFERENT selectors — `[data-active="true"]` against `[data-active]` — so
  `tailwind-merge` could not tell they were the same utility: both survived, specificity was
  equal, and CSS source order handed it to the vendored grey. Matching upstream's syntax lets
  the merge drop the loser. A regression test asserts the merged class list and was proved by
  putting the old syntax back; nothing else caught it, because the row was active, typed,
  linted and tested — just the wrong colour

- [X] T232 **A trap that cost a full acceptance run, now written down.** The Go suite and the
  acceptance suite both use `ticketing_test` on 5433, and every database-backed Go package
  truncates that schema on setup. Running them concurrently deleted the seeded admin mid-run:
  18 failures across unrelated specs, all dying at sign-in with `401 Those sign-in details are
  incorrect`, in ~250ms each — which reads like a broken component, not a missing fixture.
  Recorded in the root `AGENTS.md` beside the stale-port trap, with the tell that identifies it

- [X] T228 **The receipt opens in a DIALOG with a carousel, not a new tab (FR-180).** A receipt
  is checked against the row beside it, and a tab takes the reader away from what they were
  comparing it to, then leaves them to find the right page of a paged list again
- [X] T229 **EVERY proof is shown, which fixes a real defect rather than restyling one.** A
  sale may own several proofs and the API returns them all; the shipped code took `proofs[0]`,
  so a sale with two photos looked identical to one with a single photo and an admin settling
  a dispute could read partial evidence with nothing on screen to say more existed. Three tests
  pin it and a mutation back to `slice(0, 1)` kills all three
- [X] T230 **`shadcn add carousel` needed exactly the care the memory note describes.** `--yes`
  did NOT auto-answer the "overwrite button.tsx?" prompt — it hung there, and answering `n`
  was required to protect this project's customised Button. Worse, the CLI emitted
  `import { cn } from "cn"`, which TYPECHECKS: an unrelated package named `cn` is present in
  `node_modules`, so the wrong module resolved silently. Corrected to `@/lib/utils`
- [X] T231 **The vendored carousel's mount effect is exempted in ONE file, not a directory.**
  Upstream seeds `canScrollPrev`/`canScrollNext` synchronously in an effect. The
  `components/ui/**` block already turns off three rules and pointedly not this one; widening
  it would admit a real cascading-render bug in every primitive to accommodate one vendored
  file. My own dialog needed no exemption — its effect subscribes and never seeds, because a
  freshly mounted carousel is already on slide one

- [X] T226 **The receipt button reads a proof through the EXISTING per-entry path (FR-094).**
  A first cut rendered the button with no handler at all — a dead control the no-receipt case
  was already tested against. The sale carries the id of the ledger entry it wrote, so
  `/admin/ledger/:id/proofs` serves it and no second endpoint exists. Minted when ASKED, for
  one row: a presigned read is time-limited, so a link per row would expire before anyone
  clicked, and a test asserts none is minted by rendering the page
- [X] T227 **A documented flake was given the guard its sibling already had.** `an expired
  order's units are not reported as settled` failed a full run with "resolved to 2 elements",
  the race the next test in the file describes at length and was given `.first()` for. The
  cause is still not established; what is fixed is that both tests now assert what they mean
  rather than also asserting that exactly one element matches

- [X] T225 **The `/visitors` endpoint is now unused by any client** and is left in place. Its
  frontend table and test are deleted; removing the endpoint means dropping a permission row
  by migration and rewriting the tests around it, which is its own change

- [X] T212 **`scripts/route-modes.json` was stale, and not because of this change.**
  Deleting the tenant users page meant removing its pin — but the build check then reported
  SEVEN routes it had never been told about: `/admin/tenants/[id]`, the leaderboard SSE
  handler, and five `[...not-found]` catch-alls, all added by earlier phases of this spec and
  never reseeded. `bun run build:check` had therefore been failing before this change touched
  anything. Reseeded, all dynamic, which is correct for a per-request detail page, an SSE
  handler and a catch-all
- [X] T213 **A test that asserted a link to a deleted route was REPLACED, not repaired.** It
  checked only the `href` attribute, so it would have gone on passing while the link 404ed.
  What is pinned now is the guarantee that survives — the Team & Access roster carries no
  creation, reset or deactivation control, and no link to one (FR-182)

- [X] T208 **An interim is recorded rather than hidden (FR-182)** — *superseded 2026-09-04.*
  The tenant users page no longer survives: it was DELETED, along with the roster's link to
  it, `scripts/route-modes.json`'s pin for it, and the unit test that asserted the link. Until
  `/admin/user-management` exists the console cannot create a staff account at all; the API
  endpoint is untouched and still serves the acceptance suite. The gap is accepted and stated
  in FR-182 rather than bridged by a second screen

---

## Phase 17: Booth management, and the last creation-only staff screen

**FR-123, FR-124, FR-182, FR-186 to FR-188** — the increment planned in
[plan.md](./plan.md#increment--admin-booth-management-2026-09-07), research decisions 6 and 7.
Story: **US4** (an event admin configures tenants, booths, rules and branding). The award reversal
touches US6's ledger, but the surface it ships on is a booth screen.

Two facts shape every task below and are easy to get backwards: **booth CRUD lives in `auth` while
the ledger lives in `points`**, and **nothing here is cacheable** — booths are absent from
Principle VII's closed enumeration, so the correct amount of cache code is none.

**The schema. Nothing else starts until this lands.**

- [X] T284 [US4] Migration `backend/migrations/000032_booth_award_reversal.{up,down}.sql` adds
  `visitor_point_ledger.reverses_ledger_entry_id UUID REFERENCES visitor_point_ledger(id) ON
  DELETE RESTRICT` and `CREATE UNIQUE INDEX visitor_point_ledger_one_reversal_per_entry ON
  visitor_point_ledger (reverses_ledger_entry_id) WHERE reverses_ledger_entry_id IS NOT NULL`.
  **Partial, not a bare `UNIQUE`** — PG16's `NULLS DISTINCT` would already admit the many NULLs,
  and three earlier migrations argue in their own comments that leaning on that "reads as working
  while meaning nothing". No backfill: Principle XI forbids editing history and the append-only
  trigger would refuse it anyway
- [X] T285 [US4] `SCHEMA.md` §27 gains the column and the index **in the same commit** as T284 —
  AGENTS.md and the constitution both make that binding, and `SCHEMA.md` is what `sqlc` is
  generated against
- [X] T286 [US4] The same migration seeds two permissions under folder 6 and grants them to roles
  3 and 5. **Each `VALUES` tuple stays on ONE physical line**, and the reason is not the one
  `000031`'s comment gives: `permissions_test.go`'s regex contains no `.`, so `(?s)` is irrelevant
  — what breaks on a wrapped tuple is the literal `\('` and `, ` separators. Fix that comment
  while you are here. The grant is explicit because 000019's folder-wide `SELECT` ran once and
  does not reach back
- [X] T287 [US4] `cd backend && sqlc generate`. `sqlc.yaml` needs no edit — its `schema` is the
  whole `migrations` directory. `AppendLedgerEntry` in
  `backend/internal/points/queries/points.sql` gains a 14th parameter, `points.Entry`
  (`dto.go`) a field, and `Repository.Credit` (`repository.go`) the mapping; every existing credit
  path — sale, award, adjust, void — passes it as NULL
- [X] T288 [US4] `backend/internal/points/repository.go` gains a local
  `const uniqueViolation = "23505"` and predicate. Principle II bars importing `auth`'s, and
  `event`, `order` and `ticket` each already declare their own — follow the convention rather than
  lifting a shared one into `pkg/db` inside this increment

**The API — `auth` (booth CRUD).**

- [X] T289 [P] [US4] The booth status filter, in **four places or none**:
  `backend/internal/auth/queries/organisation.sql` (`ListBooths` gains `ListTenants`' two
  `is_active` lines, **in the WHERE** so `count(*) OVER ()` counts the filtered set), `sqlc
  generate`, `Service.ListBooths` in `organisation.go`, and `listBooths` in
  `organisation_handler.go` calling the existing `bindStatus`. Wiring only the frontend control
  produces a filter that changes the address and returns identical rows — the API ignores
  parameters it does not read, so it fails silently
- [X] T290 [P] [US4] The booth code becomes generated.
  `backend/internal/auth/tenant_code.go`'s `generateTenantCode`/`slugify` take a fallback prefix
  (`"booth"`, not the literal `"tenant"` a booth would otherwise inherit for a name that slugs to
  nothing), and `CreateBooth` in `organisation.go` drops `requireNameAndCode` for `requireName`
  plus `CreateTenant`'s retry-on-`23505` loop against `booths_event_id_code_key`. A caller-sent
  code is **ignored, not refused** — the same contract tenants already have, which is what keeps
  the twelve-plus `createBooth()` call sites in the acceptance suite working unchanged
- [X] T291 [US4] The booth LIST projection drops `Points`, and `Service.ListBooths` drops the
  `OrgPoints.TotalsByBooth` call that computed it (FR-124). The DETAIL keeps the award fields —
  the header's override flag is exactly `award_override !== null` and Edit needs the rest.
  `validateAward` needs **no change**: it already refuses `0` under `FIXED`, already refuses a
  limit under `INHERIT`/`UNLIMITED`, and already restricts the period to the four stored values

**The API — `points` (the ledger read and the reversal).**

- [X] T292 [US4] `GET /api/v1/admin/booths/:id/awards` in
  `backend/internal/points/{queries/points.sql,repository.go,handler.go}` — mounted in
  `RegisterLeaderboardRoutes` beside the tenant Overview reads, for the reason its comment already
  gives: *routes describe surfaces, not package boundaries*. The query is
  `TenantTransactionsPage`'s shape with `l.source = 'BOOTH_AWARD' AND l.booth_id = @booth_id` and
  `NOT EXISTS (SELECT 1 FROM visitor_point_ledger r WHERE r.reverses_ledger_entry_id = l.id)`,
  keeping the `LEFT JOIN LATERAL` that resolves the visitor's handle — the handle is not a column,
  and this lateral picks the same winner `HandlesForEmails` does (FR-169)
- [X] T293 [US4] `POST /api/v1/admin/booths/:id/awards/:entry_id/reverse` in
  `backend/internal/points/{ledger.go,handler.go}`. **POST, not DELETE** — nothing is deleted.
  One `repo.Credit` inside `db.InTx` with `Source: ADMIN_ADJUSTMENT`, the negated delta, the ticket
  carried, the acting admin as author and `Reverses` set. `ranking.Apply` and `announce` are
  **two separate** `db.AfterCommit` hooks, so a Redis failure in the first cannot suppress the
  second
- [X] T294 [US4] The double-removal refusal comes from the **unique index**, not a lock-then-check:
  no `SELECT … FOR UPDATE`, no "has this been reversed?" read. The insert is allowed to hit
  `23505` and that is translated to a `409`. This is deliberately not `VoidSale`'s shape — a booth
  award owns no row to lock — and it is Principle XI's own rule that concurrency is the database's
  problem
- [X] T295 [US4] The refusal's sentence needs **four** edits or the admin reads "Something went
  wrong. Please try again.": the string constant and its numeric code in
  `backend/pkg/apperr/apperr.go`, the mirror in `frontend/lib/server/api.ts`, and admission to
  `SPEAKABLE_CODES` in `frontend/lib/server/action-result.ts`. `CodeSaleAlreadyVoided` is the
  worked example to follow end to end
- [X] T296 [US4] **No cache layer and no invalidation hook** for either new endpoint, and a comment
  saying so where one would otherwise be added. Booths, the ledger and this Activity list are all
  absent from Principle VII's closed enumeration; caching them needs an amendment, not a review.
  The only cached thing the reversal moves is the per-email total, already handled by
  `ranking.Apply` after commit

**The screens.**

- [X] T297 [US4] `cd frontend && bunx --bun shadcn@latest add switch` — there is no `switch.tsx`
  in `components/ui/`. Through the CLI, never by hand: it emits dependency files a copy misses.
  Answer `n` to overwrite prompts and diff whatever it reports as *updated*
- [X] T298 [US4] `frontend/app/(admin)/admin/(workspace)/booths/page.tsx` rewritten to
  `tenants/page.tsx`'s shape — reads `status` separately for the control (as `undefined`, never
  `""`, or the Select trigger renders blank) and passes the whole `Page<BoothRow>` rather than
  unwrapping to `.items`
- [X] T299 [US4] `frontend/components/admin/organisation/booth-list.tsx` replaces
  `booth-manager.tsx`: `ServerDataTable`, four columns with sorting off — booth with its icon
  chip, a `Badge` status (`success`/`destructive`), booth number in `font-mono`, and a View link
  carrying an sr-only booth name. The header is an unlabelled `SearchParamInput` beside a
  `SearchParamSelect` defaulting to **All statuses**. **No award, no limit, no points total** — the
  three `<dl>` cells the old list drew are what FR-124 removes
- [X] T300 [US4] `frontend/components/admin/organisation/booth-form.tsx` — one dialog for create
  and edit, on `tenant-form.tsx`'s shell. A name field, then the **Use Special Points** switch over
  `Point` and `Limit` (a number input and a period dropdown read as one phrase, "5 / Daily").
  Switch OFF sends all three keys explicitly null with mode `INHERIT`; switch ON with an empty
  Limit sends `UNLIMITED` and `award_limit: null`, **never `0`**. The controls stay visibly inert
  rather than hidden when inheriting — an admin has to see what they would be setting (FR-187)
- [X] T301 [US4] The booth dialog gets its **own** period label map — "Unlimited (no reset) /
  Daily / Weekly / Monthly", from the clarification of 2026-09-07. `PERIOD_LABELS` in
  `frontend/schema/points/settings.ts` reads differently and is shared with
  `components/admin/settings/point-settings-form.tsx`; editing it in place silently restyles a
  screen this increment never touched
- [X] T302 [US4] `frontend/services/admin/organisation.ts`: `BoothInput.code` becomes optional and
  `saveBooth` stops sending it. The `saveBooth` fixtures in `organisation.test.ts` move with it
- [X] T303 [US4] `frontend/app/(admin)/admin/(workspace)/booths/[id]/page.tsx` — a server
  component on `tenants/[id]/page.tsx`'s shape: fetch the booth, **`notFound()`** on failure (not
  the `redirect` the deleted users page used), then `Promise.all` both tabs so switching costs no
  round trip. Team & Access reads `/admin/users?…&booth_id=…`, which already exists
- [X] T304 [P] [US4] `frontend/components/admin/booth/booth-detail-header.tsx` — back link, icon,
  name, booth number, Edit, and Deactivate/Reactivate through `ConfirmDestructiveDialog` in **both**
  directions. Plus the FR-124 **override flag**: the fact of an override, never its value. **No
  status badge** — the button's verb is the status signal, as decided for tenants on 2026-09-04
- [X] T305 [P] [US4] `frontend/components/admin/booth/booth-detail-tabs.tsx` — Activity and
  Team & Access, on `tenant-detail-tabs.tsx`'s shape. It inherits two accepted limitations: the
  tabs share one `query`/`page`/`limit` namespace, so an Activity search re-pages the roster, and
  the open tab is `defaultValue` state rather than the URL, so it is neither shareable nor
  reload-stable
- [X] T306 [US4] `frontend/components/admin/booth/booth-activity-table.tsx` — one row per award:
  visitor handle, email, points, newest first, with an explicit empty state. Columns are built by
  a **function** rather than at module scope, because the remove action needs callbacks — the
  `tenant-sales-table.tsx` pattern. The remove control is an icon button with a real
  `aria-label` naming the visitor, and it only sets the pending row; `ConfirmDestructiveDialog`
  does the asking, naming the points and the visitor
- [X] T307 [P] [US4] `frontend/components/admin/booth/booth-staff-table.tsx` — read-only, three
  columns (staff member, email, phone), each falling back to an em dash labelled for assistive
  technology. Deliberately **not** `StaffManager`, and no link to a creation route (FR-182)
- [X] T308 [US4] `frontend/services/points/reverse-booth-award.ts` on `void-sale.ts`'s shape —
  the one action family that calls `revalidatePath`, because a reversal moves a balance and a
  ranking, not just a row
- [X] T309 [P] [US4] `frontend/types/points/admin.ts` gains a `BoothAward` row type beside
  `BoothRow`. `LedgerEntry` is the closest existing shape and carries no handle, so it is not
  reusable. `BoothRow.points` stays on the wire and simply stops rendering — mirror
  `tenant-list.test.tsx`'s test that pins that absence
- [X] T310 [US4] The three pieces of tenant copy the design carries onto booth screens are **not
  built**: a title reading "Tenant Management", a description ending "interacting with this
  tenant", and a name field labelled "Tenant Booth". The "Super Admin view" framing goes with them
  — this is the event Admin's workspace

**The deletion (FR-182).**

- [X] T311 [US4] Delete `frontend/app/(admin)/admin/(workspace)/booths/[id]/users/page.tsx`,
  `components/admin/staff/booth-staff.tsx`, the already-orphaned
  `components/admin/staff/tenant-staff.tsx`, and `components/admin/staff/staff-manager.tsx` —
  which is the component carrying the create, reset-password and deactivate controls FR-182 bans
  from any roster — with their tests, and `createTenantUser`/`createBoothUser` from
  `services/admin/staff.ts`. **The API endpoints stay**: they are how the acceptance suite arranges
  staff, and removing them would take the arrangement with them
- [X] T312 [US4] `frontend/scripts/route-modes.json` loses the `/admin/booths/[id]/users` pin and
  gains `/admin/booths/[id]` as `dynamic`. Reseed through `bun run build:check -- --write`, never
  by invoking the script directly — there is no Node in this toolchain and the failure names
  neither the script nor the cause
- [X] T313 [US4] `frontend/AGENTS.md`'s client-component census loses the three deleted entries.
  `frontend/scripts/check-census.mjs` explains its callback-prop rule using `booth-staff.tsx` as
  the worked example and needs a different one — the rule still holds, the example stops existing
- [X] T314 [P] [US4] `describeAward`, `describeLimit` and `PERIOD_SUFFIX` in
  `frontend/schema/points/settings.ts` lose their only production consumer when the list stops
  showing award and limit, as does the already-unreferenced `LIMIT_MODES`. They and their tests in
  `settings.test.ts` go. They do not fail — they simply stop describing anything that ships

**The tests, all three tiers.**

- [X] T315 [US4] `frontend/components/admin/organisation/booth-manager.test.tsx` is rewritten for
  the new components; all seven of its tests assert against the shape FR-124 and FR-187 remove.
  Its `next/navigation` mock must gain `useSearchParams` — Bun's `mock.module` replaces the module
  for the whole test process, so a missing export surfaces as an unhandled error in a
  **neighbouring** file rather than a failure in this one
- [X] T316 [P] [US4] Go tests: `backend/internal/auth` for the booth status filter (mirroring
  `status_filter_test.go`) and the generated booth code including the blank-slug fallback;
  `backend/internal/points` for the reversal, on `void_test.go`'s shape — balance read as the sum
  of ledger deltas, **one** `booth_ticket_awards` row unchanged, two ledger entries, the second
  naming the first
- [X] T317 [US4] `frontend/__test__/support/staff.ts` gains `boothAwards()` and
  `reverseBoothAward()` beside `createBooth`/`deactivateOrganisation`. `createBooth` keeps sending
  a code — the endpoint now ignores it, exactly as the tenant one does
- [X] T318 [US4] `frontend/__test__/specs/booth-management.spec.ts`, with its own
  `CLIENT_SUBNETS` entry **25** in `support/env.ts` (24, `operator-scan`, is the highest in use;
  `clientIdentity` is typed on that map, so a missing entry is a compile error rather than silent
  pooling). A new file rather than an extension of `event-admin.spec.ts`, which is already 43 KB
  and holds one browser scenario
- [X] T319 [US4] Three of that file's assertions are the ones that catch this increment's specific
  mistakes: `total === items.length` in **every** filter mode, because filtering after paging
  leaves the pager promising a count it never delivers; awarding the same ticket at the same booth
  **after** a removal and expecting the same `409`, which is what proves `booth_ticket_awards` was
  not touched; and the booth wording from T310, asserted on exact labels because a loose regex
  once produced a false green here
- [X] T320 [US4] The suite's first browser-driven admin **detail** page. There is no existing
  scenario to copy — the tenant detail page, its tabs and its header controls have never been
  driven in a browser. The nearest patterns are `admin-console.spec.ts` for a `SearchParamSelect`
  (`getByLabel("Status")` then `getByRole("option")`, because the control draws no visible label
  and Base UI renders the raw value on the trigger) and `event-admin.spec.ts` for `signInAs`,
  which must wait for `/admin/tenants` since `/admin` is a prefix that redirects
- [X] T321 [US4] `GET /admin/ledger` still returns the reversed award **and** its correction.
  Principle XII requires both to stay visible while FR-186 hides the award from Activity; the two
  coexist only while the exclusion lives in the Activity query. Nothing tests this today, which is
  why it gets a scenario — a shared repository filter would break it silently
- [X] T322 [US4] Run the gates in the right order and never together: `cd backend &&
  ./scripts/test.sh ./...`, then `cd frontend && bun run test:unit`, then `bun run test:e2e` with
  the four e2e ports clear. The Go tier truncates `ticketing_test` on 5433 mid-run, and the
  symptom is ~18 unrelated specs failing at sign-in in ~250 ms — which reads as a code regression
  and is not one

---

## Phase 18: Admin user management — the one place an account is made

**FR-189 to FR-197**, revised FR-191 and FR-192, reconciled FR-048 and FR-125 — the increment
planned in [plan.md](./plan.md#increment--admin-user-management-2026-09-08), research decisions 8
and 9. Story: **US5** (creating and retiring staff and organisations), whose acceptance scenarios
**15–22** were written for exactly these tasks.

**This phase closes the gap Phase 16 opened and Phase 17 widened.** Since T317 deleted
`/admin/booths/[id]/users`, the console can create no staff account at all. That was accepted on
the record; this is the screen it was accepted in favour of.

**READ THIS PHASE TOP TO BOTTOM, NOT BY ASCENDING ID.** Its task ids are NOT monotonic:
T351/T353/T352 open it, T350 sits between T331 and T332, and T354 to T357 were added where
they belong rather than where the next number fell. That is deliberate — these tasks cite each
other by id ("T351 runs first", "T323's `deleted_at` filters"), and renumbering to restore
order would break every one of those references across 380-odd tasks. **The order on the page
is the execution order.** Starting at the lowest id runs the soft-delete migration before the
identity one and fails on the first statement.

Three facts shape every task below and each is easy to get backwards:

1. **The delete is SOFT, and not by preference.** `tenant_transactions.recorded_by`,
   `visitor_point_ledger.created_by`, `uploads.created_by` and `user_roles.user_id` are all
   `NOT NULL … ON DELETE RESTRICT`. PostgreSQL refuses to remove a cashier who recorded one sale.
2. **The identifier is a USERNAME, for every role** *(corrected 2026-09-08 — this said "the
   identifier is CONDITIONAL" and stated the model FR-007 withdrew)*. T351 drops
   `users_exactly_one_identifier` and there is no email sign-in left, so the edit dialog's
   identifier field is always Username with no branch. Research decision 8 is SUPERSEDED and MUST
   NOT be built.
3. **Nothing here is cacheable and there is no session cache.** `users` is absent from Principle
   VII's closed enumeration, and `session.go:30` records that a session cache was deliberately not
   built. So: no cache layer, no invalidation hook, and session revocation is a plain `DELETE`
   inside the transaction.

**The schema. Nothing else starts until this lands, and T351 lands before T323.**

- [X] T351 [US5] Migration `backend/migrations/000033_username_only_signin.{up,down}.sql` — the
  identity change of 2026-09-08 (FR-007, FR-010, FR-012, FR-016 to FR-018, A-19).

  **The statement order is load-bearing and an earlier draft of this task had it fatally wrong.**
  Both constraints must go BEFORE any data moves:

  1. `ALTER TABLE users DROP CONSTRAINT users_exactly_one_identifier` — **first, or nothing else
     runs.** The constraint is live (`000019_rbac_auth.up.sql:138`) and reads
     `CHECK ((username IS NULL) <> (email IS NULL))`. Writing a username onto a Super Admin row
     that already has an email makes both non-NULL and violates it, so a backfill ordered before
     this aborts on its first row.
  2. `DROP INDEX users_email_key` — **before the merge, not after.** `email` is `VARCHAR(255)
     UNIQUE` today; merging two staff who legitimately share a contact address collides, which is
     the exact case FR-010 gives as the reason for dropping uniqueness in the first place.
  3. Backfill `users.username` from the **email local part** for every row that has none,
     uniquified on collision. Deterministic and re-runnable: a second run must not mint a second
     username for the same person.
  4. `ALTER users ALTER username SET NOT NULL`.
  5. `UPDATE users SET email = contact_email WHERE email IS NULL AND contact_email IS NOT NULL`.
  6. `ALTER TABLE users DROP COLUMN contact_email`.
  7. `ALTER TABLE users ADD COLUMN last_login_at TIMESTAMPTZ` (FR-191). Nullable with no backfill:
     nobody's past sign-ins were recorded, and inventing a value would be worse than an absent one.

  **One accepted loss, recorded rather than discovered:** a Super Admin who carries BOTH a sign-in
  `email` and a `contact_email` keeps the former and loses the latter at step 5, because the merge
  only fills where `email IS NULL`. That is the right trade — their sign-in address was always a
  reachable one — but it is a data loss and the migration comment must say so.

  `SCHEMA.md` §19 moves in the SAME commit. **This takes the 000033 slot and the soft-delete
  migration is 000034** (T323) — nothing is being renumbered on disk, since the repo tops out at
  `000032` and both files are new. This one runs FIRST, because T323's `deleted_at` filters join
  the user queries this migration rewrites.

  **This is the one BREAKING change in the increment and the `down` matters.** Existing Super
  Admins sign in by email today; after this they sign in by the derived username with the same
  password. A rollback that does not restore the old shape leaves a database no released build can
  authenticate against.

  **"Restore `contact_email`, the UNIQUE and the CHECK" is not a specification — done naively it
  cannot execute.** After the up, every account has an `email` and the addresses are no longer
  distinct, so re-adding a bare `UNIQUE` fails and re-adding the CHECK fails for every row with
  both columns populated. The `down` therefore has to UNDO the merge before restoring anything, and
  it can, because role tells the two populations apart:

  1. `ADD COLUMN contact_email VARCHAR(255)`.
  2. For every row whose role is **not** `SUPER_ADMIN`: `contact_email = email`, then `email = NULL`.
     Their address arrived from `contact_email` at step 5 of the up, so this returns it.
  3. For every `SUPER_ADMIN` row: `username = NULL`. Their username was minted by the up and has no
     pre-migration meaning.
  4. `ALTER username DROP NOT NULL`, then restore `users_email_key` and
     `users_exactly_one_identifier` — both now hold, because only Super Admins carry an `email` and
     only they lack a `username`.

  Verify it by running `up → down → up` against a seeded database; a rollback nobody executed is
  not a rollback.
- [X] T353 [US5] `backend/cmd/seedadmin/main.go` and `frontend/__test__/support/db.ts` — **the two
  paths that CREATE a Super Admin both break on `username NOT NULL`, and neither is a sign-in path,
  so T352 does not reach them.** Both insert `(email, display_name, password_hash)` with no
  username:

  - `backend/cmd/seedadmin/main.go:124` — the **only** way a fresh database gets its first account
    (there is no sign-up flow of any kind). After T351 a clean install cannot bootstrap at all.
  - `frontend/__test__/support/db.ts:119` (`seedAdmin`) — runs AFTER the migration, so T351's
    backfill cannot reach it. Every acceptance run seeds through this.

  Both must supply a username. **The e2e failure mode is the one AGENTS.md documents by name:** a
  broken admin fixture surfaces as ~18 failures across specs sharing nothing but a sign-in, each
  `401 Those sign-in details are incorrect` in ~250 ms, reading like a component regression rather
  than a missing account. Land this with T351 or the suite is unrunnable
- [X] T352 [US5] Every sign-in path drops the email branch: `backend/internal/auth/queries/auth.sql`
  (the by-email lookup goes), `service.go`'s login, and the Super Admin sign-in screen at
  `frontend/app/(super-admin)/super-admin/login/page.tsx`, which now takes a username like the
  other four. FR-018 keeps ONE refusal direction — an address presented anywhere is refused,
  disclosing nothing. `frontend/__test__/support/staff.ts` and any e2e fixture signing in a Super
  Admin by email move with it. **The same sign-in path stamps `users.last_login_at`** (FR-191) —
  one `UPDATE` where the session is created, inside the same transaction, since it is a write on a
  path that already writes.

  **`DROP COLUMN contact_email` (T351) breaks every reader of it, and this is the whole set** — an
  earlier draft named only the two spec files and was short by six: the `CreateStaffUser` and
  `ListStaff` queries in `backend/internal/auth/queries/lifecycle.sql`, the generated
  `authsql/lifecycle.sql.go`, `ContactEmail` on the DTO and handler in
  `backend/internal/auth/{lifecycle.go,lifecycle_handler.go}`, the four frontend consumers
  `frontend/components/admin/{tenant/tenant-staff-table.tsx,booth/booth-staff-table.tsx}` with
  their tests, plus `frontend/__test__/support/staff.ts`, `event-admin.spec.ts` and
  `staff-rbac.spec.ts`. The JSON wire field renames with the column
- [X] T323 [US5] Migration `backend/migrations/000034_staff_soft_delete.{up,down}.sql` adds
  `users.deleted_at TIMESTAMPTZ` — nullable, no default, no index. **Do NOT make the `username`
  unique index partial.** *(This said "the `username` or `email` unique indexes" until 2026-09-08;
  T351 runs first and drops `users_email_key`, so by the time this runs there is only one unique
  index left to get wrong.)* The house style since 000032 is partial-where-nullable, and it is
  wrong here: `WHERE deleted_at IS NULL` would free a deleted account's username for reuse, which
  FR-192 forbids because the ledger still names the original holder. The column comment must
  carry that reason or the next reader will "fix" it
- [X] T324 [US5] `SCHEMA.md` §19 gains `deleted_at` **in the same commit** as T323 — AGENTS.md and
  the constitution both make that binding, and `sqlc` is generated against `SCHEMA.md`'s tree.
  While there: `data-model.md`'s `users` table was missing `phone` from migration 000030 entirely,
  which is fixed in the same pass
- [X] T325 [US5] The same migration seeds permissions for `POST /admin/users`,
  `PATCH /admin/users/:id`, `DELETE /admin/users/:id`, `GET /super-admin/users`,
  `POST /super-admin/users`, `PATCH /super-admin/users/:id` and `DELETE /super-admin/users/:id`,
  and grants them explicitly to roles 3 and 5. **Each `VALUES` tuple on ONE physical line** —
  `permissions_test.go`'s regex breaks on the literal `\('` and `, ` separators across a wrap.
  FR-015 makes this a build gate: a route with no permission row is UNREACHABLE for everyone
  including a Super Admin, and the test fails before you can debug it at runtime
- [X] T326 [US5] `cd backend && sqlc generate` after adding the queries to
  `backend/internal/auth/queries/lifecycle.sql`

**The API — `internal/auth`. One domain; `points` is not touched at all in this phase.**

- [X] T327 [US5] **`deleted_at IS NULL` joins EVERY user read, and this is the task most likely to
  be done incompletely.** Sign-in (`auth.sql`), actor resolution in `middleware.go`, `listStaff`,
  the tenant Team & Access roster, the booth staff roster, and the per-role count cards (T350).
  Missing
  the sign-in one leaves a deleted account able to log in — the exact failure the column exists to
  prevent, and one no screen would reveal
- [X] T328 [US5] `POST /api/v1/admin/users` in `lifecycle_handler.go` — ONE create taking
  `{role, tenant_id | booth_id | none, username, display_name, email, phone}`, replacing
  the browser's need to choose between three URLs. `CreateUserRequest` **already carries a typed
  `Username`** (`lifecycle_handler.go:52`), so FR-194 costs nothing here; the role and scope are
  what is new. Role `ADMIN` is refused on this route and `SUPER_ADMIN` on every route (FR-190)
- [X] T329 [US5] `PATCH /api/v1/admin/users/:id` (FR-193, FR-195) — username, phone, and the
  role-and-scope move. The identifier is simply the **username**, for every role including Super
  Admin; research decision 8's role-conditional field is superseded and MUST NOT be built. The move
  stamps `revoked_at` on the live `user_roles` row, inserts the new one, and calls
  `DeleteUserSessions` — all in one `db.InTx`. The partial unique index on
  `user_id WHERE revoked_at IS NULL` is what makes a concurrent double-move safe; do not add a
  read-then-write check in front of it
- [X] T330 [US5] `DELETE /api/v1/admin/users/:id` — sets `deleted_at` and deletes the account's
  sessions in the same transaction. **Not** a call to `SetUserActive`: that is deactivation, it is
  reversible, and its comment explains why it deliberately does *not* end sessions (the middleware
  re-resolves `UserIsActive` each request). Delete is the opposite case on both counts
- [X] T331 [US5] `listStaff` gains `role` and `status` filters beside the existing
  `tenant_id`/`booth_id`, returns assignment **names** rather than ids, and returns `last_active`
  from **`users.last_login_at`** — *not* from `sessions` (FR-191, corrected 2026-09-08: the sweeper
  deletes sessions past expiry and every reset, move and delete clears them, so a session-derived
  column is blank in normal use). Null renders as absent. The status filter follows the tenant and booth precedent **exactly**:
  absent means all, an unrecognised value is ignored rather than refused, and the predicate runs
  in SQL beside the search so `count(*) OVER ()` counts the filtered set. **`query` matches the
  full name and the contact email ONLY — not the username**, which FR-191 declares as a product
  decision rather than an oversight; the placeholder must keep reading "Search Users By Name Or
  Email" so the box never silently declines what an admin typed
- [X] T350 [US5] The per-role **active-account count cards** (FR-191), in
  `backend/internal/auth/queries/lifecycle.sql` and `frontend/components/admin/users/` — a
  `GROUP BY role_id` count over active, non-deleted accounts, returned with the list rather than
  as a second round trip. The **Admin** workspace renders three (Admin, Tenant, **Game Master** —
  the canonical name; the design's "Booth Op." denotes the same role and MUST NOT be rendered,
  FR-191) scoped
  to their own event; the **Super Admin** workspace renders those plus a **Super Admin** card,
  counted across every event. `is_active = true AND deleted_at IS NULL` — a deactivated account is
  excluded and a deleted one is counted nowhere, which is the assertion worth writing because the
  two states are easy to conflate. **No Gate Keeper card**, per the direction of 2026-09-08;
  FR-191 records that asymmetry as flagged rather than settled, so do not add one on your own
  judgement
- [X] T332 [P] [US5] The Super Admin twins under `/super-admin/users`, taking an explicit
  `event_id` where the Admin's version reads it from the credential. `GET` additionally returns
  the **event per row** and accepts an `event_id` filter — an Admin row names the event its role
  is held on, a Super Admin row names none (FR-005). `actingEvent` (`organisation_handler.go:43`)
  refuses a caller with no event, so the super-admin handlers cannot reuse it
- [X] T333 [US5] In `backend/internal/auth/lifecycle_handler.go`, the two refusals that **cannot**
  be expressed as permissions, because a permission
  is a route (FR-014) and these depend on the subject: an Admin may edit their own account but
  neither edit, deactivate nor delete any other Admin (FR-189), and a Super Admin may do both to
  Admins and to other Super Admins but may not delete **themselves** (FR-197). Handler-level, and
  enforced regardless of what the screen drew
- [X] T334 [US5] Go tests in `backend/internal/auth/lifecycle_test.go` for: the soft delete leaving
  `tenant_transactions.recorded_by` resolvable, the move preserving the username while ending
  sessions, a deleted account's username still refused to a new create, and each refusal in T333

**The frontend. One shared surface under two permission sets — never two implementations (FR-191).**

- [X] T335 [US5] `frontend/components/admin/users/` — the shared tree: list, 4-step create wizard,
  edit dialog, delete confirmation. Rendered by both pages with a permission prop. FR-036's five
  sign-in screens are the precedent for why this is one component and not two
- [X] T336 [P] [US5] `frontend/app/(admin)/admin/(workspace)/user-management/page.tsx` — server
  component, no event column, role picker without Admin
- [X] T337 [P] [US5] `frontend/app/(super-admin)/super-admin/(workspace)/user-management/page.tsx`
  — the same tree with the **Event** column and filter, and Admin in the role picker.
  **It needs `await connection()`.** `admins/page.tsx` carries a long comment explaining why: the
  Super Admin console has no `BrandedWorkspace` wrapper to opt the subtree out of prerendering, so
  without it Next prerenders the route, the API answers 401, and the **build** dies — not the page
- [X] T338 [US5] `frontend/components/admin/users/create-user-wizard.tsx` — Basic Info → Role &
  Access → Account Settings → Confirm.
  Basic Info gains a **username** field the design does not draw (FR-194). Role & Access reveals a
  second select naming the Tenant or Booth **only** for Tenant and Game Master; Gate Keeper and
  Admin bind to the event and reveal none (FR-195). The generated password is shown once on
  Confirm — 12 alphanumeric characters per FR-036a, **not** the 20-character symbol string the
  design mock draws
- [X] T339 [US5] `frontend/components/admin/users/edit-user-dialog.tsx` — identifier, phone, role,
  password control, and nothing else.
  Full name and email are not editable, per the direction and both edit frames. The identifier
  field is the **username**, on every row including a Super Admin's — *research decision 8's
  role-conditional field is SUPERSEDED and MUST NOT be built (FR-007, T329)*. "Generate New
  Password" only proposes: the value renders with copy and regenerate controls and is not applied
  until Save Changes; Cancel discards it and ends no session (FR-196)
- [X] T340 [US5] The delete confirmation reuses
  `frontend/components/shared/confirm-destructive-dialog.tsx` — FR-185's ONE shared dialog, with
  delete wording. No second component. It names the account by **username**, and its confirm button reads
  **"Delete"**. The design (node 1610-5384) draws **"Block"** under a title saying "Delete User
  Account?"; that is the drawing being inconsistent with itself, and shipping it would put two
  names for one action inside one dialog
- [X] T341 [P] [US5] `frontend/services/admin/staff.ts` gains the create, edit and delete server
  actions. Each authorises itself — hiding a control is not enforcement (Principle X), and FR-189
  says so in its own text
- [X] T342 [US5] **Delete `/super-admin/admins`** and `components/admin/staff/admin-creator.tsx`
  with its test, and drop `createAdmin` from `services/admin/staff.ts`. It is the last
  creation-only staff screen — the same argument that removed the tenant page on 2026-09-04 and
  the booth page in T317. Remove its nav entry from `components/super-admin/admin/console-shell.tsx`
  in the same change: a nav link to a deleted route is a 404 an admin finds by clicking
- [X] T343 [US5] Add **User Management** to the sidebar in `frontend/components/admin/admin-shell.tsx`
  and to `components/super-admin/admin/console-shell.tsx`. The spec's 2026-09-04 clarification
  records that the hand-made menu is authoritative over the design where they differ, and that
  "User Management" was the one design entry deliberately deferred until FR-182 landed
- [X] T344 [US5] Every new `"use client"` file goes in the census in `frontend/AGENTS.md`.
  `frontend/scripts/check-census.mjs` compares it against the tree and exits non-zero on any
  disagreement, so a missed entry fails the gate rather than drifting
- [X] T345 [P] [US5] Frontend unit tests beside the client components in
  `frontend/components/admin/users/*.test.tsx` — the wizard's
  role-to-scope branching, the edit dialog rendering a **Username** field for every role including
  Super Admin (the assertion that catches decision 8 being built by mistake), and the
  generate-then-cancel path. Server components carry no unit tests (Principle VIII, the 2026-09-01 bullet)

**The acceptance suite (Principle VIII). Read T347 before touching `staff.ts`.**

- [X] T355 [US5] The Super Admin's event-first flow (FR-199), which closes the limitation the
  2026-09-08 implementation recorded rather than solved. Backend: `GET /super-admin/tenants`
  and `GET /super-admin/booths` in `backend/internal/auth/organisation_handler.go`, each
  taking an explicit `event_id` — the first two routes to make true the sentence the contract
  has always carried about this prefix — with their permission rows under folder 10 granted to
  role 5, in a migration (FR-015 fails the build otherwise). Frontend: an event select above
  the organisation pickers on the Super Admin's surface ONLY, fed by the existing
  `GET /super-admin/events/options`, whose choice parameterises the tenant and booth queries.
  **The Admin's surface gains no event picker** — its role names one event, so the question
  has a single possible answer
- [X] T354 [US5] Lazy, server-searched organisation pickers (FR-198), replacing the
  `?limit=100` prefetch the first implementation used:
  `frontend/app/api/admin/tenants/route.ts` and `.../booths/route.ts` — GET only, forwarding
  `query` and `limit`, which is the ONLY caller shape a client read may take (Principle X);
  `frontend/hooks/admin/useAdminTenantOptions.ts` and `useAdminBoothOptions.ts`, keyed on the
  query STRING like `useAdminEvents`, so the key carries everything that changes the answer;
  and ONE reusable `frontend/components/ui/async-combobox.tsx` owning the debounce, the
  loading state and the empty state. `create-user-wizard.tsx` and `edit-user-dialog.tsx` then
  drop their `tenants`/`booths` props, and both pages stop prefetching. Each new file needs
  its own test (the `test-required` rule) and the combobox needs a census entry
- [X] T356 [US5] `frontend/components/admin/users/create-user-wizard.tsx` becomes FIVE steps on
  the Super Admin's surface and FOUR on the Admin's (FR-200): information, *(Super Admin only)*
  event, role, password, confirmation. The event step sits SECOND because the role step's
  organisation lists belong to the chosen event. **The step counter is derived, not literal** —
  it currently reads "step N of 4" unconditionally, which a five-step flow makes a broken
  promise. Its test asserts both counts and that changing the event clears an
  already-chosen tenant or booth, which would otherwise submit a pairing from the wrong event
- [X] T357 [US5] `frontend/components/admin/users/edit-user-dialog.tsx` gains the SAME event
  picker on the Super Admin's surface only (FR-201), scoping its organisation pickers and
  permitting a cross-event move. The Admin's surface gains none — every subject they can act on
  is already on their event (FR-044). The handler already accepts `event_id` on the super-admin
  PATCH, so this is the screen catching up with the API. **Changing the event clears an
  already-chosen tenant or booth** in both this and the wizard, or the form submits a pairing
  from the previous event that the database refuses after it looked complete
- [X] T346 [US5] `frontend/__test__/specs/user-management.spec.ts` with its own `CLIENT_SUBNETS`
  entry **26** in `support/env.ts` (25, `booth-management`, is the highest in use; `clientIdentity`
  is typed on that map, so a missing entry is a compile error rather than silent pooling). It
  covers spec scenarios **15–22** and quickstart scenario 10 — **including the count cards and the
  search restriction (T350)**, which are user-visible flows and therefore arrive with coverage or
  not at all (Principle VIII). Three assertions specifically: a card falling by one when an account
  is deactivated and again when one is deleted; a username search returning no match while the same
  user's full name and contact email both match; and the Super Admin card holding steady while the
  event filter moves the other three
- [X] T347 [US5] Move `__test__/support/staff.ts` onto `POST /admin/users` — **and leave
  `POST /admin/tenants/:id/users`, `POST /admin/booths/:id/users` and `POST /admin/gate-keepers`
  live.** They are retired in a **separate** change, once the suite is green on the new endpoint
  (research decision 9). The helper arranges every operator in `booth-awards`, `tenant-pos`,
  `staff-rbac`, `event-admin` and `operator-scan`; AGENTS.md records what a broken staff fixture
  looks like from outside — ~18 failures across specs sharing nothing but a sign-in, presenting as
  `401 Those sign-in details are incorrect` in ~250 ms, reading like a component regression. With
  the old routes still answering you can bisect; without them you cannot
- [X] T348 [US5] Three assertions in `frontend/__test__/specs/user-management.spec.ts` that catch
  this increment's specific mistakes: **delete a cashier
  who has recorded a sale, then read the tenant Overview** — the sale must still be there and still
  name them, which is what proves the delete is soft (a hard delete fails at the FK instead, a
  completely different and much louder failure); **move a Game Master to a tenant, then replay
  their pre-move session** — refused, because the session-ending half of the move is the only write
  here that can be dropped with the screen still looking right; and **sign in as an event Admin and
  `PATCH` another Admin directly** — refused, because a UI-only test passes against an API that
  permits it
- [X] T358 [US5] Match the roster to design node 2210-4079 and the filter set settled with it
  (FR-202), in `frontend/components/admin/users/user-management.tsx`:
  cards on `bg-card` in **Super Admin, Admin, Tenant, Game Master** order with the design's
  icons (shield, two-person, storefront, game controller); the status control becomes **tabs**
  (All Users / Active / Inactive) rather than a `SearchParamSelect` *(REVERSED by T360 later the
  same day — it is a select, and the card set grew to five in T361)*; the **role** filter is
  removed; and **tenant** and **booth** filters are added — plus **event** on the Super Admin's
  surface. The three organisation filters MUST use the lazy `AsyncCombobox` and
  `useAdminOrganisationOptions` the assignment pickers use (FR-198), not a prefetched list, and
  each writes its own search parameter so a filtered view stays shareable (FR-174).

  **The row order differs by surface** (FR-202): an Admin's is `search | booth | tenant |
  status`; a Super Admin's is `search | event | booth | tenant | status`. `event` leads because
  the row reads narrow-then-refine — a presentation choice, NOT a constraint: FR-203 makes booth
  and tenant searchable across every event, so **none of the three is ever disabled**.

  The unit test asserts the card ORDER, the row order on BOTH surfaces, that no role filter is
  rendered, that the Admin's carries no event filter, and that a Super Admin's booth and tenant
  filters are usable with NO event chosen
- [X] T359 [US5] `event_id` becomes OPTIONAL on `GET /super-admin/tenants` and
  `GET /super-admin/booths` (FR-203), in `backend/internal/auth/organisation_handler.go`:
  `namedEvent` currently REFUSES without one, which FR-199 asked for when these routes existed
  only to scope a placement picker. They now also back a cross-event FILTER, and a filter writes
  nothing — the guard belongs to placement, where `POST /super-admin/users` already enforces it.
  The service takes `eventID uuid.UUID`, so an optional one means threading a pointer through
  `ListTenants`/`ListBooths` and their queries, exactly as `ListStaff` already does.

  **An unscoped row MUST carry its event name** beside the organisation (FR-203): two events may
  each have a booth called "Ring Toss", and a picker showing that name twice cannot be used to
  choose between them. `TenantResponse`/`BoothResponse` gain the event name, and the combobox
  shows it only while no event is chosen
- [X] T360 [US5] The status filter becomes a **select** again (FR-202, reversed 2026-09-08), in
  `frontend/components/admin/users/user-management.tsx`: `SearchParamTabs` is replaced by
  `SearchParamSelect` and the tabs component is DELETED — it had exactly one caller, and an
  unused control is how a reverted decision comes back. Design node 2210-4079 draws tabs and no
  longer governs this control; the unit test asserts a combobox AND the absence of tabs, so a
  later "match the Figma" pass fails rather than silently reinstating them

- [X] T361 [US5] The summary cards match design node 2215-8224 and the card rules settled with it
  (FR-202), in `frontend/components/admin/users/user-management.tsx`:

  - each glyph moves into a **rounded tile tinted with its role's colour at 10%** — Admin
    `#10B981`, Tenant `#0EA5E9`, Game Master `#F59E0B` sampled from the render; Super Admin
    `destructive` and Gate Keeper violet-500 chosen, the drawing showing neither. Whole class
    strings only: an interpolated Tailwind colour compiles to nothing, and only in a production
    build;
  - **Gate Keeper joins as the fifth card** with a `ShieldUser` guard glyph;
  - **every card renders, always** — a role the `GROUP BY` returned no row for reads 0, and its
    name comes from `ROLE_LABELS` because there may be no row to carry one;
  - **the grid takes as many columns as the surface has cards**, five or four, never a fixed
    four.

  The unit test asserts the order including Gate Keeper, the synthesised 0 for a role absent from
  the fixture, both column counts, and each tile's colour class

- [X] T362 [US5] Stop every staff workspace scrolling the page sideways (FR-202), in
  `frontend/components/layout/sidebar-shell.tsx`: the content column beside the sidebar is a flex
  ITEM and carried the flex default `min-width: auto`, so it could not shrink below its content
  and pushed the document out by exactly the sidebar's width. It gains `min-w-0`.

  **Measured before fixing, in a real browser at 1039px**: as shipped `documentScrollWidth` 1295;
  with `min-width: 0` → 1039; with `width: auto` (dropping `w-full`) → 1424, i.e. WORSE. `w-full`
  looks like the redundant property and is the one holding the upper bound — record that, because
  it is the fix a reader reaches for first.

  `data-table.tsx`'s header slot and the roster's search box get the same treatment so the filter
  row WRAPS instead of crushing the search to nothing. The acceptance suite gains a scenario
  asserting `documentElement.scrollWidth <= clientWidth` at 1039px and 820px — asserted on the
  DOCUMENT, never on the table, which is supposed to scroll. No unit test can see this: happy-dom
  does no layout and reports every width as zero

- [X] T363 [US5] Match the create wizard to the Figma (nodes 1439-3304, 1432-12785, 1432-14465,
  1439-1987, 1439-3886, 1439-818), in `frontend/components/admin/users/`:

  - a NAMED step bar (`wizard-step-bar.tsx`) — `Basic Info | Role & Access | Account Settings |
    Confirm`, plus `Event` second for a Super Admin (FR-200). Header reads "Add New User" over
    "Step N of M — <name>". The rule sits ABOVE its label (node 1432-8572): drawn the other way
    each bar reads as an underline for the text above it, so the last reached segment looks
    active;
  - the role becomes CHIPS carrying each role's icon and FR-202 colour, and the organisation
    becomes an inline SEARCH BOX over rows of name-over-code — the code obliges `code` on the
    options payload, which `ListTenantOptions`/`ListBoothOptions` did not carry;
  - Confirm becomes an ACCESS SUMMARY card with the role in its own colour;
  - `role-visuals.tsx` holds the icon and colour ONCE, because the roster's cards and these chips
    must agree — a reader who learns "amber means Game Master" from one must find it in the other;
  - `wizard-field.tsx` holds the uppercase label ONCE. The wizard and the role step each grew
    their own and were already drifting on the required marker

- [X] T364 [US5] Step 3 GENERATES the password and the console SENDS it (FR-045 revised
  2026-09-08). `NewStaffUser`/`CreateUserRequest` gain an optional `Password`; empty still means
  "issue one", which every non-wizard caller does. The service refuses a supplied password
  shorter than `initialPasswordLength`, so this endpoint cannot become the way around that rule.

  **The acceptance assertion is a SIGN-IN, not the response.** `initial_password` is echoed back
  whatever happened, so a server that ignored the supplied value and issued its own would return
  a credential that looks right and does not work — and the console, having shown the admin the
  one it generated, would have handed over a password nobody can use.

  The creator still never TYPES it: the field is readonly with only reroll and copy. What is
  given up is that the password now exists before the account does; the post-creation screen
  therefore confirms the USERNAME only, since showing the same secret twice implies the second
  one differs

- [X] T365 [US5] The staff phone field reuses the guest buyer form's control (FR-181):
  `PhoneInput` moves to `frontend/components/shared/` and changes SHAPE in the move — it took a
  react-hook-form `Control` and now takes `value`/`onChange`, because the guest journey is RHF
  and the admin console is plain state. The visitor's field becomes a `Controller` around it, and
  a duplicate `phoneDigits` living in `holder-fields.tsx` alongside the exported one in
  `lib/order/phone.ts` goes with it.

  Digits only, capped at 15, both audiences. Existing staff rows keep their punctuation until
  edited — a backfill was offered and declined, so the field must SHOW a punctuated stored value
  rather than blanking it

- [X] T366 [US5] Copying the generated password is what unlocks the step (FR-045), in
  `frontend/components/admin/users/generated-password-field.tsx` and
  `frontend/hooks/useCopyToClipboard.ts`. Rerolling RE-LOCKS it: copying one password and then
  generating another hands over a credential the account does not have.

  **A refused clipboard unlocks anyway and says so.** It is absent in an insecure context and
  refusable by permission, and this is the only step of the only screen that creates a staff
  account. The hook resolves to a BOOLEAN and never rejects, because
  `navigator.clipboard?.writeText(v).then(…)` throws a TypeError on an absent clipboard — in
  exactly the contexts the optional chain was meant to protect

- [X] T367 [US5] The username rejects whitespace as typed and checks availability on blur
  (FR-204): `frontend/components/admin/users/username-field.tsx`,
  `GET /admin/users/username-available` and its super-admin twin, permissioned by migration
  000036 (no SCHEMA.md change — it adds no column and no table).

  The check GATES NOTHING. The 409 and the full unique index remain the enforcement, and a check
  one round trip old can be wrong by the time the account is written. A check that could not
  answer SAYS so rather than reporting the name free.

  **The acceptance assertion is the DELETED one**: a soft-deleted account keeps its username
  (FR-192), so a check written against live rows would report the name free and the create would
  then be refused by the full index — the exact contradiction this endpoint exists to avoid

- [X] T368 [US5] Every console sign-in in `frontend/__test__/` passes the USERNAME. All 37 call
  sites passed `config.admin.email`, which types `uat@example.com` into a field that wants `uat`,
  so sign-in was refused and the test sat on the login screen until `waitForURL` gave up 30
  seconds later — a failure that reads as a broken page rather than as wrong credentials. A
  leftover from migration 000033: `config.admin.username` was ADDED with a docblock explaining
  exactly this, and no call site was switched. `AdminConsole.signIn`'s parameter is renamed too

- [X] T369 [US5] The roster's ROLE and ASSIGNMENT wear the summary card's colour and icon
  (FR-205, design node 2210-4643): `role-badge.tsx` renders the role as a pill in its own colour,
  and the assignment cell carries the same role's glyph beside the organisation name.

  **It obliges `role_id` on the row**, which did not exist. Colouring by `role_name` was the
  obvious shortcut and is the wrong one — migration 000019 makes the seeded ids the contract so
  that renaming a role stays a display change. `ListStaff` selects `r.id`, and it travels through
  `StaffMember` and `StaffResponse`; the acceptance suite asserts every row carries it, because a
  missing id leaves the pill uncoloured and no assertion about the NAME would notice.

  **The assignment glyph needs its colour applied EXPLICITLY**, and the first implementation
  shipped without it: `RoleIcon` carries no colour of its own so it can inherit the pill's, which
  is right inside the pill and wrong in a table cell, where it took the row's grey. Caught by
  eye, not by the tests — every assertion checked only that an icon existed. The unit test now
  asserts the colour class.

  A value nobody recorded renders as a plain hyphen `-` rather than an em dash, on the roster and
  in the wizard's summary alike

- [X] T370 [US5] The create wizard fits a phone (FR-206), in
  `frontend/components/admin/users/wizard-step-bar.tsx`: below `sm` the step labels are hidden and
  the progress rules stay.

  **Measured at 336px before the fix**: the four labels held the dialog's grid track open at 314px
  inside a 269px content box — 45px of content outside the rounded box — and what rendered read
  "Role & A…" and "Account …". `truncate` did not save it; a label clipped to nonsense is worse
  than none, because it still looks like information. The header line names the step on every
  viewport, so nothing is lost.

  The acceptance assertion is written against the VIEWPORT, not the dialog's `scrollWidth`: the
  footer bleeds 1rem past the content box by design (`-mx-4`) so its background reaches the
  rounded corners, and a scrollWidth assertion would fail on that forever

- [X] T371 [US5] The Super Admin's EVENT step merges into Role & Access (FR-207): a dropdown above
  the role chips, the chips DISABLED until it is answered, and both surfaces now four steps.
  SUPERSEDES FR-200's five-step flow.

  The EDIT dialog drew its own event picker and no longer does — one question, one control. Two
  is how they end up clearing different things when the event changes

- [X] T372 [US5] The edit form opens FILLED (FR-195). The dialog is mounted permanently — `user
  === null` is what closes it — so every `useState` initialiser ran once against `null` and
  ignored the row handed over later. Fixed with a `key` on the caller, React's own answer to
  "reset state when a prop changes"; the cost is the exit animation.

  The ROLE is seeded too, which FR-205 made possible by putting `role_id` on the row — so a MOVE
  is now sent only when the placement actually changed, or every save would revoke and re-grant
  an identical assignment.

  **The regression test lives at the ROSTER level, not in the dialog's own file.** That file
  mounts the dialog WITH a user, so its tests passed throughout the period the form opened blank
  in the browser. Confirmed red against the unfixed code

- [X] T373 [US5] All three pickers lazy-load and PAGE (FR-208).

  **Backend**: `ListEventOptions` gains optional `query`/`row_offset`/`row_limit` — a NIL limit
  still returns every event, which is what the admin order and attendee filters need and what
  their test now asserts through the request they actually make. `ListTenantOptions` and
  `ListBoothOptions` gain `row_offset`; both already ordered totally, so a row cannot straddle
  pages.

  **Frontend**: both hooks become `useInfiniteQuery` and FLATTEN in the hook rather than at each
  call site; `AsyncCombobox` and the wizard's inline organisation list fetch the next page within
  32px of the bottom — a threshold, because a fractional scrollTop never lands on the exact
  bottom and the list would simply stop loading. Page size 10.

  **`EventCombobox` is now the ONE event picker**, shared by the roster filter and the wizard's
  placement picker. They were an `AsyncCombobox` filtering in the browser and a `Select` fetching
  everything eagerly — one question, two answers, drifting on when they fetch

- [X] T374 [US5] The role chips lay out as a GRID (2026-09-08): two columns on a Super Admin's
  surface so their four make a clean 2 x 2, three on an Admin's so their three make one row, and
  one column on a phone. A `flex-wrap` row packed four as 3 + 1, stranding Admin on a line of its
  own

- [X] T375 [US5] The combobox popup matches its trigger's width (FR-209), in
  `frontend/components/ui/async-combobox.tsx`: `w-72` becomes `w-(--anchor-width) min-w-56`, the
  variable Base UI's positioner publishes.

  **Measured in a real browser** — a 420px trigger gives a 420px popup, a 114px one gives the
  224px floor. The floor is load-bearing: the roster's organisation filters are ~115px and a list
  that narrow cannot show a name over its code.

  `PopoverContent` itself is unchanged — the date-time and icon pickers have natural widths a
  narrow trigger would squash. The unit test asserts the RULE, because happy-dom does no layout
  and reports every width as zero

- [X] T349 [US5] Run the gates in the right order and never together: `cd backend &&
  ./scripts/test.sh ./...`, then `cd frontend && bun run test:unit`, then this feature's
  acceptance specs — `bun run test:e2e -- user-management` — with all four e2e ports (3100,
  8100, 8101, **8102**) clear.

  **The FULL suite and the `E2E_CACHE_ENABLED=false` re-run are the MAINTAINER'S**
  (constitution v8.1.0, Principle VIII "Who runs what", 2026-09-08). A scoped pass is evidence
  about this feature and nothing else, and the cache-off run is a whole-suite property — so
  nothing recorded here verifies Principle VII's kill switch, and this task must not be read
  as claiming it does

---

## Implementation Strategy

**MVP is Phase 1 + Phase 2 + Phase 3 (US1).** That delivers staff who can sign in and reach only
their own workspace — demonstrable, and the thing every other story is gated on. It is a large
foundation because the feature replaces an identity system rather than extending one.

**First useful increment is + Phase 4 (US2).** Sign-in plus a working tenant sale is the flow with
money attached and the one the contract describes.

**Then Phase 5 (US3)** for a second operator surface at low marginal cost — it reuses US2's scanner
and ledger path.

**Phases 6–9 are admin surfaces** and can be sequenced by whichever the organiser needs first;
seeded defaults keep US2 and US3 working without them.

Three things worth holding onto while implementing, because each is easy to get backwards:

- **Auth fails closed; the cache fails open.** Opposite defaults in one codebase (research.md decision 4).
- **Caching the actor resolution is forbidden twice over** — it is the FR-031 bug and an unlisted cacheable surface.
- **The transaction amount is never persisted**, logs and traces included. Its absence is the feature.
