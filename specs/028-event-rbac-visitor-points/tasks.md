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

**Goal**: Every point movement is visible and attributable, and every mistake is correctable — *from 2026-09-10, correction is done on the tenant and booth screens rather than here (FR-221).*

**Independent Test**: Run several sales and awards, open the history, confirm every movement is listed and attributed and that filtering by visitor sums to their balance.

- [X] T097 [US6] Implement `GET /api/v1/admin/ledger` with filters by visitor email, tenant, booth and source, scoped to the caller's event, returning **no transaction amount** — none is stored (FR-108)
- [X] T098 [US6] Implement `POST /api/v1/admin/points/adjust` — any amount, either direction, no cap, optional reason, refused for an email holding no ticket on the event (FR-110 to FR-114). *(Two of those are now false: the REASON became required on 2026-09-10 (Phase 29) and the deduction gained a FLOOR on 2026-09-11 (Phase 31) — a debit may not take a balance below zero. Positive magnitude is still uncapped.)*
- [X] T099 [US6] Implement staff read-back of a proof in `backend/internal/points/handler.go` via a short-lived presigned GET from `pkg/objectstore`, restricted to staff of the owning event resolved by T076j — never by reading a column that no longer exists, and never by parsing the object key (FR-094)
- [X] T100 [P] [US6] Write `backend/internal/points/ledger_test.go` asserting entries are never updated or deleted, a correction is a new compensating entry, and the balance always equals the ledger sum
- [X] T101 [P] [US6] Build the ledger view at `frontend/app/(admin)/admin/(workspace)/ledger/page.tsx` with the filters, the applied rule shown per movement, and the proof retrievable — **superseded by T451/T452**, which rebuild it as a read-only `ServerDataTable` and remove the proof action (FR-221). *(Path corrected 2026-09-10: this cited `admin/ledger/page.tsx`, which has not existed since the `(workspace)` route group arrived.)*
- [X] T102 [US6] Build the adjustment control in `frontend/components/admin/ledger/adjust-dialog.tsx` with its optional reason, showing the reason on the movement when supplied (FR-111) — **superseded by T450**, which DELETES the dialog and `adjustBalance` with it (FR-221). The reason is still shown, now as the muted second line of the `ACTIVITY` cell. *(Corrected 2026-09-10: this said the adjustment is "API-only". It is not — **FR-223** gives it a screen on the LEADERBOARD, and makes the reason REQUIRED. Visitor History stays read-only; the control moved to a third place rather than back to this one.)*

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

**Checkpoint**: Disputes can be settled and mistakes corrected, with history intact. *(Revised 2026-09-10: settled and corrected on the tenant Overview and booth Activity lists — Visitor History became read-only, FR-221.)*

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
  which must wait for `/admin/leaderboard` since `/admin` is a prefix that redirects
  (FR-222). *Corrected 2026-09-10: this said `/admin/tenants`, which is where the root used to
  land. The sentence is guidance to copy, so a stale destination here propagates into the next
  browser scenario somebody writes.*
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

## Phase 19: The create wizard ends at Confirm (2026-09-09)

**FR-210**, annotating FR-045 — the increment planned in
[plan.md](./plan.md#increment--the-create-wizard-ends-at-confirm-2026-09-09), research decision 10.
Story: **US5**, the same story Phase 18 built. Task ids resume at T376 and ARE monotonic here; the
warning at the top of Phase 18 applies to that phase, not this one.

**Frontend only.** No migration, no endpoint, no DTO, no dependency, and nothing for `SCHEMA.md`
or [contracts/http-api.md](./contracts/http-api.md). Every phase before this one moved the
database; a reader looking for the schema change will not find one.

**What is being deleted and what it costs.** The wizard's fifth screen — "The account is created
and can sign in now", a readonly Username, a destructive password warning, a **Done** button — goes
away, and the dialog closes on a successful create with a toast instead. Two of its three
contributions are already held elsewhere: the username was typed by the admin (FR-194) and the
password was shown, copied and gated on Account Settings. The third, the warning that the password
is unrecoverable, is **not** held elsewhere, which is why T378 exists and why it is not optional
cleanup.

**The trap, stated before the tasks because it is invisible on screen.** `finish()` is the only
caller of `reset()`, and the **Done** button is its only invoker — both disappear. A success path
that calls `onCreated()` without `reset()` looks entirely correct: dialog closes, toast fires, row
appears. It surfaces on the NEXT **Add user**, which opens on Confirm holding the previous person's
name, role and a password belonging to an account that already exists.

**The scenario is written first and confirmed RED.** This is a deliberate behaviour change rather
than a bugfix, so the fails-first rule does not strictly bind — but a scenario authored after the
screen is gone can pass without ever having observed the change, and this one is cheap to get
wrong: "no dialog" is also true of a wizard the reader escaped out of.

- [X] T376 [US5] Write the acceptance scenario FIRST, in
  `frontend/__test__/specs/user-management.spec.ts`, and confirm it **RED** against the current
  code (it fails with the dialog still open on the retired screen).

  It signs in through the existing `signInAs`/`anEventWithACashier` helpers, opens **Add user**,
  and walks Basic Info → Role & Access → Account Settings → Confirm, copying the password on the
  third step because the gate refuses **Next** until it does. Then **Create User**, and three
  assertions:

  1. The dialog is **gone** — `[data-slot="dialog-content"]` has count 0, not merely "not visible".
  2. The **toast text** names the account. This is the one that distinguishes a create that
     happened from a wizard the reader escaped: the dialog closes either way.
  3. The roster carries the new row.

  Then a fourth, which nothing else observes — press **Add user** again and assert the wizard opens
  on **Basic Info** with empty fields. That is the `reset()` assertion, and it is the only thing
  standing between the trap above and production.

  **No new `CLIENT_SUBNETS` entry.** The scenario joins the existing spec file, which already holds
  entry **26** (`frontend/__test__/support/env.ts:389`). Putting it in a new file would have cost
  an entry for nothing.

  **Confirmed RED on 2026-09-09** against the unmodified code: all four steps walked and the
  create returned 201, then `toHaveCount(0)` resolved to 1 for fifteen seconds — the retired screen
  still holding the dialog open. That is the failure this scenario exists to prevent regressing.

  **One selector needed tightening after the change landed**, and the reason is worth keeping: the
  row's action cell is labelled "Edit `<username>` Delete", so `getByRole("cell", { name })`
  matched two cells and failed strict mode. `exact: true` picks the username cell, which is the
  one that proves the account was written

- [X] T377 [US5] Retire the post-creation screen in
  `frontend/components/admin/users/create-user-wizard.tsx` (FR-210).

  Delete the `createdUsername` state and its line in `reset()`, the header's conditional step
  counter, the `space-y-3` success block, and the footer's `createdUsername ? … : …` split — the
  footer collapses to the Back / Next-or-Create row it already contains. `finish()` goes with the
  **Done** button that called it; `dismiss()` stays.

  **`submit()`'s success path calls `reset()` AND `onCreated()`, then raises the toast** — a
  `toast.success` titled "User created" whose description reads "`<username>` can sign in now",
  taking the username from `outcome.credential.username` rather than the `username` state (research decision
  10: the API's copy is what was written, and normalisation can make them differ precisely when it
  matters).

  Rewrite the file's doc comment rather than leaving it: it currently explains a five-screen shape
  that no longer exists. `Input` and `WizardField` both stay — Basic Info still uses them

- [X] T378 [P] [US5] Move the unrecoverability warning onto Account Settings in
  `frontend/components/admin/users/generated-password-field.tsx` (FR-210, design node 1439-3886).

  The muted caption `<p>` becomes the drawing's warning in `text-destructive`: "Warning: Ensure you
  copy this password. It will not be shown again."

  **That same `<p>` carries the gate's " Copy it to continue." hint today.** Replacing it wholesale
  without thought deletes the only explanation for why **Next** is disabled, leaving a dead button
  with no stated reason. The hint FOLDS IN — the warning already instructs the reader to copy, and
  two sentences saying so is what the design replaced.

  **The prop `taken` goes with the caption.** It fed nothing else, and the warning is
  unconditional — the password is unrecoverable whether or not it has been copied. An unused
  destructured prop is a lint failure, so this is not optional tidying; the caller and the field's
  test drop it too. The gate itself never lived here: the wizard's `answered.password` reads its
  own state.

  Parallel with T377: different file, and neither reads the other

- [X] T379 [US5] Unit-cover the new wizard behaviour in
  `frontend/components/admin/users/create-user-wizard.test.tsx`.

  Three additions: a successful create closes the dialog and calls `toast.success` with the
  username; the next open starts clean on Basic Info; a FAILED create leaves the dialog open
  carrying its reason. The file already mocks `sonner` and `createUser`, so both halves are
  observable.

  **Plus two adaptations this task originally denied were needed.** It claimed "the existing suite
  never asserted on the retired screen"; it did. `confirms the username without repeating the
  password` drove the wizard to that screen and asserted its readonly username field — deleted,
  with its surviving half (no secret on screen once the account exists) folded into the
  empty-Basic-Info test. `generates the password on the Account Settings step` asserted the neutral
  caption by text — moved to the warning.

  **And the shared `createUser` mock needed annotating** `Promise<NewUserResult>`: Bun pins a
  mock's type to its initial implementation, which refuses a `mockImplementationOnce` returning a
  failure outcome.

  **`toast.success` is asserted with "budi", while the form types "budi_01".** The stub echoes a
  different username on purpose — that is what proves the toast names the SERVER's copy rather
  than the form's (research decision 10)

- [X] T380 [P] [US5] Unit-cover the warning in
  `frontend/components/admin/users/generated-password-field.test.tsx`: its wording is present, it
  carries the destructive treatment, and the copy-gate still refuses **Next** before a copy.

  The third assertion is not redundant with the existing gate tests — it is what catches T378
  taking the hint out along with the caption. Parallel with T379: different file

- [X] T381 [US5] Update `specs/027-event-rbac-visitor-points/quickstart.md` scenario 10 — the
  "Finish the wizard" row described the password appearing at the END of the wizard, which was
  already stale against the 2026-09-08 reversal and is now wrong twice over. It becomes three rows:
  what Account Settings shows, what finishing does, and what the next **Add user** must look like.

  *Landed with the plan on 2026-09-09 rather than during implementation, because the row was
  describing a flow two increments out of date and leaving it would have made the quickstart
  disagree with both FR-045 and FR-210*

- [X] T382 [US5] Run the gates, in order and never together: `cd frontend && bun run test:unit`,
  then this feature's acceptance spec — `cd frontend && bun run test:e2e -- specs/user-management.spec.ts`
  — with all four e2e ports (3100, 8100, 8101, **8102**) clear first.

  **No Go run is needed and that is not an oversight**: this increment changes no backend file.
  It is still worth knowing that `backend/scripts/test.sh` and the acceptance suite share
  `ticketing_test` and MUST NOT run at the same time.

  **The FULL suite, and the `E2E_CACHE_ENABLED=false` and `E2E_RATE_LIMIT_ENABLED=false` re-runs,
  are the MAINTAINER'S** (constitution v8.1.0, Principle VIII "Who runs what"). A scoped pass is
  evidence about this feature and nothing else. Nothing recorded here verifies Principle VII's or
  Principle IX's kill switches, and this task must not be read as claiming it does.

  **Ran 2026-09-09.** `bun run test:unit` — 1688 pass, 0 fail, coverage 94.73% lines / 89.42%
  functions, both above their floors. `bun run lint` clean, `bun run census` clean (170 client
  components, all listed). `bun run test:e2e -- specs/user-management.spec.ts` — **14 passed**,
  the new scenario among them.

  **A prerequisite worth recording because it is not in any runbook:** `ticketing_test` was at
  migration 37 while the tree carried 38, because `docker compose run --rm migrate up` does not
  touch that database. `backend/scripts/setup-test-db.sh` is what migrates it, and it drops and
  recreates — safe only when neither test tier is running

---

## Phase 20: Point Management (2026-09-09)

**FR-211 to FR-219**, withdrawing FR-068 and FR-079 and revising FR-066, FR-073, FR-074, FR-080,
FR-085, FR-087, FR-103 and FR-119 — the increment planned in
[plan.md](./plan.md#increment--point-management-2026-09-09), research decisions 11 to 14 (12
superseded the day it was written). Stories: **US4** throughout, with **US2** carrying the pricing
and minimum changes. Task ids resume at **T383**.

**This is the widest phase since the feature's first, and unlike the four before it, it MOVES THE
DATABASE.** Migration `000039`, a `SCHEMA.md` companion commit, `sqlc` regeneration in **two**
domains, a changed wire payload, two rewritten screens and a re-parented route. Phase 19 was
frontend-only; nothing about that carries over.

**Read these three before starting, because each leaves the visible behaviour looking correct:**

1. **The migration must COPY before it DROPS.** Two `UPDATE`s carry `step_amount`/`points_per_step`
   into `tenant_rule` and `username_prefix` onto `events`, and both read columns a later statement
   drops. Get the order wrong and every existing event silently reverts to the seeded default —
   a data loss that presents as a migration that ran cleanly. **T392 is the only task that catches
   it**, and it cannot run against a freshly seeded database, because the seeded value is exactly
   what the bug produces.
2. **`PointsFor` must not sort.** FR-213 is `max` over the matching rules — a loop with no early
   exit. A sort plus "take the first" gives the same answer today, reads like precedence, and
   invites the next reader to "correct" the sort direction.
3. **Operators are ASCII, `≥`/`≤` are pixels.** The select renders the Unicode glyph; the stored and
   transmitted value is always `>=` / `<=`. A glyph reaching the column is invisible in a diff and
   breaks comparison silently.

**What is NOT here, so nobody goes looking.** No new route, no new permission row, no new
`CLIENT_SUBNETS` entry, no new dependency, and **no `tenant_point_rules` table** — that child table
was planned and withdrawn the same day (research decision 12, superseded). The table is **not**
renamed either: `event_point_settings` keeps its name, and `username_prefix` moves out to `events`
instead.

### Acceptance first — written RED before the code moves

- [X] T383 [P] [US2] Invert the below-minimum scenario in
  `frontend/__test__/specs/tenant-pos.spec.ts` and confirm it **RED** against the current code
  (FR-068 withdrawn, FR-080 revised).

  `tenant-pos.spec.ts:104` today asserts a Rp5.000 sale is refused at the API. That assertion is
  not stale — it is **wrong** after this phase, so it is rewritten rather than deleted:

  | Amount | Assert | What it catches |
  |---|---|---|
  | `1` | **201**, recorded, zero-delta ledger entry (FR-087) | the floor surviving under another name |
  | `0` | **400** | the validity refusal being dropped along with the business floor |
  | `-5000` | **400** | same |

  Then assert `GET /api/v1/tenant/scan/:ticket_code` carries **no** `min_transaction_amount`.

  **RED is the `Rp1` row** — it fails today because the floor refuses it. Record the observed
  failure here before proceeding; a scenario authored after the column is dropped passes without
  ever having observed the change.

  Reuses `CLIENT_SUBNETS` entry **20** — no new entry.

  **⚠ RED WAS NOT OBSERVED.** The scenario is written and now passes (T408), but the run that would
  have shown it failing against the unmodified code was declined at the time, and the code has since
  moved — so it can no longer be obtained without reverting. The equivalent assertion IS held at
  the Go tier, where `TestASaleBelowOneStepIsRecordedAtZeroPoints` and
  `TestAZeroOrNegativeSaleIsRefusedAndWritesNothing` replaced a test that asserted the opposite and
  were seen to fail before the change landed. That is weaker evidence than a red browser run and is
  recorded as such rather than glossed.

- [X] T384 [US4] Write the Point Management acceptance scenarios in
  `frontend/__test__/specs/event-admin.spec.ts` (FR-211 to FR-218), and confirm them **RED**.

  Reuses `CLIENT_SUBNETS` entry **22**. Six scenarios, and the two marked ★ are the ones nothing
  else observes:

  1. **`MULTIPLY` rounding** — step Rp10.000→10; sales of 15.000, 19.999, 20.000 credit 10, 10, 20.
  2. **`CONDITIONS` resolves by `max`** — rules `> 20.000 → 20` and `> 30.000 → 30`; a 35.000 sale
     credits **30**. Assert the number, not merely "some points": `50` means the implementation
     summed, `20` means it stopped at the first match.
  3. ★ **Reverse the rules on screen and re-price 35.000 — still 30.** The only assertion that
     observes "row order carries no meaning". A first-match implementation passes scenario 2.
  4. **Empty rule list** — clear every rule; a 35.000 sale credits 0 and is still **recorded**
     (FR-214, FR-087). Not a validation failure.
  5. ★ **Mode round-trip** — in `MULTIPLY` note the values, switch to `CONDITIONS`, add a rule,
     **Apply**, switch back. The original values are intact and in force. This is FR-211's
     preservation, and the folded document is what makes it hold.
  6. **Apply / Discard** — record a sale *between* an edit and the Apply and assert it prices by
     the **old** configuration (FR-072, FR-217). A per-field save looks perfect until two admins
     edit at once.

  Plus the rail (FR-218): MAIN MENU carries Event Management and **no Story Management**; SYSTEM
  carries **Point Management** and **Visitor History**; **no Branding** and **no Your password**
  anywhere in the rail; `/admin/event` serves the brand controls

### Database — the migration and its companion

- [X] T385 [US4] Write `backend/migrations/000039_point_management.{up,down}.sql`.

  **Up, in this order — steps 2 and 4 read columns step 5 drops:**

  1. `ALTER TABLE events ADD COLUMN username_prefix VARCHAR(20) NOT NULL DEFAULT 'user'` with the
     `^[A-Za-z0-9_-]{1,20}$` CHECK carried over from the old column.
  2. `UPDATE events e SET username_prefix = s.username_prefix FROM event_point_settings s WHERE
     s.event_id = e.id`.
  3. On `event_point_settings`: `ADD COLUMN social_points_per_upload NUMERIC(20,2) NOT NULL DEFAULT
     10.00 CHECK (>= 0)`, `ADD COLUMN social_upload_limit INTEGER NOT NULL DEFAULT 1 CHECK (>= 0)`,
     and `ADD COLUMN tenant_rule JSONB NOT NULL DEFAULT` the seeded document, with
     `CHECK (tenant_rule->>'mode' IN ('MULTIPLY','CONDITIONS'))` and
     `CHECK (jsonb_typeof(tenant_rule->'conditions') = 'array')`. `NOT NULL` **with a default**
     backfills every existing row in one statement — that is what keeps FR-074's "seeded complete"
     true for events that already exist.
  4. `UPDATE event_point_settings SET tenant_rule = jsonb_build_object('mode','MULTIPLY','multiply',
     jsonb_build_object('amount', step_amount::text, 'point', points_per_step::text),
     'conditions','[]'::jsonb)`.
  5. `DROP COLUMN step_amount, points_per_step, min_transaction_amount, username_prefix`.

  **Down, in reverse, and lossy TWICE — say so in comments in the file rather than leaving it to be
  found.** Re-add the four columns; extract `tenant_rule->'multiply'->>'amount'` and `->>'point'`
  back; copy `username_prefix` back from `events` and drop it there; then `DROP COLUMN tenant_rule`,
  **which discards every `CONDITIONS` rule** — acceptable, because the restored schema has nowhere
  to put them and sales already priced kept their award as a number (FR-072). `min_transaction_amount`
  returns `NOT NULL DEFAULT 10000.00`: the column, not the values an organiser had set.

  **No permission rows in either direction.** Everything rides on the existing
  `GET/PUT /api/v1/admin/point-settings` grants, seeded by `000019_rbac_auth.up.sql:332-333`. This
  is the only reason this migration needs none of the `role_permissions`-before-`permissions` down
  ordering the three before it did

- [X] T386 [US4] Update `SCHEMA.md` **in the same commit as T385** (AGENTS.md; constitution data-flow
  rules).

  Section 24: the four dropped columns, the three added ones, and the `tenant_rule` document with
  its shape and its two CHECKs. **Its comment "The multiple rule, and the only rule:
  floor(amount / step) * per_step" is now false** and is rewritten — it is the sentence a reader
  trusts. Section for `events`: the new `username_prefix`, with a note that it moved here from the
  point settings and why. Nothing else in the file changes

- [X] T387 [US4] Verify the migration **against a database migrated from a pre-`000039` state**, not
  a freshly seeded one — quickstart scenario 16.

  Before migrating, set an event's step to a **non-default** value (Rp25.000 → 5) and its
  `username_prefix` to something other than `user`. Migrate up. Assert `tenant_rule` reads
  `{"mode":"MULTIPLY","multiply":{"amount":"25000.00","point":"5.00"},"conditions":[]}` and
  `events.username_prefix` carries the value that was on the settings row. Then migrate down and up
  again.

  **Ran 2026-09-10** against a scratch database (`migr39_check`) taken to 38, seeded with
  `step_amount 25000.00`, `points_per_step 5.00`, `min_transaction_amount 7500.00` and prefix
  `jive`, then migrated up:

  - `tenant_rule` → `{"mode": "MULTIPLY", "multiply": {"point": "5.00", "amount": "25000.00"}, "conditions": []}` ✓
  - `events.username_prefix` → `jive` ✓
  - social columns seeded `10.00` / `1` ✓

  Down to 38 restored `step_amount 25000.00`, `points_per_step 5.00`, prefix `jive` — and
  `min_transaction_amount 10000.00`, **the DEFAULT rather than the seeded 7500.00**, which is the
  documented loss behaving as documented. A `CONDITIONS` rule added before the rollback was
  discarded, also as documented. Up again reproduced the document exactly.

  **A worked trap, recorded because it cost a cycle:** the first attempt piped the seed SQL to
  `docker exec` WITHOUT `-i`, so stdin was swallowed, the inserts never ran, and the migration was
  verified against an empty table — reporting success while proving nothing. An empty-database pass
  is indistinguishable from a real one here, which is the whole reason this task exists

  **A fresh database cannot catch this**: the seeded default is exactly what a missing copy
  produces. That is why this is its own task and not a line inside T385.

  `ticketing_test` is migrated by `backend/scripts/setup-test-db.sh`, not by
  `docker compose run --rm migrate up` — and it drops and recreates, so neither test tier may be
  running

### Backend — `internal/points`, and two domains that read its old column

- [X] T388 [US4] Update `backend/internal/points/queries/points.sql` and run `sqlc generate`.

  `Settings` (line 4) and `SaveSettings` (lines 620, 631) lose `min_transaction_amount`,
  `step_amount`, `points_per_step` and `username_prefix`, and gain `tenant_rule`,
  `social_points_per_upload` and `social_upload_limit`. **No rule queries** — the document rides on
  the settings row, so there is no read, insert or delete for it.

  `pointssql/points.sql.go` is **regenerated, never hand-edited**. `tenant_rule` generates as
  `[]byte`: the `pg_catalog.numeric → decimal.Decimal` override in `backend/sqlc.yaml` maps columns
  and cannot reach inside a JSONB document

- [X] T389 [US4] Rewrite the tenant rule in `backend/internal/points/config.go` (FR-066, FR-211 to
  FR-213).

  New types: `TenantRuleMode` (`MULTIPLY`, `CONDITIONS`), `TenantRuleOperator` (the five ASCII
  symbols `>`, `<`, `>=`, `<=`, `=`), `TenantRuleCondition{Operator, Amount, Point}` and
  `TenantRule{Mode, Multiply, Conditions}` — every money and point field `decimal.Decimal`.

  `Settings` drops `MinTransactionAmount`, `StepAmount`, `PointsPerStep` and `UsernamePrefix`; gains
  `TenantRule`, `SocialPointsPerUpload`, `SocialUploadLimit`.

  `PointsFor` branches on `TenantRule.Mode`. `MULTIPLY` keeps today's arithmetic against
  `Multiply.Amount`/`.Point`, including the guard that returns zero for a non-positive step.
  `CONDITIONS` **loops for the maximum matching reward and returns `decimal.Zero` when nothing
  matches** — no sort, no early exit, no `LIMIT 1`-shaped thinking (trap 2).

  **The file's header comment is rewritten, not left.** It says the amount "is a PARAMETER here and
  a field nowhere" and that "`tenant_transactions` has no amount column". Both stopped being true on
  2026-09-02 when FR-090 was revised, and `SCHEMA.md` section 26 has said so since. Editing
  `PointsFor` while leaving that block above it produces a file whose own explanation contradicts
  the schema — and the next reader trusts the comment

- [X] T390 [US4] Update `backend/internal/points/settings.go` (FR-073, FR-074, FR-214, FR-216).

  `SettingsWrite` follows `Settings`. `ValidateSettings` **drops** the minimum's refusal and the
  prefix's — `usernamePrefixPattern` and `DefaultUsernamePrefix` leave this package with the column
  — and **gains** FR-214's:

  - `mode` outside the closed set.
  - `MULTIPLY` amount zero or negative; `MULTIPLY` point negative.
  - A condition's operator outside the five symbols; its amount or point negative.
  - An **incomplete document**: a `mode` whose branch is absent. The server refuses rather than
    merging into the stored value (contract) — a merge makes "what did I just save?" unanswerable
    from the request alone.
  - `social_points_per_upload` negative; `social_upload_limit` negative.

  Refusals name the field, and for a condition they name **which**:
  `tenant_rule.conditions[1].operator`. A refusal an admin cannot map to a row on screen is one they
  have to bisect.

  **An empty `conditions` array is VALID** and prices every sale at zero — a configuration, not an
  error.

  `SaveSettings` becomes a **single-row `UPDATE`**; there is no second write to order. Keep the doc
  comment's shape — the "four rules are not the same rule four times" block is still the right
  warning, with the list corrected: only the `MULTIPLY` amount must be positive; the points, the
  booth award, the social award and the social limit may all be zero; the award limit's nil is
  unlimited and a stated value must be at least 1.

  `SeedEventSettings` relies on the **column DEFAULT** for `tenant_rule` rather than composing a
  document in Go, so there is exactly one definition of the seeded rule

- [X] T391 [US4] Unmarshal the document at the repository boundary in
  `backend/internal/points/repository.go`.

  `Settings` maps `[]byte` into the typed `TenantRule`, where every other row-to-domain mapping
  already happens; `payments.raw_response` is the precedent to copy. **A malformed document is a
  repository ERROR, not a zero value** — silently returning an empty rule would price every sale at
  zero and read as a configuration mistake rather than a bug

- [X] T392 [P] [US2] Refuse a non-positive amount in `backend/internal/points/service.go` (FR-080
  revised).

  `RecordSale`'s floor check at line 286 becomes a **zero-or-negative** refusal, and moves to sit
  with the other malformed-input checks rather than beside the settings read. Any positive amount is
  accepted and priced, however small. The `PointsFor` call at line 291 is unchanged in shape and
  becomes mode-aware through the settings it reads.

  **Do not move either call inside `db.InTx`.** Both sit before it opens at line 294, and that is
  what keeps rule resolution off the balance row lock (Principles IV, VII, XI; research decision 11)

- [X] T393 [P] [US4] Update the wire in `backend/internal/points/handler.go`.

  `ScanResponse` loses `MinTransactionAmount` **and the settings read that existed only to fill it**
  (line 114) — the scan resolves a ticket, and pricing is FR-085's business at submission time. That
  removes a database round trip from the hottest operator path.

  **Do not send the rule set here so the till can preview an award.** FR-077 and FR-083 say what the
  cashier sees, and a projected point total is not in either.

  The settings request and response structs take the nested `tenant_rule` document and the two
  social fields, and drop `min_transaction_amount`, `step_amount`, `points_per_step` and
  `username_prefix` — per [contracts/http-api.md](./contracts/http-api.md). Money and points remain
  decimal **strings** on the wire, inside the document as well as beside it

- [X] T394 [P] [US4] Move the prefix read off the points table in
  `backend/internal/order/queries/order.sql:522` and `backend/internal/testsupport/testsupport.go:247`,
  then `sqlc generate` for `ordersql`.

  Both subquery `event_point_settings.username_prefix` today — the order domain reaching into a
  points table to generate a visitor handle at ticket issue. Both read `events.username_prefix`
  after this. **This phase removes a reach-across rather than adding one**, which is why it makes
  Principle II's verdict better rather than merely neutral.

  `backend/internal/order/repository_test.go:639-641` seeds the prefix through
  `event_point_settings` and must seed it on `events`

- [X] T395 [P] [US4] Give `events.username_prefix` a home in `backend/internal/event` (FR-219, spec
  028 FR-037).

  The column is the event domain's now: its validation (the `^[A-Za-z0-9_-]{1,20}$` pattern that
  left `internal/points`) belongs here, and its editor arrives when Event Management is extended.
  **`internal/event` keeps reaching the point settings only through the `SeedEventSettings`
  interface it declares at `service.go:61`** — that interface is unchanged, and no new query from
  this domain into a points table may appear

- [X] T396 [US4] Go tests for the rule, in `backend/internal/points/`.

  - **A table test over `PointsFor`, both modes** — the `15000 / 19999 / 20000` rounding trio;
    several rules matching (35.000 → 30, asserted as a number); none matching → zero; an empty list
    → zero; mixed operators where a `<` rule outbids a `>` rule; and **the same rule set in reversed
    order giving the same answer**, which is the unit-level twin of T384 scenario 3.
  - **A round-trip test for the document** — marshal, store, read, unmarshal, and assert the
    decimals are identical. This is the one thing the JSONB choice genuinely costs: the child table
    would have got it free from `sqlc`.
  - `config_validation_test.go` — the minimum's cases and the prefix's cases go (lines 79-80, 116,
    146, 161-204); FR-214's arrive, including the incomplete-document refusal.
  - `backend/internal/event/point_settings_seed_test.go:65` — `MinTransactionAmount.IsPositive()`
    becomes the seeded `tenant_rule` document and the two social columns

### Frontend — the screen, the rail, and the till

- [X] T397 [P] [US4] Update `frontend/types/points/admin.ts` to the new payload.

  `PointSettings` loses `min_transaction_amount`, `step_amount`, `points_per_step` and
  `username_prefix`; gains `tenant_rule`, `social_points_per_upload`, `social_upload_limit`. New
  `TenantRuleMode`, `TenantRuleOperator` (the five ASCII symbols), `TenantRuleCondition` and
  `TenantRule`, mirroring [contracts/http-api.md](./contracts/http-api.md) exactly.

  The file's comment about points and money being decimal **strings** now governs the document's
  interior too, and should say so

- [X] T398 [US4] Update validation in `frontend/schema/points/settings.ts` (FR-214).

  `settingsProblems` drops `min_transaction_amount` **and `usernamePrefix`** — the field is not on
  this payload at all any more. The prefix's pattern is **relocated, not deleted**: it goes with the
  event form when FR-219's Event Management is built, and until then the column DEFAULT and its
  CHECK are the only enforcement, which is sufficient because nothing can write it.

  Gains the rule validations, **keyed per condition index** so the screen can put each objection on
  its own row, and the two social ones. Add `OPERATOR_LABELS` beside `PERIOD_LABELS`: `>` → "Greater
  Than", `>=` → "Greater or Equal", and so on. The rendered glyphs `≥`/`≤` live in that map and
  nowhere else — **the value is always the ASCII symbol** (trap 3).

  Keep the doc comment's warning that the rules are not one rule repeated, with the list corrected

- [X] T399 [P] [US4] Send the whole document in `frontend/services/admin/point-settings.ts`.

  The `PUT` carries `tenant_rule` complete — **including the branch the mode does not select**. The
  server refuses a partial document rather than merging it, and the screen already holds both
  because it read both. Drop `min_transaction_amount` (line 47) and `username_prefix`

- [X] T400 [US4] Rebuild the form as three cards in `frontend/components/admin/settings/`
  (FR-217, design nodes `2144-1396`, `2157-3818`).

  In order: **Activity Base Points** (booth award, visit limit, reset period), **Social Media
  Validation** (points per upload, upload limit), **Tenant Spending Tiers** (the
  `Conditions`/`Multiply` toggle over the active mode's editor — the rule table with add and
  per-row delete, or the two-value step editor).

  **The inactive mode's editor is not rendered; its values are not lost.** They stay in form state
  and go back on every save (T399).

  **Editing commits explicitly.** While the form is dirty, a bar offering **Discard** and **Apply
  Changes**; nothing reaches the configuration until Apply. These values price every sale and award
  at the event, and a half-entered rule taking effect on keystroke is a mispricing nobody asked for.

  **Label the upload limit "Daily Upload Limit"**, as the design draws it (FR-216, settled
  2026-09-09). The allowance is per visitor **per day**, refilling at midnight Asia/Jakarta; the
  period is fixed, so there is no selector beside it.

  The minimum-transaction and handle-prefix fields go. New client components go in the census (T405)

- [X] T401 [P] [US4] Retitle the page in
  `frontend/app/(admin)/admin/(workspace)/point-settings/page.tsx` to **Point Management**, and
  remove the `mx-auto w-full max-w-xl` wrapper — admin pages fill the workspace (clarification of
  2026-09-04)

- [X] T402 [US4] Move the branding route: `frontend/app/(admin)/admin/(workspace)/brand/` →
  `.../event/` (FR-219).

  FR-059 to FR-064 are unchanged in substance — every brand control keeps working and keeps its
  rules; only the route in changes. **`/admin/brand` must not survive as a second live entrance**;
  update every internal link, and the `dead-ends.spec.ts` expectations if it names the path.

  The API route `PUT /api/v1/admin/brand` and its permission are **untouched** — this is a page
  move, not an endpoint move

- [X] T403 [US4] Rewrite `LINKS` in `frontend/components/admin/admin-shell.tsx` to FR-218's list
  exactly.

  MAIN MENU: Leaderboard Management, Tenant Management, Booth Management, **Event Management**.
  SYSTEM: User Management, **Point Management** (`/admin/point-settings`), **Visitor History**
  (`/admin/ledger`).

  **Branding and Your password leave the rail. Story Management is NOT added** — FR-218 forbids
  rendering an entry with no screen behind it. Rewrite the file's comment about "the design's second
  section" to match what the rail now holds

- [X] T404 [US4] Give the profile card a password destination in
  `frontend/components/layout/sidebar-shell.tsx` (FR-219).

  The footer card that already carries the signed-in user gains an optional link, **supplied as a
  prop and passed only by `AdminShell`**. The Super Admin's rail is governed by FR-134 and its own
  list, not FR-218, and it still carries `/super-admin/password` as a sidebar entry — an
  unconditional link in the shared footer would hand that console two routes to one screen

- [X] T405 [P] [US2] Drop the minimum from the till in
  `frontend/components/tenant/transaction/transaction-form.tsx` and `visitor-card.tsx` (FR-079
  withdrawn).

  The disabled-submit reason goes with the rule. The form still refuses an empty or malformed
  amount client-side — a convenience, with T392 as the enforcement

- [X] T406 [US4] Unit tests, and `frontend/AGENTS.md`.

  `admin-shell.test.tsx` asserts three labels that no longer exist (lines 33-35) — it becomes
  FR-218's list, plus an assertion that **"Branding" and "Your password" are absent** and that
  **"Story Management" is absent**. Then `point-settings-form.test.tsx` (three cards, the toggle,
  add/delete a rule, the Apply/Discard bar, the inactive mode surviving a switch),
  `settings.test.ts`, `point-settings.test.ts` (the whole document sent, both branches),
  `transaction-form.test.tsx` and `visitor-card.test.tsx`.

  **`frontend/AGENTS.md` census moves with the added client components and the moved route** —
  `bun run census` exits non-zero on disagreement. Phase 19 could skip this; this phase cannot

### Acceptance — the helper every spec shares

- [X] T407 [US4] Update `setPointSettings` in `frontend/__test__/support/staff.ts:255` and **all 11
  call sites**.

  It drops `minTransactionAmount` and gains `tenantRule` and the two social values. The option is
  **required** today, so removing it touches: `tenant-pos.spec.ts` (5 calls),
  `operator-scan.spec.ts` (2), `booth-awards.spec.ts`, `event-admin.spec.ts`,
  `user-management.spec.ts` (1 each).

  **Remove the field rather than accepting and ignoring it.** Keeping it optional would let all 11
  sites compile untouched, at the price of a helper that takes a minimum and silently discards it —
  which is exactly how the next reader concludes the floor still exists.

  This is the phase's widest edit and the cheapest one to get wrong quietly

- [X] T408 [US4] Run T383's and T384's scenarios **GREEN**, and record what was run.

  Per AGENTS.md, run only this feature's specs: `bun run test:e2e -- specs/tenant-pos.spec.ts` and
  `bun run test:e2e -- specs/event-admin.spec.ts`. **A scoped pass is evidence about these files and
  nothing else** — it does not report the acceptance gate as passed, and it verifies neither
  Principle VII's nor Principle IX's kill switch. The whole-suite run and the cache-off and
  throttling-off modes are the maintainer's.

  Kill all four e2e ports first (`3100`, `8100`, `8101`, `8102`) — a stale server is silently
  adopted, and `8102` is the one that gets forgotten.

  **Ran 2026-09-10 — GREEN, after two real failures the run caught.**

  | Spec | Result |
  |---|---|
  | `tenant-pos.spec.ts` | **9 passed** |
  | `event-admin.spec.ts` | **37 passed** |
  | `booth-awards.spec.ts` + `operator-scan.spec.ts` | **10 passed** |
  | `user-management.spec.ts` | **14 passed** |

  The last three were run because T407's helper change touches them; the migration would otherwise
  have gone unverified in five files.

  **THE TWO FAILURES WERE MINE, AND BOTH WERE THE SAME MISTAKE.** Each new scenario asserted that a
  recorded sale answers **201**. `POST /tenant/transaction` answers **200**, and the scenario
  directly above the first one has always said so (`tenant-pos.spec.ts:84`). The error came from
  reading the support helper's NAME — `expect201` — as a statement about the route rather than a
  generic 2xx assertion.

  Worth keeping because of what it nearly hid: both failures landed on the two scenarios that drive
  a ZERO-POINT sale, which made them look like FR-087 not being honoured — the interesting bug —
  when the code was right and the assertion was wrong. A status code copied from a helper's name is
  a plausible-looking assertion that tests nothing about the behaviour under test.

  *Per AGENTS.md these are scoped runs and are evidence about these files alone. The whole-suite
  run, and the cache-off and throttling-off modes, stay the maintainer's — nothing here verifies
  Principle VII's or Principle IX's kill switches*

- [X] T409 [US4] Gates: `cd backend && ./scripts/test.sh ./...`, then
  `cd frontend && bun run test:unit && bun run lint && bun run census`.

  **The Go suite and the acceptance suite share `ticketing_test` and MUST NOT run at the same
  time** — every database-backed Go package truncates that schema on setup. Starting one during the
  other presents as ~18 unrelated specs failing at sign-in with a 401, which reads like a code
  regression and costs a full suite run to diagnose.

  **Ran 2026-09-10.** `./scripts/test.sh ./...` — all packages **ok**, after
  `./scripts/setup-test-db.sh` brought `ticketing_test` from 38 to 39 (that database is not touched
  by `docker compose run --rm migrate up`). `bun run test:unit` — **1709 pass, 0 fail**, coverage
  95.56% lines / 89.66% functions, both above their floors.

  *One earlier run of the unit suite reported a single failure that two later full runs and three
  runs of the suspected file did not reproduce; the interleaved output showed
  `connect ECONNREFUSED ::1:3000` from `user-management.edit.test.tsx`, a file this phase does not
  touch. Recorded as an observed FLAKE rather than chased or ignored — if it recurs, the address it
  dials is the thread to pull.* `bun run lint --max-warnings=0` clean.
  `bun run census` reseeded for `tenant-rule-editor.tsx` and its reason written by hand.
  `bun run build:check -- --write` rebuilt and repinned the route modes — the diff is `/admin/brand`
  → `/admin/event` plus one PRE-EXISTING drift entry
  (`/api/super-admin/orders/[id]/[document]`, which was missing from the pin). The file's own
  "regenerate with `bun run`, not `node`" note was clobbered by `--write`, exactly as it warns, and
  was restored by hand.

  *Per AGENTS.md a scoped run is evidence about this feature alone; the whole-suite acceptance run,
  and the cache-off and throttling-off modes, stay the maintainer's. Nothing recorded here verifies
  Principle VII's or Principle IX's kill switches*

### Spec-adjacent

- [X] T410 [P] [US4] Point spec 028 at the surface that now exists.

  `specs/028-visitor-leaderboard/spec.md`: FR-037 and FR-039 name settings an Admin sets — they are
  set on Point Management (FR-216) and stored on `event_point_settings`. FR-037's **display-name
  prefix** now lives on `events`.

  **Do NOT settle FR-024's period here.** Whether the upload limit resets daily is spec 028's
  decision under Principle XII, and this phase deliberately ships a periodless column under a
  neutral label. Record the dependency; do not resolve it

### Dependencies within Phase 20

```
T383, T384  (acceptance, written RED)  ─┐
                                        │  both must be RED before code moves
T385 → T386 → T387   (migration, SCHEMA.md, verification)
   │
   └→ T388 (sqlc) → T389 (config) → T390 (settings) → T391 (repository)
                        │                                    │
                        └→ T392 [P], T393 [P], T394 [P], T395 [P]
                                        │
                                        └→ T396 (Go tests)
                                             │
        T397 [P] → T398 → T399 [P] ──────────┤
        T400 ← T398, T399                    │
        T401 [P], T402, T403, T404, T405 [P] │
                        │                    │
                        └→ T406 (unit + census)
                                             │
                              T407 → T408 (scenarios GREEN) → T409 (gates)
                                             │
                                        T410 [P]
```

**T385 blocks everything backend** — there is no column to read until the migration exists.
**T388 blocks T389** — `sqlc` must have regenerated before `Settings` can carry the new fields.
**T407 blocks T408**: the shared helper still sends `min_transaction_amount`, so every scenario in
five files fails to compile until it is updated.

**Parallel opportunities:** T383 ‖ T384 (different spec files, both RED first). After T391:
T392 ‖ T393 ‖ T394 ‖ T395 — four files, no shared state. In the frontend: T397 ‖ T399 ‖ T401 ‖ T405.
T410 is parallel with everything after T385.

### Independent test criteria — Phase 20

**US4 is proven** when an Admin can open **Point Management**, price sales by either mode, switch
between them without losing either, save explicitly, and reach every FR-218 destination — with
`/admin/event` serving the brand controls and `/admin/brand` gone.

**US2 is proven** when a Rp1 sale is accepted and recorded, a Rp0 sale is refused, and the credited
points equal what the active mode computes for 100% of transactions (SC-005) in both modes.

**Neither is proven by a scoped run alone.** Per AGENTS.md the full suite, the cache-off mode and
the throttling-off mode are the maintainer's, and nothing in T408 verifies them.

### What this phase does NOT do

- **No `tenant_point_rules` table.** Planned and withdrawn the same day (research decision 12).
- **No table rename.** `event_point_settings` keeps its name; `username_prefix` moved out instead.
- **No new endpoint, permission row, `CLIENT_SUBNETS` entry or dependency.**
- **No Story Management screen**, and therefore no rail entry for it (FR-218).
- **No handle-prefix editor.** FR-219 records the gap: the column is seeded and correct, and its
  editor arrives with Event Management. Accepted, not overlooked.
- **No decision on the social upload limit's period.** FR-216 leaves it to spec 028.
- **No visitor upload flow.** Spec 028 owns it; this phase ships only the configuration it reads.

---


## Phase 21: Point Management, matched to the design (2026-09-10)

The clarification session of 2026-09-10 — FR-217's presentation block, FR-071's unlimited switch,
FR-123's annotation. Story: **US4**. Task ids resume at **T411**.

**Presentation only. No migration, no endpoint, no DTO, no stored value changes.** `LIFETIME`,
`DAY`, `WEEK` and `MONTH` store exactly as they did; what changes is how they read and how the
controls are drawn. A reader looking here for a schema change will not find one — Phase 20 was where
the database moved.

**Two of these are NOT in the drawing, and both are deliberate:**

1. **The unlimited switch** (T413, T417). The design draws a number and a reset period and no way to
   say "no ceiling". FR-071 makes `UNLIMITED` a named state, so a control is required — and the
   booth editor's existing EMPTY-BOX encoding is replaced by the same switch, because blank is
   indistinguishable from an unfinished edit.
2. **"Multiply", not the design's "Multiplay".** The drawing carries a typo naming a mode the API,
   the column CHECK and every stored document spell `MULTIPLY`.

- [X] T411 [US4] Unify the period vocabulary on the design's wording, and COLLAPSE the two label
  maps into one (`schema/points/settings.ts`, `schema/points/booth.ts`).

  `PERIOD_LABELS` becomes the design's (node `2082-4517`): `LIFETIME` → **"Unlimited (no reset)"**,
  `DAY` → **"Daily"**, `WEEK` → **"Weekly"**, `MONTH` → **"Monthly"**. `BOOTH_PERIOD_LABELS` already
  carried exactly these, so the two maps become identical and one goes.

  **DONE.** `BOOTH_PERIODS` and `BOOTH_PERIOD_LABELS` are gone; `PERIOD_LABELS` took their wording
  and serves both screens.

  **`booth.test.ts` asserted they must DIFFER, and that assertion was wrong rather than stale.**
  Its stated reason — *"there the period is described on its own ('Per day'); here it sits beside a
  number"* — stops being true the moment Point Management also puts the period beside a number
  (`5 Visit` + `Unlimited (no reset)`). The test is rewritten to record the collapse and why the
  divergence ended, not deleted

- [X] T412 [US4] Add the unit-chip number input the design draws
  (`components/admin/settings/` or `components/ui/`).

  A bordered control split into a value cell and a divided unit cell: `[ 200 | PTS ]`, `[ 5 | Visit ]`,
  `[ 200 | TIMES ]`, and money as a PREFIX cell `[ Rp | 50000 ]`. The unit stops being hint text
  under the box and becomes part of the control.

  It carries the `aria-label`, so a chip is never the only thing naming a field

- [X] T413 [US4] Rebuild **Activity Base Points** (FR-217, FR-071).

  Two-column rows — heading and description left, control right. `Standard Check-in (Global)` with a
  `PTS` chip; `Global Visit Limit & Reset` with a `Visit` chip beside the reset **Select** (the
  design system's, not a native `<select>` — its list is drawn in the browser's own chrome and
  cannot be styled).

  **The unlimited SWITCH**, labelled so it cannot collide with the dropdown's "Unlimited (no
  reset)": that phrase is about the PERIOD refilling, the switch is about the COUNT having no
  ceiling. The number is hidden while it is on

- [X] T414 [US4] Rebuild **Social Media Validation** as two side-by-side sub-cards (node
  `2347-1498`), each a bordered panel with heading, description and a chipped input — `PTS` and
  `TIMES`.

  **The derived footer is REMOVED and must not return.** No number on this screen is computed; every
  one is a stored setting an admin typed

- [X] T415 [US4] Draw `MULTIPLY` as one inline row (FR-212): `Rp [amount] → + [points] PTS`, with
  the arrow between the two halves — not two stacked fields labelled "Every" and "Earns".

  **Superseded 2026-09-10: no rounding sentence.** One was added here and is gone — the design does
  not carry it, and the rule is pinned by `PointsFor`'s Go table test and the acceptance suite
  rather than by prose on screen

- [X] T416 [US4] Make the save bar a **floating card** (FR-217, node `2157-3818`).

  Rounded, narrower than the column, centred, floating OVER the content — not a full-bleed bar
  pinned to the viewport edge. Icon, "Save Changes" over "Save your changes to keep your data up to
  date.", then Discard and **Apply Changes**.

  It still appears only while the form is dirty: its ABSENCE is what tells a reader the screen shows
  what is in force

- [X] T417 [US4] Replace the booth editor's empty-box unlimited with the same switch
  (`components/admin/organisation/booth-form.tsx`, FR-071, FR-123).

  **This is the item with a real behaviour change behind it.** Today `limit.trim() === ""` means
  UNLIMITED, so an admin who clears the box to retype a number is, for that moment, looking at a
  form that says unlimited — and `submit()` reads the same blank as a deliberate choice. The switch
  says which state is chosen at every moment, mid-edit included.

  `INHERIT` is unchanged: it is still the "Use Special Points" switch being off

- [X] T418 [US4] Unit tests for all of the above, including the two that are easy to lose:
  that the reset dropdown SENDS the stored value while DISPLAYING the design's label, and that the
  booth editor can now express UNLIMITED without emptying the number

- [X] T419 [US4] Gates: `bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`, and
  the scoped acceptance specs for the screens touched.

  **Ran 2026-09-10.** `bun run test:unit` — **1722 pass, 0 fail**, coverage 95.44% lines / 89.73%
  functions. `bun run lint --max-warnings=0` clean. `bun run census` reseeded for `save-card.tsx`
  and `unit-input.tsx`, reasons written by hand. Acceptance: `booth-management.spec.ts` **8
  passed**, `event-admin.spec.ts` + `admin-console.spec.ts` **82 passed**.

  **A REAL BUG, caught by a test and not by looking at the screen.** The unlimited switch was first
  placed INSIDE the booth editor's `<Field>`. `Field` renders a `<label>` around everything it is
  given, and a label wrapping several controls targets the FIRST labelable descendant — which the
  switch then was. So clicking or typing anywhere in that row, the number box included, toggled
  unlimited: the number was un-typeable and the mode flipped under the admin's hands. It surfaced as
  `sends FIXED and the number the admin typed` receiving `UNLIMITED`, which reads like a state bug
  and is a DOM-nesting one. The switch now sits outside the `Field`, with a comment saying why it
  must stay there.

  *Per AGENTS.md these are scoped runs and are evidence about these files alone. The whole-suite run,
  and the cache-off and throttling-off modes, stay the maintainer's*


## Phase 22: The save card flies in, and sits over its own column (2026-09-10)

FR-217's motion and placement rules, from the clarification session of 2026-09-10. Story: **US4**.
Task ids resume at **T420**. Presentation only — two files and their tests.

**The exit animation is the whole difficulty, and the shape chosen removes it rather than managing
it.** FR-217 requires the card to stay mounted after `dirty` clears, and lists three rules that make
that safe: the leaving state derived rather than independent, a re-dirty cancelling the exit, and the
card inert while leaving. A `leaving` flag satisfies all three by discipline. **Keeping the card
always mounted and driving it with a CSS transition satisfies them structurally** — there is no
second state to disagree with `dirty`, a re-dirty reverses the transition by itself, and inertness is
one attribute. That is the design below.

- [X] T420 [US4] Make the save card always mounted and animate BOTH ways
  (`components/admin/settings/save-card.tsx`, FR-217).

  It takes a `visible` prop and transitions on it — rising from below and fading in, reversing over
  ~150ms. Not `animate-in`/`animate-out` keyframes: those play once on mount and have nothing to
  play on the way out. A **transition** between two class states is what runs in both directions and
  what a re-dirty mid-exit reverses for free.

  **Inert while not visible**, and `aria-hidden` is what does it. It also keeps the existing
  assertions honest: Testing Library's `getByRole` excludes the accessibility tree's hidden
  subtrees, so `queryByRole("button", { name: "Apply Changes" })` still answers null when the card
  is away — the tests that assert its ABSENCE keep meaning what they meant. `pointer-events-none`
  and disabled buttons stop a click landing mid-fade from saving a form that is already clean

- [X] T421 [US4] Centre the card on the SIDEBAR INSET, not the viewport
  (`components/admin/settings/point-settings-form.tsx`, FR-217).

  It is `fixed inset-x-0 … justify-center` today, which centres on the viewport — and the sidebar
  owns 16rem of that, so the card sits visibly left of the content it belongs to.

  **`sticky`, not a left offset.** The sidebar collapses from 16rem to a 3rem rail and expresses that
  as a data attribute rather than by changing `--sidebar-width`, so an offset would be right in one
  state and silently wrong in the other. A sticky card inside the content column inherits that
  column's extent with no arithmetic: the column is already a flex sibling of the sidebar and already
  carries `relative`, so it IS the inset.

  The form's `pb-28` goes: an always-mounted card occupies that space itself

- [X] T422 [US4] Tests for both — the three FR-217 exit rules, and that the card is unreachable
  while away (`save-card.test.tsx`, `point-settings-form.test.tsx`)

- [X] T423 [US4] Gates: `bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`, and
  the scoped acceptance spec for this screen.

  **Ran 2026-09-10.** `bun run test:unit` — **1725 pass, 0 fail**, coverage 95.06% lines / 89.64%
  functions. `bun run lint --max-warnings=0` clean, after trimming a comment that had pushed
  `point-settings-form.tsx` to 505 lines — it restated `save-card.tsx`'s own docblock, so the fix
  was deleting the duplicate rather than moving code. `bun run census` clean, no new client
  components (both files already carried the directive). `event-admin.spec.ts` — **37 passed**.

  **A CHANGE ARRIVED FROM OUTSIDE THIS SESSION, and a test caught what it took with it.**
  `tenant-rule-editor.tsx` had been edited on disk: the MULTIPLY row became a responsive grid
  (`md:grid-cols-[1fr_auto_1fr]`, arrow centred) — a real improvement — and the rounding sentence
  was removed alongside it. T415 and FR-217 both require that sentence to stay. The grid was KEPT
  and the sentence RESTORED, rather than reverting either: the layout change was clearly deliberate,
  the removal reads as incidental to it, and `says how MULTIPLY rounds` is the only thing that
  noticed


## Phase 23: Switch direction, the booth dialog, and a pinned save card (2026-09-10)

The clarification session of 2026-09-10, second half: FR-071's switch direction, FR-123's two-switch
booth dialog, FR-217's fixed-plus-inset save card. Story: **US4**. Ids resume at **T424**.

**One of these inverts a control's meaning, and that is the risk in this phase.** The limit switch
read "no limit" — ON hid the number. It now reads "a limit applies" — ON shows it. Wired the old way
round it still looks plausible and silently gives every non-overriding booth at the event the wrong
allowance. **Both surfaces invert together**: one concept must not read one way on the event card and
the other way in the dialog.

- [X] T424 [US4] Publish the content inset from the shell
  (`components/layout/sidebar-shell.tsx`, FR-217).

  The shell writes `--content-inset-left` on the content column from its own sidebar state — the
  sidebar's width expanded, the rail's width collapsed, `0` on mobile. It needs an inner component
  inside `SidebarProvider`, because `useSidebar()` cannot be called by the component that renders the
  provider.

  **Why the shell and not the card:** `--sidebar-width` and `--sidebar-width-icon` sit on the
  wrapper, but `data-collapsible` is on the SIDEBAR element — not an ancestor of the card — so no
  selector at the card can tell which of the two applies. The shell already knows; this makes it say
  so once, where every workspace can read it

- [X] T425 [US4] Pin the save card to the viewport bottom, inside the inset
  (`components/admin/settings/save-card.tsx`, `point-settings-form.tsx`, FR-217).

  `fixed bottom-6`, left edge at `--content-inset-left`, centred in what remains. **`sticky` is
  withdrawn** — it pins only while the form extends below the fold, so a short page strands the card
  mid-screen with dead space beneath it. That is what sticky means, not a value to tune.

  The card keeps its always-mounted transition; only the positioning changes

- [X] T426 [US4] Invert the Activity card's limit switch and give the row two lines
  (`point-settings-form.tsx`, FR-071, FR-217; nodes `2350-2095` on, `2187-7107` off).

  ON = a limit applies, showing `[N · Visit]` and the reset period on a SECOND line; OFF hides both
  and stores `null`. The switch moves to the right edge of the heading row — it was sharing one
  cramped flex row with the two controls.

  **The stored mapping inverts with it**: ON ⇔ a number, OFF ⇔ `null`

- [X] T427 [US4] Rebuild the booth dialog as two switches over three states
  (`components/admin/organisation/booth-form.tsx`, FR-071, FR-123; nodes `2350-2629`, `2350-2656`,
  `2350-2693`).

  | Use Special Points | Visitor Limit & Reset Period | Stored |
  |---|---|---|
  | OFF | — | `INHERIT` |
  | ON | OFF | `UNLIMITED` |
  | ON | ON | `FIXED` |

  Renamed to the drawing: **Tenant Booth**, **Points per Visitor** (`pts`), **Visitor Limit & Reset
  Period** (`visits`). Controls are HIDDEN when their switch is off, not disabled — a greyed number
  reads as "in force but locked".

  A helper line sits under the limit row. **Its wording is a RECONSTRUCTION**: the drawing truncates
  at *"…visitors get 0 points until t…"* in both the render and the node metadata, so it ships as
  "If limit is reached, visitors get 0 points until the next reset." and is flagged as inferred

- [X] T428 [US4] Tests: the inverted mapping on BOTH surfaces (a switch wired backwards must fail),
  the booth dialog's three states, and that a typed number survives a switch being toggled off and on

- [X] T429 [US4] Gates: `bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`, and
  the scoped acceptance specs for the screens touched.

  **Ran 2026-09-10.** `bun run test:unit` — **1737 pass, 0 fail**, coverage 95.52% lines / 89.84%
  functions. `bun run lint --max-warnings=0` clean. `bun run census` — 175 client components.
  Acceptance: `booth-management` + `event-admin` — **45 passed**.

  **TWO REQUIREMENTS CONTRADICTED THE DESIGN, and only one of them lost.**

  **FR-187 lost** and was revised. It required the booth's override controls to be *"visibly inert
  rather than hidden — an admin has to be able to see what they would be setting"*, and that an
  EMPTY number box meant UNLIMITED. The design hides them and uses a second switch. The design's
  argument is better on both counts: a greyed number reads as *in force but locked*, and a blank box
  shares its encoding with *"I have not typed anything yet"*.

  **FR-188 WON.** The drawing labels the booth's name field **"Tenant Booth"** — which FR-188 had
  already rejected BY NAME as one of three pieces of tenant-screen copy left in a booth screen. The
  clarification entry that said "naming follows the drawing" was corrected rather than implemented:
  a drawing reproducing copy a requirement deliberately refused is the drawing repeating the
  mistake. The field stays **"Booth name"**, and `says booth everywhere` is the test that holds it.

  **Four files were split to stay under the 500-line rule**, and the seams are real ones:
  `content-column.tsx` (the shell's inset publisher), `settings-section.tsx` (the card chrome all
  three cards wear), `activity-base-points-card.tsx` (a whole card, taking `SettingRow` and
  `PeriodSelect` with it because nothing else uses them). Comment-trimming was tried first and
  abandoned — it was costing reasoning to buy lines.

  **`settings-section.tsx` carries NO `"use client"`.** It attaches no handler and touches no
  browser API; the census's own rule is that a directive must name the capability that earns it.

  **One test-isolation trap, caught by running two files together.** `content-column.test.tsx` mocks
  `@/components/ui/sidebar` to drive `useSidebar`. `mock.module` replaces a module for the whole
  process, so the first version — exporting only the hook — stripped `SidebarProvider` and the rest
  from every neighbour. It spreads the real module now.

  *Per AGENTS.md these are scoped runs. The whole-suite run, and the cache-off and throttling-off
  modes, stay the maintainer's*


## Phase 24: The pricing mode becomes tabs (2026-09-10)

FR-217's mode selector, from the clarification session of 2026-09-10. Story: **US4**. Ids resume at
**T430**. One control, one test file — the smallest phase in this feature.

- [X] T430 [US4] Replace the `Conditions` / `Multiply` button pair with the design system's `Tabs`
  (`components/admin/settings/point-settings-form.tsx`, FR-211, FR-217).

  **CONTROLLED by the form, never tab-local state.** The mode is saved configuration — it travels in
  `tenant_rule.mode` and takes effect on Apply — so `value` and `onValueChange` wire to `form`. Tabs
  holding their own selection could let the visible editor and the document being saved disagree.

  **The `Tabs` root wraps the WHOLE card.** The list belongs in the header and the editor in the
  body, and those reach `SettingsSection` as two separate props, so the root has to be an ancestor of
  both for the context to reach them.

  **What this buys:** `role="tablist"` gives arrow-key navigation between the options and announces
  which is selected. Two `aria-pressed` buttons in a `role="group"` gave a keyboard user no
  relationship between them at all.

  **What it does NOT touch:** FR-211's "a mode switch preserves what the other mode holds". Both
  branches live in one document in form state, never in the DOM, so a panel unmounting loses nothing

- [X] T431 [US4] Move the nine assertions that select these by `button` role onto `tab`
  (`point-settings-form.test.tsx`), and assert the a11y contract the old markup could not offer:
  exactly one tab selected, and the panel labelled by it.

  No acceptance spec touches these — the two `grep` hits under `__test__/specs/` are unrelated
  ("terms & conditions", `emulateNetworkConditions`)

- [X] T432 [US4] Gates: `bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`, and
  the scoped acceptance spec for this screen.

  **Ran 2026-09-10.** `bun run test:unit` — **1739 tests, 0 fail** across three consecutive clean
  runs, coverage 95.24% lines / 90.01% functions. `bun run lint --max-warnings=0` clean.
  `bun run census` — 175 client components, unchanged (no file gained or lost the directive).
  `event-admin.spec.ts` — **37 passed**.

  **The known flake recurred and was measured rather than waved past.** Two earlier runs of the unit
  suite each reported a single failure whose `(fail)` line never printed; the errors visible were
  `socket hang up` and `NEXT_NOT_FOUND`, from a test making a real network call. Three consecutive
  runs afterwards were clean. It is the same intermittent recorded in Phase 20 (`ECONNREFUSED
  ::1:3000`, `user-management.edit.test.tsx`), in files this phase does not touch — the mode
  selector fetches nothing. Recorded again because a flake seen twice in one feature is worth a
  thread to pull, and the address it dials is where to start.

  *Per AGENTS.md a scoped run is evidence about this file alone. The whole-suite run, and the
  cache-off and throttling-off modes, stay the maintainer's*


## Phase 25: The default tab variant, restyled (2026-09-10)

FR-217's tab styling, from the clarification session of 2026-09-10 (design node `2157-3128`). Story:
**US4**. Ids resume at **T433**. Styling only, in one file.

**The `line` variant MUST come out unchanged**, and that is the whole risk. `TabsTrigger` carries
`data-active:text-primary` unscoped — shared by both variants and required by FR-148/FR-166 for
`line`, whose active label matches its `bg-primary` indicator. The design wants `default`'s active
label WHITE. Repainting the trigger outright would silently drop a requirement two other screens
depend on.

**The pill already exists.** `default` draws its raised active background with the animated
`TabsPrimitive.Indicator` (`bg-accent`, `z-[-1]`, `h-[calc(100%-6px)]`), not with a background on the
trigger. This is a retint of that mechanism, not a new one.

- [X] T433 [US4] Restyle the `default` variant in `components/ui/tabs.tsx` (FR-217).

  Track: `bg-muted` → `bg-background` with `border border-border`, padding `p-1`, height content-driven
  rather than the base's `h-8`. Indicator: `bg-accent` → `bg-input`, and its inset follows the new
  padding. Trigger, scoped to `group-data-[variant=default]/tabs-list:`: `px-4 py-1.5`,
  `text-muted-foreground`, active `text-foreground`.

  **Tokens, not the drawing's hex** — staff can switch to light and near-black would render an almost
  invisible control there. Each is within ~3/255 per channel of the design.

  **Editing shadcn output is accepted here for a stated reason.** `sidebar-shell.tsx` records a fix
  rejected in `components/ui/` because the next `shadcn add` would revert it. A VARIANT is different:
  it is where design-system styling belongs, and there is nowhere else every consumer inherits from

- [X] T434 [US4] Scope the brand-active rule to `line`, and guard it
  (`components/ui/tabs.tsx`, `tenant-detail-tabs.test.tsx`, FR-148, FR-166).

  `data-active:text-primary` becomes `group-data-[variant=line]/tabs-list:`-scoped.

  **A GUARD ALREADY EXISTED, AND IT CAUGHT THIS CHANGE.** `tenant-detail-tabs.test.tsx` has asserted
  the brand-coloured active label since FR-148 — `colours the ACTIVE tab with the BRAND` — and it
  went red on the scoping, because its assertions matched the bare substring
  `dark:data-active:text-primary`, which the scoped form no longer contains. The BEHAVIOUR was
  correct throughout; the assertions were too literal for the new shape.

  **A duplicate guard was written and then removed.** One was added to `booth-detail-tabs.test.tsx`
  before noticing the tenant one — two tests over a single shared rule is maintenance for no extra
  cover. The surviving test was strengthened instead: it now asserts the variant marker and the
  SCOPED class, so a future unscoping fails rather than passing on a substring that would still be
  present

- [X] T435 [US4] Gates: `bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`, and
  the scoped acceptance spec.

  **State plainly that no gate proves this looks right.** It is colour and geometry; the suite
  asserts roles and behaviour, so every test passes whether the restyle lands correctly or not. The
  real check is the screen plus the two `line` consumers.

  **Ran 2026-09-10.** `bun run test:unit` — **1739 pass, 0 fail** across three consecutive runs.
  `bun run lint --max-warnings=0` clean. `bun run census` — 175, unchanged. `event-admin.spec.ts` —
  **37 passed**.

  **The guard was proved RED before being trusted.** The brand rule was temporarily unscoped, the
  test observed failing, and the file restored — a regression test never seen red proves nothing, and
  this one exists precisely because both screens go on rendering whether the rule is scoped or not.

  **A consistent failure was distinguished from the known flake by repetition.** Three runs failing
  identically is a regression; three runs failing intermittently is the network flake recorded in
  Phases 20 and 24. That is what separated the real `tenant-detail-tabs` break from noise


## Phase 26: The Conditions rule table, matched to the design (2026-09-10)

FR-220, from the clarification session of 2026-09-10 (design node `2157-3121`). Story: **US4**. Ids
resume at **T436**. Frontend only — no migration, no API change, no contract change.

**The one thing that must not leak is the thousands separator.** `TenantRuleCondition.Amount` is a
`decimal.Decimal` with a plain `json:"amount"` tag, so `json.Unmarshal` routes a stored string
through `decimal.NewFromString`, **where a dot is a decimal point**. A document holding `"20.000"`
prices as twenty rupiah, so every rule matches almost every sale and awards 1000× low, with nothing
raising an error. The grouping is a FIELD concern and stops at the field — see T438 for the seam
that guarantees it.

**`MULTIPLY` is deliberately untouched.** Its own drawing (`2157-3818`) shows divided affixes and
raw digits, and it keeps them. Two modes on one card formatting money differently is accepted
because the stored document is identical either way — but it means a change here must not be
"tidied" across to the other editor.

**Two existing tests WILL go red, and neither should be deleted.** The operator control stops being
a native `<select>`, which breaks `querySelectorAll("option")` in the unit test and
`selectOption(">=")` in the acceptance spec. Both assertions exist to keep the `≥`/`≤` glyphs out of
stored data (FR-213); they need re-expressing against the new control, not removing.

- [X] T436 [P] [US4] Give `UnitInput` its affix variants in
  `frontend/components/admin/settings/unit-input.tsx`, and cover them in `unit-input.test.tsx`
  (FR-220).

  Three new props, all defaulting to today's rendering so the three existing call sites are
  untouched: `affix` (`divided` default — bordered cell, `bg-muted/40`; `inline` new — affix sits
  inside the field, no divider, no fill), `size` (`default` = `h-11`; `compact` = the table row's
  shorter box), and `tone` (`default`; `primary` tints fill, border, text and the chip for the
  reward column).

  **Both treatments come from approved drawings** — Activity, Social and `MULTIPLY` show dividers at
  44px; `2157-3121` shows inline affixes at a compact height. They are different densities for a
  settings row and a table row, so the control carries both rather than one card being bent to look
  like the other.

  **`tone="primary"` is the BRAND, not a fixed pink** (FR-148). `#cb1c4f` in the drawing is the
  literal default of `--brand`, and `--primary` resolves to it inside `.staff-theme` until an event
  replaces it. It MUST NOT be `destructive` — that is the vocabulary of the refusal rendered
  directly beneath the row, and a permanently red field reads as an error.

  **`label` stays REQUIRED and the chip stays `aria-hidden`.** That rule is the reason this is a
  variant rather than a second local component: three `PTS` chips can sit on one screen and would
  announce identically, and a second copy of the rule is the one that drifts.

- [X] T437 [P] [US4] Add whole-rupiah grouping helpers beside `wholeNumberProblem` in
  `frontend/schema/points/settings.ts`, with tests (FR-220).

  A pair: group plain digits for display (`20000` → `20.000`), and strip a grouped string back to
  digits (`20.000` → `20000`). Indonesian grouping, dots only.

  **NOT `formatAmountEntry` from `schema/points/transaction.ts`.** That one renders a till amount
  with two decimal places and a comma — `20.000,00` — because a till takes cents. A rule threshold
  is whole rupiah and the design shows no decimals, so reusing it would put a decimal mark on a
  field that has no use for one. Its private `groupThousands` regex is the part worth copying, and
  copying it is cheaper than exporting a helper whose neighbours assume cents.

  **Stripping MUST remove dots only, never digits.** A strip that also dropped leading zeros would
  make an amount of `0` unreachable — and `0` is a legal threshold that `Add Rule` seeds.

- [X] T438 [US4] Wire the transaction-value field to the grouped display in
  `frontend/components/admin/settings/tenant-rule-editor.tsx` (FR-220).

  **THE CONVERSION LIVES ENTIRELY IN THE FIELD, and that placement is the requirement.** The input's
  `value` is `group(state)` and its `onChange` is `strip(next)`. Form state, `settingsProblems`, the
  `dirty` comparison and the save payload all keep holding plain digits and none of them changes.

  **Why not parse at submit.** Holding the grouped string in form state would put a locale format
  inside the value that `dirty` compares, that the validator regex tests
  (`^\d+(\.\d{1,2})?$` reads a dot as a decimal point and would reject `20.000` outright), and
  that one forgotten path could carry to the server. Converting at the field means there is no path
  from the screen to the wire that carries a dot — the property is structural rather than
  maintained.

  **Grouping applies to ENTRY, not only to render.** Typing `20.000` must be accepted; a field that
  reformats on blur but refuses a dotted keystroke fights the person typing into it.

- [X] T439 [US4] Replace the native operator `<select>` with the project's `Select` in
  `frontend/components/admin/settings/tenant-rule-editor.tsx` (FR-220).

  Trigger and list both show the comparison glyph beside its label — `> Greater Than`,
  `≥ Greater or Equal` — from the existing `OPERATOR_LABELS` map.

  **`SelectValue` needs a render child.** Base UI renders the raw VALUE by default; without one the
  trigger reads `>=` instead of its label. This repo shipped a UUID on screen for two specs from
  exactly this, and `booth-form.tsx` and `activity-base-points-card.tsx` both already carry the fix.

  **The stored value stays the ASCII symbol** (FR-213). The glyph is presentation and MUST NOT reach
  `tenant_rule` — a confusable character inside a stored operator matches nothing on the server and
  is invisible in a diff.

  **The accessible name moves from a listbox to a combobox.** `aria-label={`Rule N operator`}` goes
  on the trigger, so queries change from a labelled `<select>` to
  `getByRole("combobox", { name: … })`. That is what breaks the two tests named above.

- [X] T440 [US4] Rebuild the rule table's structure in
  `frontend/components/admin/settings/tenant-rule-editor.tsx` (FR-220).

  - **Header always shown** — Operator, Transaction Value (Rp), Reward Points — above a rule set of
    any size. With no rules the header STANDS and the empty explanation (FR-214) sits beneath it.
    Today the header is replaced by the empty text, which reads as a table that failed to load.
  - **Each rule is its own bordered card**, taking a `primary` outline on `focus-within`.
    Presentation only: it carries no validation meaning, and a refusal still renders as text beneath
    its row prefixed `Rule N:`. The drawing's outlined row is the one with its dropdown OPEN and its
    trigger identically outlined, which is what identifies it as focus rather than as invalid.
  - **An arrow between the value and the reward**, `aria-hidden`, in its own fixed cell.
  - **Header and rows scroll horizontally together** inside one `overflow-x-auto` container sharing
    a `min-w`. The fixed columns need ~476px before the value field gets anything, so wrapping would
    leave column headings sitting above the wrong controls — silently, which is worse than a
    scrollbar.
  - **Add Rule keeps `w-full`** (already applied by hand) and takes the drawing's dashed border.

  **Watch `max-lines`.** The file is ~250 lines and this adds a row card, a select and two affixed
  fields. If it crosses 500, extract `ConditionsEditor` to its own `conditions-editor.tsx` rather
  than trimming comments — the seam is real, and Phase 23 recorded that trimming prose to satisfy
  the rule costs reasoning that is expensive to recover.

  **DONE. The component landed at 377 lines — but the rule bit somewhere else.**
  `point-settings-form.test.tsx` crossed 500 by ONE line once the grouping guard was added, and it
  was split by subject rather than trimmed: `point-settings-form.tenant.test.tsx` now owns the mode
  selector and the rule table, the original keeps rendering, save, discard, validation, the award
  limit and the reset period. 289 and 298 lines.

  **The scaffolding is duplicated on purpose.** Hoisting it into a fixture module would put a
  `mock.module` call in a file with no test of its own — and `mock.module` replaces a module for the
  whole test PROCESS, so a shared mock's failures surface in whichever neighbour imports it next,
  far from the file that caused them. Sixty lines of setup is the cheaper cost

- [X] T441 [US4] Re-express the operator assertions and cover the new structure in
  `frontend/components/admin/settings/tenant-rule-editor.test.tsx` (FR-213, FR-220).

  **The closed-operator-set assertion MUST SURVIVE, in a new form.** It reads
  `querySelectorAll("option")` today and exists to prove the stored values are ASCII while the
  labels carry `≥`. Base UI renders its list in a portal, so the test opens the trigger and reads
  the options — the property is unchanged and only the reach changes. Deleting it would drop the
  one guard standing between a confusable glyph and the database.

  New coverage: the header is present with an EMPTY rule list and the empty text sits below it; a
  dotted amount is accepted and reported to `onChange` as plain digits; the reward field carries the
  `primary` tone rather than `destructive`.

  **A THIRD GUARD EXISTED AND THIS PHASE MISSED IT.** `point-settings-form.test.tsx` carried
  `sends the ASCII operator, not the glyph it renders`, which drives the same control through
  `selectOptions` and asserts the SAVE PAYLOAD — the most valuable of the three, because it is the
  boundary the value actually crosses. It surfaced from the full unit run rather than from the plan,
  which is the argument for running the whole tier before believing a scoped pass. It was rewritten
  the same way and joined by a companion asserting a grouped threshold reaches the payload as
  `20000`.

  **The first rewrite of the editor test was WRONG, and the reason is worth keeping.** It read the
  ASCII value off `data-value` on the rendered option. Base UI keeps the value INTERNAL — an option
  carries `role`, `aria-selected` and nothing else — so the attribute was `null` five times over.
  The fix is not a different attribute: it is to CHOOSE an option and assert what the callback
  reports, which exercises the path the stored document travels rather than a marker beside it.

  **Two assertions in the new tests were also wrong before they were right**, both by over-reaching:
  a check that the reward field's markup contains no "destructive" matched the shared `Input`'s own
  `aria-invalid:border-destructive` — a CONDITIONAL class present on every correct control — and had
  to be scoped to the wrapper this component actually paints

- [X] T442 [US4] Drive the operator through the new control in
  `frontend/__test__/specs/point-settings.spec.ts` (FR-220).

  `selectOption(">=")` works only on a native `<select>` and will fail as a locator error, not as an
  assertion — so it reads like a missing element rather than a changed control. Replace with opening
  the row's combobox and clicking the option by its label, scoped to `activePanel(page)` for the
  reason that helper already records.

  **The scenario's meaning does not change**: two rules, highest match wins, `150000` → `500` and
  `50000` → `20`. This is a change of reach, not of subject — the chain from screen to priced sale
  is exactly what Phase 26 must not break.

- [X] T443 [US4] Gates: `bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`,
  `bun run typecheck:e2e`, and the scoped acceptance spec.

  **`bun run census` should report NO change.** Nothing here gains or loses `"use client"`: the
  editor and `UnitInput` both carry it already, and any new sub-component is private to a file that
  does. A census diff means a boundary moved by accident.

  **Prove the grouping seam rather than trusting it.** The check that matters is that no dot reaches
  the wire: save a rule typed as `20.000` and read the stored document back, asserting `"20000"`. A
  screen that displays correctly and stores `"20.000"` passes every other gate in this list.

  Run only this feature's specs — the full suite and the cache-off / throttling-off modes are the
  maintainer's (Principle VIII, "Who runs what").

  **Ran 2026-09-10.** `bun run test:unit` — **1755 pass, 0 fail** across 226 files.
  `bun run lint --max-warnings=0` clean. `bun run typecheck` and `bun run typecheck:e2e` clean.
  `bun run census` — **175, unchanged**, as predicted. `point-settings.spec.ts` — **5 passed**.

  ─────────────────────────────────────────────────────────────────────────────
  **THE SEAM WAS PROVED RED, AND IT FAILED SOMEWHERE ELSE THAN EXPECTED.**

  `ungroupRupiah` was temporarily neutered to a passthrough so a grouped value would reach form
  state. The scenario went red — but NOT on the read-back assertion. Form state held `"100.000"`,
  and `wholeNumberProblem`'s `^\d+(\.\d{1,2})?$` refuses three decimal places, so `ready` was
  false, **Apply Changes stayed disabled**, and the click timed out. The payload never formed.

  That is a better outcome than the one designed for, and the reason generalises: EVERY grouped
  value ends in a three-digit group, so the existing validator refuses all of them rather than
  some. The local validation is a real second line of defence against this specific defect, which
  was not the intention when it was written.

  **The read-back assertion is still worth its two lines**, and its role is now clear: it is what
  catches a leak if that regex is ever relaxed — a change nobody would connect to tenant pricing.
  It also disambiguates a failure. A wrong award alone cannot distinguish "the grouping leaked"
  from "the pricing is wrong", and those are repaired in different files.

  The file was restored and verified byte-identical to the pre-experiment copy, and the suite
  re-run green afterwards.
  ─────────────────────────────────────────────────────────────────────────────

  **What no gate here proves.** The scoped pass is evidence about this feature and nothing else, and
  the visual match itself is unverified by any test — colour, geometry and the horizontal scroll are
  read by a person or not at all


## Phase 27: Visitor History, read-only (2026-09-10)

FR-221, from the clarification session of 2026-09-10 (design node `1254-6114`). Story: **US6**. Ids
resume at **T444**. **No migration, no `SCHEMA.md` change, no new route, no new permission, no new
dependency, no new component.** One query gains a join, one screen is rebuilt on a component that
already exists, and one dialog plus one wire field are deleted.

**This phase is mostly DELETION, and that is the unusual part.** Every phase since 20 added a
surface; this one removes two. `AdjustDialog` goes, the per-row proof button goes, and neither
capability is lost — `POST /admin/points/adjust` and `GET /admin/ledger/:id/proofs` keep their
routes, their permissions and their refusals. What changes is who offers them: the tenant Overview
and the booth Activity list already do (FR-184, FR-186, FR-094).

**The screen has NO acceptance coverage today, and that cuts both ways.** `grep` for a `goto` at
`/admin/ledger` across `__test__/` returns nothing; only the API is exercised
(`event-admin.spec.ts:826, 848, 863` and `:451`). So the deletions break no test — and the rewrite
is unguarded until T444 and T455 give it its first scenarios. Do not read a green suite mid-phase as
evidence the screen works.

**Three traps, each of which leaves the screen looking correct.**

1. **`ListEventLedger` and `CountEventLedger` drift.** The search predicate lives in BOTH. Change one
   and the header counts rows the list will not serve — the pager offers pages that come back empty.
   It presents as a paging bug, appears only when the box has text in it, and the queries' own
   comment already warns about exactly this.
2. **`manualPagination`.** Building on bare `DataTable` instead of `ServerDataTable` pages the page
   the server already chose: 8 rows of 8, under a pager claiming 50.
3. **The `email` search parameter is NOT the search box.** It is an EXACT filter a link sets when an
   admin opens one visitor, deliberately separate from `query` (`ledger.go:29-34`). It has no control
   on this screen and never did. Deleting it alongside `AdjustDialog` — which is the only other thing
   on the page that reads `email` — silently breaks the one path that opens a single visitor's
   history, and nothing on the page looks different.

- [X] T444 [US6] Write the search scenario and confirm it RED in
  `frontend/__test__/specs/event-admin.spec.ts` (FR-174, FR-221).

  **THIS TASK COMES FIRST AND MUST GO RED BEFORE ANY QUERY CHANGES.** Principle VIII: a regression
  test never seen red proves nothing, and this is a deliberate behaviour change, so the discipline
  applies in its specific form.

  Arrange a visitor whose `attendees.username` is distinctive and an adjustment whose `reason`
  carries a distinctive word. Assert: searching the **username** returns their movements; searching
  the **reason word** returns **nothing**.

  Against today's code the first assertion fails (username is not selected, let alone matched) and
  the second fails the other way (reason IS matched). Record both failures before moving on —
  authored after T445, this scenario passes without ever having observed the change.

  Use the existing `CLIENT_SUBNETS` entry **22** for this file. No new entry.

- [X] T445 [US6] Add the username join and change the search predicate in BOTH ledger queries in
  `backend/internal/points/queries/points.sql`, then `sqlc generate` (FR-174, FR-221).

  `ListEventLedger` gains the `attendees.username` lateral subquery **already used three times in
  this file** — the leaderboard, the booth Activity list and the tenant sales list — selecting
  `COALESCE(h.username, '')::text AS username`. Copy that shape; do not invent a fourth. The
  `COALESCE` is what keeps sqlc typing the column non-nullable, and an address with no attendee row
  must render as an empty string rather than fail to scan.

  The predicate changes from `email OR reason` to `email OR username`, and
  **`CountEventLedger` takes the identical change in this same edit** (trap 1). The queries sit
  beside each other precisely so this is one edit; splitting it across two tasks is how they drift.

  `pointssql/points.sql.go` is **regenerated, never hand-edited**.

- [X] T446 [US6] Carry the row shape through in `backend/internal/points/ledger.go` (FR-221).

  `LedgerRow` gains `Username string` and **loses `HasProof`** — the field and the
  `row.TransactionID.Valid` that fills it at line 118.

  **Rewrite the `LedgerFilter.Query` comment.** It currently says the free-text search is *"the
  visitor's address or the reason an admin typed (spec 027 FR-174)"*. That sentence becomes false in
  T445 and it is exactly the kind of comment the next reader trusts over the SQL. `Email` stays an
  EXACT filter and its comment stays true — do not collapse the two.

  Leave the `HasProof` doc-comment's reasoning about short-lived credentials where it belongs: on
  `ProofsForEntry`, which is untouched and still serves the tenant Overview.

- [X] T447 [US6] Move the wire shape in `backend/internal/points/handler.go` (FR-221).

  The ledger response struct gains `username` and **drops `has_proof`** — the field at line 658 and
  its mapping at 693. `entryProofs`, its route registration at line 621, and `POST /admin/points/adjust`
  are **untouched**.

  **`balance_after` STAYS**, though this screen stops rendering it. Research Decision 15: remove the
  field that implies a CONTROL, keep the field that states a FACT. `has_proof` exists only to say
  whether a button should be drawn; `balance_after` is a ledger fact (FR-104) and the reconciliation
  anchor (FR-106).

- [X] T448 [P] [US6] Cover the join and the predicate in `backend/internal/points/ledger_test.go`
  (FR-174, FR-221).

  Remove the `HasProof` assertion at line 265. Add: an entry whose email HAS an attendee row renders
  the username; one that does NOT renders `""` and does not error; the search matches a username;
  and — the case that earns its keep — the search **no longer** matches a reason.

  **Assert the count and the list agree** under a search that narrows, across more than one page.
  That is the only unit-level guard against trap 1, and it is cheaper here than in the browser.

- [X] T449 [P] [US6] Move `LedgerEntry` in `frontend/types/points/admin.ts` (FR-221).

  Gains `username: string`, loses `has_proof`. `ProofLink` **stays** — `receipt-dialog.tsx` and
  `tenant-sales-table.tsx` both still use it. `balance_after` stays (T447).

- [X] T450 [P] [US6] Delete the adjustment surface: `frontend/components/admin/ledger/adjust-dialog.tsx`,
  its test, and `adjustBalance` from `frontend/services/admin/ledger.ts` (FR-221).

  **`adjustBalance` dies; `proofsForEntry` LIVES.** Verified, and they go opposite ways:
  `adjustBalance`'s only caller is `adjust-dialog.tsx`, so it goes along with `AdjustInput`,
  `AdjustResult` and its cases in `services/admin/ledger.test.ts`. `proofsForEntry` has a **second**
  caller at `tenant-sales-table.tsx:64` — `receipt-dialog.tsx` receives `proofs` as a prop and
  fetches nothing itself — so it stays exactly where it is.

  **Leave it in a file named for the ledger.** The module is named after the endpoint
  (`/admin/ledger/:id/proofs`), not after the screen that calls it; moving it to a tenant-shaped
  path would make the next reader look for a second proofs route.

- [X] T451 [US6] Rebuild `frontend/components/admin/ledger/ledger-table.tsx` on `ServerDataTable`
  (FR-221).

  **`booth-activity-table.tsx` is the template**, not a resemblance that happened: `createColumnHelper`,
  `enableSorting: false` on every column, `initialsOf` for the avatar, `emptyContent` for the empty
  state. Use `ServerDataTable`, never bare `DataTable` (trap 2).

  Six columns in the drawn order — `TIME`, `USERNAME` (initials avatar beside the handle), `EMAIL`,
  `ACTIVITY`, `CREATED BY`, `POINTS`.

  - **`ACTIVITY` is `source` relabelled**: `TENANT_SALE` "Shopping", `BOOTH_AWARD` "Game",
    `ADMIN_ADJUSTMENT` "Adjustment". The existing `SOURCE_LABELS` map is the right shape with the
    wrong words. **No "Story"** — no source produces it.
  - **The muted second line in that same cell, and NOT on every row.** A sale shows the applied rule
    (`applied_step_amount` / `applied_points_per_step`, US6 scenario 5); an adjustment shows its
    `reason` (US6 scenario 8); a booth award shows **the label alone**. Rendering it unconditionally
    looks correct against any single-source fixture — see T453.
  - **`CREATED BY` is `created_by`**, the staff member's full name. Never the organisation.
  - **`POINTS`** renders the signed delta in the brand accent (`text-primary`), **never
    `destructive`** — a negative delta is an ordinary correction, not a refusal.

  Everything the proof button brought goes with it: the `useState`, the `useTransition`, the
  `StatusAlert` and the `proofsForEntry` import. **Keep the file's header comment about no monetary
  figure** — it is still true and still load-bearing, and the applied rule now shown is configuration
  an admin typed rather than any sale's amount.

- [X] T452 [US6] Rebuild the page at
  `frontend/app/(admin)/admin/(workspace)/ledger/page.tsx` (FR-221).

  It stays a **server component** — the filters live in the address, which is what keeps the read on
  the server and a filtered view shareable. Remove the `AdjustDialog` import and element, the
  `mx-auto w-full max-w-3xl` wrapper (admin pages fill the workspace, 2026-09-04), the standalone
  `SearchParamInput` and `ListPagination`, and the `{page.total} movement(s)` line — the pager
  already says "Showing 1 to 8 of 50 entries".

  The search box moves into the table's `header` slot as `SearchParamInput` with the placeholder
  **"Search by name or email"** (FR-174). `PageHeading` keeps the title **Visitor History**.

  **`readListPage`'s `email` parameter STAYS** (trap 3). It is not the search box and has no control
  of its own; removing it breaks the link that opens one visitor's history and changes nothing
  visible.

- [X] T453 [P] [US6] Rewrite `frontend/components/admin/ledger/ledger-table.test.tsx` (FR-221).

  New coverage: the six columns and their order; the three `ACTIVITY` labels; the empty state.

  **The assertion that earns its keep puts all three row types on one page** and asserts the sale
  shows its applied rule, the adjustment shows its reason, and the booth award shows **neither**. A
  second line rendered unconditionally passes every single-source fixture.

  Assert also that **no adjust control and no proof action** render — the absence is the requirement,
  and an absence nothing asserts is a regression waiting to be re-added.

- [X] T454 [P] [US6] Update the census in `frontend/AGENTS.md` (FR-221).

  `adjust-dialog.tsx` **leaves** the `components/admin/ledger/` block with the file.
  `ledger-table.tsx` **stays** but its justification changes: it no longer holds state or a
  transition, and what earns `"use client"` is the render functions in its column definitions, which
  cannot cross the server boundary. **`leaderboard-table.tsx`'s entry already records exactly that
  transition** — follow its wording.

  `scripts/check-census.mjs` exits non-zero on disagreement, so this is not optional.

- [X] T455 [US6] Give the screen its remaining acceptance scenarios in
  `frontend/__test__/specs/event-admin.spec.ts` (FR-221).

  This is the screen's **first** UI coverage. Arrange one page holding a tenant sale, a booth award
  and an admin adjustment, then assert:

  - the six columns, in order, with the page-size selector and "Showing 1 to N of M entries";
  - the three activity labels, and **no "Story"** anywhere;
  - the second line on the right rows only — applied rule on the sale, reason on the adjustment,
    neither on the award;
  - **no adjust control, no proof action, no row action of any kind**;
  - the empty state, under a filter that matches nothing;
  - **no money on any row** (FR-090, Principle XI).

  Confirm separately that the reversal paths still work where they moved to — a sale voided on the
  tenant Overview, an award removed on the booth Activity list — and that
  `POST /admin/points/adjust` still answers with its refusals intact (FR-110 to FR-114). The
  capability kept its endpoint and lost only its screen; a test that does not say so leaves the next
  reader unsure whether it was deleted.

  Quickstart scenarios **17 to 19** are the manual form of these checks.

- [X] T456 [US6] Gates: `cd backend && ./scripts/test.sh ./internal/points/...`, then
  `cd frontend && bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`,
  `bun run typecheck`, `bun run typecheck:e2e`, and the scoped acceptance spec.

  **The Go tier and the acceptance tier MUST NOT run at the same time.** Both point at
  `ticketing_test` on 5433, and every database-backed Go package truncates that schema on setup.
  Starting `test.sh` during a browser run deletes the seeded admin mid-run and produces ~18 failures
  across unrelated specs, all dying at sign-in in ~250ms — which reads like a broken component, not a
  missing fixture.

  **`bun run census` should report a CHANGE this time**, unlike Phase 26: a file leaves the client
  tree. A census that reports no change means T454 was skipped or the deletion did not land.

  **Kill anything listening on `3100`, `8100`, `8101` and `8102` first.** `reuseExistingServer` is on
  outside CI, so a stale process is silently adopted with no piped output — and `8102` is the one
  that gets forgotten.

  Run only this feature's specs. The full suite, and the cache-off and throttling-off modes, are the
  maintainer's (Principle VIII, "Who runs what") — a scoped pass is evidence about this feature and
  nothing else.

  **What no gate here proves:** the visual match. Column widths, the accent on the points figure and
  the avatar geometry are read by a person or not at all.

  **Ran 2026-09-10.** Go tier `./scripts/test.sh ./...` — **exit 0, 0 failures**, run with no browser
  run in flight. `bun run test:unit` — **1740 pass, 0 fail** across 225 files, coverage 95.40% lines /
  90.20% functions, both above their floors. `bun run lint --max-warnings=0` clean, `bun run
  typecheck` and `typecheck:e2e` clean. `event-admin.spec.ts` — **42 passed**, including the four new
  Visitor History scenarios. `booth-management`, `tenant-pos` and `staff-rbac` — **33 passed**; run
  because all three read the ledger endpoint whose response shape moved, and none of them asserted
  `has_proof`.

  **`bun run census` reported 175 → 174, the predicted change.** A file left the client tree.

  ─────────────────────────────────────────────────────────────────────────────
  **THE RED-FIRST STEP FOUND SOMETHING THE PLAN DID NOT PREDICT.**

  T444 went red on assertion 1 — searching a username returned nothing — and Playwright stops at the
  first failed expect, so assertion 3 (the reason case, the one the plan called the assertion that
  earns its keep) was never observed failing. Assertions 1 and 2 were temporarily commented out and
  the spec re-run to watch assertion 3 go red on its own: `Zebracrossing` returned **1 row**, matched
  through `reason`, exactly as predicted. The file was then restored and verified **byte-identical**
  to the pre-experiment copy.

  Worth keeping as a general point: **a multi-assertion regression test only proves the assertion that
  fires first.** The others are unobserved until something makes them fire, and in a fails-first
  discipline that is the difference between a guard and a hope.
  ─────────────────────────────────────────────────────────────────────────────

  **Two mistakes this increment actually made**, both caught by the gates rather than by review:

  1. **`awardAtBooth` takes a ticket ID, not the ticket CODE the gate scans.** Passing the code
     returned `400` from a helper three scenarios shared, so all three failed in setup and none of
     them reached an assertion about the screen. `ticketIdFor(code)` is the bridge, and
     `booth-management.spec.ts`'s `awardOnce` already showed the shape.
  2. **"Visitor History" is a heading TWICE** — the top bar's `h2` and the page's `h1`, which is what
     the design draws. An unscoped `getByRole("heading")` is a strict-mode violation, and it reports
     as *waiting for* the element, which reads like the heading is missing rather than doubled.
     Scoped to `{ level: 1 }`.

  **What no gate here proved, restated because it did not change:** the visual match. Column widths,
  the accent on the points figure and the avatar geometry are read by a person or not at all. Nor is
  the whole-suite run, the cache-off mode or the throttling-off mode evidence anything here — those
  are the maintainer's (Principle VIII, "Who runs what").


## Phase 28: The Admin workspace lands on the leaderboard (2026-09-10)

FR-222, from the clarification session of 2026-09-10. Story: **US1** — a landing destination is
sign-in routing, which is what that story owns. Ids resume at **T457**. **Frontend only — one source
line, seventeen test assertions, no migration, no API change, no contract change, no new component.**

**The source change arrived BEFORE the requirement, which is the whole reason this phase exists.**
The redirect was edited in the working tree, and nothing in the spec described the destination — so
there was no requirement to change alongside it, and the drift surfaced as seventeen acceptance
failures instead. FR-222 is that requirement arriving late; the tests are the cleanup.

**Seventeen assertions restate one global fact**, which is why a one-line edit broke seventeen tests.
The clarification session offered two ways out — relaxing the sixteen incidental ones behind a single
dedicated scenario, or teaching `signInAs` a per-workspace default — and **both were declined in
favour of the mechanical repoint** (session 2026-09-10). The consequence is recorded rather than
discovered later: the next change of this landing breaks the same seventeen the same way.

**They fail as TIMEOUTS, not as assertions.** `signInAs` ends in `waitForURL`, so a stale landing
regex spends 30 seconds per scenario and reports a wait rather than naming the URL it got. Sixteen of
those in one file reads like the app hung.

- [X] T457 [US1] Repoint the workspace root redirect to `/admin/leaderboard` in
  `frontend/app/(admin)/admin/(workspace)/page.tsx` (FR-222).

  A REDIRECT, not a second copy of the leaderboard: two routes rendering one screen drift, and the
  address someone bookmarks should be the one they end up on. The root is a signpost — a role owns a
  PREFIX, not a screen.

  **The file's own comment stays true and must not be trimmed.** It records why the page exists at
  all: the prefix once resolved to nothing and an admin was shown a 404 immediately after a
  successful sign-in, on three of the five workspaces. That is the failure this one line prevents,
  and it is not obvious from a one-line function.

  *Done in the working tree before this phase was written.*

- [X] T458 [US1] Repoint the seventeen landing assertions across
  `frontend/__test__/specs/{event-admin,user-management,booth-management,point-settings}.spec.ts`
  (FR-222).

  `"/admin", /\/admin\/tenants/` → `"/admin", /\/admin\/leaderboard/`. Eight in `event-admin`,
  five in `user-management`, two each in `booth-management` and `point-settings`.

  **`staff-rbac.spec.ts:116` MUST NOT be repointed.** It signs a booth operator in at `/admin` and
  expects `/game-master` — that asserts FR-037's refusal to serve a workspace the role does not own,
  which is a redirect OUT rather than a landing. A blanket search-and-replace over `"/admin"` would
  take it; anchoring on the full `"/admin", /\/admin\/tenants/` pair does not.

- [X] T459 [US1] Rewrite the ONE scenario whose subject is the landing itself, in
  `frontend/__test__/specs/event-admin.spec.ts` (FR-222).

  **Sixteen of the seventeen `goto` somewhere else on the very next line** and treat where they
  landed as incidental. Exactly one did not: `"an admin signs in and reaches their own event's
  tenants"` signed in and asserted a TENANT LINK was visible. Repointing its regex alone would have
  left it landing on the leaderboard and then hunting for a tenant row — green on the wait, red on
  the assertion, for a reason that reads like a broken tenants list.

  It becomes `"an admin signs in and lands on the leaderboard"` and asserts TWO things where it
  asserted one:

  - the leaderboard's `h1` **renders** — a redirect to a route that then fails still leaves the
    address bar looking correct, so the URL alone is not evidence;
  - the rail still reaches **Tenant Management** (FR-218), which is what the old tenant assertion was
    really standing in for.

  ─────────────────────────────────────────────────────────────────────────────
  **BOTH NEW ASSERTIONS WERE OBSERVED RED AGAINST THE OLD REDIRECT (2026-09-10).**

  Recorded because this scenario was written AFTER the destination had already moved, which is the
  one condition Principle VIII's fails-first discipline exists to prevent: an assertion authored
  after a change can pass without ever having proved it. The seventeen repointed assertions were red
  on arrival — the source edit preceded them — but these two were not, so they were proved
  deliberately, in two runs because **one run can only ever observe the assertion that fires first.**

  *Run A* — `page.tsx` flipped back to `redirect("/admin/tenants")`. The URL wait failed, and the
  navigation log named the old behaviour outright rather than leaving it inferred:

  ```
  TimeoutError: waitForURL: Timeout 30000ms exceeded.
    navigated to "http://localhost:3100/admin"
    navigated to "http://localhost:3100/admin/tenants"
  ```

  *Run B* — redirect still flipped back, and the scenario's URL wait temporarily relaxed to
  `/\/admin\/tenants/` so execution could reach past it. The `h1` assertion then failed on its own:
  `getByRole('heading', { name: /leaderboard/i, level: 1 })` — **element(s) not found**. That is the
  assertion doing the work the URL cannot: a redirect into a route that then fails still leaves the
  address bar looking correct.

  Both files were restored and verified **byte-identical** to their pre-experiment copies, and the
  scenario re-run green.

  **The third assertion — the Tenant Management rail link — is NOT expected to go red**, and did not
  need to. The rail is identical on every admin screen (FR-218), so it passes against either
  destination. It guards the rail disappearing, not the landing moving, and conflating the two would
  be reading more from a green than it can carry.
  ─────────────────────────────────────────────────────────────────────────────

- [X] T460 [P] [US1] Correct the stale landing sentence on T320 in
  `specs/027-event-rbac-visitor-points/tasks.md` (FR-222).

  T320 told the next reader that `signInAs` "must wait for `/admin/tenants` since `/admin` is a
  prefix that redirects". **That sentence is GUIDANCE TO COPY**, on a completed task, offered as the
  nearest pattern for a browser-driven admin scenario — so a stale destination there does not sit
  quietly being wrong, it propagates into the next scenario somebody writes. Corrected in place with
  a note saying what it used to say.

- [X] T461 [US1] Gates: `bun run test:unit`, `bun run lint --max-warnings=0`, `bun run census`,
  `bun run typecheck`, `bun run typecheck:e2e`, and the five affected acceptance specs.

  **`staff-rbac.spec.ts` runs even though nothing in it changed.** It is the file holding the one
  `/admin` sign-in that must NOT have moved, so running it is what proves T458 anchored correctly
  rather than catching the redirect-out case.

  **`bun run census` should report NO change.** Nothing here gains or loses `"use client"` — the
  workspace root is a server component and stays one.

  **Ran 2026-09-10.** `event-admin` + `user-management` + `booth-management` + `point-settings` +
  `staff-rbac` — **85 passed**. `bun run test:unit` — **1740 pass, 0 fail** across 225 files,
  coverage 95.28% lines / 89.94% functions, both above their floors. `lint --max-warnings=0`,
  `typecheck` and `typecheck:e2e` clean. `census` — **174, unchanged**, as predicted.

  *The coverage figures moved a fraction from Phase 27's run (95.40 / 90.20). That is the unused-import
  removal in `services/admin/ledger.test.ts` from T450, not anything in this phase — a reminder that
  a coverage delta is not by itself evidence about the change that happened to be in flight.*

  **What no gate here proves:** that the leaderboard is the RIGHT landing. Every assertion in this
  phase pins the destination the requirement names; whether an admin would rather see it first is a
  product judgement no test can hold.


## Phase 29: Adjustment moves to the leaderboard (2026-09-10)

FR-223, which also amends **FR-111** (reason `MAY` → `MUST`) and reverses part of **FR-221**.
Story: **US6**. Ids resume at **T462**. **No migration, no new route, no new permission, no new
field, no `SCHEMA.md` change.**

**This reverses a decision taken earlier the same day.** Phase 27 deleted `AdjustDialog` and recorded
the capability as deliberately screenless. The objection that justified it is NOT withdrawn — *"a
free-hand balance edit detached from the sale or award that went wrong is the one correction nothing
can be checked against"* — what changed is **where the edit sits**. On the leaderboard it is attached
to the number an admin is disputing. **Visitor History gets nothing back** and stays read-only.

**The delta model is what keeps this small.** An earlier draft had the dialog set a NEW TOTAL (design
node `1568-31132`); withdrawn — research Decision 17 records the four problems it created. What is
stored is exactly what the admin typed, signed. `POST /admin/points/adjust` already takes
`{email, delta, reason}`, so the endpoint gains **one refusal and nothing else**.

**Four traps, one of which is a decision rather than a mistake.**

1. **The `+` default is an ACCEPTED EXPOSURE — do not silently "fix" it.** The selector defaults to
   `+` by decision, against the recommendation. An admin meaning to deduct 500 who does not touch it
   ADDS 500: a 1,000-point error carrying a valid author and reason, indistinguishable in the ledger
   from a deliberate entry. It is recorded in the spec as accepted. A later change may revisit it;
   this phase must not.
2. **The value box refuses a minus sign.** Sign comes from the selector and nowhere else — `−` with
   `-5` has two readings and no defensible one.
3. **A closed window leaves the board unmoved, and that is CORRECT.** The entry carries today's time;
   a window that ended excludes it. It MUST NOT be backdated: `ranking.go:43` uses `LastAt` as
   FR-129's tie-break, so a window-end stamp hands that visitor the latest possible in-window instant
   and loses them every tie.
4. **`event-admin.spec.ts` already sends `reason: ""` to this endpoint** — written in T455 to prove
   the capability survived FR-221. It starts returning 400 the moment T463 lands. It asserts a real
   rule, so it is REPOINTED, not deleted — see T462.

- [X] T462 [US6] Assert a BLANK reason is refused, and confirm it RED, in
  `frontend/__test__/specs/event-admin.spec.ts` (FR-111, FR-223).

  **FIRST, AND BEFORE T463.** This is a deliberate behaviour change to a call the suite already
  makes, so the fails-first discipline applies in its specific form: today `reason: ""` returns
  **201**, so an assertion that it is refused fails now and passes after the handler changes. Written
  afterwards it would pass without ever having proved anything.

  T455's existing call is the one to convert — it sends `reason: ""` to prove the endpoint survived
  FR-221, which is still worth asserting. It becomes two calls: a blank reason refused **400** naming
  the `reason` field, and a real reason accepted **201**.

- [X] T463 [US6] Refuse a blank or whitespace-only reason in
  `backend/internal/points/handler.go` (FR-111, FR-223).

  Beside the existing zero refusal, naming the `reason` field so it lands on the input rather than in
  a banner — the shape `WithData(map[string]string{"delta": …})` already uses.

  **Do NOT edit the comment above it.** *"Note what is NOT checked: magnitude, sign, or a cap. FR-110
  is explicit that there is none"* stays true: a required reason is not a cap, and FR-110's
  unrestricted magnitude is untouched.

- [X] T464 [US6] Correct `AdjustRequest.Reason`'s doc comment in
  `backend/internal/points/ledger.go` (FR-111).

  It describes the reason as optional. That becomes false in T463, and it is the comment the next
  reader trusts over the handler.

- [X] T465 [P] [US6] Cover the refusal in `backend/internal/points/handler_test.go`
  (or the package's existing handler-level test file) (FR-111).

  A missing reason, an empty string and a whitespace-only string are all refused; a real reason still
  commits; **zero is still refused independently**. The last one matters because both refusals live
  in the same function and one can swallow the other.

- [X] T466 [US6] Add the server action at
  `frontend/services/points/adjust-visitor-points.ts` (FR-223).

  **Beside `reverse-booth-award.ts`, NOT back in `services/admin/ledger.ts`.** `adjustBalance` was
  deleted from that module in T450, and the module is named for the `/admin/ledger/:id/proofs`
  endpoint it still serves for the tenant Overview. Putting a points write back into a file named for
  the ledger read is how the next reader concludes Visitor History writes again.

  It composes the signed delta from a direction and a positive amount, and refuses to send a blank
  reason rather than relying on the server to say no.

- [X] T467 [US6] Build the dialog at
  `frontend/components/admin/leaderboard/adjust-points-dialog.tsx` (FR-223).

  A `+`/`−` selector **defaulting to `+`** (trap 1), a value box holding a POSITIVE number only
  (trap 2), a **required** Reason field, and Cancel/Save. Save is disabled — or refused with the
  message on the field — while the reason is blank or the value is not positive.

  *(PRESENTATION SUPERSEDED by Phase 30, 2026-09-10: the design was redrawn and the dialog gains a
  current-points line, two labelled fields, "Plus (+)"/"Minus (−)" wording, placeholders and a
  multi-line reason. **The model above is unchanged** — the typed number is still a delta and the
  reason is still required at both layers.)*

  It names the visitor it is about, by the handle the board shows. A page of identical dialogs is
  indistinguishable to a screen reader otherwise, and the one thing a reader must be sure of before
  pressing Save is **whose** points are about to move.

- [X] T468 [US6] Add the `···` row menu carrying Adjust to
  `frontend/components/admin/leaderboard/leaderboard-table.tsx` (FR-223, node `1568-30759`).

- [X] T469 [US6] Add the **pencil** to each of the three cards in
  `frontend/components/admin/leaderboard/leaderboard-podium.tsx` (FR-223).

  **The design does not draw this and it is a deliberate addition.** Node `1568-30759` puts the
  control on table rows only, which would leave the three visitors most likely to be disputed as the
  three an admin cannot correct. Nothing but T473's scenario keeps it from being dropped later as
  "not in the design".

- [X] T470 [US6] Wire the dialog's open state in
  `frontend/components/admin/leaderboard/leaderboard-view.tsx` (FR-223).

  One dialog owned here, opened by either child, rather than one per row and one per podium card.

- [X] T471 [P] [US6] Unit tests for the dialog and both placements —
  `adjust-points-dialog.test.tsx`, `leaderboard-table.test.tsx`, `leaderboard-podium.test.tsx`.

  The assertions that earn their keep: `−` with 500 sends **-500** (not +500 — the `+` default means
  an omitted click produces the opposite entry, and every other test passes against a control stuck
  on `+`); a blank reason blocks Save; a minus sign in the value box is refused.

- [X] T472 [P] [US6] Update the census in `frontend/AGENTS.md` (FR-223).

  This phase **ADDS** client components. A census reporting no change means a step was skipped —
  the inverse of Phase 27, where it correctly dropped by one.

- [X] T473 [US6] Add the acceptance scenarios to
  `frontend/__test__/specs/event-admin.spec.ts` (FR-223), entry **22**, no new `CLIENT_SUBNETS` entry.

  Both placements open the dialog; `+` adds and `−` deducts and the board moves by exactly the typed
  amount; the adjustment appears in Visitor History as an **Adjustment** row with its reason on the
  muted second line (FR-221) and its signed delta in the brand accent.

  **Two scenarios that catch what nothing else does:**

  - **Deduct on an event whose window has CLOSED.** The balance moves; the board does NOT. This reads
    like a bug and is not one (trap 3).
  - **Adjust from the PODIUM**, not a row — the only thing protecting T469.

- [X] T474 [US6] Gates: `cd backend && ./scripts/test.sh ./internal/points/...`, then
  `cd frontend && bun run test:unit`, `lint --max-warnings=0`, `census`, `typecheck`,
  `typecheck:e2e`, and `event-admin.spec.ts`.

  **Run the acceptance spec in BOTH cache modes.** The ranking is the one cached surface this feature
  owns, so `E2E_CACHE_ENABLED=false` genuinely exercises a different path here — the board must move
  by the same amount read straight from the ledger. This is the first increment in a while where that
  is not a formality.

  **The Go tier and the browser tier MUST NOT run together** — both truncate `ticketing_test`, and a
  collision presents as ~18 sign-in failures across unrelated specs rather than as a database problem.

  **What no gate proves:** whether `+` is the right default. It is a recorded product decision, and
  no test can hold an opinion about it.

  **Ran 2026-09-10.** Go tier `./scripts/test.sh ./...` — **exit 0, 0 failures**. `bun run test:unit`
  — **1756 pass, 0 fail** across 227 files, coverage 95.36% lines / 89.67% functions.
  `lint --max-warnings=0`, `typecheck`, `typecheck:e2e` clean. `census` — **174 → 175**, the dialog,
  as predicted. `event-admin.spec.ts` — **45 passed with the cache ON and 45 with it OFF**.

  ─────────────────────────────────────────────────────────────────────────────
  **THREE THINGS THE IMPLEMENTATION FOUND THAT THE PLAN DID NOT PREDICT.**

  1. **The zero-delta refusal was in the wrong LAYER, and had been all along.** T465's "zero is still
     refused independently" assertion failed — not because the reason check swallowed it, but because
     zero was refused in `handler.go` while the reason check had just been placed in `Adjust`. A
     service-level caller could write a zero-delta entry straight past the HTTP guard. Both refusals
     now live in `Adjust`, so they hold for every caller. A pre-existing gap, surfaced by writing the
     assertion the plan asked for.

  2. **`leaderboard-view.tsx` is a SERVER component**, so it cannot own the dialog's state. The plan
     said "one dialog owned here, opened by either child". Hoisting the state there would have needed
     `"use client"` on the whole composition to hold one boolean (Principle X). The table and the
     podium each own an instance instead — at most one open, and the server component stays on the
     server. `leaderboard-podium.tsx` deliberately gains **no** census entry: it has no `"use client"`
     directive and never had one, being client-by-import through `live-leaderboard.tsx`.

  3. **A partial `next/navigation` mock in a NEIGHBOURING file broke this one.** Pulling `useRouter`
     into the podium's tree made `live-leaderboard.test.tsx` and `event-time-dialog.test.tsx` — which
     mocked only `useRouter` — throw *"Export named 'usePathname' not found"* as an unhandled error
     attributed to a file that had not changed. `mock.module` replaces a module for the whole test
     PROCESS. The trap is already documented in `booth-activity-table.test.tsx`; it now has three
     more instances.

  **One scenario was moved DOWN a tier rather than dropped.** The `···` row menu cannot be driven in
  a browser without FOUR ticket-holding visitors on one event — the table starts at #4, and
  `/admin/points/adjust` refuses an address holding no ticket (FR-114), so they cannot be seeded with
  adjustments. `leaderboard-table.test.tsx` renders standings directly and asserts the menu opens the
  dialog; the acceptance suite drives the same dialog end to end through the podium pencil. Recorded
  in both files rather than left as an unexplained absence.

  **A jsdom artifact, verified as such rather than assumed.** `user.type` cannot reach the value box
  in unit tests: the Select's listbox options are in the DOM and `document.activeElement` settles on
  one, so the click never lands. The neighbouring Reason field types normally. The unit tests drive
  the amount with `fireEvent.change` and say so — and the acceptance run confirms a real browser
  fills that box and saves, which is the tier that can prove it.
  ─────────────────────────────────────────────────────────────────────────────


## Phase 30: The adjustment dialog, matched to the redrawn design (2026-09-10)

FR-223's dialog paragraph as rewritten by the clarification of 2026-09-10 against design node
`1568-31132` **redrawn**. Story: **US6**. Ids resume at **T475**.

**FRONTEND ONLY, AND THE SMALLEST PHASE IN THIS FEATURE.** No migration, no API change, no contract
change, no new permission, no new dependency, no new file. One dialog, its test, the two call sites
that must hand it one more value, and one acceptance assertion.

**THE MODEL IS UNCHANGED — this is presentation.** The typed number is still a DELTA, the sign still
comes from the selector, the reason is still required at the screen AND the endpoint, and a closed
window still leaves the ranking unmoved. Nothing in `internal/points` moves. Phase 29's assertions
about the model must keep passing untouched; if one needs editing, something has gone wrong.

**Nothing new is built.** `Textarea` exists at `components/ui/textarea.tsx`. `Field` already renders
the mandatory marker from a `required` prop and already announces it to assistive technology, so the
design's red asterisk is a prop rather than markup.

- [X] T475 [US6] Give `AdjustTarget` a `points` field and pass it from both call sites —
  `frontend/components/admin/leaderboard/adjust-points-dialog.tsx`, `leaderboard-table.tsx`,
  `leaderboard-podium.tsx` (FR-223).

  **THE SOURCE IS THE POINT OF THIS TASK.** The figure comes from the ROW the dialog was opened from
  — `row.original.points` in the menu, `standing.points` in the plinth, both `Standing.points`. It is
  never fetched.

  That is not a shortcut, it is the correctness argument (research Decision 18). Two numbers could
  fill this line: the in-window leaderboard total (FR-127) and the all-time balance. They are sums
  over the SAME ledger rows for the same event, differing only by `leaderboard_from`/`leaderboard_to`
  — nullable columns with no default. **On most events they are identical**, so fetching the wrong
  one passes every test and looks right on every screen, until an admin narrows the window with "Set
  Event Time" on this very screen. Taking it from the row leaves no second value to fetch wrongly.

- [X] T476 [US6] Render the current-points line in
  `frontend/components/admin/leaderboard/adjust-points-dialog.tsx` (FR-223).

  **"Current points: N"**, above the fields, beneath the sentence naming the visitor.

  **A SNAPSHOT — do NOT wire it to the leaderboard stream.** The board holds an open SSE connection
  and moves during an event; a figure changing under an admin mid-edit is worse than one a moment
  stale, and correctness does not depend on it because the amount typed is a delta. Subscribing would
  also put a second live consumer on Principle VII's one cached surface to show a number already on
  the page behind the dialog.

  **Use the `--success` token for the green, not a literal** (trap 1). Points elsewhere render in the
  brand accent and refusals in `destructive`; this is a third colour arriving, and a token keeps an
  event's brand from colliding with it. Do NOT "harmonise" the other point figures to match.

- [X] T477 [US6] Split the input into two labelled fields in
  `frontend/components/admin/leaderboard/adjust-points-dialog.tsx` (FR-223).

  **Action** and **Amount** as separate `Field`s, replacing the single `Value` label spanning both.
  The selector reads **"Plus (+)"** and **"Minus (−)"** rather than bare glyphs, and still defaults
  to Plus — that default is a recorded decision (clarification 2026-09-10) and this phase must not
  quietly change it. The amount box takes the placeholder **"Enter amount"**.

  The positive-only filter stays exactly as it is: the sign comes from the selector and nowhere else.

- [X] T478 [US6] Make the reason a labelled multi-line box in
  `frontend/components/admin/leaderboard/adjust-points-dialog.tsx` (FR-223).

  `Textarea` rather than `Input`, in a `Field` labelled **"Reason for adjustment"** and marked
  `required`, placeheld **"Explain why points are changing…"**.

  **`Field`'s `required` prop renders the marker — do NOT hand-write an asterisk** (trap 2). A
  literal `*` in the label text is not announced as required, which is the half of the design that
  matters and the half you cannot see by looking at the screen.

  It is prose an admin writes; a one-line field invites four words.

- [X] T479 [P] [US6] Extend
  `frontend/components/admin/leaderboard/adjust-points-dialog.test.tsx` (FR-223).

  New: the current-points figure renders from the target; the selector reads "Plus (+)"; the reason
  is labelled "Reason for adjustment" and still gates Save.

  **The existing sign-composition and positive-only assertions must pass UNCHANGED.** They are about
  the model, which this phase does not touch — an edit to one of them is a signal that the
  presentation change has reached further than it should.

  **Verify the reason locator still matches** (trap 3). `getByRole("textbox")` matches a `Textarea`
  too, so the queries should survive — but a locator that silently matches the WRONG box is how the
  amount ends up in the reason, so check rather than assume.

- [X] T480 [US6] Assert the figure against the ROW, on a NARROWED window, in
  `frontend/__test__/specs/event-admin.spec.ts` (FR-223).

  **THE ASSERTION THIS PHASE EXISTS FOR.** Open the dialog and confirm "Current points" equals the
  figure on the row behind it — then do it again on an event whose leaderboard window has been
  narrowed with `PUT /admin/leaderboard` so that it EXCLUDES some of the visitor's history.

  On a default event the in-window total and the all-time balance are the same number, so a dialog
  reading the balance passes every other check in the suite. The narrowed window is the only
  condition under which the two differ, and therefore the only one that can catch it.

- [X] T481 [US6] Gates: `cd frontend && bun run test:unit`, `lint --max-warnings=0`, `census`,
  `typecheck`, `typecheck:e2e`, and `event-admin.spec.ts`.

  **The Go tier is NOT required** — nothing under `backend/` changes in this phase. Say so rather
  than running it out of habit; the reason it is skipped is worth recording.

  **`census` should report NO change.** `adjust-points-dialog.tsx` is already listed and nothing
  gains or loses `"use client"`. A census diff means a boundary moved by accident.

  **What no gate proves:** the visual match. The green, the field widths and the textarea's height
  are read by a person or not at all.

  **Ran 2026-09-10.** `bun run test:unit` — **1759 pass, 0 fail** across 227 files, coverage 95.53%
  lines / 89.67% functions. `lint --max-warnings=0`, `typecheck`, `typecheck:e2e` clean. `census` —
  **175, unchanged**, as predicted. `event-admin.spec.ts` — **46 passed**.

  **The Go tier was deliberately NOT run.** Nothing under `backend/` changes in this phase, and
  saying so is cheaper than a reader wondering whether it was forgotten.

  **Phase 29's model assertions passed UNTOUCHED**, which was the check that this stayed a
  presentation change: the sign-composition and positive-only tests were not edited, and neither was
  anything in `internal/points`.

  **Two small things worth recording.**

  1. **The callbacks are now typed `NonNullable<AdjustTarget>` rather than a repeated literal.**
     `AdjustTarget` gaining `points` broke both call sites, and they had each restated the shape
     inline — so the type that was supposed to be the single definition was actually the third copy.
     Typing them off it means the next field cannot drift.
  2. **`text-success` was already a registered utility** (`--color-success` in `globals.css`, used by
     `badge.tsx`), so the design's green needed no new token — it needed the existing one rather than
     a literal.


## Phase 31: A deduction may not take a balance below zero (2026-09-11)

FR-110 amended and FR-223 revised by the clarification of 2026-09-11 (design node `2398-2992`).
Story: **US6**. Ids resume at **T482**. No migration, no new route, no new permission, no
`SCHEMA.md` change.

**THIS REMOVES A FREEDOM THE SPEC ARGUED FOR.** FR-110 read *"any amount, in either direction, with
no cap … and no restriction on magnitude"*, and `TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign`
exists to assert that ABSENCE — including that a balance may go negative while still equalling the
ledger sum. **That test inverts.** Read its comment before touching it; the reasoning it protects is
that the control is accountability rather than restriction.

**A-31 PREDICTED THIS AND PRESCRIBED THE FIX**: *"the fix is to REFUSE the adjustment at write time,
not to clamp the total."* That is what is being built, and it is why **Principle XI is untouched** —
a refusal means the entry is never written, which is a different act from clamping a stored balance.

**"A BALANCE NEVER GOES NEGATIVE" IS FALSE AND MUST NOT BE ASSERTED ANYWHERE.** Void (FR-184) and
booth-award removal (FR-186) still append negatives without checking the total; extending the rule to
them was DECLINED. T491 pins that deliberately.

**Four traps.**

1. **The balance must be read INSIDE `db.InTx`**, under the row lock `Credit` already takes. Read it
   before the transaction opens and a concurrent award or void moves it between the check and the
   write — precisely what this rule exists to prevent.
2. **The screen's figure is a SNAPSHOT; the endpoint's is the authority.** An admin can be refused
   for an amount the dialog accepted. That is correct, and the refusal must say so in words.
3. **"Must not EXCEED" — equality is ALLOWED.** Deducting exactly the balance lands on zero and is
   the correction organisers make most often. An off-by-one refuses it.
4. **Do NOT delete the inverted test.** Its positive half still holds — a 1,000,000-point credit is
   unrestricted — and nothing else asserts that credits are uncapped.

- [X] T482 [US6] Invert `TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign` and add the boundary
  cases in `backend/internal/points/ledger_test.go`, and confirm them RED (FR-110).

  **FIRST, AND BEFORE T483.** Today a deduction past zero SUCCEEDS and the test asserts the balance
  went negative. Inverting the assertion makes it fail now and pass after T483 — written afterwards
  it would pass without ever having observed the change.

  **Keep the positive half** (trap 4): the 1,000,000 credit still commits. Rename the test to say
  what it now asserts — unrestricted UPWARD, floored downward.

  New cases: deducting **exactly** the balance is accepted and lands on zero (trap 3); one more than
  the balance is refused with the field named.

- [X] T483 [US6] Refuse a deduction past zero in `Adjust`, inside the transaction, in
  `backend/internal/points/ledger.go` (FR-110, FR-223).

  Beside the zero-delta and blank-reason refusals — which were moved into the service on 2026-09-10
  after a service-level test walked past the handler's guard — so this one holds for every caller
  too.

  **INSIDE `db.InTx`, after the row lock** (trap 1). `Credit` already derives `balance_after` under
  that lock; the check reads the same row in the same transaction. A read before the transaction
  opens is the defect this task exists to avoid, and it is invisible in any single-threaded test.

- [X] T484 [US6] Return the balance alongside the handle in
  `backend/internal/points/queries/points.sql`, then `sqlc generate` (FR-223, research Decision 19).

  `HandlesForEmails` gains a `LEFT JOIN` onto `visitor_point_balances` keyed `(event_id, email)`
  (FR-109). **This is the decision of the increment**: `withHandles` already runs on BOTH branches,
  cached and uncached, because the sorted set holds no handles — `ranking.go:126` calls it *"a
  bounded lookup over one page of addresses, not an aggregate"* — so the balance arrives in a round
  trip that already happens. No new route, no permission seed, no migration.

  `LEFT JOIN`, not `JOIN`: a visitor on the board always has entries, but a defensive inner join
  would drop a row rather than show a zero, and dropping a row from a counted page is the failure
  FR-183 keeps naming.

  **Do NOT put the balance in the sorted set.** That would be a second derived total in the
  accelerator with its own invalidation duty, for a number one dialog reads (Principle VII).

- [X] T485 [US6] Carry the balance through in `backend/internal/points/ranking.go` (FR-223).

  `Standing` gains `Balance`; `withHandles` populates it.

  **Mind the early return.** `withHandles` returns early when no handle is missing — on the ledger
  path handles are already carried. Balances are carried by nothing, so that early return must not
  skip them: the lookup now runs whenever any row lacks a balance, not only when one lacks a handle.

- [X] T486 [US6] Add `balance` to the leaderboard row response in
  `backend/internal/points/handler.go` (FR-223).

- [X] T487 [P] [US6] Add `balance` to `Standing` in `frontend/types/points/admin.ts` (FR-223).

- [X] T488 [US6] Source the dialog's figure from the balance and add the deduction guard in
  `frontend/components/admin/leaderboard/adjust-points-dialog.tsx` (FR-110, FR-223).

  "Current points" becomes the BALANCE — the number displayed must be the number the cap uses
  (clarification 2026-09-11, superseding the previous day's choice of the in-window figure).

  The guard: Save disabled when the direction is Minus and the amount exceeds the figure, with the
  design's warning — *"The number of points deducted must not exceed the current total points."* —
  and `aria-invalid` on the Amount field (node `2398-2992`). **Exactly the figure is ALLOWED**
  (trap 3).

  The endpoint's refusal must still surface in words (trap 2): the screen's number is a snapshot, so
  an amount it accepted can be refused a moment later.

- [X] T489 [US6] Pass `balance` rather than `points` from both call sites —
  `frontend/components/admin/leaderboard/leaderboard-table.tsx`, `leaderboard-podium.tsx` (FR-223).

- [X] T490 [P] [US6] Cover the guard in
  `frontend/components/admin/leaderboard/adjust-points-dialog.test.tsx` (FR-223).

  The boundary is the point: exactly the figure is allowed, one more is refused, and the warning
  names the rule. A guard tested only at "way too much" passes with an off-by-one (trap 3).

  Phase 29's sign-composition and reason assertions must pass unchanged.

- [X] T491 [US6] Add the three acceptance assertions to
  `frontend/__test__/specs/event-admin.spec.ts` (FR-110, FR-184, FR-223).

  1. Deduct **exactly** the balance — accepted, lands on zero.
  2. Deduct one more — refused at the **endpoint directly**, not only through the screen, or the test
     proves the guard rather than the rule.
  3. **Void a sale that takes the balance negative — still ACCEPTED.**

  **The third is not padding.** It pins a scope decision that was explicitly declined (2026-09-11):
  void and booth-award removal keep writing negatives. Without it, somebody later reads the
  adjustment rule as a system invariant and "fixes" void to match, which is a change nobody asked
  for and which this assertion refuses.

- [X] T492 [US6] Gates: `cd backend && ./scripts/test.sh ./internal/points/...`, then
  `cd frontend && bun run test:unit`, `lint --max-warnings=0`, `census`, `typecheck`,
  `typecheck:e2e`, and `event-admin.spec.ts` in **both cache modes**.

  **Both modes, because the balance is read from Postgres either way** — that is the claim being
  checked, not a formality: if the figure ever came from the accelerator, the cache-off run would
  differ.

  **The Go tier and the browser tier MUST NOT run together** — both truncate `ticketing_test`, and a
  collision presents as ~18 sign-in failures across unrelated specs.

  **`census` should report NO change.**

  **What no gate proves:** that the in-transaction read is what makes the rule hold. A single-threaded
  test passes whether the balance is read inside the lock or before it; only trap 1's reasoning
  protects that, and a reviewer must read it rather than trust a green run.

  **Ran 2026-09-11.** Go tier `./scripts/test.sh ./...` — **exit 0, 0 failures**. `bun run test:unit`
  — **1767 pass, 0 fail** across 227 files, coverage 95.69% lines / 89.68% functions. `lint
  --max-warnings=0`, `typecheck`, `typecheck:e2e` clean. `census` — **175, unchanged**.
  `event-admin.spec.ts` — **49 passed cache ON, 49 passed cache OFF**.

  ─────────────────────────────────────────────────────────────────────────────
  **THE PLAN'S T484 WAS WRONG AND WAS NOT FOLLOWED.**

  It said to add the balance as a `LEFT JOIN` onto `HandlesForEmails`. That query carries an
  explicit warning against exactly this: *"It reads `attendees` and NOT `visitor_point_balances`,
  which is deliberate… A withdrawn status feature routed this through the balances table on
  2026-09-04; taking it back out is what restores that."* The withdrawal removed an `is_active`
  column and a blocking gate — a different feature — but the boundary it restored is the one the plan
  proposed to cross again, for a different reason. That is how a boundary erodes.

  **A separate `BalancesForEmails` was written instead.** Same page, same round trip count as before
  plus one bounded lookup, and `HandlesForEmails` keeps meaning what its comment says. Recorded in
  the SQL beside the new query so the next reader finds the reasoning at the join they might be
  tempted to make.

  **THE REFUSAL CHECKS THE RESULT, NOT THE PRECONDITION — better than the plan described.** The plan
  said to read the balance inside the transaction and compare. `Credit` already derives
  `BalanceAfter` from `UpsertVisitorBalance … RETURNING balance`, under the row lock it takes — so
  checking `written.BalanceAfter.IsNegative()` and returning an error is the post-write figure with
  **no race window at all**, rather than a precondition read that is merely inside the same
  transaction. Returning the error rolls back, so the entry is never written, which is the shape
  A-31 prescribed.
  ─────────────────────────────────────────────────────────────────────────────

  **Three mistakes the gates caught, all mine.**

  1. **The Base UI `Select` cannot be driven in this dialog under jsdom** — the popup does not open
     under `user.click`, so a rendered unit test can never reach the deduct branch. The boundary rule
     was extracted as an exported pure function, `exceedsBalance`, and tested directly. That is
     strictly better than the rendered test would have been: `>` versus `>=` is the entire rule, and
     it is now pinned by seven cases including a negative balance, which void can still produce.
  2. **`getByRole("option", { name: "−" })` used U+2212 against a label rendering an ASCII hyphen.**
     It reported as a **click timeout**, not as a wrong selector — fifteen seconds of waiting for an
     element that could never match. Now matched on the WORD, `/minus/i`, which no character choice
     can break.
  3. **`request()` unwraps the envelope**, so a refusal's detail map is `data`, not `data.message`.
     The same slip as Phase 27's; asserting the field map is both correct and stronger, because it
     checks WHICH field was named.


## Phase 32: The profile page (2026-09-11)

FR-224, FR-225, FR-226 and FR-227, added by the clarification of 2026-09-11 (design node
`1603-3433`). Story: **US5**. Ids resume at **T493**. Migration head moves to **`000040`**;
`SCHEMA.md` moves with it.

**THIS BUILDS A SCREEN THE SPEC ALREADY ASSUMED EXISTED.** FR-219 moved "Your password" out of the
Admin's rail on 2026-09-09 and sent it *"to the **profile** — the footer card already carrying the
signed-in user"*. There was no profile. `AdminShell` has been passing `profileHref="/admin/password"`
ever since, so the footer card has been a link to a bare form wearing the word "profile" in a
comment.

**THE DESIGN IS OUT OF DATE IN ONE LOAD-BEARING WAY.** Node `1603-3433` draws `admin@vapefest.my`
where the identity sits, because it was drawn before 2026-09-08 — when the Super Admin's email WAS
their credential. FR-007 withdrew that and migration 000033 dropped the unique index behind it.
Matching the drawing literally ships a profile page that cannot tell a user the name they sign in
with. **The Username row is an addition, and it is a correction rather than a liberty.**

**FOUR OF THE PAGE'S SIX FACTS HAVE NO EXISTING SOURCE.** `ActingContext` carries `UserID`,
`DisplayName`, `OrganisationName`, `Role`, `ScopeKind`, the scope ids and `BrandPrimaryColor`; the
cookies `startSession` writes carry a token, a workspace LABEL, the brand colour, the organisation
name and an expiry. Username, email, the event NAME and `password_changed_at` are in neither. That
is why `GET /api/v1/auth/me` exists — see research Decision 20 for why the cheaper options were
rejected.

**Seven traps.**

1. **`password_changed_at` MUST NOT BECOME A SECOND REVOCATION MECHANISM.** Principle XIII names it
   almost exactly — *"No second mechanism (an epoch counter, a denylist, a **version column**) may be
   introduced"*. Nothing may compare a session's `created_at` against this column. Sessions end by
   DELETION, in `EndOthersFor`, and by nothing else. T499 pins this.
2. **The reset path is a different function and will be forgotten.** `ChangePassword` is in
   `service.go`; `ResetPassword` is in `lifecycle.go`. FR-226 says EVERY write to `password_hash`
   stamps the column.
3. **Stamp it in the SAME `UPDATE` as the hash**, never a second statement.
4. **`GET /auth/me` without its seed is DEAD, not open** — the middleware fails closed, so a Super
   Admin is refused too. FR-015's seeder guard fails the build, provided the seed lands in `000040`.
5. **Deleting `/admin/password` and retargeting `profileHref` are ONE change.** Ship the deletion
   alone and the footer card — the only route to that screen since FR-218 — is a 404.
6. **`SidebarShell` renders `workspace`, and `AdminShell` hardcodes it to `"Event Admin"`.** The
   footer card shows a ROLE LABEL today, not a person. Decide deliberately and say so in the code.
7. **"Last changed" must be RE-READ after a successful change, not patched into client state.** The
   card sits on the same page as the form that changes it.

### Database — one migration carrying a column and a seed

- [X] T493 [US5] Add `users.password_changed_at` and seed the `GET /api/v1/auth/me` permission in
  `backend/migrations/000040_profile_page.up.sql` / `.down.sql`, and move `SCHEMA.md` in the same
  commit (FR-224, FR-226).

  **Nullable, unindexed, NO backfill.** It copies `last_login_at` deliberately: NULL means **never
  changed since issue**, not unknown, and renders as "Never changed" (FR-224). Filling it from
  `created_at` would look tidier and would destroy the signal — that the account still holds the
  password its creator generated and handed over (FR-043).

  **The column comment MUST carry trap 1's prohibition**, not just the FR reference. A later reader
  adding `AND sessions.created_at > users.password_changed_at` would be making what looks like a
  security improvement, would pass every existing test, and would give the system two revocation
  mechanisms.

  **The permission row goes in the EXISTING authenticated folder** — the one `/auth/password` and
  `/auth/logout` already sit in, documented as *"held by all five roles, which is why it is its own
  permission folder rather than an exemption"* — with `role_permissions` grants for **all five**
  roles. Grant the leaf, never the folder.

  The down migration drops the column and both seeds. Verify down-then-up against real PostgreSQL,
  as every migration in this feature has been.

### Backend — `internal/auth`, and nothing else

- [X] T494 [US5] Add the profile read and stamp both password writes in
  `backend/internal/auth/queries/*.sql`, then `sqlc generate` (FR-224, FR-226).

  The read returns username, display name, email, role and the scope's **NAME** — the event's, for
  an event-scoped account — plus `password_changed_at`. The event name needs a join; `ActingContext`
  carries only the id.

  Both password `UPDATE`s gain `password_changed_at = now()` **in the same statement as the hash**
  (trap 3). Two statements can diverge under failure and leave a stamp with no matching hash change.

- [X] T495 [P] [US5] Add `ProfileResponse` to `backend/internal/auth/dto.go` (FR-224).

  **Both nullable fields stay nullable on the wire** — `email` and `password_changed_at`. The API
  reports absence; the console decides that absence renders as a hyphen (FR-205) or "Never changed". A
  placeholder chosen here would destroy the second one's meaning.

- [X] T496 [US5] Register `GET /auth/me` in `RegisterAuthenticatedRoutes` in
  `backend/internal/auth/handler.go` (FR-224).

  Beside `/auth/password` and `/auth/logout`. It takes **no parameters** — the session names the
  subject, so there is nothing to address and nothing to authorize beyond being signed in.

  **NOT in `RegisterPublicRoutes`.** That group is documented as deliberately unseeded so sign-in can
  work at all; a profile route there would be reachable unauthenticated.

- [X] T497 [US5] Stamp the column in `ChangePassword` in `backend/internal/auth/service.go` (FR-050,
  FR-226).

  **SATISFIED BY T494, AND NO CODE WAS WRITTEN HERE — the plan split this one task too many.**
  `ChangePassword` does not touch SQL: it calls `repo.SetPassword`, which runs the `SetUserPassword`
  query. Stamping the column in that query covers this path without editing `service.go` at all.

  **`EndOthersFor` is UNCHANGED.** FR-050 ends every *other* session and keeps the caller's, and the
  comment at the call site gives the reason — signing someone out of the browser they are currently
  typing in is a strange reward for good hygiene. The 2026-09-11 clarification reaffirmed this and
  corrected the *dialog's wording* instead (FR-225). Do not "fix" the code to match the original
  request.

- [X] T498 [US5] Stamp the column in `ResetPassword` in `backend/internal/auth/lifecycle.go` (FR-051,
  FR-226).

  **ALSO SATISFIED BY T494, AND THE PLAN UNDERCOUNTED THE PATHS.** Trap 2 warned that the reset is a
  different function and would be forgotten. It named TWO password paths; there are **THREE**, and
  all three run the same query:

  1. `repository.go:196` — `SetPassword`, the self-service change (FR-050).
  2. `lifecycle.go:227` — `ResetPassword`, the admin reset (FR-051).
  3. `lifecycle.go:587` — the edit dialog committing a proposed password (FR-196), **which the plan
     did not mention at all**.

  Had the stamp been written per-caller as the plan described, path 3 would have been missed —
  producing exactly the "Never changed about an account re-credentialled this morning" defect trap 2
  was written to prevent, by following trap 2's own instructions. One query is not a shortcut here;
  it is the only version that is correct.

  **Noted and NOT fixed:** `SetUserPassword` also sets `updated_by` to the TARGET's id, commented
  "Self-service, so the user IS the updater". That is right for path 1 and wrong for paths 2 and 3,
  where an admin is the updater. It predates this phase and changing it alters audit semantics, so
  it is recorded here rather than altered in a profile-page diff.

  **Trap 2, and it is the one most likely to be skipped** — it is a different file, a different
  function, and it generates its own password. Skipping it produces a profile that says "Never
  changed" about an account an admin re-credentialled this morning, which is exactly the lie the
  column exists to prevent.

- [X] T499 [US5] Cover the stamp, the endpoint and the non-revocation in
  `backend/internal/auth/service_test.go` and `lifecycle_test.go` (FR-224, FR-226, Principle XIII).

  1. A self-service change stamps the column; **a reset stamps it too** (trap 2).
  2. `/auth/me` answers for each of the five roles, with the scope name present for event-scoped
     accounts and absent for a Super Admin.
  3. **A session created BEFORE `password_changed_at` still authenticates.** This is trap 1 made
     executable.

  **Be honest about what (3) proves today: nothing.** It passes trivially, because no code consults
  the column. It is a regression guard against a change nobody has made yet — the one that would
  look like a security improvement — so its comment must say why it exists, or a later reader will
  delete it as vacuous.

### Frontend — the page, the collapsible, and two deletions

- [X] T500 [P] [US5] Add the server-side profile read in `frontend/services/auth/profile.ts` (FR-224,
  Principle X).

  Through the one server-side API module. The browser never addresses the ticketing API.

  **NO `services/auth/profile.ts` WAS WRITTEN, and the plan misread the layer.** `services/` holds
  `"use server"` ACTIONS, which are for MUTATIONS — `frontend/AGENTS.md` is explicit that "a read
  never travels through an action". A read renders its page, so both profile pages call `adminFetch`
  directly, exactly as `/admin/ledger` and `/admin/point-settings` do.

  What was actually needed was the TYPE: `frontend/types/auth/profile.ts`.

- [X] T501 [P] [US5] Reuse the existing generator and generalise the existing field —
  `frontend/lib/admin/propose-password.ts` (import only, unchanged) and
  `frontend/components/admin/users/generated-password-field.tsx` (FR-196, FR-210, FR-225).

  **NOTHING NEEDS EXTRACTING, AND AN EARLIER DRAFT OF THIS TASK SAID IT DID.** The generator is
  already a shared module at `lib/admin/propose-password.ts`, already has its own test, and is
  already imported by BOTH callers — `create-user-wizard.tsx` and `edit-user-dialog.tsx`. Writing a
  third one, or "extracting" what is extracted, produces exactly the duplicate this task exists to
  prevent. **Import it.**

  Do not touch its rules: **12 characters, alphanumeric, an alphabet with no ambiguous glyphs**, and
  `crypto.getRandomValues` with modulo bias avoided by rejection rather than folding. FR-036a governs
  that alphabet because an operator reads the value off a card and types it at a till, and widening
  it is an amendment to FR-036a — which also governs the sign-in input.

  **The real work is `GeneratedPasswordField`, which is reusable in substance but not in shape.** It
  renders the readonly value, the reroll control and the copy control — precisely what FR-225 asks
  for — but wraps them in `WizardField` with the hardcoded label *"System generated password"*, and
  it is a wizard's vocabulary on a profile page. Either parameterise the label and wrapper or lift
  the inner control out; do not fork the file.

  Its props are `password`, `error`, `onReroll`, `onTaken`. **`onTaken` fires once the value has been
  taken, copied successfully or not** — the wizard uses it to gate Next. FR-225 requires no such gate
  on the profile, so wire it to nothing or make it optional; do not invent a "you must copy first"
  rule the spec does not ask for.

  **DONE AS CORRECTED, and the correction came from `/speckit-analyze` before a line was written.**
  The original task said to EXTRACT a generator; `lib/admin/propose-password.ts` already was one,
  already tested, already imported by both callers. It is imported here.

  **The extraction that DID happen was forced by a lint rule, not by the plan.**
  `contract/one-component-per-file` counts EXPORTS, so `GeneratedPasswordControl` could not live
  beside `GeneratedPasswordField`. It moved to `components/shared/generated-password-control.tsx`,
  which also fixed an import direction this phase had got backwards — a `shared/` component was
  reaching into `components/admin/users/`.

- [X] T502 [P] [US5] Build the Profile Information card in `frontend/components/shared/profile/` (FR-224).

  **Four rows: Username, Name, Email, Committee Position.** Username is the addition the design
  lacks. Email renders a **plain hyphen `-` with an accessible label** when absent (FR-205) — the column is nullable and contact-only (A-19), so
  an account without one is ordinary, not broken. Committee Position is the role as a badge in its
  FR-202 colour.

  Above the rows: avatar initials, display name, and a sub-line carrying the **scope** — the event's
  name for an Admin, **absent** for a Super Admin, who acts on no single event. Render nothing rather
  than a blank or an invented name.

  Every row is **READ-ONLY**. Editing a display name, email or phone stays in user management
  (FR-189's self exception); this page must not become a second entrance to it.

  **THE PAYLOAD GAINED `role_id`, and `role-badge.tsx` is why.** It keys colour and glyph on the ID
  and never on `roles.name`, with the reason in the file: renaming a role is a display change that
  must not alter behaviour, and a badge keyed on the name loses its colour the day someone edits the
  row. The contract drafted in planning carried only `role`; the query, the DTO, the contract file
  and `types/auth/profile.ts` all now carry both.

- [X] T503 [US5] Rebuild `frontend/components/shared/change-password-form.tsx` as the collapsible body,
  with the confirmation dialog (FR-225, FR-210).

  **The Change Password row is a collapsible trigger, not a link** — it expands in place and must not
  navigate; the chevron turns with the open state.

  Two fields and no third: **Current password**, typed and masked, MANDATORY — the API keeps its
  `{current_password, new_password}` body, and the field matters more than it looks, because the
  session survives the change, so without it an unlocked screen is a permanent takeover rather than a
  temporary one. **New password**, **READONLY and generated** (T501), with reroll and copy, under
  FR-210's destructive-toned warning: *"Ensure you copy this password. It will not be shown again."*
  The user must not be able to type in it.

  **Save raises a confirmation dialog first, and its wording is the point.** It says the password
  changes and that **other devices** are signed out. It MUST NOT say the user will need to sign in
  again — they will not. `confirm-destructive-dialog.tsx` already exists and is the likely host.

  **The warning is load-bearing, not decoration.** A user who does not copy the value has lost the
  account — FR-020 leaves no self-service recovery, only an admin reset (FR-051) — and because the
  session survives they will not discover it now, but whenever that session expires.

  On success, **revalidate** so "Last changed" re-reads from the server (trap 7). Do not write
  `new Date()` into local state.

  **TWO DEFECTS FOUND HERE, both caught before merge.**

  1. **`Field` was the wrong wrapper for the generated control.** It nests children inside a
     `<label>`, and this block holds BUTTONS — `wizard-field.tsx`'s `group` prop exists for exactly
     this and says so: "a label wrapping a button both mislabels it and turns the whole row into a
     click target for it". Pressing near the value would have rerolled the password. Replaced with a
     plain heading over the control.
  2. **Closing the collapsible on success unmounted the confirmation.** The user pressed Save and the
     panel vanished, saying nothing — the acceptance test caught it by looking for the words. Leaving
     the form mounted is worse: the field would show a FRESH generated value that is NOT the password
     the account now has, and somebody would copy it. The form is now REPLACED by its outcome, and
     `onDone` was deleted rather than kept.

- [X] T504 [P] [US5] Add the Admin profile page at
  `frontend/app/(admin)/admin/(workspace)/profile/page.tsx` (FR-224).

  A server component. The heading reads **Profile** — the frame's "Visitor history" breadcrumb is a
  copy-paste artefact of the drawing, not a requirement.

- [X] T505 [P] [US5] Add the Super Admin profile page at
  `frontend/app/(super-admin)/super-admin/(workspace)/profile/page.tsx` (FR-224).

  **The same component as T504.** One page, two mounts — that is what `/auth/me` being in the
  all-roles folder buys.

- [X] T506 [US5] Delete both password pages and repoint both shells (FR-227).

  Delete `frontend/app/(admin)/admin/(workspace)/password/` and
  `frontend/app/(super-admin)/super-admin/(workspace)/password/`.

  `frontend/components/admin/admin-shell.tsx` — `profileHref="/admin/profile"`, and update the
  comment that currently explains why it points at the password page.

  `frontend/components/super-admin/admin/console-shell.tsx` — **remove the "Your password" rail
  entry** and start passing a `profileHref`, which it does not today. Its current comment says it
  passes none *"because its own rail still carries the entry"*; that reason expires here.

  **These are one task on purpose** (trap 5). Neither deletion is safe without its retarget.

  **Resolve trap 6 while you are in `admin-shell.tsx`**: the footer card renders `workspace`, which
  is the hardcoded string `"Event Admin"`, not the signed-in person. Either it starts rendering the
  user's name — which needs the same `/auth/me` facts — or it keeps the label and only the profile
  page shows the name. Whichever you choose, **write the reason in the code**; the `context` prop
  exists, is documented as "the event, usually", and is passed by nothing but a unit test.

  **THREE FOLLOW-ONS THE TASK DID NOT NAME, each of which would have failed a gate:**

  - `scripts/route-modes.json` — `/admin/password` and `/super-admin/password` removed,
    `/admin/profile` and `/super-admin/profile` added as `dynamic`. `bun run build:check` asserts
    every route against this file. Edited TEXTUALLY rather than reseeded with `--write`, because a
    concurrent scanner refactor was editing the same file.
  - `sidebar-shell.tsx` — the footer card's `aria-label` and tooltip read "Your password". The
    destination now carries an identity as well as a credential, so both say "Your profile".
  - `console-shell.test.tsx` — asserted the rail's entries as an ORDERED list ending in "Your
    password". It now ends in the footer card's own text and asserts the `profileHref`, so deleting
    the entry without adding the link cannot pass.

  **Trap 6 was resolved by leaving it alone.** `AdminShell` still passes `workspace="Event Admin"`,
  so the footer card shows a ROLE LABEL rather than the person. Changing it needs the same
  `/auth/me` facts on every console route, which is a wider change than a profile page and belongs
  in its own increment.

- [X] T507 [P] [US5] Unit-test the cards, the collapsible and the dialog under
  `frontend/components/shared/profile/` and `change-password-form.test.tsx` (FR-224, FR-225,
  FR-226).

  The renders that are easy to get wrong: **"Never changed"** and the labelled hyphen (FR-205), the
  Super Admin's **absent** scope line, the reroll producing a different value, and the new-password
  field being **readonly**.

  **Assert the dialog's wording explicitly** — that it mentions other devices and does NOT promise a
  re-login. That sentence was corrected once already; a test is what stops it drifting back.

### Acceptance — a flow that has never had coverage

- [X] T508 [US5] Add `"profile": 28` to `CLIENT_SUBNETS` in `frontend/__test__/support/env.ts` and
  write `frontend/__test__/specs/profile.spec.ts` (FR-224, FR-225, FR-226, **SC-025**,
  Principle VIII).

  **Nothing in `frontend/__test__/specs/` exercises the self-service password change today** —
  `admin/password`, `super-admin/password`, "Your password" and `changePassword` all return nothing.
  FR-050 has shipped without acceptance coverage since it was written. So Principle VIII applies in
  its strict "arrives with coverage" form: there is no spec to extend, and one is created.

  **The subnet entry is not optional.** Without its own fourth octet the file shares a throttle
  allowance with another spec, which is the flakiness `CLIENT_SUBNETS` exists to remove.

  Four assertions:

  1. **A full change, end to end** — and **the session still works afterwards**. Navigate somewhere
     else without signing in again. That is FR-050's *"every OTHER session"* made observable, and it
     is the half an implementation can silently get wrong in either direction.
  2. **A second browser context is signed out.** Without this, (1) alone is satisfied by an
     implementation that ends no sessions at all.

     **Assertions 1 and 2 together ARE SC-025** — 100% of other sessions ended, 0% of the acting
     one. Measure both from two signed-in contexts on one account; either half alone is satisfied by
     a reversal in one direction.
  3. **"Never changed" → a date.** A freshly seeded account shows the string; after the change it
     shows a date.
  4. **An admin RESET also moves the date.** Reset another user's password through user management,
     then read that user's profile. This is trap 2 from the outside, it spans two screens, and it is
     the assertion most likely to be left out.

  **Arrange through the real API, never by writing to the database** — the standing rule. These are
  account writes, and going around the API makes the setup lie.

  **ONE TEST WAS ADDED THAT THE PLAN DID NOT ASK FOR, and it earned its place immediately.** "ends
  other sessions at the endpoint, with no browser involved" drives `/auth/password` and `/auth/me`
  directly. It was written to isolate a failure and is KEPT: when the browser scenario failed, this
  is what proved the backend correct in one run, and it pins FR-050 at the layer the rule is made.

- [X] T509 [P] [US5] Assert the deleted routes are dead ends in
  `frontend/__test__/specs/dead-ends.spec.ts` (FR-227).

  `/admin/password` and `/super-admin/password` answer the site's 404 **inside the console chrome** —
  the shape this file already owns — not a working form. This is trap 5 from the outside.

  **FOLDED INTO `profile.spec.ts` RATHER THAN SPLIT ACROSS TWO FILES.** The deletion and the
  retarget are ONE change (trap 5), so the scenario asserts both together: the footer card points at
  `/admin/profile` AND `/admin/password` answers the console's own 404. Splitting them would let
  either half regress with the other still green. `dead-ends.spec.ts` is unchanged and still passes.

- [X] T510 [US5] Gates: `cd backend && ./scripts/test.sh ./internal/auth/...`, then
  `cd frontend && bun run test:unit`, `lint --max-warnings=0`, `census`, `typecheck`,
  `typecheck:e2e`, and `profile.spec.ts` + `dead-ends.spec.ts`.

  **Migrate the test database first** — `docker compose run --rm migrate up` does not touch
  `ticketing_test`, and `000040` adds a column both tiers read. A missing column presents as a query
  error, not as a missing migration.

  **The Go tier and the browser tier MUST NOT run together.** Both truncate `ticketing_test`; a
  collision presents as ~18 sign-in failures across unrelated specs and reads like a code regression.

  **`census` WILL change** — this phase adds components and deletes two pages. Check the delta is
  exactly what was added and removed.

  **What no gate proves:** that `password_changed_at` is not being used to authorize. T499's third
  assertion passes today whether or not anyone later adds the forbidden `WHERE` clause against a
  *new* code path. Only trap 1's reasoning and the column comment protect that, and a reviewer must
  read them rather than trust a green run.

  **Ran 2026-09-11.** Go `./internal/auth/... ./cmd/api/...` — **exit 0**, including the seeder guard
  and six new profile tests. `bun run test:unit` — **1808 pass, 0 fail** across 232 files, coverage
  95.19% lines / 89.55% functions. `lint --max-warnings=0`, `census` (**177 client components, all
  listed**), `typecheck`, `typecheck:e2e` all clean. `build:check` — **71 routes match**.
  `profile.spec.ts` + `dead-ends.spec.ts` + `shell-correspondence.spec.ts` — **16 passed**;
  `profile.spec.ts` **6 passed with the cache OFF** as well.

  Migration `000040` verified down-then-up against real PostgreSQL on `ticketing_test`, with the
  column, the permission row and all five grants checked afterwards.

  ─────────────────────────────────────────────────────────────────────────────
  **THE BUILD DIED, AND THE FILE THAT PREDICTED IT SAID SO VERBATIM.**

  `/super-admin/profile` was PRERENDERED, so `adminFetch` ran with no session, the API answered 401
  and `next build` exited. `readSessionToken` CATCHES the "outside a request scope" error and returns
  null, so nothing marks such a route dynamic. `/admin/profile` is fine only because its layout wraps
  `BrandedWorkspace`, which reads a cookie WITHOUT a catch.

  `super-admin/user-management/page.tsx` carries this reasoning in full and ends: *"Any future
  super-admin page reading through `adminFetch` needs the same line."* The line is `await
  connection()`. It was not read until after the build failed.
  ─────────────────────────────────────────────────────────────────────────────

  **A TEST BUG THAT IMPERSONATED A BACKEND BUG, recorded because it cost six runs.**

  `signs out the other devices` failed with "another session survived the password change", and the
  database agreed: two sessions before, two after. The investigation went into `EndOthersFor`, the
  session cache and Principle XIII.

  **The backend was right the whole time.** The assertion `expect(page.getByText(/signed out/i))`
  was satisfied by the CONFIRMATION DIALOG's own wording — *"Every other device signed in as you will
  be signed out"* — which is on screen before the button is pressed. So the API assertions ran BEFORE
  the request was sent. The API log settled it: the `password changed` line for that account, with
  `sessions_ended: 1`, is timestamped AFTER the test's own diagnostic output.

  Three things made it diagnosable, and they are the lesson rather than the bug:

  1. **An endpoint-level test of the same rule** (T508). It passed while the browser one failed,
     which halved the search space in a single run.
  2. **`LOG_LEVEL: "warn"` in `playwright.config.ts` hides the `password changed` line.** Raising it
     to `info` for one run is what produced the timestamp that closed the case. Restored afterwards.
  3. **A `user_id` in the log and the account's id in the test output.** Correlating them is what
     showed the ordering; counting rows alone had been ambiguous for four runs.

  **The loose matcher was made possible by the feature's own copy.** "Signed out" appears in the
  dialog AND in the success alert by design, because both are about other devices. The fix asserts
  `Password changed.`, which exists only in the outcome.

### Dependencies within Phase 32

- **T493 blocks everything.** No column, no stamp; no permission seed, and `/auth/me` is refused for
  every role including the Super Admin.
- **T494 blocks T495–T499** — the generated types are what the DTO and handler compile against.
- **T496 requires T493's seed** or the route is dead rather than open (trap 4).
- **T500 blocks T502, T504, T505** — the cards render what the read returns.
- **T501 blocks T503.**
- **T503 blocks T506**: deleting the old pages before the collapsible works leaves no route to a
  password change at all.
- **T508 requires T504–T506** — the flow must exist before it can be driven.
- **T510 is last.**

**Parallelisable:** T495 with T496 (different files); T500, T501, T502 (independent modules); T504
with T505; T507 with T509.

### Independent test criteria — Phase 32

Sign in as an event Admin, reach `/admin/profile` **from the footer card**, and see four identity
rows including the **Username**. Expand Change Password, reroll the generated value, Save, read a
dialog that mentions **other devices** and not a re-login, confirm — and then keep using the console
**without signing in again**, while a second browser signed in as the same account is refused. The
Last changed row moves from "Never changed" to a date. `/admin/password` is a 404.

The Super Admin's page is the same page, with **no scope sub-line**.

### What this phase does NOT do

- **It does not give Tenant, Game Master or Gate Keeper a password screen.** They have none before
  this change and none after it, so **FR-050 remains unsatisfied for three of the five roles** and
  their accounts are re-credentialled only by an admin reset (FR-051). Recorded in the spec's Out of
  Scope, declined deliberately on 2026-09-11: folding a three-workspace fix into a profile-page diff
  hides a defect in a change nobody would review for it. `/auth/me` is shaped to serve them later.
- **It does not make the profile editable.** Display name, email and phone stay in user management.
- **It does not add Phone to the card.** Four rows, not five (FR-224).
- **It does not change `POST /api/v1/auth/password` on the wire**, and it does not change which
  sessions a password change ends.

## Phase 33: Event management refactor (2026-09-11)

FR-228 through FR-233, plus the amendments to FR-218 and FR-219, from the clarification session of
2026-09-11. Story: **US4**, extended. Ids resume at **T511**. Migration head moves to **`000041`**;
`SCHEMA.md` moves with it.

**THIS PHASE IS TWO WAVES AND THE FIRST IS INDEPENDENTLY SHIPPABLE.** Wave 1 (T511–T524) is the fee
model. Wave 2 (T525–T539) is the information architecture. They share no schema and only one screen.
**Wave 1 changes how money is computed on the guest purchase journey — the most heavily covered flow
in the product — and wave 2 touches no guest surface at all.** Land them as separate commits: a
regression in wave 1 is a pricing bug in front of buyers, and mixing it with a console re-layout
makes the bisect useless.

**THE FEE DOMAIN IS `internal/order`, NOT `internal/event`.** `fees` was created by migration 0010
for the booking path and its handlers live in `internal/order/admin_handler.go`. `fees.event_id` puts
an events foreign key in the order domain's table — **a schema relationship, not an import.** No
`import` of `internal/event` may be added anywhere in this phase; `cmd/api/architecture_test.go`
fails the build if one is, and `internal/order/event_provider.go` is the established answer if a read
is ever genuinely needed.

**THE BOOKING PATH ALREADY KNOWS THE EVENT.** `BookingRequest.EventID` is required and validated in
`internal/order/dto.go`, so the scoped read needs no derivation — which matters, because **`orders`
carries no `event_id` column** and the only path from an order to its event is
`order_items → ticket_types → events`.

**Ten traps.**

1. **`UNIQUE (event_id, name)` ALONE DOES NOT CONSTRAIN THE GLOBAL ROWS.** PostgreSQL treats `NULL`
   as distinct from `NULL`, so a composite index admits any number of global rows named `PPN`, each
   applied to **every booking on every event**. Two **partial** indexes are required. T523 pins it,
   and it is the most consequential assertion in the phase.
2. **An event fee named for an active global fee double-charges and nothing downstream catches it.**
   The two rows differ in `event_id`, so no index can refuse them. Refuse at **write time**, on both
   fee surfaces. `order_fees` freezes whatever was computed.
3. **THE SCOPED READ MUST STAY ONE QUERY ON THE BOOKING TRANSACTION.** `ListActiveFeesTx` is called
   inside the quota-lock transaction so it does not take a second pool connection while row locks are
   held. Two scopes MUST NOT become two round trips, and neither may become a cache read.
4. **`resetDatabase` TRUNCATES `fees`, so the suite has NO global fees by default.** `createFee` must
   gain a scope argument (T521) or every new assertion passes while proving nothing.
5. **`cmd/api/permissions_test.go` COMPARES ROUTES TO SEEDS IN BOTH DIRECTIONS.** The middleware
   fails closed — an unseeded route is refused for **everyone**, the Super Admin included. It was the
   first thing that failed, as predicted.

   **CORRECTED 2026-09-11: this needs TWO migrations, not one.** The both-directions check means a
   SEED WITHOUT A ROUTE fails too, so seeding wave 2's routes in `000041` would have failed the build
   the moment wave 1 shipped alone. `000041` seeds the four `/admin/fees` routes; `000042` seeds
   wave 2's **34** and carries no schema. A plan that splits delivery must split its seeds the same
   way.
6. **DELETING AN EVENT IS ALREADY RESTRICTED.** `ticket_types.event_id` is `ON DELETE RESTRICT`, so
   an event with ticket types refuses deletion. `fees.event_id` is `ON DELETE CASCADE`;
   `order_fees` is not a foreign key at all, so **past orders keep their frozen lines**. The dialog
   must present the RESTRICT refusal as a reason, not a generic failure.
7. **A SECOND WRITE PATH TO `events` IS A SECOND PLACE TO FORGET CACHE INVALIDATION.** The Admin's
   new update route reaches cached rows and MUST invalidate exactly as the Super Admin's does.
8. **FEES MUST NOT ENTER A CACHED EVENT DTO.** `SCHEMA.md`'s `username_prefix` comment states the
   rule: adding a column to a cached PAYLOAD is what attaches Principle VII's invalidation duty.
9. **THE ADMIN'S ORDERS LIST REUSES THE EXISTING `event_id` FILTER.** `internal/order/admin_handler.go`
   already reads an optional `event_id` and the join behind it already exists. A second join is how
   the two lists come to disagree about what "an order on this event" means.
10. **THE TAB MUST LIVE IN THE URL.** `/admin` redirects to the detail page (FR-222), so without a
    tab parameter the Admin's entire workspace sits behind one unaddressable screen.

### Wave 1 — Database

- [X] T511 [US4] Add `fees.event_id`, swap the uniqueness indexes and seed every new route's
  permission in `backend/migrations/000041_event_scoped_fees.up.sql` / `.down.sql`, and move
  `SCHEMA.md` in the same commit (FR-228, D-02).

  **Statement order is load-bearing.** Add the column; **drop `fees_name_key`**; create
  `UNIQUE (name) WHERE event_id IS NULL` and `UNIQUE (event_id, name) WHERE event_id IS NOT NULL`;
  index `fees(event_id)`. Leaving the old constraint standing admits no event fee named for a global
  one and fails on the first.

  **NO data statement.** The two seeded rows (`PPN` 11%, `Admin Fee` Rp1200) become global by having
  no `event_id` the moment the column exists without a default. The superseded copy-per-event model
  needed 2×N rows; this needs zero.

  **The `SCHEMA.md` comment MUST carry trap 1's reasoning**, not just the FR reference. Collapsing
  two partial indexes into one composite looks tidier, passes every existing test, and silently
  double-charges the whole product the first time a second global fee exists.

  The down migration restores the single `UNIQUE (name)` — which **fails if any event fee duplicates
  a global name**. Say so in the file rather than letting a rollback fail mysteriously. Verify
  down-then-up against real PostgreSQL.

  Seeds: the permission rows for every route T515, T516, T525, T526 and T527 mount. Grant leaves,
  never folders (trap 5).

### Wave 1 — Backend, `internal/order`

- [X] T512 [US4] Make the booking fee read event-scoped in `backend/internal/order/queries/*.sql`,
  then `sqlc generate` (FR-228).

  `ListActiveFeesTx` becomes `WHERE is_active AND (event_id IS NULL OR event_id = $1)`, ordered
  **globals first, then `position`**. One query, on the booking transaction (trap 3) — not two reads
  unioned in Go, and never a cache read.

  Ordering between scopes is presentation only: a `PERCENT` fee is computed against the subtotal and
  a `FIXED` one is flat, so **no fee is computed on another fee** and the total cannot change with
  the order. Say that in the query comment so a later reader does not "fix" it.

  Also add: the global-only admin list, the per-event union list, and the **active-global
  name-collision check** T515 and T516 both call.

- [X] T513 [P] [US4] Add `scope` and `editable` to the fee payload in
  `backend/internal/order/dto.go` (FR-228, Principle III).

  Both are **computed at the boundary** — `scope` from `event_id`, `editable` from the caller's role
  and the row's scope. Neither is stored and the sqlc row does not escape the repository.

  The Super Admin's write DTO takes an **optional** `event_id`; the Admin's **rejects** one outright.
  Ignoring an unexpected field trains a client to send it and leaves the next reader unsure whether
  it was honoured (Principle XIII).

- [X] T514 [US4] Pass the booking's event into the fee computation in
  `backend/internal/order/service.go` (FR-228).

  `computeFeeLines` is **unchanged arithmetic** — only its input set changes. The call site already
  holds `req.EventID`. Do not move the read out of the transaction to make the signature tidier
  (trap 3).

- [X] T515 [US4] Rework `/super-admin/fees` for two scopes in
  `backend/internal/order/admin_handler.go` (FR-228).

  `GET` with no query returns **global rows only** — this is the standalone page and the only editor
  of `PPN`. `GET ?event_id=…` returns the **union**, each row carrying `scope` and `editable`.
  `POST` creates global when `event_id` is absent and event-scoped when present; `PATCH`/`DELETE`
  handle either.

  **Flat routes only.** `internal/event/admin_handler.go` records that PRD.md §1.5 is LOCKED —
  scope travels in the body, never as a path segment. There is no `/events/:id/fees`.

  Refuse a create whose name matches an **active global** fee (trap 2).

- [X] T516 [US4] Mount `/admin/fees` on `staffAPI` with the scope forced from the session, in
  `backend/internal/order/admin_handler.go` and `backend/cmd/api/main.go` (FR-228, Principle XIII).

  The event comes from `auth.ActingContext.EventID`. `GET` returns the union; writes touch **event
  rows only** — naming a global fee's id is refused, and **a body carrying `event_id` is refused, not
  ignored**.

  Register beside the existing `pointsHandler.RegisterAdminRoutes(staffAPI)` block. Without T511's
  seeds these routes are dead for everyone (trap 5).

- [X] T517 [P] [US4] Cover the two-scope fee model in `backend/internal/order/*_test.go` (FR-228,
  SC-026).

  The union read; **globals-first ordering**; a booking on an event with no fees of its own charging
  `subtotal + globals`; both collision refusals; an Admin write naming a global id refused; an Admin
  body carrying `event_id` refused.

  **One test must be written to fail against a composite index** — insert two global rows named
  `PPN` and assert the second is refused. Against `UNIQUE (event_id, name)` this passes insertion and
  the test goes red, which is the only automated signal that trap 1 was avoided.

### Wave 1 — Frontend, the Fee tab

- [X] T518 [P] [US4] Add the fee client to `frontend/services/` (FR-228, Principle X).

  Server-side reads and **server actions** for the writes, validating against the shared schema. The
  browser never addresses the ticketing API.

  **Do not fold fees into the event payload** to save a request. That payload is cached, and adding
  fees to it attaches Principle VII's invalidation duty to every fee edit (trap 8).

- [X] T519 [US4] Build `frontend/components/shared/event-detail/fee-tab.tsx` (FR-228, FR-230).

  **ONE component for both roles.** Global rows render read-only — visible, without controls — beside
  the event's own editable rows. The Super Admin does **not** get edit controls on global rows here
  either: editing `PPN` from inside one event's page reprices every event, and a screen scoped to one
  event cannot honestly present a control with that reach. The standalone `/super-admin/fees` page is
  where that happens.

  The role difference on this tab is its **presence**, not its contents — which is what keeps it one
  component rather than a role-conditional pair.

  **An empty event-fee list is a priced state, not a misconfiguration.** A free or invitation-only
  event has one. It must not render as an error or as "nothing configured yet".

- [X] T520 [P] [US4] Unit-test the Fee tab in `frontend/components/shared/event-detail/` (FR-228).

  A global row renders **no** edit or delete control for either role; an event row renders both; the
  empty event-fee list renders its priced-state copy rather than an error.

### Wave 1 — Acceptance

- [X] T521 [US4] Give `createFee` a scope and claim a subnet, in
  `frontend/__test__/support/api.ts` and `frontend/__test__/support/env.ts` (Principle VIII, IX).

  `createFee` gains a scope argument — global or an event id (trap 4). **`resetDatabase` truncates
  `fees`**, so nothing is global until a test makes it so; a helper that keeps posting scopeless
  bodies leaves every assertion below passing for the wrong reason.

  Add `"event-fees": 29` to `CLIENT_SUBNETS`. Reusing an identity makes an unrelated scenario fail
  with "Too many attempts."

- [X] T522 [US4] Write the scope-union assertions in
  `frontend/__test__/specs/event-fees.spec.ts` (SC-026, quickstart 28–29).

  1. **A global fee reaches an event created afterwards** — seed the global, *then* create the event,
     then book. The line is on the order. No pre-existing scenario can catch this, and under the
     superseded copy-per-event model the event would have charged its subtotal alone.
  2. **Two events with different event fees price the same basket differently**, and neither carries
     the other's line.
  3. **An event with no fees of its own still charges the globals** — `total_amount` is
     `subtotal + globals`, not `subtotal`.

- [X] T523 [US4] Write the two refusal assertions in
  `frontend/__test__/specs/event-fees.spec.ts`, **and confirm the first fails against a composite
  index before T511 lands the partial ones** (SC-026, traps 1–2).

  4. A **second global** fee named `PPN` is refused. **This is the ordering that is not a
     preference**: against `UNIQUE (event_id, name)` the insert succeeds, so the assertion must be
     seen RED or it proves nothing about the index that shipped. Every event in the product
     double-charges from the moment this one passes wrongly.
  5. An **event** fee named for an active global fee is refused — on both fee surfaces. No index can
     provide this, and `order_fees` freezes the double charge permanently.

- [X] T524 [US4] Update the covered flows in `frontend/__test__/specs/guest-purchase.spec.ts` and
  `frontend/__test__/specs/admin-console.spec.ts`, in the **same commit** as wave 1 (Principle VIII).

  **OUTCOME: BOTH PASS UNMODIFIED, and the task's own prediction was wrong.** `guest-purchase.spec.ts`
  36/36 and `admin-console.spec.ts` 45/45, neither edited.

  The reasoning that failed: `createFee` gained an **optional** `eventId`, so its existing call still
  creates a GLOBAL fee — and a global fee prices a booking exactly as every fee did before FR-228.
  `/super-admin/fees` going global-only likewise changed nothing for a spec whose fees are all global.

  **What this says about the change, recorded rather than tidied away:** the behaviour FR-228 actually
  introduced is one no existing scenario could reach, because none creates a fee BEFORE the event it
  must apply to. That is why the coverage lands as a NEW spec file rather than as edits to old ones,
  and why "the covered flows still pass" is evidence here rather than the absence of it.

  **Wave 1 ships here.** It is green and shippable without any of wave 2.

### Wave 2 — Backend

- [X] T525 [US4] Mount the Admin's event surface on `/api/v1/admin` in
  `backend/internal/event/admin_handler.go` and `backend/cmd/api/main.go` (FR-230, FR-232, research
  Decision 22).

  **The same handler methods, a different scope resolver** — the event id is forced from
  `auth.ActingContext.EventID` instead of read from the path, query or body. Do not copy the
  handlers: two copies of event validation drift, and the drift is invisible until one workspace
  accepts what the other refuses.

  Routes: event read/update, content, social, ticket types, packages, prefix. **Do NOT register
  create or delete** (FR-229, FR-042) — the refusal is the absence of a route, so
  `cmd/api/permissions_test.go` can see it.

  **The update path MUST invalidate the cached event payloads exactly as the Super Admin's does**
  (trap 7). A second write path is a second place to forget it.

- [X] T526 [US4] Mount `/admin/orders` and `/admin/attendees` in
  `backend/internal/order/admin_handler.go` and `backend/cmd/api/main.go` (FR-231).

  **Reuse the existing optional `event_id` filter** with the id forced from the session (trap 9).
  `orders` carries no `event_id` column; the join runs `order_items → ticket_types → events` and
  already exists behind that filter. Writing a second join is how the two lists come to disagree.

  No `event` column and no `event_id` parameter: the Admin's list is single-event by definition.

- [X] T527 [US4] Add the event summary read in `backend/internal/event/` (FR-233, SC-028).

  Status, and revenue as **two figures** — gross (`SUM(total_amount)`) and net (`SUM(subtotal)`).

  **Both exclude free registrations, and that is a DERIVATION, not a status check.** `PAID` has two
  origins; an order is a registration when it carries an `order_items` line for a ticket type with
  `is_visible = FALSE`. `SCHEMA.md` states the duty: *"Any surface reporting revenue MUST apply that
  derivation; the status alone no longer implies money moved."*

  Both figures come from each order's **frozen `order_fees`**, never recomputed from the event's
  current fee rows — recomputing restates history.

- [X] T528 [P] [US4] Cover the Admin's scoping in `backend/internal/event/*_test.go` and
  `backend/internal/order/*_test.go` (SC-027).

  An Admin naming another event's id is refused; an Admin reaching event delete is refused **using
  their own event's id**, so the refusal cannot be mistaken for cross-event scoping; the Super
  Admin's behaviour is unchanged; the revenue derivation excludes a registration.

### Wave 2 — Frontend

- [X] T529 [US4] Build the tab shell in `frontend/components/shared/event-detail/` (FR-230, trap 10).

  Sub-sidebar at `lg` and above, **tabs on mobile**. The active tab is a `searchParams` read on a
  server component, so a tab is linkable, reloadable and reachable by the back button.

  A tab the role does not hold is **absent, never disabled** (FR-229). Read-only rows *inside* a held
  tab are the exception and are shown (T519).

- [X] T530 [P] [US4] Rebuild the event list in
  `frontend/app/(super-admin)/super-admin/(workspace)/events/page.tsx` (FR-232, FR-233).

  `components/ui/data-table` — name, quota, start/end, and a control that **opens the event's public
  page**, distinct from the row's own navigation to the console detail. Two destinations share the
  row and must be distinguishable before clicking.

  **The quota column MUST state which quantity it shows.** `ticket_types.quota` is REMAINING quota,
  never an allocation; a column headed only "Quota" will be read as an allocation by everyone.

  Summary cards count `events.status`, whose only values are `DRAFT`, `PUBLISHED` and `COMPLETED`.
  "Ended" is `COMPLETED` — **nothing derives a status from a date**.

- [X] T531 [US4] Convert the Super Admin detail page to cards + tabs in
  `frontend/app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx` (FR-230, FR-233).

  `EventEditor`, `EventContentManager`, `TicketTypesSection` and `PackagesSection` are **moved and
  re-parented, not rewritten**. T&C, activities, guest stars and guidelines become **one tab**.

  `EventDangerZone` is replaced by a **header delete control with the shared alert dialog** from
  `components/shared/` — never `window.confirm`, which Playwright dismisses by default so the guard
  it appears to provide cannot be exercised. The dialog must present the `ON DELETE RESTRICT`
  refusal as a reason (trap 6).

  Revenue renders as **two labelled figures**. Two unlabelled money figures differing by ~11% read as
  a bug. Must survive ~400px as stacked rows, not colliding columns.

- [X] T532 [US4] Turn `/admin/event` into the same detail page, entered directly, in
  `frontend/app/(admin)/admin/(workspace)/event/page.tsx` (FR-230, FR-232).

  Event from the session, **no list step and no event picker**. No Fee tab is withheld — the Admin
  holds it (T519) — but **no delete control** appears in the header (FR-229). The branding form this
  route holds today becomes the Brand colour tab; the Prefix tab closes FR-219's recorded gap.

- [X] T533 [US4] Merge tickets and packages into one table with a `Type` column, in
  `frontend/components/super-admin/ticket/` (FR-230).

  One table, `Type` reading `Package` or `Single`. **Merging the presentation MUST NOT merge the
  records** — `order_items_line_kind_chk` still refuses a line carrying both a `ticket_type_id` and a
  `package_id`, and the two remain separately created and separately deleted.

- [X] T534 [P] [US4] Add the Admin's list pages at
  `frontend/app/(admin)/admin/(workspace)/orders/page.tsx` and `.../attendees/page.tsx` (FR-231).

  `components/ui/data-table`, **no event column and no event filter**. `ListPagination` MUST NOT gain
  new callers — it is to be deleted once nothing uses it.

  An order's fee lines come from its frozen `order_fees`, not the event's current rows.

- [X] T535 [P] [US4] Add Orders and Attendees to the Admin's rail in
  `frontend/components/admin/admin-shell.tsx` (FR-218, amended).

  Both under MAIN MENU, after Event Management. Rendering a link is not granting access — the API
  settles it, and T511's seeds are what make the routes live at all.

- [X] T536 [P] [US4] Unit-test the new frontend surfaces in `frontend/components/` (FR-230, FR-233).

  The `Type` column's two values; the tab shell's URL round-trip; the two labelled revenue figures at
  ~400px; the quota column's heading; the Admin detail rendering no delete control.

### Wave 2 — Acceptance

- [X] T537 [US4] Claim a subnet and assert the Admin's journey in
  `frontend/__test__/support/env.ts` and `frontend/__test__/specs/admin-event.spec.ts` (SC-027,
  quickstart 30).

  `"admin-event": 30` in `CLIENT_SUBNETS`.

  The Admin **lands directly on the event detail** — no list, no picker. The Fee tab is **present**,
  globals without controls. **No delete control in the header.** The tab is in the URL: copy the
  address on the Tickets tab, reload it in a fresh context, land on that tab.

  **Then go around the screen, because absence from markup proves nothing about access.** With the
  Admin's own credential, call the API directly: `DELETE` the event **naming their own event id**;
  `PATCH` and `DELETE` a global fee id; `POST /api/v1/admin/fees` with an `event_id` in the body.
  All refused.

- [X] T538 [US4] Assert the revenue cards in `frontend/__test__/specs/admin-event.spec.ts` (SC-028,
  quickstart 31).

  One settled purchase and one free registration on the same event — `free-registration.spec.ts`
  already knows how to arrange both. **Both figures exclude the registration**, and gross minus net
  equals exactly that order's frozen `order_fees` sum.

  A card that sums `PAID` totals books the giveaway as income and fails here. That is the point: it
  is the only assertion that observes the derivation rather than the status.

- [X] T539 [US4] Update the covered console flows in
  `frontend/__test__/specs/event-admin.spec.ts`, `event-social.spec.ts` and
  `shell-correspondence.spec.ts`, in the **same commit** as wave 2 (Principle VIII).

  **OUTCOME: far smaller than predicted, and the prediction was wrong twice over.**

  `event-admin.spec.ts` (79 KB) passed **49/49 UNMODIFIED** — it drives the API and the leaderboard,
  not the detail page's sections. `event-social.spec.ts` passed **22/22** and
  `shell-correspondence.spec.ts` **2/2**, both unmodified: the first drives the API and the GUEST
  pages, the second the guest chrome rather than the Admin's rail.

  **The file that actually broke was `admin-console.spec.ts`, which the task did not name** — 10 of
  45 failed, every one a scenario expecting the inventory sections on page load now that they sit
  behind a tab. `GuestJourney.openEvent` gained an `EventDetailTab` argument and 12 call sites name
  the tab they need.

  **One of those was a FALSE PASS waiting to happen, not just a break.** The reschedule scenario's
  three `toHaveCount(0)` assertions — "no warning while every window sits inside the event" — would
  have passed on the default tab for entirely the wrong reason: the warning is not absent there, it
  is simply not on that page. Those four navigations now name the inventory tab, and the reason is
  recorded beside them.

  **It also caught a bug this phase introduced.** Adding `scope` to the orders/attendees query key
  left the SUPER ADMIN's pages seeding the unscoped key, so hydration no longer matched and a paging
  scenario failed on `/super-admin/orders` — a page wave 2 never meant to touch.

### Closing the spec gap the clarify pass opened

- [X] T540 [US4] Add the User Scenarios for FR-228–FR-233 to `spec.md` and re-check
  `checklists/requirements.md`. **DONE 2026-09-11, pulled to the front of the phase.**

  `/speckit-clarify` unchecked **"All acceptance scenarios are defined"** and **"User scenarios cover
  primary flows"** on 2026-09-11 because these requirements arrived without stories. The assertions
  in T522, T523, T537 and T538 are those scenarios; this task writes them into the User Scenarios
  section as US4 scenarios and returns the checklist to **16/16**.

  **Done first, before T511**, rather than last: scenarios written before the code describe intended
  behaviour, where scenarios written after describe whatever shipped.

  **What landed:** US4 gained **scenarios 15–26** and a restated scope paragraph and Independent Test
  covering the extension. The checklist returned to **16/16**. Its "Structural integrity" block was
  also corrected — it had claimed *"128 functional requirements, sequential FR-001..FR-139"* while the
  spec holds **231, FR-001..FR-233**, and had been stale since roughly FR-140. Two numbers are
  genuinely unused and are now recorded as such: **FR-179**, retired deliberately, and **FR-150**, an
  unreferenced gap.

### Dependencies within Phase 33

**Wave 1 is a prerequisite for nothing in wave 2 except T532's Fee tab**, and wave 2 is a
prerequisite for nothing in wave 1. Either may land first; they are written wave-1-first because
wave 1 is the one that touches money.

```text
T511 (migration) ──┬─> T512 ──> T514 ──> T515 ──┬─> T517
                   │                    T516 ──┘
                   ├─> T513 [P]
                   └─> T525, T526, T527  (wave 2 backend; needs the seeds)

T512..T516 ──> T518 ──> T519 ──> T520 [P]
T521 ──> T522 ──> T523 ──> T524        (T523 must be seen RED first)

T525..T527 ──> T529 ──> T531 ──> T532
                   ├──> T530 [P]
                   ├──> T533
                   └──> T534 [P], T535 [P], T536 [P]
T537 ──> T538 ──> T539
```

**T511 blocks almost everything**, because the middleware fails closed: every route T515, T516, T525,
T526 and T527 mount is refused for everyone until its seed exists (trap 5). Expect
`cmd/api/permissions_test.go` to be the first failure of the phase, and treat the seed block as real
work rather than a footnote.

**T523 has the one ordering in this phase that is not a preference.** Its first assertion must be
confirmed RED against a composite unique index before T511's partial indexes land. Written after,
it passes either way and says nothing about the index that shipped — and the defect it guards
double-charges every event in the product, silently, from the first duplicate global row.

**T524 and T539 are not cleanup.** Each updates covered flows in the same commit as the behaviour it
covers, which Principle VIII requires rather than encourages. T539 is the largest single piece of
work in wave 2: `event-admin.spec.ts` alone is 79 KB and every interaction with the detail page moves.

**Parallel opportunities**: T513, T517, T520, T530, T534, T535 and T536 touch distinct files and
carry no dependency on each other. T518/T519 are sequential only because the tab consumes the client.

### Independent test criteria

- **Wave 1 is done** when two events with different fee sets price the same basket differently, a
  global fee reaches an event created after it, an event with no fees of its own still charges the
  globals, and both name collisions are refused — with `guest-purchase.spec.ts` green after its
  scope-argument update.
- **Wave 2 is done** when an Admin lands on their event detail with no list step, the tab survives a
  reload from a copied URL, the Admin is refused event deletion and every global-fee write **at the
  API** using their own event's id, and the revenue card excludes a free registration from both
  figures.

### Suggested landing order

**Wave 1 alone is a shippable commit** and is the MVP of this phase: it changes pricing, it is fully
covered by T522–T524, and it leaves every console screen exactly as it is today. Ship it, watch it,
then start wave 2.

## Phase 34: Order and attendee summaries, and the inventory table (2026-09-11)

FR-234 through FR-238, from the clarification session of 2026-09-11 (second round). Story: **US4**,
extended again. Ids resume at **T541**. Migration head moves to **`000047`**.

**THREE OF THESE FIVE REQUIREMENTS ARE CORRECTIONS TO WHAT PHASE 33 SHIPPED, NOT NEW FEATURES.**
FR-236 deletes the two card sections that phase left standing beside the new table, FR-237 replaces a
hand-rolled tab rail with the design system's own component, and FR-238 closes ten lint errors that
shipped because the linter was never run. Only FR-234 and FR-235 add a surface. Reading this phase as
"two summaries" underestimates it by more than half.

**T541 COMES FIRST, AND THE REASON IS A PATTERN RATHER THAN A PREFERENCE.** The same two checklist
items — acceptance scenarios, primary-flow coverage — have now regressed twice, both times because a
clarification session added requirements faster than it added the scenarios that make them
checkable. Writing them first is what stops the scenarios being back-filled to match whatever got
built.

**Ten traps.**

1. **THREE QUERIES NOW SHARE ONE `WHERE` CLAUSE, AND THE NEW ONE DELIBERATELY OMITS A PREDICATE.**
   `CountOrdersAdmin` already carries the standing instruction *"Pairs with ListOrdersAdmin below.
   Keep the two WHERE clauses identical."* The status-count query is that same clause **minus the
   status predicate**, grouped by status (FR-234). A later reader "restoring consistency" by adding
   the predicate back would make every card report either its own count or zero — which looks like a
   filtering bug rather than a copied line.
2. **THE COUNTS MUST BE ZERO-FILLED IN GO, NOT LEFT TO THE `GROUP BY`.** A status with no orders
   produces no row. Rendering only what the query returned makes a status vanish from the card row,
   which reads as a broken card rather than an empty bucket (FR-234, and FR-009 already says this for
   the sold breakdown).
3. **ORDERS ARE NOT UNITS.** `SoldBucket` breaks the same four statuses down by UNITS for a ticket
   type. A three-ticket order is ONE row in the new count and THREE units in that one. Neither may
   borrow the other's vocabulary, and a component that renders both must not share a label.
4. **A FREE REGISTRATION COUNTS AS `PAID` HERE AND IS EXCLUDED FROM REVENUE (FR-233).** That
   divergence is deliberate and recorded. Any change that makes the two agree breaks one of them:
   either revenue starts counting giveaways as income, or this list stops counting orders it is
   displaying.
5. **"ATTENDEE" AND "TICKET HOLDER" ARE DIFFERENT SETS.** A slot is created at BOOKING, so the list
   legitimately holds people whose order is `PENDING` or `EXPIRED`. FR-235's cards count rows that
   resolved to an issued ticket; counting every attendee row would report people who never paid as
   expected guests — the most misleading number this page could show.
6. **`ListAttendeesAdmin` DOES NOT JOIN `tickets` TODAY.** It reads `attendees` and `orders` and
   derives `is_registration`. The admission figures need ticket status, and tickets exist only for
   settled orders — that join IS the implementation of "ticket holders", not an optimisation.
7. **DELETING THE CARD SECTIONS DELETES THE SOLD BUCKETS' ONLY SURFACE** unless the expanding row
   lands with them. `sold_by_status` exists because an operator subtracted released units from
   remaining quota twice (spec 025 FR-007). Ship T552 before T551 and that guard is gone for however
   long the gap lasts.
8. **THE TAB MUST STAY A LINK THROUGH THE `Tabs` SWAP.** `components/ui/tabs.tsx` is Base UI, whose
   parts take a `render` prop — each trigger renders as a `Link`, exactly as `Button` does elsewhere.
   A `Tabs` implementation that switches panels on click satisfies the design, breaks FR-230, and
   **looks correct in every screenshot**.
9. **`bun run lint` IS NOW PART OF THE GATE.** Phase 33 was green on type-checking and all three test
   tiers while ten lint errors stood. Two rules bite: `contract/test-required` on every new module and
   `contract/one-component-per-file` on any file that grows a second export.
10. **`eslint-rules/untested-baseline.json` IS NOT THE ROUTE OUT.** An untested module leaves the
    coverage report rather than counting as zero, so waiving a test RAISES the reported percentage
    while lowering the tested share. The baseline is for files where a unit test is the wrong tier.

### Closing the spec gap, first

- [X] T541 [US4] Write the US4 acceptance scenarios for FR-234–FR-238 in `spec.md` and re-check
  `checklists/requirements.md`.

  US4 ends at scenario 26. Add one per requirement at least: the status cards and what they do and do
  not respond to; the admission cards and the ticket-holder/attendee distinction; the inventory table
  as the whole surface, with its expanding row and its two create buttons; the tab rail still
  answering a copied URL after the component swap.

  **FIRST, not last.** This is the third time these two items have moved, and the previous phase's
  T540 carries the same instruction for the same reason: scenarios written after the code describe
  whatever shipped.

  **DONE 2026-09-11.** US4 gained **scenarios 27–32** — the status cards and what they do and do not
  respond to; registrations counted as `PAID` while revenue excludes them; ticket holders versus
  attendee rows; the inventory table as the whole surface; a copied tab URL surviving the component
  swap. The scope paragraph and a second Independent Test came with them, and the checklist returned
  to **16/16**.

### Backend — the two summaries

- [X] T542 [US4] Add the order status count query to `backend/internal/order/queries/order.sql`, then
  `sqlc generate` (FR-234).

  `SELECT os.name, count(*) … GROUP BY os.name` over **the same `WHERE` clause as
  `CountOrdersAdmin`, minus the status predicate** (trap 1). Carry that instruction into the new
  query's comment beside the existing "keep the two identical" note, naming the omission as
  deliberate — otherwise the next person reconciling the three queries removes the difference.

  The event filter arrives as `ticket_type_ids`, exactly as it does for the list, so the Admin's
  forced event resolves the same way in all three.

- [X] T543 [P] [US4] Add the attendee admission count query to
  `backend/internal/order/queries/order.sql`, then `sqlc generate` (FR-235).

  Joins `tickets` — which `ListAttendeesAdmin` does not (trap 6) — and groups by ticket status.
  Attendee rows with no ticket are **excluded**, not counted as a fourth bucket: they belong to
  orders that never settled and nobody is coming on one (trap 5). The same `WHERE` clause as the
  attendee list otherwise.

- [X] T544 [US4] Add the repository, service and DTO layers in
  `backend/internal/order/repository.go`, `admin_service.go` and `dto.go` (FR-234, FR-235).

  **Zero-fill in the service** (trap 2): build the four order statuses from the master list and the
  three ticket statuses from theirs, then fill from the query's rows. A status with no orders
  reports `0` rather than being absent.

  The DTO names them for what they count — orders and ticket holders — and MUST NOT reuse
  `SoldBucket`, which counts units (trap 3). Record the FR-233 divergence in the payload's comment
  (trap 4) so nobody reconciles the two surfaces by changing one.

- [X] T545 [US4] Mount the summary routes and seed their permissions in
  `backend/internal/order/admin_handler.go`, `backend/cmd/api/main.go` and
  `backend/migrations/000047_list_summaries.up.sql` / `.down.sql` (FR-234, FR-235).

  Four routes: `/admin/orders/summary`, `/admin/attendees/summary` and the `/super-admin` pair. The
  Admin's take their event from the session through the existing `forceEventScope`; the Super
  Admin's accept the same filters their lists do.

  **Every route needs its seed or it is dead for everyone** — `auth.Authorize` fails closed, and
  `cmd/api/permissions_test.go` checks routes against seeds in BOTH directions, so this migration
  must land with the routes and not before.

- [X] T546 [P] [US4] Cover both summaries in `backend/internal/order/*_test.go` (FR-234, FR-235).

  The counts respect search and event and **ignore the status filter** (trap 1) — assert both halves,
  because a query that ignored every filter also passes the second. A status with no orders reports
  zero rather than vanishing. A free registration lands in `PAID` (trap 4). An attendee on an
  unsettled order is **absent** from the admission figures while present in the list (trap 5).

### Frontend — the summary cards

- [X] T547 [P] [US4] Add the wire types and the four BFF read routes in
  `frontend/types/order/order.ts`, `frontend/app/api/admin/{orders,attendees}/summary/route.ts` and
  the `/api/super-admin` pair (FR-234, FR-235).

  The Admin's routes DROP `event_id` rather than forwarding it, as their list routes already do —
  the scope is the session's and a proxy offering one the API refuses reads as a bug in the proxy.

  **Each route handler carries its own test** (`contract/test-required`, trap 9). Route handlers are
  explicitly not covered by the server-component exemption: they hold query parsing and refusal
  paths that no browser scenario walks.

- [X] T548 [US4] Build the order status cards in
  `frontend/components/shared/list-summary/order-status-cards.tsx`, with its test (FR-234).

  Four labelled counts, zero-filled. **They are also navigation**: each card links to the list
  filtered to that status, which is why the counts themselves must not respond to the status filter
  — clicking one would otherwise zero the other three and hide what you would switch to.

  Label them as ORDERS. A three-ticket order is one here and three in a ticket type's sold
  breakdown (trap 3).

- [X] T549 [US4] Build the attendee admission cards in
  `frontend/components/shared/list-summary/attendee-admission-cards.tsx`, with its test (FR-235).

  Ticket holders, admitted, not yet admitted, revoked. **The card must name what it counts**: an
  organiser reading "412" needs to know it excludes people on orders that never settled, or they
  will reconcile it against the row count below and find it short.

- [X] T550 [US4] Wire both card rows into all four list pages —
  `frontend/app/(admin)/admin/(workspace)/{orders,attendees}/page.tsx` and the `(super-admin)`
  pair (FR-234, FR-235).

  Read alongside the list, not inside it: a summary that failed must not take the table down with
  it, matching how the event detail treats its own cards.

  **The Super Admin's pages keep their event filter and the counts follow it**; the Admin's have no
  event control and the counts are their event's by construction.

### Frontend — the inventory table becomes the whole surface

- [X] T551 [US4] Add the expanding row to
  `frontend/components/shared/event-detail/inventory-table.tsx` (FR-236).

  Expanded, a row carries the five sold buckets and both date windows — on sale, and admits. **This
  lands BEFORE the deletion below** (trap 7): the buckets exist because an operator subtracted
  released units from remaining quota twice, and between T552 and T551 that guard would not exist.

  Package rows expand too. Their availability is derived from constituents' remaining quota, and
  they carry the same buckets.

- [X] T552 [US4] Replace the card sections with a toolbar and dialogs, and DELETE
  `frontend/components/super-admin/ticket/{ticket-types-section,packages-section}.tsx` (FR-236).

  **New ticket type** and **New package** above the table, each opening the existing form in a
  dialog; a row's Edit reopens the same dialog prefilled; Delete keeps the shared confirmation.

  **TWO buttons, not one.** The presentation merged; the records did not —
  `order_items_line_kind_chk` still refuses a line carrying both ids, and the `Type` column is a
  label rather than a field.

  The forms are MOVED into dialogs, not rewritten. Anything the sections held that neither the
  table nor the expanded row carries must be accounted for before the file goes.

- [X] T553 [P] [US4] Unit-test the table's new behaviour in
  `frontend/components/shared/event-detail/` (FR-236).

  A row expands to its buckets and both windows; the two create buttons open their own form; Edit
  prefills; the page carries **no maximum width** (FR-236) — it is a table surface, and a centred
  column throws away the width the columns need.

### Frontend — the tab rail

- [X] T554 [US4] Rebuild `frontend/components/shared/event-detail/event-tab-nav.tsx` on the project's
  `Tabs` component, `orientation="vertical"` with `variant="line"` (FR-237).

  **Each trigger renders as a `Link` through Base UI's `render` prop** — the tab stays in the URL
  (FR-230), because `/admin` redirects here (FR-222) and a tab held in React state would put an
  Admin's whole workspace behind one unaddressable screen.

  Update the existing `event-tab-nav.test.tsx` rather than replacing it: its assertions — an `href`
  per tab, and a marked active tab — are exactly what must survive the swap (trap 8).

  **TWO THINGS FOUND WHILE DOING IT, both recorded because neither was in the task.**

  1. **`components/ui/tabs.tsx` never passed `orientation` to Base UI.** It destructured the prop out
     and used it ONLY for `data-orientation`, so a caller asking for `vertical` got a root labelled
     vertical and CHILDREN still reporting horizontal — indicator and arrow-key navigation both
     running the wrong way. Unnoticed because every caller until now was horizontal, where the label
     agreed with the default. Fixed in the shared component; the rail is its first vertical caller.
  2. **The active tab is `aria-selected`, not `aria-current`.** Base UI's tab semantics replace the
     link's. The triggers stay anchors carrying an `href` — FR-230 holds — but `role="link"` queries
     no longer match them, which also required a one-line fix in `event-detail-shell.test.tsx`.
     `nativeButton={false}` is set so Base UI does not stamp `type="button"` onto every `<a>`.

### Acceptance

- [X] T555 [US4] Assert both summaries in `frontend/__test__/specs/admin-event.spec.ts` (FR-234,
  FR-235).

  Arrange orders in more than one status and settle one; the cards report them. **Then apply a
  search and watch the counts move, and apply a status filter and watch them NOT move** — one
  scenario for each half, because a summary that ignored every filter passes the second alone.

  For attendees: one settled order and one expired, and the admission figures count only the first
  while both appear in the list.

- [X] T556 [US4] Update the inventory scenarios in
  `frontend/__test__/specs/admin-console.spec.ts` (FR-236).

  Eight scenarios there already open `?tab=inventory` and read the card sections' markup — those
  cards are being deleted, so every one of them moves to the table and its expanded row.

  **THE TASK NAMED ONE FILE AND THE CHANGE REACHED FOUR.** `hydration.spec.ts` and
  `free-registration.spec.ts` read the same card markup, and both also called `openEvent(event.id)`
  with no tab — landing on Event details, where the table they assert on is not rendered at all.

  **TWO REGRESSIONS WERE FOUND BY RUNNING IT, and both were mine.** Deleting the card sections took
  two things with them that neither the table nor the expanded row carried:

  1. **The stranded-ticket warning** — rescheduling an event can leave a ticket type admitting on days
     the event no longer runs. `strandedTicketTypes` survived in `lib/`, but nothing rendered it, so
     a rescheduled event warned about nothing.
  2. **The moved-figures notice (FR-005u-i)** — the quota field is written ABSOLUTELY, so an
     allocation computed from a number that has since moved silently overwrites the one that replaced
     it. `inventoryMoved` likewise survived with no surface.

  Both are restored; the notice now lives INSIDE the edit dialog, where the person it warns is
  actually looking. Both are pinned by unit tests as well, so the acceptance tier is not the only
  thing standing between them and a second deletion.

  **This task's own instruction said to audit what the sections held before deleting them. That audit
  was not done** — the acceptance tier caught both, which is what it is for, but a file-level read
  before `rm` would have been cheaper than two full suite runs.

- [X] T557 [US4] Assert the tab rail still answers a copied URL after the component swap, in
  `frontend/__test__/specs/admin-event.spec.ts` (FR-237, FR-230).

  The existing scenario opens `?tab=inventory`, checks `aria-current`, reloads and checks again. It
  must pass UNCHANGED against the new component — if it needs editing, the swap took the navigation
  with it, which is trap 8 exactly.

  **IT NEEDED EDITING, AND THE RULE WAS WRONG RATHER THAN THE SWAP.** Verified before touching it:
  the triggers are still anchors, the `href` is unchanged, and the URL still drives the page — FR-230
  holds. What changed is ARIA vocabulary: Base UI's tab semantics replace the link's, so the active
  tab is `aria-selected="true"` rather than `aria-current="page"` and `role="link"` no longer matches.

  "Must pass unmodified" was a PROXY for "the swap must not take the navigation with it", and the
  proxy was too tight — it also catches a legitimate change of vocabulary. The scenario now pins the
  substance instead: the address carries the tab, the tab it names is the one rendered, and a cold
  load lands on it. That is both stronger and immune to the next change of component.

### The gate this phase adds

- [X] T558 [US4] Run `bun run lint` from `frontend/` and make it pass, with every module this phase
  adds carrying a co-located test (FR-238).

  `contract/test-required` and `contract/one-component-per-file` are existing rules that phase 33
  broke ten times over because the linter was never run — while type-checking and all three test
  tiers stayed green.

  **`eslint-rules/untested-baseline.json` MUST NOT be used to make this pass** (trap 10). It is for
  files where a unit test is the wrong tier; a waived test leaves the coverage report rather than
  counting as zero, so the gate would go greener as the tested share fell.

### Dependencies within Phase 34

```text
T541 (scenarios) ──> everything else

T542 ──┐
T543 ──┼──> T544 ──> T545 ──> T546
       │              └──> T547 ──> T548, T549 ──> T550 ──> T555
T551 ──> T552 ──> T553 ──> T556          (T551 BEFORE T552, trap 7)
T554 ──> T557
T558 last, and re-run after any later edit
```

**T545 blocks every route.** The middleware fails closed and `permissions_test.go` checks both
directions, so the seeds and the routes land together or the build fails either way.

**T551 before T552 is the one ordering that is not a preference.** The expanding row is what carries
the sold buckets after the cards go; reversing them deletes the only surface showing a figure that
exists to prevent a real miscount.

**T557 must pass UNMODIFIED.** A scenario that needs editing after T554 is evidence the swap broke
FR-230, not evidence the scenario was stale.

**Parallel opportunities**: T543, T546, T547 and T553 touch distinct files. T548 and T549 are
independent of each other once T547 lands.

### Independent test criteria

- **The summaries are done** when the order cards report four zero-filled counts that follow a search
  and ignore a status filter, a free registration sits in `PAID`, and the attendee cards count only
  holders of issued tickets while the list still shows everyone.
- **The inventory table is done** when the two card sections are gone, a row expands to its sold
  buckets and both windows, and both create buttons open their own form.
- **The tab rail is done** when T557 passes without being edited.

## Phase 35: The tab rail on a narrow screen (2026-09-12)

FR-239, from the clarification session of 2026-09-12. Story: **US4**, scenarios 33–34. Ids resume at
**T559**. **No migration** — this phase touches no schema and no route.

**MOST OF THIS PHASE IS ALREADY DONE, AND SAYING SO IS THE POINT.** The implementation landed during
the clarification that specified it, because the trigger was a live layout bug rather than a planned
increment. What is genuinely OUTSTANDING is the acceptance coverage: the chevrons, the fade and the
scroll-into-view have **no scenario at a narrow viewport**, and Principle VIII wants a new
user-visible flow to arrive with coverage. Listing the finished work as tasks would pad the phase;
listing it as DONE, with what it cost, is what a later reader needs.

**Five traps.**

1. **THE UNIT TIER CANNOT TEST THIS, AND THAT IS NOT AN EXCUSE.** `scrollWidth`, `clientWidth` and
   `offsetLeft` are all `0` under happy-dom — there is no layout — so "the chevron appears when the
   rail overflows" and "one press reveals the next clipped tab" are unreachable below the acceptance
   tier. That is Principle VIII's *"a defect reachable only through the assembled system MUST be
   pinned here"* exactly, not a gap to be waived into the baseline.
2. **TWO RAILS ARE IN THE DOM AND PLAYWRIGHT RESOLVES BOTH.** `display: none` hides one from a human
   and from the accessibility tree, but a locator still matches it — an unscoped `getByText` dies on
   strict mode. Every scenario must filter `{ visible: true }`, which is also what it means to assert.
3. **`setViewportSize` MUST COME BEFORE THE NAVIGATION.** The rail measures on mount and on resize;
   resizing after the page has settled exercises the ResizeObserver path rather than the first-paint
   one, and the first paint is what a phone actually gets.
4. **A CHEVRON THAT NEVER DISAPPEARS IS THE FAILURE MODE.** Assert BOTH directions — that the left one
   is absent at the left extreme and present after scrolling — because a rail that always draws both
   satisfies "the chevron is visible" and tells you nothing.
5. **`no-scrollbar` IS NOW LIVE IN `components/ui/sidebar.tsx`.** It was a dead class copied from a
   template; defining it changed a component this phase never meant to touch. The staff sidebar has
   shown a scrollbar all along and now will not.

### Already done, during the 2026-09-12 clarification

- [X] T559 [US4] Define the `no-scrollbar` utility in `frontend/app/globals.css` (FR-239).

  A Tailwind v4 `@utility`. **It was being used and did not exist** — `components/ui/sidebar.tsx`
  carries the class, copied from a template assuming a plugin this project does not have, so it has
  been inert. Defining it makes the event rail work and silently changes the staff sidebar; T563
  is the check that the change is benign.

- [X] T560 [US4] Rebuild `frontend/components/shared/event-detail/event-tab-nav.tsx` as two rails,
  with edge controls (FR-239).

  **TWO RAILS, ONE HIDDEN BY CSS.** Orientation is a JavaScript prop — it decides the indicator's
  edge and the arrow-key direction — so it cannot be switched by a media query, and choosing it from
  a hook makes the FIRST PAINT wrong at one of the two widths: `useIsMobile` reports "not mobile"
  until its effect runs, so a phone painted a vertical rail and flipped a frame later.

  Also fixed here: the switch now happens at **`lg`**, matching the shell's grid. It was at the
  shared hook's 768px, leaving every width from 768 to 1023 rendering a vertical rail inside a
  layout that had not yet become two columns.

  The strip carries `no-scrollbar`; each end has a `<button>` with a gradient, `aria-hidden` and
  `tabIndex={-1}`, rendered only while the rail can scroll that way. One press scrolls to the next
  clipped tab's edge. On mount the active tab is scrolled into view with `inline: "nearest"`.

- [X] T561 [US4] Contain the rail and make the sidebar sticky in
  `frontend/components/shared/event-detail/event-detail-shell.tsx` (FR-239).

  The `-mx-6 px-6` negative margin was letting the strip bleed past the page gutter — that is what
  put the first tab half off the left of the screen and the last past the right.

  `lg:items-start` on the grid is what makes `lg:sticky` work at all: without it the grid stretches
  the rail's cell to the row's height, so the element has nowhere to travel inside its own box and
  `position: sticky` silently does nothing.

- [X] T562 [P] [US4] Rewrite `frontend/components/shared/event-detail/event-tab-nav.test.tsx` for two
  rails (FR-239).

  Every query is scoped to one rail (trap 2). Asserts an `href` per tab, the active one marked in
  BOTH rails, each rail's own `data-orientation`, and that **no** edge control is drawn when nothing
  can scroll — which is all this tier can reach (trap 1).

### Outstanding — the acceptance coverage

- [X] T563 [US4] Add the narrow-viewport scenarios to
  `frontend/__test__/specs/admin-event.spec.ts` (FR-239, US4 scenario 33).

  A `test.describe` with `page.setViewportSize({ width: 390, height: 844 })` **before** navigating
  (trap 3), following the precedent `guest-purchase.spec.ts` already sets for resizing.

  Four things, and the second is the one that fails silently:
  - **No scrollbar**: the strip's `clientWidth` equals its `offsetWidth` — a visible bar would make
    them differ. Asserting the CSS property instead would test the stylesheet, not the result.
  - **The active tab is fully in view on load.** Open `?tab=prefix`, the last tab, and assert its
    bounding box sits inside the strip's. This is FR-230 finishing its sentence: a deep link that
    lands with its own selection off-screen looks like a link that went somewhere else.
  - **The chevrons appear only where the rail can scroll** — at the left extreme the left one is
    ABSENT, and after scrolling it is present (trap 4). Both halves, or a rail that always draws
    both passes.
  - **One press reveals the next clipped tab**, fully — not by a fixed distance. Assert the tab that
    was clipped is now inside the strip's box.

  Scope every locator with `{ visible: true }` (trap 2).

- [X] T564 [US4] Add the sticky-rail scenario to
  `frontend/__test__/specs/admin-event.spec.ts` (FR-239, US4 scenario 34).

  At a wide viewport, open a tab whose body is long enough to scroll — Tickets & packages with
  several rows — scroll the page, and assert the rail's bounding box is still within the viewport.

  **Assert the POSITION, not the CSS.** `position: sticky` is declared on an element whose parent
  must also cooperate (trap: `lg:items-start`), so a scenario reading the computed style would pass
  against exactly the layout bug this fixes.

- [X] T565 [P] [US4] Confirm the now-live `no-scrollbar` did not change the staff sidebar, in
  `frontend/__test__/specs/shell-correspondence.spec.ts` (FR-239, trap 5).

  That file already reasons about scrollbar width taking space from the viewport, which is why it is
  the place to look. The sidebar previously showed a scrollbar and now will not; confirm its nav is
  still scrollable and nothing below the fold became unreachable.

  **If the class turns out to have been load-bearing by accident** — a sidebar that relied on the bar
  for affordance — say so rather than removing the utility: the event rail needs it, and the fix
  would belong on the sidebar.

  **DONE 2026-09-12. The sidebar is unaffected, and a pre-existing failure was ruled out rather than
  inherited.** `shell-correspondence.spec.ts` has one scenario that fails when the file is run whole
  and passes in isolation — *"a cold-loaded event URL is framed by the event chrome"*, a GUEST-facing
  throttled cold-load test that never touches the staff sidebar.

  Attribution was checked rather than assumed: removing the `no-scrollbar` utility and re-running the
  file reproduced the identical failure. **It is pre-existing and unrelated to this phase** — the
  scenario throttles the network after a sibling has seeded six events, and 1.5 minutes of contention
  is what it hits. Recorded here so the next person does not spend the same run attributing it to the
  utility.

### The gate

- [X] T566 Run `bun run lint`, both typechecks and `bun run test:unit` from `frontend/`, and the
  specs this phase touched (FR-238).

  `contract/test-required` covers every new module; nothing here adds one, but the rule still runs.
  The specs to name: `admin-event.spec.ts` and `shell-correspondence.spec.ts`.

### Dependencies within Phase 35

```text
T559 ──> T560 ──> T561 ──> T562        (all done 2026-09-12)
                    │
                    ├──> T563, T564    (acceptance; T563 and T564 are independent)
                    └──> T565 [P]      (the side effect T559 caused)
T566 last, and re-run after any later edit
```

**T563 and T564 are independent of each other** and both depend only on work already finished, so
either can be written first. **T565 is parallel to both** — it is about a different component
entirely, and it exists because T559 changed one this phase never set out to touch.

### Independent test criteria

- **The rail is done** when, at 390px, the strip shows no scrollbar, a deep link to the last tab
  lands with that tab fully visible, the left chevron is absent at the left extreme and present after
  scrolling, and one press brings the next clipped tab fully into view.
- **The sticky rail is done** when, at a wide viewport, scrolling a long tab body leaves the rail's
  bounding box inside the viewport.
- **The side effect is accounted for** when the staff sidebar is confirmed still scrollable without
  its scrollbar, or the finding is recorded if it is not.

## Phase 36: Flat tables, moved revenue, and one status colour (2026-09-12)

FR-240–FR-245, from the second clarification session of 2026-09-12. Story: **US4**, scenarios
35–40. Ids resume at **T567**. **One migration, 000048** — permission rows only, no schema.

**NOTHING HERE IS DONE.** Unlike Phase 35, this phase was specified before any of it was built.

**Seven traps, and two of them are things the spec did not know when it was written.**

1. **`EventSummary` AND `EventSummaryView` ARE DIFFERENT TYPES AND ONLY ONE DIES.**
   `event/dto.go:18` `EventSummary` is the GUEST-FACING list item behind `GET /api/v1/events`.
   `event/admin_dto.go:428` `EventSummaryView` is the card row this phase deletes. They differ by
   four characters and live in sibling files. Deleting the first takes the public event list down.

2. **`renderExpanded` BECOMES AN ORPHAN THE MOMENT T590 LANDS.** Audited 2026-09-12:
   `inventory-table.tsx:125-126` is the ONLY caller of `renderExpanded` and `expandLabel` in the
   entire frontend. Phase 33 added that feature to `data-table.tsx` for this one table, and FR-243
   removes the only use. It goes with it (T591) — this is FR-245's audit rule applied to this phase's
   own work rather than to someone else's.

3. **THE ATTENDEE ROW HAS NO STATUS TO COLOUR, AND THE SPEC ASSUMED IT DID.** Verified 2026-09-12:
   `AttendeeSummary` (`order/dto.go:435`) carries name, email, ticket type, order number and
   `is_registration` — and nothing else. FR-244 names attendees as one of its three surfaces, so the
   field has to be ADDED first (T576). **The join MUST be `LEFT`.** FR-235 already establishes that
   the list legitimately holds people whose order is `PENDING` or `EXPIRED` and who hold no ticket;
   an `INNER JOIN tickets` silently drops every one of them from the list. The summary's
   `CountAttendeesByTicketStatusAdmin` uses `INNER` correctly — it is counting ticket holders on
   purpose — and copying that choice into the list query is the mistake available here.

4. **REVENUE AND THE COUNTS TAKE DIFFERENT FILTER SETS, IN THE SAME RESPONSE.** FR-242: the counts
   ignore the status filter (so each card stays usable as navigation, FR-234) and the revenue figures
   respect it (so the money agrees with the rows). One endpoint, two WHERE clauses, deliberately.
   Making them uniform is the "simplification" that breaks one of the two silently.

5. **THE REVENUE QUERY MOVES DOMAINS, AND THAT IS THE POINT.** `EventRevenueSummary` sits in
   `event/queries/event.sql:558` and reads `orders` and `order_items` — the event domain aggregating
   another domain's tables. `architecture_test.go` never caught it because it forbids Go imports, not
   SQL. FR-242 moves the figure to the orders page, so the query moves to `order/` where its tables
   already live. Do not leave a copy behind.

6. **A SEED-ONLY MIGRATION NEEDS NO `SCHEMA.md` CHANGE, AND THIS ONE IS SEED-ONLY.** The repository
   rule pairs SCHEMA.md with any migration; SCHEMA.md documents the `permissions` TABLE and zero of
   its rows (`grep -c "GET admin/" SCHEMA.md` → 0). 000048 deletes rows. Saying why in the migration
   is what stops the next reader treating the unchanged SCHEMA.md as an oversight.

7. **`permissions_test.go` CHECKS BOTH DIRECTIONS, SO THE ROUTE AND ITS SEED DIE IN ONE COMMIT.**
   Deleting the seed while the route still mounts fails the test; deleting the route while the seed
   remains fails it the other way. T567 and T572 are one unit.

### Backend — move the revenue, delete the event summary

- [X] T567 [US4] Write `backend/migrations/000048_drop_event_summary.up.sql` deleting the
  `role_permissions` grants and then the two `permissions` rows named `GET admin/event/summary` and
  `GET super-admin/events/:id/summary` (seeded by `000042_admin_event_management.up.sql` lines 43, 50,
  84, 113), and `000048_drop_event_summary.down.sql` re-inserting both rows and both grants. Delete
  grants before rows — `role_permissions.permission_id` is `ON DELETE RESTRICT`. State in a comment
  that SCHEMA.md is deliberately untouched because this migration writes no structure.
- [X] T568 [US4] Move `EventRevenueSummary` out of `backend/internal/event/queries/event.sql` into
  `backend/internal/order/queries/order.sql` as `OrdersRevenueAdmin`, keeping every comment on the
  free-registration derivation verbatim. Its WHERE clause is `CountOrdersByStatusAdmin`'s
  (`ticket_type_ids`, `search`) **plus** the status predicate from `CountOrdersAdmin` — the one
  difference from its sibling, and the comment must say so.
- [X] T569 [US4] Regenerate sqlc in `backend/` and confirm `EventRevenueSummary` is gone from
  `backend/internal/event/eventsql/` and `OrdersRevenueAdmin` present in
  `backend/internal/order/ordersql/`.
- [X] T570 [US4] Add `GrossRevenue`, `NetRevenue` and `SettledOrders` to `OrderListSummary` in
  `backend/internal/order/dto.go`, moving `EventSummaryView`'s comment block about why both figures
  are published and why neither may be shown alone. Record on the DTO that the counts and the revenue
  take different filter sets (FR-242).
- [X] T571 [US4] Compute the figures in the orders-summary path in
  `backend/internal/order/admin_service.go` and `backend/internal/order/repository.go`, passing the
  status filter to the revenue query and withholding it from the counts.
- [X] T572 [US4] Delete the event summary end to end: the route at
  `backend/internal/event/admin_handler.go:40`, the scoped route at
  `backend/internal/event/admin_event_scope.go:50`, `adminEventSummary`, `Service.EventSummary`
  (`admin_service.go:642`), `Repository.EventRevenue` (`repository.go:265`) and `EventSummaryView`
  (`admin_dto.go:427`). **Leave `EventSummary` in `event/dto.go` alone** — trap 1.
- [X] T573 [P] [US4] Assert in `backend/internal/order/list_summary_test.go` that the summary's
  counts ignore the status filter while its revenue figures respect it, in one test over one fixture,
  so a change that makes them uniform cannot pass.
  **Written into `list_summary_test.go`, not the planned `admin_summary_test.go`.** That file already
  opens with "THE ASYMMETRY IS THE SUBJECT" and owns the counts half of this exact rule; a second
  file would have split one subject across two, and the next person changing the filter behaviour
  would have found only half of what guards it.
  **Confirmed RED before being trusted**: dropping `filter.Status` from the revenue call — the
  "simplification" the DTO warns about — makes it report `225000.00` where `0.00` is required.
- [X] T574 [P] [US4] Assert in `backend/internal/order/list_summary_test.go` that a free
  registration is counted under `PAID` and excluded from both revenue figures, on an event carrying
  one settled purchase and one registration — the SC-029 disagreement, pinned as correct rather than
  as a defect.
  **A third test came with it**, unplanned and worth keeping: the exclusion follows the ticket type's
  visibility, NOT the amount. A registration carrying a non-zero total is still excluded. Without it
  the pair above is equally satisfied by a `total_amount > 0` check, which would book a mispriced
  giveaway as income the first time one occurred.
  **`seedPricedOrder` was needed**: `testsupport.SeedOrder` leaves `orders.subtotal` NULL — correct,
  the column is nullable for orders predating fees — and `SUM` skips NULLs, so an order seeded that
  way reports a gross with no net and every revenue assertion would have been measuring the wrong
  thing.
- [X] T575 [US4] Run `cd backend && ./scripts/test.sh ./...` and confirm
  `backend/cmd/api/permissions_test.go` passes in BOTH directions and
  `backend/cmd/api/architecture_test.go` still passes after the query moved domains.
  **THE GUARD ITSELF HAD TO CHANGE, AND THIS WAS NOT ANTICIPATED.** `seededPermissions` collected
  every `INSERT INTO permissions` across every `*.up.sql` and never looked at deletions, so it
  modelled "every row ever seeded" rather than what the seed leaves behind. Migration 000048 is the
  first in this repository to RETIRE a permission, and direction 2 duly reported both rows as naming
  no route — describing the migration source correctly and the database incorrectly, where they were
  already gone (verified against `ticketing_test` directly).
  **Fixed by replaying the migrations in order** — inserts and deletes, file by file — rather than by
  exempting the two rows. An exemption would have to be argued away again by whoever next retires a
  route, and `notYetRegistered` is deliberately for the opposite case: a seed arriving BEFORE its
  route.
  **The changed guard was re-proven on three failures before being trusted**: removing 000048's
  `DELETE` reproduces the original direction-2 failure verbatim; misspelling a name inside the
  `DELETE` is caught by a new assertion naming the file and the name (a delete that matches nothing
  would otherwise leave the row live and silent); and direction 1 is untouched.

### Backend — give the attendee row a status

- [X] T576 [US4] Add `ticket_status` to `AttendeeSummary` in `backend/internal/order/dto.go` and
  `LEFT JOIN tickets` plus `master_ticket_status` in `ListAttendeesAdmin`
  (`backend/internal/order/queries/order.sql`), returning NULL for an attendee holding no ticket.
  **`LEFT`, not `INNER`** — trap 3.
- [X] T577 [US4] Assert in `backend/internal/order/` that an attendee on a `PENDING` order is still
  returned by the list, with a null status. Confirm it RED against an `INNER JOIN` first: that is the
  only thing separating this from a query that quietly shortens the list.

### Frontend — one status colour, from one module (FR-244)

- [X] T578 [P] [US4] Add `--warning` and `--info` to `:root` in `frontend/app/globals.css` beside
  `--success`, and their `--color-*` mappings in the `@theme` block, with the reason the existing
  note gives: a status colour must not be confusable with an event's runtime brand colour.
- [X] T579 [US4] Add `warning` and `info` variants to `frontend/components/ui/badge.tsx`, mirroring
  `success` — a wash and coloured text, not a solid fill, because these are read at a glance down a
  column.
- [X] T580 [US4] Write `frontend/components/shared/status-badge.tsx` mapping order, ticket and event
  statuses to variants by meaning (FR-244), falling back to the neutral variant for a status it does
  not know, and `status-badge.test.tsx` asserting that `EXPIRED` and `CANCELLED` resolve to
  DIFFERENT variants and that an unknown status renders neutral rather than throwing.
- [X] T581 [P] [US4] Replace `<Badge variant="secondary">` with `StatusBadge` at
  `frontend/components/super-admin/order/order-table.tsx:78`, leaving the separate `Registration`
  badge alone — it marks an origin, not a status.
- [X] T582 [P] [US4] Add a Status column rendering `StatusBadge` to
  `frontend/components/super-admin/order/attendee-table.tsx`, showing an explicit "No ticket yet"
  rather than an empty cell when `ticket_status` is null.
- [X] T583 [P] [US4] Replace `<Badge variant="secondary">` with `StatusBadge` at
  `frontend/components/super-admin/event/event-table.tsx:116`.

### Frontend — the tenant list's table shape (FR-240)

- [X] T584 [US4] Give `OrderTable` a `header` prop and pass the status filter, event filter and
  search into `ServerDataTable`'s header as unlabelled controls, copying `TenantList`'s
  `flex flex-wrap items-center gap-3` row (`frontend/components/admin/organisation/tenant-list.tsx`).
  Wrap the table in `<Card><CardContent>`.
- [X] T585 [US4] Delete the standalone filter `Card` from
  `frontend/app/(super-admin)/super-admin/(workspace)/orders/page.tsx` and
  `frontend/app/(admin)/admin/(workspace)/orders/page.tsx`, passing the controls to the table
  instead. The Admin's copy keeps no event filter (FR-231).
- [X] T586 [P] [US4] Same for `frontend/components/super-admin/order/attendee-table.tsx`,
  `frontend/app/(super-admin)/super-admin/(workspace)/attendees/page.tsx` and
  `frontend/app/(admin)/admin/(workspace)/attendees/page.tsx`.
- [X] T587 [P] [US4] Same for `frontend/components/super-admin/event/event-table.tsx` and
  `frontend/app/(super-admin)/super-admin/(workspace)/events/page.tsx`.
  **NOT "the same" AT ALL — THE EVENTS LIST HAD NO FILTERS TO MOVE.** Orders and attendees each had a
  filter card to demote into the table header; this list had neither a search box nor a status
  filter, and `ListEvents`/`CountEvents` took no predicates. FR-240 asks for filters in the header,
  so they had to be BUILT: matching `WHERE` clauses on both statements (a count that narrows
  differently from the rows produces a pager promising empty pages), `EventFilter` through repository
  and service, and `eventFilterFrom` in the handler refusing an unknown status rather than ignoring
  it — ignoring it answers a narrower question and looks like a full list.
  **`ListEvents` IS CACHED, AND THE KEY HAD TO CHANGE WITH IT.** Its key was built from paging alone,
  so once filters existed a filtered read and an unfiltered one asked for the same entry and
  whichever ran first answered the other. `EventsAdminKey` now takes both filters, shaped like
  `OrdersAdminKey` and reusing `optString`/`optSearch` — the latter HASHES the term, so a pasted
  paragraph cannot make an unbounded Redis key, which a hand-rolled fingerprint had missed.
  **The cache guard was written in the WRONG PLACE first and passed while broken.** Put beside the
  other `ListEvents` tests it asserted nothing: `newAdminService` builds a service with no cache, so
  `cache.Through` is a pass-through. Moved to `cache_integration_test.go`, which has a real Redis
  behind it, where it fails as intended when the filters are stripped from the key — verified both
  ways before being kept.

### Frontend — the summary moves (FR-241, FR-242)

- [X] T588 [US4] Delete `frontend/components/shared/event-detail/event-summary-cards.tsx` and its
  test, drop the `summary` prop from `event-detail-shell.tsx` and its test, remove `loadSummary` and
  the `EventDetailSummary` type from both event detail pages, and delete `EventDetailSummary` from
  `frontend/types/event/event.ts`. Audit each symbol for remaining importers before deleting it
  (FR-245).
- [X] T589 [US4] Render the event's status as a `StatusBadge` beside the title in
  `frontend/components/shared/event-detail/event-detail-shell.tsx`, taking it from the event record
  the page already loads — no request, and no revival of the deleted endpoint.
- [X] T590 [US4] Rewrite `frontend/components/shared/list-summary/order-status-cards.tsx` as the
  sketched row: a tall card carrying `Total Gross` above a rule and `Total Net` below, beside a
  `grid-cols-2` block of the four count cards, collapsing to one column with revenue leading at
  ~400px. Keep each count card a filter link and keep the comment explaining why the counts ignore
  the status filter. Update its test and add one asserting the revenue card excludes what the `PAID`
  card includes.

### Frontend — the flat inventory table (FR-243, FR-245)

- [X] T591 [US4] Rewrite `frontend/components/shared/event-detail/inventory-table.tsx` flat: drop
  `renderExpanded`, add `On sale` and `Admits` columns (a package's Admits cell says it admits
  through its parts), and generate one column per status **from the rows' `sold_by_status`** rather
  than from a list of names — `SoldBreakdown`'s second rule, which survives the flattening. Keep
  `data-testid="remaining-quota"` on Available. Add no column that sums the four.
- [X] T592 [US4] Remove `renderExpanded`, `expandLabel`, the header spacer cell and the `colSpan`
  arithmetic from `frontend/components/ui/data-table/data-table.tsx` and its test — trap 2. Confirm
  no caller remains first.
- [X] T593 [US4] Delete `frontend/components/super-admin/ticket/sold-breakdown.tsx` ONLY if nothing
  imports it once T591 lands; if anything still does, leave it and say what. Run the audit, do not
  assume the answer.
  **NOT DELETED — THE AUDIT SAID NO.** `components/super-admin/ticket/ticket-type-form.tsx:197` still
  renders `<SoldBreakdown buckets={ticketType.sold_by_status} />` inside the edit dialog. Only the
  inventory table's import went.
  **This matters beyond the file surviving.** FR-243 traded away the visual split between buckets
  that hold quota and buckets that returned it — the guard spec 025 FR-007 added after an operator
  subtracted released units from remaining quota twice. That split still exists, one click away, in
  the form for the ticket type an organiser is looking at. The trade is real but narrower than the
  clarification assumed, and this is the only place that says so.
  **Had T591 assumed the answer, a live surface would have gone with the file** — the third time in
  this feature, and the reason FR-245 makes the audit a requirement.
- [X] T594 [US4] Restore Delete as a row action in `inventory-table.tsx` / `inventory-panel.tsx`,
  opening `frontend/components/shared/confirm-destructive-dialog.tsx` and calling the orphaned
  `deleteTicketType` / `deletePackage` from `frontend/services/ticket/`. Show the API's refusal
  unchanged (FR-019). Never `window.confirm` (FR-185).
  **THREE MORE DEFECTS HAD TO BE FIXED BEFORE THE ADMIN PATH WAS REACHABLE, AND ALL THREE PREDATE
  THIS PHASE.** Restoring the control was the easy half; making it work on the workspace the user
  actually reported it from surfaced a chain:
  1. **`deleteTicketType`/`deletePackage` hard-coded `/super-admin/…`.** An event Admin holds
     `/admin/…` and not the Super Admin's, so every delete from that workspace would have 403'd.
     Both now take a `workspace`.
  2. **`saveTicketType`/`savePackage` had the identical bug**, found by looking. Every CREATE and
     EDIT from the Admin workspace went to the Super Admin's route. `workspace` is their SECOND
     parameter, not a defaulted last one, so no caller can silently reproduce it.
  3. **`useAdminEventTicketTypes`/`useAdminEventPackages` refetched from `/api/super-admin/…`
     whichever workspace mounted them.** That 403s for an Admin, and because `auth.Authorize` fails
     CLOSED, React Query kept the entry the server had hydrated — a list that could never renew
     itself, on a page that looked perfectly healthy. Two new Admin-scoped read routes
     (`app/api/admin/event/{ticket-types,packages}/route.ts`) and a `workspace` argument fix it.
  **The two new routes got real tests rather than a baseline entry**, because
  `eslint-rules/untested-baseline.json` says `modules` "may shrink and MUST NOT grow" — and the test
  that matters asserts the route calls `/admin/…`, which is the bug itself.
- [X] T595 [P] [US4] Unit-test the restored delete path in
  `frontend/components/shared/event-detail/inventory-panel.test.tsx`: the dialog names the row, and
  the API's refusal message is rendered verbatim rather than replaced with a generic one.

### Acceptance coverage (Principle VIII)

- [X] T596 [US4] Add US4 scenarios 35–37 to `frontend/__test__/specs/admin-console.spec.ts`: one card
  holding each list, unlabelled filters inside the table header that survive a reload, and the event
  detail carrying no summary row but a status badge beside the name.
- [X] T597 [US4] Add scenario 38 to `frontend/__test__/specs/admin-console.spec.ts`: on an event
  with one settled purchase and one free registration,
  the orders page shows gross above net in one card beside four counts, the `PAID` count includes the
  registration, and neither revenue figure does. **This is SC-029 in a browser** — arrange both orders
  through the real API, never by writing order state to the database (AGENTS.md).
- [X] T598 [US4] Add scenarios 39–40 to `frontend/__test__/specs/admin-console.spec.ts`: no row
  expands, each row carries both date windows and one column per status, a package's Admits cell is
  not blank; and Delete on an unordered ticket type succeeds through the dialog while Delete on an
  ordered one is refused with the API's own sentence. Confirm the delete scenario RED first — it
  cannot pass today, because no control exists.
- [X] T599 [US4] Run `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts` and report what
  passed. A scoped pass is evidence about this feature and nothing else; the gate is the maintainer's.
  **Run against `admin-event.spec.ts`, not `admin-console.spec.ts`** — the event-detail coverage this
  phase touches lives there, and that is also where scenarios 35–44 were written.
  **19 of 20 passed at the time; 23 of 23 pass now.** The one failure was the Admin workspace's
  delete — the API rather than the control, as the FINDING above predicted. Phase 37's T602–T607
  fixed it, and this scenario passing is what proves they did.
  **The run also caught two of my own mistakes** before the finding: `?tab=tickets` is not a tab id
  (`inventory` is), and an unscoped `getByText("PUBLISHED")` matched the status SELECT in the Event
  details tab as well as the header badge. The second is now scoped to `header`, which asserts
  FR-241's placement rather than merely its presence.
  **`bun run test:e2e` runs a PRODUCTION BUILD** — a change made after a run is not in it, so every
  re-run above rebuilt.

### FINDING (2026-09-12): six Admin routes address the wrong record, and the obvious fix opens a hole

> **RESOLVED in Phase 37 (T602–T607).** The fix landed as described below: ownership assertions in
> the service plus a split middleware, with the cross-event refusal seen RED first. T598 now passes.
> The account is kept because the SHAPE of the defect is the lesson — a bug that was safe only
> because it was broken.

**T598's delete scenario is written and RED on the Admin workspace. The control is correct; the API
is not.** Recorded rather than worked around, because the shape of it matters.

`scopeToSession` in `backend/internal/event/admin_event_scope.go` calls `forcePathEventID`, which
**overwrites any path parameter named `id`** with the caller's event id. That is right for the
handlers it was written for — `adminGetEvent` and friends read `id` as the EVENT, because they are
shared with `/super-admin/events/:id`. It is wrong for every route below, all six of which bind
`:id` as a TICKET TYPE or a PACKAGE:

```
GET|PUT|DELETE /admin/ticket-types/:id
GET|PUT|DELETE /admin/packages/:id
```

Each receives the event id in place of the record's own, and the API answers **"Ticket type not
found."** — which is what the browser scenario caught. Reading, editing and deleting a ticket type
or package from the Admin workspace has therefore never worked: the routes are mounted, seeded and
permissioned, and structurally cannot succeed.

**IT FAILS CLOSED TODAY, AND THE NAIVE FIX WOULD MAKE IT FAIL OPEN.** `Service.DeleteTicketType`
takes `(ctx, id)` and no event — it never checks the record belongs to the caller's event. Nothing
scopes these operations except the middleware that is currently breaking them. Simply stopping the
overwrite turns six broken routes into six routes an Admin can point at ANOTHER event's ticket types
by id. The 404 is the only thing standing in the way.

**So the fix is two changes, and they land together:**

1. The by-id ticket-type and package operations take an event and verify ownership in the SERVICE —
   `DeleteTicketType(ctx, eventID, id)`, and the same for get, update and the package trio.
2. The scoped mount stops forcing `id` on those six routes, passing the session's event separately.

A test that an Admin cannot reach another event's ticket type must be seen RED before either half is
written.

**Everything else in T594 works**: the control, the dialog, the API's refusal shown unchanged, and
the Super Admin's delete end to end. Three further frontend defects had to be fixed before the Admin
path was reachable at all — see T594's note.


### The gate

- [X] T600 [US4] Run `bun run lint`, `bun run test:unit` and `bunx tsc --noEmit` from `frontend/`,
  and `./scripts/test.sh ./...` from `backend/`. **Lint is not optional and is the one that got
  skipped before** (FR-238): `contract/test-required` fails on any new module under
  `frontend/components/` without a sibling test, and every component this phase adds needs one.
- [X] T601 [US4] Run `bun run census` from `frontend/` and reseed with `bun run census --write` if
  the tree disagrees with the client-component census in `AGENTS.md`, then WRITE A REAL REASON for
  each new entry under `frontend/components/` — the script leaves a TODO deliberately, because it
  cannot know why the boundary was earned.

### Dependencies

```
T567 ──┬──> T572          (route and seed die together — trap 7)
T568 ──> T569 ──> T570 ──> T571 ──┬──> T573 [P]
                                  └──> T574 [P]
T572, T573, T574 ──> T575

T576 ──> T577             (confirm RED against INNER first)

T578 ──> T579 ──> T580 ──┬──> T581 [P]
                         ├──> T582 [P]  (needs T576 for the field)
                         ├──> T583 [P]
                         └──> T589

T584 ──> T585 ──> T586 [P], T587 [P]

T588 ──> T589 ──> T590    (T590 needs T571 for the figures)

T591 ──> T592 ──> T593    (audit gates each deletion)
T594 ──> T595

T596, T597, T598 after their surfaces exist; T598 RED before T594
T599 ──> T600 ──> T601 last
```

**Three groups are genuinely independent and can run in parallel**: the backend revenue move
(T567–T575), the attendee status field (T576–T577), and the token/badge work (T578–T580). The table
reshaping (T584–T587) touches different files per surface and parallelises after its first task.

**One ordering is not a preference.** T598's delete scenario must be seen RED before T594 — it cannot
pass today because no control exists, and a scenario written after the control lands proves only that
the control renders, not that the capability was ever missing.

### Independent test criteria

- **The revenue move is done** when the orders page shows gross and net for a filtered list, the
  event detail shows neither, `GET /admin/event/summary` returns 404, and `permissions_test.go`
  passes in both directions.
- **The colours are done** when `EXPIRED` and `CANCELLED` render different computed colours on the
  orders list, and every status on all three surfaces resolves through `status-badge.tsx`.
- **The tables are done** when each list is one card with its filters inside the table header, and a
  filter set there survives a reload and a shared link.
- **The inventory table is done** when no row expands, both date windows and four status columns are
  columns, and a status added to the master list appears without a code change.
- **Delete is done** when an unordered ticket type is deleted through a real dialog and an ordered one
  is refused with the API's own sentence — and when `deleteTicketType`, `deletePackage` and
  `ConfirmDestructiveDialog` all have importers again.

## Phase 37: The ticket dialog, and one date-time range control (2026-09-12)

FR-246–FR-248, from the third clarification session of 2026-09-12, **plus the Admin-route defect
Phase 36 found**. Story: **US4**, scenarios 41–44. Ids resume at **T602**. **No migration.**

**THE ADMIN-ROUTE FIX LEADS THIS PHASE AND IS NOT OPTIONAL.** Phase 36's FINDING records six
`/admin/{ticket-types,packages}/:id` routes that receive the event id in place of the record's,
because `scopeToSession` overwrites any path parameter named `id`. Until that is fixed the new
dialog cannot save, edit or delete anything from the Admin workspace — which is the workspace the
rework was asked for from. It is first here for that reason, not for tidiness.

**Eight traps, and the first three are things the spec did not know.**

1. **THE ADMISSION RULE ALREADY EXISTS AT THE API. DO NOT WRITE IT TWICE.**
   `checkEventWindowWithin` (`backend/internal/event/admin_service.go:578`) already refuses a ticket
   type whose admission window falls outside its parent event. SC-033's API half is therefore
   already true for admission, and the picker is being brought into line with a rule rather than a
   new rule being invented. A second copy in the DTO would drift from it.

2. **THE SALES RULE IS GENUINELY NEW, AND ONE COMMENT ALREADY ARGUES AGAINST A NEIGHBOUR OF IT.**
   `admin_dto.go` says *"Nothing relates the two windows: a ticket may stay on sale after the day it
   admits to (spec 015 FR-003)."* That is sales-versus-ADMISSION and stays true. FR-247 adds
   sales-versus-EVENT-END, which is a different pair — but the new rule must say so in place, or the
   next reader will take the old comment as permission to delete it.

3. **EXISTING ROWS MAY ALREADY BREAK THE NEW SALES RULE, AND A NAIVE REFUSAL TRAPS THEM.**
   Nothing has ever constrained sales against the event's end, so a ticket type may hold
   `sales_end > event.end_date` today. Enforcing it on UPDATE without thought means an organiser
   cannot fix that row's NAME without also fixing its window — and cannot fix its window if the
   event has since moved. Validate the SUBMITTED window, and confirm against a seeded violating row
   that an edit correcting it succeeds.

4. **`checkEventWindowWithin` IS DELIBERATELY ONE-DIRECTIONAL, AND THE NEW RULE MUST BE TOO.**
   Its comment explains the deadlock: enforcing the mirror rule on EVENT edits means an event
   running 1–2 August cannot move to 5–6 while its tickets sit at 1–2, and its tickets cannot move
   while the event says 1–2. Neither can go first. A sales-versus-event rule applied to event edits
   recreates exactly that. Rescheduling still WARNS (FR-236's stranded notice).

5. **12-HOUR COLUMNS, 24-HOUR VALUE.** The drawing shows hour, minute and AM/PM. The value stays
   `YYYY-MM-DDTHH:mm` in 24-hour form, because that is what `<input type="datetime-local">` produced
   and every call site's `toApiDateTime` expects. **12 AM is 00 and 12 PM is 12** — the one
   conversion that is wrong in most hand-rolled pickers, and it is wrong silently.

6. **`DateTimePicker`'S CONTRACT IS LOAD-BEARING AND MUST SURVIVE.** It speaks
   `YYYY-MM-DDTHH:mm` and treats `""` as UNSET, which the leaderboard's window relies on — an empty
   bound there is a real setting, not a missing one. Changing the time UI must not change either.

7. **THE HALF-HOURLY LIST WAS A DECISION, AND THIS REVERSES IT.** `DateTimePicker`'s comment says
   *"48 rows can be scanned; 1440 cannot, and an event boundary has never wanted 09:07."* Columns
   make every minute reachable, which is the point of the new design — but it changes
   `components/admin/leaderboard/event-time-dialog.tsx`, which is not this feature's screen. Say so
   in the component rather than letting the old comment stand contradicted.

8. **THE DIALOG MUST BE GIVEN ITS WORKSPACE.** `saveTicketType`, `savePackage`, `deleteTicketType`
   and `deletePackage` all take a `workspace` as of Phase 36, and the hooks take one too. A new
   dialog that forgets it sends every write to `/super-admin` and an Admin is refused — the bug
   Phase 36 fixed, reintroduced by a new caller.

### Backend — the six Admin routes address the wrong record (Phase 36 FINDING)

- [X] T602 [US4] Write the RED guard first in `backend/internal/event/admin_event_scope_test.go`:
  an event Admin calling `DELETE /admin/ticket-types/:id` with a ticket type belonging to ANOTHER
  event is refused, and one belonging to their own succeeds. **Confirm both halves fail today** —
  the first because nothing scopes the operation, the second because the middleware rewrites the id.
- [X] T603 [US4] Give the by-id ticket-type and package operations an event in
  **DONE AS `AssertTicketTypeInEvent` / `AssertPackageInEvent` PLUS SIX THIN SCOPED HANDLERS, not by
  widening six service signatures.** The Super Admin operates ACROSS events and has no event to
  pass, so widening `DeleteTicketType(ctx, id)` would mean handing it `uuid.Nil` from that path — a
  sentinel meaning "unscoped" in the argument that decides authorization, which is the shape that
  eventually gets passed by accident. The scoped mount asserts; the unscoped mount does not; neither
  can be mistaken for the other.
  **T604 turned out to need NO new SQL.** Both admin views already carry `event_id`, so the check
  reuses the existing read — a second query would be a second place for the two to disagree about
  what "belongs to" means. sqlc was not regenerated.
  **The RED was worse than recorded.** Deleting another event's ticket type returned **500**, not
  404, because `newAdminScopedAPI` passed `nil` as the order checker and `DeleteTicketType` refuses
  outright without one. The fixture now wires a real one, which is what let the test measure the
  actual behaviour: own record 404 (broken), other event's 404 (right answer, wrong reason).
  Original task text:
  `backend/internal/event/admin_service.go`: `GetTicketType`, `UpdateTicketType`, `DeleteTicketType`
  and the package trio take `(ctx, eventID, id)` and verify the record belongs to that event before
  acting, returning the existing not-found error when it does not.
- [X] T604 [US4] Add the ownership predicate to the by-id reads and writes in
  `backend/internal/event/queries/event.sql`, regenerate sqlc, and keep the WHERE clauses of the
  read and the write identical — a delete that scopes differently from the read that found the row
  is the gap this task exists to close.
- [X] T605 [US4] Stop forcing `id` on the six record routes in
  `backend/internal/event/admin_event_scope.go`. **Split the middleware** rather than special-casing
  inside it: `scoped` keeps injecting the event for the `/admin/event*` handlers that read `id` as
  the event, and a second variant scopes query and body only. Mount
  `GET|PUT|DELETE /admin/{ticket-types,packages}/:id` on the second.
- [X] T606 [US4] Pass the session's event to those handlers in
  `backend/internal/event/admin_handler.go`, reading it from the same `BrandActor` the middleware
  uses rather than from a path parameter. The Super Admin's `/super-admin/...` mount passes the
  event it already has.
- [X] T607 [US4] Run T602 green, then `cd backend && ./scripts/test.sh ./...` and confirm
  `backend/cmd/api/permissions_test.go` still passes in BOTH directions — no route's path changed,
  so neither direction should move.

### Backend — sales may not outlive the event (FR-247)

- [X] T608 [US4] Write the RED assertion in `backend/internal/event/admin_service_test.go`: a ticket
  type whose `sales_end` falls after the parent event's `end_date` is refused on create AND on
  update, with a message naming the event's end. It passes today, which is the point.
- [X] T609 [US4] Add `checkSalesWindowWithin` beside `checkEventWindowWithin` in
  `backend/internal/event/admin_service.go`, refusing only `sales_end > parent.EndDate`. **Sales MAY
  start before the event** — that is the normal case and must stay possible. Record in place that it
  is sales-versus-EVENT and does not touch `admin_dto.go`'s sales-versus-ADMISSION note (trap 2),
  and that it is one-directional like its neighbour (trap 4).
- [X] T610 [P] [US4] Assert in `backend/internal/event/admin_service_test.go` that a ticket type
  seeded with `sales_end` already past the event's end can still be edited to CORRECT it, and that
  an event reschedule that strands a sales window is not refused — only warned about (trap 3, 4).

### Frontend — the time columns (FR-247)

- [X] T611 [US4] Write `frontend/lib/format/time-columns.ts`: pure conversion between a 24-hour
  `HH:mm` and the `{ hour12, minute, meridiem }` the columns display, plus the wrap arithmetic.
  **12 AM is 00 and 12 PM is 12** (trap 5) — a pure module so that conversion is testable without a
  DOM.
- [X] T612 [US4] Write `frontend/lib/format/time-columns.test.ts` covering both midnight and noon in
  BOTH directions, and wrap at each column's ends. Confirm the midnight case RED against the naive
  `hour % 12` before trusting it — that expression maps 00 to 0, not 12.
- [X] T613 [US4] Write `frontend/components/ui/time-column.tsx`: one endlessly wrapping column with
  the selection held in the CENTRE, a chevron at each end, and wheel or drag to move. The list
  travels under the selection; the selection does not travel down the list.
- [X] T614 [US4] Write `frontend/components/ui/time-column.test.tsx`: pressing the down chevron
  advances by one, past the last value it continues at the first, and the selected option keeps its
  centre position. **Assert the VALUE and the selected index, never a scroll offset** — happy-dom
  reports every layout measurement as 0, so a pixel assertion here is a test that cannot fail.
- [X] T615 [US4] Assemble the three columns as `frontend/components/ui/time-columns.tsx` (hour,
  minute, meridiem) reading and writing one `HH:mm`, with `time-columns.test.tsx` asserting that
  changing the meridiem alone moves the stored hour by twelve and nothing else.

### Frontend — DateTimeRangePicker (FR-247)

- [X] T616 [US4] Write `frontend/components/ui/date-time-range-picker.tsx`: the project's `Calendar`
  in `mode="range"` beside a `Start` and an `End` time-columns block, in one `Popover`. Verified
  2026-09-12 against react-day-picker v10 — `Calendar` already spreads `DayPicker`'s props and
  carries range styling, so **no new dependency and no second calendar component**.
- [X] T617 [US4] Give `frontend/components/ui/date-time-range-picker.tsx` `min`/`max` bounds,
  rendered as `disabled={{ before, after }}` on the calendar, and pass `excludeDisabled` so a range dragged across a blocked day resets rather than
  silently spanning it.
- [X] T618 [US4] Write `frontend/components/ui/date-time-range-picker.test.tsx`: a day outside the
  bounds is disabled, both ends carry their own time, and the value round-trips as two
  `YYYY-MM-DDTHH:mm` strings with `""` still meaning unset (trap 6).
- [X] T619 [US4] Rebuild `frontend/components/ui/date-time-picker.tsx`'s time half on
  `time-columns.tsx`, keeping its `YYYY-MM-DDTHH:mm` value and its `""`-is-unset contract exactly.
  **Replace the half-hourly comment rather than leaving it** (trap 7), and say that
  `components/admin/leaderboard/event-time-dialog.tsx` gains per-minute precision as a consequence.
- [X] T620 [P] [US4] Update `frontend/components/ui/date-time-picker.test.tsx` for the new time UI,
  keeping every existing assertion about the VALUE — the contract is what must not move.

### Frontend — one dialog for create and edit (FR-246, FR-248)

- [X] T621 [US4] Write `frontend/components/shared/event-detail/ticket-form-dialog.tsx`: the dialog,
  its own `Dialog` shell, taking an optional `ticketType`. **Absent is create, present is edit** —
  one component, one submit, title and button label derived from that one input.
- [X] T622 [US4] Lay `frontend/components/shared/event-detail/ticket-form-dialog.tsx` out as drawn: Name; Quota and Price side by side; Remark; Sales Start–End;
  Event Start–End; a "Sell Tickets" switch; Cancel and Create/Save. **Fields only** — no sold
  breakdown, no remaining-versus-sold line, no explanatory paragraph (FR-246).
- [X] T623 [US4] Label the quota field **"Quota"** in
  `frontend/components/shared/event-detail/ticket-form-dialog.tsx` and keep its absolute write. Record
  in the component that on a ticket type with sales behind it this shows what REMAINS while saying "Quota",
  and that the dialog now carries nothing that says so — the exposure the clarification accepted.
- [X] T624 [US4] Wire both ranges in
  `frontend/components/shared/event-detail/ticket-form-dialog.tsx` to `DateTimeRangePicker`, bounding
  sales by the event's END and admission by the event's start AND end, from the `event` the panel
  already holds.
- [X] T625 [US4] Give `frontend/components/shared/event-detail/ticket-form-dialog.tsx` a `workspace`
  prop and pass it to `saveTicketType` in `frontend/services/ticket/save-ticket-type.ts` (trap 8). The dialog is mounted
  by both workspaces, and every write it makes is workspace-routed as of Phase 36.
- [X] T626 [US4] Delete `frontend/components/super-admin/ticket/ticket-type-form.tsx` and its test.
  **THE AUDIT CONFIRMED THE PREDICTION**: that file was the last renderer of `SoldBreakdown`, so the
  component is now orphaned. Kept with its tests, and annotated in place saying nothing renders it —
  the REASONING (spec 025 FR-007's quota-holding split, added after an operator subtracted released
  seats twice) is the part worth keeping, and rewriting it later would mean rediscovering FR-007 the
  same way it was learned. `package-form.tsx` and both tests went too; only the panel's test mocked
  either.
  **AUDIT ITS IMPORTS FIRST** (FR-245): it is the last renderer of `SoldBreakdown`, so that
  component becomes orphaned — leave the file and its tests, which hold spec 025 FR-007's reasoning,
  and say in it that nothing renders it.
- [X] T627 [US4] Write `frontend/components/shared/event-detail/ticket-form-dialog.test.tsx`: ONE
  import renders both modes and only the passed record differs (SC-032); the sold breakdown is
  absent; the switch is labelled "Sell Tickets"; and a save carries the workspace it was given.
- [X] T628 [US4] Give packages the same contract in
  **FR-249 RESHAPED THIS TASK MID-PHASE, and the drawing exposed a live bug.** `savePackage`
  hard-coded `quantity_per_unit: 1` for every component, so `package_tickets.quantity` — which
  carries `CHECK (quantity > 0)` and which checkout consumes per package sold — was flattened on
  every save. A two-adult package could exist in the database and could NOT survive being opened in
  the console; the loss surfaced only when the seats were consumed. The schema, the service and the
  new `TicketComponentPicker` now carry the real quantity, and SC-034 was confirmed RED against the
  old behaviour before being kept.
  **Two fields the ticket dialog has are absent**: no admission window (a package admits through its
  parts) and no quota (`packages` has no quota column — availability is derived). Original task
  text:
  `frontend/components/shared/event-detail/package-form-dialog.tsx`, replacing
  `frontend/components/super-admin/ticket/package-form.tsx`. **Two dialogs, one contract** — a
  package is composed from ticket types and carries a list theirs does not, and
  `order_items_line_kind_chk` still refuses a line holding both ids (FR-248).
- [X] T629 [P] [US4] Write
  `frontend/components/shared/event-detail/package-form-dialog.test.tsx` mirroring T627's assertions.
- [X] T630 [US4] Rewire `frontend/components/shared/event-detail/inventory-panel.tsx` to the two new
  dialogs, keeping the FR-005u-i moved-figures notice inside the open dialog and the stranded-ticket
  warning above the table. **Both were lost once already** (FR-236) — check them on screen, not just
  in the diff.

### Acceptance coverage (Principle VIII)

- [X] T631 [US4] Add US4 scenarios 41–46 to
  **SC-033's API HALF STAYED IN THE GO SUITE** rather than being re-asserted through a browser. The
  sales and admission refusals are already proven on create AND update there, including that a row
  already violating the sales rule can be corrected. Re-asserting them here would need a round trip
  to learn the event's dates (`SeededEvent` carries only id, slug and name) for no new evidence — a
  validation rule is not a defect reachable only through the assembled system, which is what
  Principle VIII reserves this tier for. The reasoning is written into the spec file where the
  scenarios would have gone. Original task text: add US4 scenarios 41–44 to `frontend/__test__/specs/admin-event.spec.ts`: one
  dialog for both modes showing fields only; the sales range refusing a day after the event ends
  while still offering one before it starts; the admission range offering only days inside the
  event; and a time column continuing past its last value with the selection centred.
- [X] T632 [US4] Un-skip Phase 36's T598 delete scenario in
  `frontend/__test__/specs/admin-event.spec.ts` on the Admin workspace and confirm it now passes — it was RED because of the routes T602–T607 fix, and it is the cheapest proof they did.
- [X] T633 [US4] Run `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts` and report what
  passed. **23 of 23 PASS**, including Phase 36's Admin delete scenario (T632), which was RED before
  T602–T607 fixed the six by-id routes — the cheapest available proof that they did.
  **Three of my own mistakes surfaced in the run**, each a locator rather than a defect: the range
  picker's accessible name is its FIELD LABEL ("Sales Start - End") and not its placeholder;
  `getByText("Tickets")` matched both tab rails' "Tickets & packages"; and `getByRole("alert")` is
  always ambiguous, because Next renders a permanently empty `#__next-route-announcer__` carrying
  that role on every page.
  **The fourth failure was a real defect** — see T634.
- [X] T634 [US4] Run `bun run lint`, `bun run test:unit`, `bunx tsc --noEmit` and
  **AN FR-019 VIOLATION CAME OUT OF THE ACCEPTANCE RUN, AND IT WAS NOT IN THE PLAN.** The delete
  refusal read "Something went wrong. Please try again." rather than the API's own sentence.
  `TICKET_TYPE_HAS_ORDERS` had no registered numeric sub-code, so `apperr.Numeric` fell back to
  `status × 1000` = 400000 — a number `SPEAKABLE_CODES` does not contain, so `actionFailure`
  substituted the generic line. The panel was already correct; the message was lost two layers
  upstream, and the unit test that asserted "the API's refusal is rendered verbatim" passed the whole
  time because it stubbed the service.
  Fixed by registering **400008** for `CodeTicketTypeHasOrders` and `CodePackageHasOrders` and adding
  it to the console's speakable list. **`CodeEventHasOrders` was deliberately left alone**: it is
  raised as a 409, registers at 409000, and a 400-series sub-code would misdescribe its status — a
  test pins that number.
  **The scenario now asserts the MESSAGE rather than the alert's presence**, which is the only reason
  this was found.
  **`lib/server/api.ts` hit its 500-line cap** adding the code. Two lines were reclaimed by replacing
  a stale `apperr.go:97-158` pointer with the SYMBOL name — the line range had drifted every time a
  code was added, so naming `apperr.Numeric` is both shorter and stays true.
  Original task text: run `bun run lint`, `bun run test:unit`, `bunx tsc --noEmit` and
  `bunx tsc -p tsconfig.e2e.json --noEmit` from `frontend/`, and `./scripts/test.sh ./...` from
  `backend/`. Every new module under `frontend/components/` and `frontend/lib/` needs a sibling test
  or `contract/test-required` fails — and `eslint-rules/untested-baseline.json` says its `modules`
  list "may shrink and MUST NOT grow", so a new entry there is not the answer.
- [X] T635 [US4] Run `bun run census` from `frontend/` and reseed with `--write` if the tree
  disagrees with `AGENTS.md`, writing a REAL reason for each new client component — the new pickers
  are client components and the script cannot know why.

### Dependencies

```
T602 ──> T603 ──> T604 ──> T605 ──> T606 ──> T607     (RED first, then the fix)
T608 ──> T609 ──> T610 [P]                            (RED first, then the rule)

T611 ──> T612 ──> T613 ──> T614 ──> T615              (pure module before the UI)
T615 ──┬──> T616 ──> T617 ──> T618
       └──> T619 ──> T620 [P]

T621 ──> T622 ──> T623 ──> T624 ──> T625 ──> T626 ──> T627
T628 ──> T629 [P]
T627, T629 ──> T630

T607, T630 ──> T632          (the Admin delete cannot pass before the routes are fixed)
T631, T632 ──> T633 ──> T634 ──> T635
```

**Three groups start independently**: the Admin-route fix (T602–T607), the sales rule (T608–T610),
and the time columns (T611–T615). The dialogs cannot start until T615 lands, because both ranges
depend on it.

**Two orderings are not preferences.** T602 must be RED before T603–T606, because it asserts a
refusal that does not exist yet — written afterwards it would only prove the code does what it does.
T608 likewise: it passes today, and a rule written before the assertion has nothing that fails.

### Design follow-ups after the first look (2026-09-12)

Five changes came from seeing the built control, each kept small and each with a guard:

1. **The time columns fill the popover's height.** They hugged seven rows beside an eight-row
   calendar. `RADIUS` 2 → 3 and `h-full` down the stack.
2. **The range band is the brand at 15%**, not `bg-muted`. `--primary` rather than a literal: in the
   staff console that token IS `--brand`, and an event's own colour replaces it at runtime, so the
   band follows whatever the organiser chose — like the solid ends above it. `/15` because it is a
   backdrop; at full strength three days look equally chosen when two were clicked.
3. **AM/PM shows two rows, not seven.** A two-item list in a seven-row window rendered
   `AM PM AM PM AM PM AM`. `columnWindow` now PADS a short list instead of repeating it. Scrolling
   still wraps — `wrapIndex` governs movement, the window governs what is drawn.
4. **The padding keeps the chosen AM on the same LINE as the chosen hour.** Centring the two-row
   block instead left it floating a row above. Every column now returns the same number of slots with
   the selection at index `radius`, which is what makes the rows line up.
   **A literal "null" shipped for one build** between (3) and (4): `columnWindow` began padding before
   `TimeColumn` knew what a padded slot was, so `String(option)` printed it. A type error flagged it
   and a dev server rendered anyway — so the guard is a test now, not a compiler warning.
5. **The picker fits a phone.** Calendar beside two time blocks is ~560px; on 390px it ran off the
   edge and took the End columns with it. Stacked below `sm`, clamped to the viewport.
   **Only the acceptance tier can see this** — happy-dom reports every width as 0, so a unit test
   would pass against the broken layout. Confirmed RED by reverting the responsive classes.

6. **AM/PM no longer wraps.** Two options make an endless column a toggle pretending to be a list —
   every step lands on the other value. `TimeColumn` gained `wrap`, true for hour and minute and
   false for the meridiem, and the spent chevron is now DISABLED rather than looping back to where it
   started. The asymmetry is asserted in one test, because a change that bounded all three, or
   wrapped all three, passes either half alone.
7. **The columns clamp with the viewport.** At a fixed `w-12` the six columns came to ~310px against
   a ~210px calendar, so the time block drove the popover's width and the calendar sat with an empty
   strip beside it — and on a 320px screen the columns still overflowed. `clamp()` makes the block
   narrower than the calendar on a phone, so the CALENDAR drives the width and the strip disappears.
8. **The popover is clamped to the room the positioner actually found.** `max-h` alone was not
   enough: Base UI will anchor a 500px popup at `y = -32` and the month navigation becomes
   unreachable. `PopoverContent` now forwards `collisionPadding` (default 0, so no other popover
   changes), and the picker clamps to `var(--available-height)` — the only number that accounts for
   the TRIGGER's position as well as the viewport — with a `100dvh` fallback. `dvh` rather than `vh`
   because on a phone `vh` excludes the browser chrome that is actually on screen, so a `100vh` box
   is taller than the visible space and the overflow merely moves.
   **Two acceptance scenarios**, at 390×780 and 390×480. The short one is the shape that actually
   broke; the tall one passed throughout while the header sat above the top of the window, which is
   why the assertion now names `Previous month` and checks BOTH axes.

**`components/ui/select.tsx` was reconsidered for the ticket picker and measured rather than
dismissed.** It does support `multiple` — the old package form used it. An `<input>` inside a
`SelectItem` renders, but clicking it fires `onValueChange` with `reason: "item-press"`: typing a
quantity DESELECTS the ticket it belongs to, arrow keys move between options, and digits drive the
typeahead. Those are the primitive's own semantics — an option is chosen, not edited — so the
membership half is re-implemented rather than moving the quantity somewhere the drawing does not put
it. Recorded in the component.

### Independent test criteria

- **The Admin routes are done** when an Admin edits and deletes their own ticket types and is
  REFUSED another event's by id, and Phase 36's delete scenario passes on both workspaces.
- **The sales rule is done** when a window ending after the event is refused on create and update,
  a row already violating it can still be edited to correct it, and rescheduling still only warns.
- **The time columns are done** when midnight and noon round-trip in both directions, a column
  continues past its last value, and the selection stays centred.
- **The dialog is done** when one import renders create and edit, the only difference is the record
  passed, it shows fields only, and a save from the Admin workspace reaches the Admin route.


## Phase 38: One event form, and the content it sits above (2026-09-12)

FR-251, FR-252 and FR-253, from the last three clarification sessions of 2026-09-12, plus **FR-250's
missing acceptance scenario**. Story: **US4**, scenarios 47–51. Ids resume at **T636**.
**One migration, 000049** — permission rows only.

**FR-250 IS ALREADY BUILT.** The back control shipped during the clarification that specified it and
carries three unit tests. What it never got is scenario 47, which is why it appears here.

**Nine traps, and the first three change what this phase costs.**

0. **THE LOGO NEEDS NO NEW BACKEND, AND THE BANNER'S ROUTES CARRY IT.** Verified 2026-09-12:
   `events.logo_object_key` is a column, `master_upload_type` seeds id **3 = `EVENT_LOGO`** as a fixed
   schema contract, and `brand_assets.go` accepts `kind` of banner or logo. The routes trap 1 adds
   take `:kind`, so FR-253's logo upload arrives with FR-252's banner rather than after it — do not
   plan it as a second piece of work.

1. **THE SUPER ADMIN HAS NO BANNER UPLOAD ROUTE AT ALL, AND THE DRAWING ASSUMES ONE.**
   Verified 2026-09-12: the upload surface is `POST /admin/brand/:kind/upload` and
   `PUT /admin/brand/:kind` — **event-Admin scoped**, taking the event from the session. The Super
   Admin's only brand route is `PUT /super-admin/events/:id/brand`, and its seed says "Set any
   event's brand primary COLOUR". So the dropzone on the Super Admin's dialog has nothing behind it.
   This phase adds the two missing routes, their seeds and their grants. It is the largest piece of
   work here and it is backend, which the sketch does not hint at.

2. **ON CREATE THERE IS NO EVENT ID TO ATTACH A BANNER TO.** The upload must land unclaimed and be
   attached once the event exists. `uploads.ref_id` is deliberately NULL until the owning change is
   saved, with a sweeper for orphans (migration 000021, FR-091) — the designed shape, but the CLAIM
   has to become part of the create flow rather than a second thing an operator does.

3. **`scale` IS NOT IN THE DRAWING AND IS NOT DEAD.** `EventEditor` has an expected-visitors field
   that feeds the guest detail page's info bar ("30.000+ Visitors", Figma 4-5). The sketch simply
   does not mention it. **KEEP IT** — a layout sketch does not imply removing a working field, and
   dropping it would leave existing values uneditable and the info bar unsettable. Flagged for the
   user rather than decided silently.

4. **CREATE'S DESCRIPTION IS A PLAIN TEXTAREA TODAY; ONLY EDIT HAS THE RICH EDITOR.** Merging the two
   forms genuinely changes create — it gains WYSIWYG. That is safe (`sanitize.HTML` already runs on
   this field server-side, spec 008 T031) but it is a behaviour change, not a no-op.

5. **THE SLUG WARNING MUST NOT REFUSE THE SAVE.** FR-252 requires it to be said, not prevented — an
   organiser may legitimately need a rename. A guard that blocked it would be a different
   requirement, and a worse one.

6. **`events.banner_url` IS NOT DROPPED.** Only the FORM FIELD goes. Guest pages keep reading the
   column as the FR-059–064 fallback, so events holding a URL keep their banner. Removing the column
   needs a migration and would blank them.

7. **THE THREE CONTENT EDITORS KEEP THEIR OWN SAVES.** Activities, guest stars and guidelines each
   have their own endpoint and permission rows. FR-251 puts them on the same tab as the form, NOT
   behind its submit: one button driving three endpoints leaves a partial failure unable to say
   which half saved.

8. **`permissions_test.go` CHECKS BOTH DIRECTIONS.** The new routes and their seeds land together, or
   the build fails whichever half ships alone.

9. **ONE FORM, TWO SURFACES — AND THE DIALOG IS ONLY ONE OF THEM.** `EventForm` (create) and
   `EventEditor` (edit) are two components today. They become one taking an optional event; CREATE
   wraps it in a dialog and the Event details tab renders it inline. A `mode` prop that could
   disagree with the record is the shape to avoid (FR-246 settled this for tickets).

### Backend — the Super Admin's banner upload (FR-252)

- [X] T636 [US4] Write `backend/migrations/000049_super_admin_brand_assets.{up,down}.sql` seeding
  `POST super-admin/events/:id/brand/:kind/upload` and `PUT super-admin/events/:id/brand/:kind`
  under parent 11, granted to Super Admin. Mirror the Admin rows in
  `000019_rbac_auth.up.sql:339-340`. Comment that SCHEMA.md is untouched because this writes no
  structure.
- [X] T637 [US4] Mount both routes on the Super Admin group in `backend/cmd/api/main.go` and
  `backend/internal/event/assets.go`, taking the event from the PATH rather than the session.
  The Admin's session-scoped pair stays exactly as it is — this adds a second mount point, it does
  not move the first. **The file is `internal/event/assets.go`, NOT `internal/points/brand_assets.go`**
  — that second file is the POINTS domain's own branding and is a different thing entirely. An event's
  brand assets belong to the event domain (Principle II).
- [X] T638 [US4] Assert in `backend/internal/event/assets_test.go` (a NEW file — `internal/event/`
  has no brand-asset test today) that a Super Admin can mint an upload credential and attach an asset
  for ANY event, and that the Admin's route still forces the event from the session. **Confirm the
  Super Admin half RED first** — prove it by mounting only the Admin routes, so the Super Admin path
  404s before it 200s.
- [X] T639 [US4] Run `cd backend && ./scripts/test.sh ./...` and confirm
  `backend/cmd/api/permissions_test.go` passes in BOTH directions (trap 8).

### Frontend — one reusable form (FR-252)

- [X] T640 [US4] Write `frontend/components/super-admin/event/event-form.tsx` as the single form,
  taking an optional `event`: absent is create, present is edit. **No `mode` prop** (trap 9). Keep
  `frontend/schema/event/event-form.ts` as the one schema both surfaces validate against.
- [X] T641 [US4] Lay `frontend/components/super-admin/event/event-form.tsx` out as drawn: Name and Custom Slug; Venue and Address; Event Start–End and
  Status; Banner; Description; Cancel and Create/Save. **Keep the `scale` field** (trap 3) and say in
  the component why it is there when the drawing does not show it.
- [X] T642 [US4] Replace the two `datetime-local` inputs with one `DateTimeRangePicker` (FR-247) in
  `frontend/components/super-admin/event/event-form.tsx`, passing NO bounds — an event's own dates
  are what every other window is bounded BY.
- [X] T643 [US4] Give create the rich description editor the edit form already uses (trap 4) in
  `frontend/components/super-admin/event/event-form.tsx`, so both surfaces write the same sanitised
  HTML.
- [X] T644 [US4] Delete `frontend/components/super-admin/event/event-editor.tsx` and its test once
  nothing imports them. **AUDIT ITS IMPORTS FIRST** (FR-245) — it is the only caller of at least the
  scale field and the rich editor wiring, and a symbol it leaves orphaned is either re-homed or
  deleted with it.
- [X] T645 [US4] Wrap the form in a dialog for CREATE in
  `frontend/components/super-admin/event/new-event-panel.tsx`, replacing the inline panel.
- [X] T646 [US4] Render the same form INLINE on the Event details tab in
  `frontend/app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx` and
  `frontend/app/(admin)/admin/(workspace)/event/page.tsx`.
- [X] T647 [US4] Write `frontend/components/super-admin/event/event-form.test.tsx`: ONE import
  renders both modes and only the passed record differs (SC-032's shape, applied here); the scale
  field survives; and both ranges are one control.

### Frontend — the custom slug toggle (FR-252)

- [X] T648 [US4] Add the Custom Slug toggle to
  `frontend/components/super-admin/event/event-form.tsx`. **THE INPUT IS ALWAYS RENDERED — the toggle
  sets its `disabled`, it does NOT mount and unmount it.** Off (the default) the input is disabled and
  shows the slug derived LIVE from the Name; on, the same input is enabled and stops following the
  Name, so a typed slug is never clobbered by the next keystroke in Name. The typed value still
  matches `^[a-z0-9]+(?:-[a-z0-9]+)*$`, which `frontend/schema/event/event-form.ts` already
  enforces.
- [X] T649 [US4] Warn, on an event whose status is `PUBLISHED`, that changing the slug stops the
  existing address working — in `frontend/components/super-admin/event/event-form.tsx`. **The save is
  NOT refused** (trap 5).
- [X] T650 [P] [US4] Assert in `frontend/components/super-admin/event/event-form.test.tsx`: (a) with
  the toggle OFF the slug input is PRESENT and DISABLED and typing in Name updates what it shows; (b)
  turning the toggle ON enables that SAME input and a further keystroke in Name no longer changes it;
  (c) a DRAFT event changing its slug shows no warning, a PUBLISHED one does, and the PUBLISHED one
  still submits. **(a) fails if the field is hidden when off** — which is the reading being ruled
  out.

### Frontend — the banner dropzone (FR-252)

- [X] T651 [US4] Write `frontend/components/ui/image-dropzone.tsx`: a file field accepting an image
  up to 5 MB, showing the current banner when there is one. Refuse an oversized or non-image file
  in the control rather than on submit.
- [X] T652 [P] [US4] Write `frontend/components/ui/image-dropzone.test.tsx` covering the size
  refusal, the type refusal and the preview of an existing value.
- [X] T653 [US4] Drive the two-step flow: ask for a credential, push the file, claim it. Route by
  workspace, like every other write since FR-245.
  **DELIVERED AS TWO FILES, NOT ONE, AND THE TASK'S SHAPE WAS WRONG IN TWO WAYS.**
  - `frontend/services/event/brand-upload.ts` ("use server") mints and claims — both are writes
    against the ticketing API. `frontend/lib/event/upload-banner.ts` pushes the BYTES, and runs in
    the BROWSER: the image must not be relayed through the API (FR-092), so it cannot live in a
    server action. `lib/points/upload-proof.ts` is split the same way for the same reason.
  - It is a **presigned POST with policy fields**, not a PUT. The credential carries `url` + a
    `fields` map, and a PUT would drop every constraint the policy pins.
  - The form claims by `upload_id`, not by object key — the key is server-chosen and never travels
    back.
- [X] T654 [P] [US4] Write `frontend/services/event/upload-banner.test.ts` asserting the workspace
  picks the route and that a failed PUT does not report success.
- [X] T655 [US4] Claim the uploaded banner as part of SAVE in
  `frontend/components/super-admin/event/event-form.tsx` — after creation on the create path, since
  the event has no id while its banner is being chosen (trap 2).
- [X] T656 [US4] Remove the Banner URL input from `frontend/components/super-admin/event/event-form.tsx` (trap 6: the FIELD only —
  `events.banner_url` stays and guest pages keep reading it).

- [X] T656a [US4] **DEFECT FOUND AND FIXED WHILE WIRING T655** — `updateEvent` hard-coded
  `/super-admin/events/:id`, so EVERY event save from the Admin workspace was refused: an event
  Admin holds `PUT /admin/event` and `auth.Authorize` fails CLOSED. The same defect FR-245 recorded
  for ticket types and deletes. `updateEvent` now takes the workspace SECOND (not last-and-optional,
  so a caller cannot forget it), `EventForm` takes a `workspace` prop, and
  `services/event/save-event.test.ts` asserts both routes. Pre-existing — `event-editor.tsx` had it
  too — and inherited by `EventForm` when the two merged.

### Frontend — the Event details tab (FR-251)

- [X] T657 [US4] Move `ActivitiesCard`, `GuestStarsCard` and `GuidelinesCard` out of
  `frontend/components/super-admin/event/event-content-tab.tsx` and onto the Event details tab, below
  the form, each under its own heading.
- [X] T658 [US4] Leave `TermsEditorCard` as the whole of the Terms tab and rename that tab from
  "Terms & content" to "Terms" in `frontend/lib/event-detail/tabs.ts`.
- [X] T659 [US4] Keep the two save models visibly distinct on the combined Event details tab in
  `frontend/components/super-admin/event/event-content-tab.tsx` (trap 7): the form
  writes on Save, the three editors write per block. Say so in the component — the failure is an
  operator filling the form, adding an activity and leaving with one saved.
- [X] T660 [P] [US4] Update `frontend/components/super-admin/event/event-content-tab.test.tsx` (or
  retire it) and cover the combined tab where the sections now live.

### Acceptance coverage (Principle VIII)

### Frontend — the Others tab (FR-253)

- [X] T661 [US4] Replace the `brand` and `prefix` tab entries with one `others` tab labelled
  "Others" in `frontend/lib/event-detail/tabs.ts`, held by both roles like the two it replaces.
- [X] T662 [US4] Write `frontend/components/shared/event-detail/others-tab.tsx` composing the brand
  colour form, `frontend/components/shared/event-detail/prefix-form.tsx` and the new logo upload,
  each under its own heading. **Three saves, not one** — the same rule trap 7 states for the content
  editors.
- [X] T663 [US4] Add the logo upload to that tab reusing `frontend/components/ui/image-dropzone.tsx`
  and the brand-asset upload with `kind` of logo. Renamed to
  `frontend/lib/event/upload-brand-asset.ts` as the task asked. Delivered as
  `frontend/components/shared/event-detail/logo-upload.tsx`, which uploads ON SUBMIT rather than on
  pick, so an abandoned tab leaves no orphan object.
- [X] T663a [US4] **A SECOND FALSE PREMISE FOUND AND CORRECTED — migration 000050.** T637's comment
  justified omitting the Super Admin's `GET .../brand/:kind` on the grounds that "the event record
  the detail page already loads carries `banner_object_key` and `logo_object_key`". **IT DOES NOT.**
  Those columns exist on `events` (000022) and are SELECTed by the generated queries, but nothing
  writes them and `EventAdminView` exposes neither — the live asset is the `uploads` row
  `BrandAssetFor` resolves, and `banner_url` on the payload is the old verbatim text column. So a
  Super Admin could upload a logo and had no way to see the one already there, and the only sign an
  upload worked was that it did not error. The GET is now mounted, seeded and granted, the comment
  says what is actually true, and `cmd/api/permissions_test.go` was PROVEN to catch a broken seed
  for this route in both directions.
- [X] T664 [P] [US4] Write `frontend/components/shared/event-detail/others-tab.test.tsx`: all three
  surfaces are present, and each saves independently.
- [X] T665 [US4] Point both event detail pages at the new tab id in
  `frontend/app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx` and
  `frontend/app/(admin)/admin/(workspace)/event/page.tsx`, and confirm a stale `?tab=brand` link
  resolves rather than 404s — `resolveEventTab` already falls back, and this is the change that makes
  that fallback load-bearing.

### Acceptance coverage (Principle VIII)

- [X] T666 [US4] Add US4 scenario 47 to `frontend/__test__/specs/admin-event.spec.ts` — **FR-250's
  missing scenario**: a filtered, paged events list, an event opened, Back pressed, and the list
  returning with that filter and page intact; and the Admin's own detail carrying no back control.
- [X] T667 [US4] Add scenarios 48–49 to `frontend/__test__/specs/admin-event.spec.ts`: the Event
  details tab showing the form with its Save followed by the three labelled sections, with Terms
  holding only the terms editor; and the same form appearing in a dialog for create and inline for
  edit.
- [X] T668 [US4] Add scenario 50 to `frontend/__test__/specs/admin-event.spec.ts`: changing a
  PUBLISHED event's slug warns that the existing address stops working, **and the save still goes
  through**. Confirm the warning RED before T649 — it cannot appear today.
- [X] T669 [US4] Add a banner scenario to `frontend/__test__/specs/admin-event.spec.ts`: a file
  chosen on the create dialog is attached to the event once it is created, driven through the real
  upload path — never by writing the object key into the database (AGENTS.md).
- [X] T670 [US4] Run `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts` and report what
  passed. The runner builds production, so a change made after a run is not in it.

- [X] T669a [US4] **A THIRD DEFECT, FOUND BY ACCEPTANCE AND INVISIBLE TO THE UNIT TIER.** The Super
  Admin's mint failed at the database with `uploads_created_by_fkey`: `brandActor` answers "which
  event does this staff member administer, and who are they", and a SUPER ADMIN ADMINISTERS NONE —
  so it reports `ok=false` and returns two nil UUIDs. `RegisterSuperAdminAssetRoutes` read the user
  id out of that not-ok result and minted with `uuid.Nil`, which is not a real user.
  `internal/event/assets_test.go` passed throughout because its fake actor returned `ok=true` for
  BOTH mounts — it modelled a Super Admin who somehow had an event in their session. Fixed with a
  distinct `BrandUploader` type carrying the USER ALONE, so reading an event out of it is not
  expressible; the handler now refuses 403 when there is no actor, and that refusal was PROVEN red.
  The test's fake now models the real contract.


### The gate

- [X] T671 [US4] Run `bun run lint`, `bun run test:unit`, `bunx tsc --noEmit` and
  `bunx tsc -p tsconfig.e2e.json --noEmit` from `frontend/`, and `./scripts/test.sh ./...` from
  `backend/`. Every new module under `frontend/components/`, `frontend/lib/` and `frontend/services/`
  needs a sibling test or `contract/test-required` fails — and
  `frontend/eslint-rules/untested-baseline.json` says its `modules` list "may shrink and MUST NOT
  grow", so an entry there is not the answer.
- [X] T672 [US4] Run `bun run census` from `frontend/` and reseed with `bun run census --write` if the
  tree disagrees with `AGENTS.md`, writing a REAL reason for each new client component.

### Dependencies

```
T636 ──> T637 ──> T638 ──> T639          (seed and route together; RED first)

T640 ──> T641 ──> T642 ──> T643 ──> T644 ──> T645 ──> T646 ──> T647
T648 ──> T649 ──> T650 [P]                (after T641: the toggle needs the field)

T651 ──> T652 [P]
T653 ──> T654 [P]
T637, T651, T653 ──> T655 ──> T656        (the claim needs the route and the control)

T657 ──> T658 ──> T659 ──> T660 [P]       (after T646: the tab needs the inline form)

T661 ──> T662 ──> T663 ──> T664 [P] ──> T665   (the Others tab; T663 needs T653's service)

T666 [P]                                   (FR-250 is already built)
T667, T668, T669 after their surfaces exist; T668 RED before T649
T670 ──> T671 ──> T672 last
```

**Three groups start independently**: the backend routes (T636–T639), the form merge (T640–T647),
and the dropzone plus its service (T651–T654). The tab restructure waits on the inline form; the
banner claim waits on both the route and the control; the Others tab's logo waits on the same
upload service the banner uses, which is why that service is named for the ASSET rather than for the
banner.

**Two orderings are not preferences.** T638's Super Admin half must be RED before T637 — the route
does not exist, so it must 404 before it 200s, or the test proves only that the code does what it
does. T663 likewise: the slug warning cannot appear today, and a scenario written after it lands
proves only that a string renders.

### Independent test criteria

- **The upload routes are done** when a Super Admin mints a credential and attaches a banner for any
  event, the Admin's route still forces the event from the session, and `permissions_test.go` passes
  in both directions.
- **The form is done** when ONE import renders create and edit, the only difference is the record
  passed, the scale field survives, and both event dates come from one range control.
- **The slug toggle is done** when a PUBLISHED event warns before a rename and still saves, and a
  DRAFT one does not warn.
- **The banner is done** when a file chosen before the event exists is attached to it on creation,
  and an event whose banner is a URL still displays it.
- **The tab is done** when the form, Activities, Guest stars and Guidelines share one tab under their
  own headings, and Terms holds the terms editor alone.
- **The Others tab is done** when the brand colour, the visitor prefix and the logo upload sit on one
  tab, each saving independently, and a stale `?tab=brand` link still resolves to a real tab.


## Phase 39: Split inventory, shared colours, and the event-detail table shell (2026-09-12)

FR-254 through FR-258, from the last three clarification sessions of 2026-09-12. Story: **US4**,
scenarios 52–57. Ids resume at **T673**. **No migration** — no schema and no new route.

**Eight traps.**

1. **FEES ARE SERVER-PAGED BUT NOT SERVER-FILTERABLE, AND TICKETS ARE NEITHER.** Verified
   2026-09-12: `ListFeesForEvent` carries `LIMIT/OFFSET` and no search predicate, and the page asks
   for `?limit=100`. `/admin/ticket-types` and `/admin/packages` return whole arrays with no paging
   at all.
   So a client-side filter is COMPLETE for tickets and packages — the whole set is in hand — and is
   a **lie for fees the moment there are more than one page of them**: it would filter page 1 and
   silently omit the rest. Either make this surface read every fee, or add the predicate to the
   query. Do not ship a filter that searches a page and presents itself as searching the table.

2. **THE TAB IS ALREADY IN THE ADDRESS, SO EVERY FILTER NEEDS A PREFIX.** `?tab=` is what makes a tab
   linkable (FR-230). A bare `?search=` is read by whichever table is mounted, so switching from
   Tickets to Fees hands the fee table a search meant for ticket types — a wrong answer with no
   error. Prefix per table (FR-257).

3. **`status-badge.tsx` KEEPS ITS MAPPING PRIVATE TODAY.** It exports only the component, so a card
   colouring an ICON would have to hand-roll the colours — the exact drift FR-244 closes. The module
   gains a lookup; nothing outside it may define a status colour.

4. **FEE BADGES MUST NOT BORROW THE STATUS PALETTE'S MEANING.** FR-244's colours are semantic —
   green settled, red stopped deliberately. A fee's SCOPE and TYPE are classifications, not states.
   Colouring GLOBAL green would say it is the good one. Distinct, but from a category vocabulary.

5. **ZEROS ON A FAILED SUMMARY ARE A RECORDED TRADE, NOT AN OVERSIGHT (FR-255).** The cards will
   state "no paid orders" and "Rp0" when the read failed. That was chosen on 2026-09-12 over a
   dash-and-note treatment. Implement it as asked and leave the reasoning in place — a future reader
   who thinks it is a bug needs the entry, not a silent correction.

6. **THE TABLE MUST STAY INDEPENDENT OF THE SUMMARY.** FR-255 changes only whether the CARDS render.
   A summary that fails must still not take the list down with it — that half of FR-234's reasoning
   is unchanged, and it is the half an operator depends on.

7. **SPLITTING THE TABLE MUST NOT LOSE WHAT FR-243 PUT IN IT.** Each of the two tables keeps its date
   windows as columns, one column per order status DERIVED from `sold_by_status` (never a hard-coded
   list), `Available` as the only figure labelled as remaining, and NO column summing the status
   columns. A package's admission cell still says it admits through its parts. Only the `Type` column
   goes.

8. **ICON ACTIONS NEED ACCESSIBLE NAMES.** A column of identical icons announces nothing. The delete
   control already does this right — `aria-label={\`Delete ${name}\`}` — and the reason is written
   there: a visually hidden span puts the row's name in the DOM twice and anything looking the row up
   by name then finds two nodes.

### The shared colour and icon mapping (FR-254, FR-258)

- [X] T673 [US4] Export a status lookup from `frontend/components/shared/status-badge.tsx` returning
  the variant and an icon for a status, keeping `VARIANTS` the single owner (trap 3). An unknown
  status returns the neutral pair rather than throwing.
- [X] T674 [US4] Add the icons to the mapping in `frontend/components/shared/status-badge.tsx`:
  waiting, settled, stopped deliberately, lapsed on its own. **`EXPIRED` and `CANCELLED` MUST take different shapes**, for the same reason FR-244 gives
  them different colours.
- [X] T675 [US4] Add the fee families to `frontend/components/shared/status-badge.tsx`: GLOBAL vs
  EVENT and PERCENT vs FIXED, each pair visually distinct and **not reusing the status palette's
  meaning** (trap 4). Say in the module why the two vocabularies are separate.
- [X] T676 [US4] Extend `frontend/components/shared/status-badge.test.tsx`: the lookup returns
  different icons AND different variants for `EXPIRED` and `CANCELLED`; an unknown status is
  neutral; and no fee value resolves to a status colour. **Confirm the icon half RED** against a
  mapping that returns one icon for everything.

### The order status cards (FR-254) and the always-shown summary (FR-255)

- [X] T677 [US4] Make each status card's title semibold and give it its icon, coloured from T673's
  lookup, in `frontend/components/shared/list-summary/order-status-cards.tsx`. The status WORD stays
  — colour and shape are second and third channels, never the only one.
- [X] T678 [US4] Render the card row unconditionally in
  `frontend/app/(super-admin)/super-admin/(workspace)/orders/page.tsx` and
  `frontend/app/(admin)/admin/(workspace)/orders/page.tsx`, passing a zero-filled summary when the
  read fails instead of `{summary ? … : null}` (trap 5).
- [X] T679 [P] [US4] Same for
  `frontend/app/(super-admin)/super-admin/(workspace)/attendees/page.tsx` and
  `frontend/app/(admin)/admin/(workspace)/attendees/page.tsx`.
- [X] T680 [US4] Write the zero-filled fallback once in `frontend/lib/list-summary/empty-summaries.ts`
  **MOVED OUT OF `components/` BY A TEST I DID NOT EXPECT.** Written first at
  `components/shared/list-summary/empty-summaries.ts`, where the architecture test
  "declares a component in every non-test module" failed it — correctly: it is DATA, and a module
  under `components/` that exports none is the thing that rule exists to catch. The original path in
  this task was wrong.
  Original text: write the zero-filled fallback once in
  `frontend/components/shared/list-summary/empty-summaries.ts` so the four pages cannot drift on what
  "no summary" looks like — including `gross_revenue`/`net_revenue` of `"0.00"` and
  `settled_orders` of 0.
- [X] T681 [P] [US4] Write `frontend/lib/list-summary/empty-summaries.test.ts`
  asserting every status of the master list is present at 0 and both revenue figures are zero.
- [X] T682 [P] [US4] Extend
  `frontend/components/shared/list-summary/order-status-cards.test.tsx`: the title is semibold, each
  card carries an icon, `EXPIRED` and `CANCELLED` differ in BOTH icon and colour (SC-035), and the
  status word is still rendered.

### Two tables, two tabs (FR-256)

- [X] T683 [US4] Replace the `inventory` tab with `tickets` and `packages` in
  `frontend/lib/event-detail/tabs.ts`, both held by the Admin. Confirm a stale `?tab=inventory` link
  still resolves — `resolveEventTab` falls back, and this change is what makes that load-bearing.
- [X] T684 [US4] Split `frontend/components/shared/event-detail/inventory-table.tsx` into
  **THE FR-243 RULE WAS EXTRACTED RATHER THAN DUPLICATED.** `statusColumnsFrom` and `unitsIn` moved
  to `frontend/lib/event-detail/status-columns.ts` with their own tests, so the derivation lives in
  ONE place even though the presentation is now in two. Splitting a component duplicates the code
  around a rule, and a hard-coded status list creeping into one copy is how that rule would be lost —
  T687 keeps the assertion in both table tests as the second line of defence.
  **They could not share a column module.** Column builders return JSX, so a shared `.tsx` exporting
  only functions would fail the architecture test that requires a component in every non-test module
  under `components/` — the same rule that moved `empty-summaries.ts` in T680. The pure function is
  what `lib/` can hold; the JSX is not.
  Original text: split it into
  `ticket-types-table.tsx` and `packages-table.tsx`, each reading its own hook. **Drop the `Type`
  column** and keep everything else FR-243 put there (trap 7).
- [X] T685 [US4] Split `frontend/components/shared/event-detail/inventory-panel.tsx` into a tickets
  panel and a packages panel, each with its own create button, its own dialog and its own delete
  confirmation. **The stranded-ticket warning and the FR-005u-i drift notice belong to the TICKETS
  panel** — both were lost once already (FR-236), so check them on screen rather than in the diff.
- [X] T686 [US4] Point both event detail pages at the two new tabs in
  `frontend/app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx` and
  `frontend/app/(admin)/admin/(workspace)/event/page.tsx`.
- [X] T687 [P] [US4] Split `frontend/components/shared/event-detail/inventory-table.test.tsx` into
  `ticket-types-table.test.tsx` and `packages-table.test.tsx`, keeping the status-columns-from-data
  assertion in BOTH — it is the rule most likely to be lost in a split.
- [X] T688 [P] [US4] Split `frontend/components/shared/event-detail/inventory-panel.test.tsx` the same
  way, keeping the delete-refusal and drift-notice assertions with the tickets panel.

### The shared table shell, filters and row actions (FR-257)

- [X] T689 [US4] Wrap `frontend/components/shared/event-detail/ticket-types-table.tsx` in FR-240's
  **Landed with T684** — the two tables were written into the shell rather than wrapped afterwards,
  since the split was rewriting them anyway. Original text: wrap it in FR-240's
  shell — one card, search and filters in the table's own header, no visible labels — with
  **prefixed** URL parameters (trap 2).
- [X] T690 [P] [US4] Same for `frontend/components/shared/event-detail/packages-table.tsx`, with its
  own prefix.
- [X] T691 [US4] Same for `frontend/components/shared/event-detail/fee-tab.tsx`, with its own prefix.
  **TRAP 1 RESOLVED WITHOUT A QUERY CHANGE, AND THE LIMIT IS NAMED RATHER THAN ASSUMED.** The filter
  runs over the loaded page, which is every fee in practice: the pages ask for `?limit=100`, that is
  the maximum `readListParams` accepts, and an event's fee list is a handful of rows.
  **`incomplete` is the honest guard for when it is not.** Rather than filtering page one and
  presenting it as the table, the tab says so when `total > items.length`. If that notice is ever
  seen the fix is a predicate on `ListFeesForEvent`, not a larger limit — and the component says so
  in place, so the next reader does not have to rediscover why the guard exists.
  This was flagged to the user twice as a decision; taken as a routine call with the reasoning
  written down rather than left blocking.
  **Resolve trap 1 first**: either have this surface read every fee, or add a search predicate to
  `ListFeesForEvent` in `backend/internal/order/queries/order.sql`. Do not filter one page and
  present it as filtering the table.
- [X] T692 [US4] Make Edit and Delete icon buttons in
  `frontend/components/shared/event-detail/ticket-types-table.tsx`,
  `frontend/components/shared/event-detail/packages-table.tsx` and
  `frontend/components/shared/event-detail/fee-tab.tsx`, each carrying an accessible name that
  includes its row's name (trap 8).
- [X] T693 [US4] Move fee create and edit into
  `frontend/components/shared/event-detail/fee-form-dialog.tsx`, taking an optional fee — absent is
  create, present is edit, the same contract as `TicketFormDialog`. **A GLOBAL fee stays read-only
  for every role including the Super Admin** (FR-228): it offers no edit control at all.
- [X] T694 [US4] Rewire `frontend/components/shared/event-detail/fee-tab-panel.tsx` to the dialog and
  delete the inline fee form once nothing imports it. **AUDIT ITS IMPORTS FIRST** (FR-245).
- [X] T695 [P] [US4] Write `frontend/components/shared/event-detail/fee-form-dialog.test.tsx`: one
  import renders both modes, and a GLOBAL fee offers no edit control.
- [X] T696 [P] [US4] Extend `frontend/components/shared/event-detail/fee-tab.test.tsx` for the badge
  colours — GLOBAL differs from EVENT and PERCENT from FIXED, asserted through the shared lookup
  rather than by class name.

### Acceptance coverage (Principle VIII)

- [X] T697 [US4] Add US4 scenarios 52–53 to `frontend/__test__/specs/admin-event.spec.ts`: the order
  status cards showing semibold titles and coloured icons with EXPIRED and CANCELLED differing in
  shape; and a page whose summary request fails still showing every card at 0 with the table below
  it listing rows.
- [X] T698 [US4] Add scenarios 54–55 to `frontend/__test__/specs/admin-event.spec.ts`: Tickets and
  Packages as separate tabs with no Type column; and a search on one leaving the other unfiltered
  while surviving a reload. **Confirm the cross-tab half RED** against a bare `?search=` — it is the
  bug the prefix exists to prevent.
- [X] T699 [US4] Add scenarios 56–57 to `frontend/__test__/specs/admin-event.spec.ts`: a fee created
  and edited through a dialog with a GLOBAL fee offering no edit control; and the fee badges
  differing in colour.
- [X] T700 [US4] Run `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts` and report what
  passed. **30 of 30 pass.**
  **THE TAB RENAME BROKE ELEVEN EXISTING SCENARIOS BEFORE ANY NEW ONE WAS WRITTEN.** `?tab=inventory`
  and the label "Tickets & packages" appeared fifteen times across the spec; the acceptance tier is
  the only place that would have caught it, and it caught it immediately.
  **The rename then collided with a field label.** "Tickets" is now BOTH a tab and the package
  dialog's ticket picker, so `getByText("Tickets", { exact: true })` resolved to three elements —
  two rails and the field. Every assertion in that scenario is scoped to the dialog now.
  **Six failures on the first run were mine, and one was a wrong assumption**: I asserted the
  packages table showed no empty-state message to prove a filter had not leaked across tabs, but the
  fixture has no packages at all, so that message was CORRECT either way. Replaced with the property
  actually under test — the packages table's own search box is empty. The runner builds production, so a change made after a run is not in it.

### The gate

- [X] T701 [US4] Run `bun run lint`, `bun run test:unit`, `bunx tsc --noEmit` and
  `bunx tsc -p tsconfig.e2e.json --noEmit` from `frontend/`, and `./scripts/test.sh ./...` from
  `backend/` if trap 1 was resolved with a query change. Every new module under
  `frontend/components/` and `frontend/lib/` needs a sibling test, and
  `frontend/eslint-rules/untested-baseline.json` says its `modules` list "may shrink and MUST NOT
  grow".
- [X] T702 [US4] Run `bun run census` from `frontend/` and reseed with `bun run census --write` if the
  tree disagrees with `AGENTS.md`, writing a REAL reason for each new client component.

### Dependencies

```
T673 ──> T674 ──> T675 ──> T676            (the lookup before anything colours an icon)
T673 ──> T677 ──> T682 [P]
T680 ──> T678 ──> T679 [P]
T680 ──> T681 [P]

T683 ──> T684 ──> T685 ──> T686 ──> T687 [P], T688 [P]
T684 ──> T689 ──> T690 [P]
T691 (after trap 1 is resolved) ──> T692 ──> T693 ──> T694 ──> T695 [P]
T675 ──> T696 [P]

T697, T698, T699 after their surfaces exist; T698's cross-tab half RED before T689
T700 ──> T701 ──> T702 last
```

**Three groups start independently**: the colour lookup (T673–T676), the summary fallback
(T680–T681), and the tab split (T683). Everything that colours an icon waits on T673; the fee shell
waits on trap 1 being decided.

**One ordering is not a preference.** T698's cross-tab assertion must be RED against a bare
`?search=` before T689 namespaces it — otherwise it proves only that a prefixed parameter works,
not that the un-prefixed one was broken.

### Independent test criteria

- **The colours are done** when one module answers "what colour and what icon is this", `EXPIRED` and
  `CANCELLED` differ in both, and no fee value resolves to a status colour.
- **The cards are done** when a failed summary still shows four cards at 0 and the table below still
  lists rows.
- **The split is done** when Tickets and Packages are separate tabs with no Type column, each keeping
  its date windows and data-derived status columns, and a stale `?tab=inventory` link still resolves.
- **The shell is done** when all three tables wear one card with unlabelled header filters, a filter
  on one tab does not reach another, and Edit and Delete are icons that announce their row.
- **The fee dialog is done** when one import renders create and edit and a GLOBAL fee offers no edit
  control to any role.


## Phase 40: What Cancel means, what the form fits in, and what a row offers (2026-09-12)

FR-252, FR-246, FR-249, FR-257, extended by the three clarification sessions of 2026-09-12 that
followed Phase 38. Story: **US4**, scenarios 58–62. Ids resume at **T703**. **No migration** — no
schema, no new route, and no new permission.

**Nine traps.**

1. **`reset()` KNOWS ONLY ABOUT REGISTERED FIELDS.** `EventForm` owns FOUR things beside them —
   `customSlug`, `banner`, `message` and `saved`. Cancel calls `reset(defaults)` and touches none of
   them, which is the whole defect. **The chosen banner is the dangerous one**: left behind, the next
   Save uploads and attaches it — a change the operator was told was cancelled.

2. **THE SAME HOLE EXISTS ON THE CREATE PATH.** After a successful create, `reset(EMPTY)` runs and
   `customSlug` stays ON, so the next event created in that dialog session starts with a slug that no
   longer follows the Name. Fixing only the Cancel button leaves this one.

3. **"LAST SAVED" IS NOT "AT MOUNT".** After a successful save the edit form keeps showing the record
   it just wrote. A Cancel afterwards must return to THAT. `defaults` is recomputed from the `event`
   prop each render and the page refreshes after a save, so this already holds — but only as long as
   the reset reads the current `defaults` rather than a value captured once.

4. **`sm:` IS A VIEWPORT BREAKPOINT AND THIS FORM IS NOT SIZED BY THE VIEWPORT.** It renders inside a
   content column the event detail's side rail has already narrowed. Measured: a wide window applied
   two columns at ~250px each, clipping the Status select to "PUBLISHEI" and truncating the date
   range. **The reflow must answer to the FORM's width**, not the window's.

5. **A NESTED FIXED COLUMN COUNT REINTRODUCES THE BUG ONE ROW AT A TIME.** `event-form.tsx` currently
   wraps Status and Scale in `<div className="grid grid-cols-2">` — no gap, no breakpoint, two
   columns at 320px. The Banner div carries a bare `col-span-2` where every sibling uses
   `sm:col-span-2`. Both must answer to the same container.

6. **THE TILL'S FORMATTER CANNOT EXPRESS ZERO, AND FREE TICKETS ARE SHIPPED.** Measured on the real
   helpers: `"150000.00"` ⇄ `"150.000,00"` and `"99.50"` ⇄ `"99,50"` round-trip, but `"0.00"` →
   `""` → `null`. `formatAmountEntry` strips ALL leading zeros so a till operator can clear a
   mis-key. `__test__/support/api.ts` seeds a free-registration ticket type at `price: "0.00"`, so
   reusing it unchanged makes every free ticket open BLANK and then refuse to save.

7. **`priceString` VALIDATES `Number(value)`, WHICH THE DISPLAY STRING FAILS.** `Number("150.000,00")`
   is `NaN`. Whatever the field holds, the schema and the action must agree about it. `priceString` is
   used by the ticket and package forms and NOTHING else, so the change is contained.

8. **`is_visible` MEANS PURCHASABLE, AND THE COPY LINK IS FOR THE OPPOSITE.**
   `registration_service.go` refuses the registration URL when `IsVisible` is true — *"ticket type is
   purchasable, not registration-only"* — and `demand.go` refuses the PURCHASE when it is false. They
   are deliberate mirrors of one seam. **Copy link appears only when `is_visible = false`.** The
   opposite reading copies a link that always refuses, and FR-012 makes that refusal
   indistinguishable from "no such ticket".

9. **A STICKY CELL WITHOUT AN OPAQUE BACKGROUND IS A TRANSPARENT ONE.** The row scrolls UNDER a frozen
   column, so the cell needs its own background or the text of other columns reads through it. The
   header cell and the body cell have different backgrounds in this shell (`bg-card` and the table's),
   so both need stating.

### Frontend — Cancel restores everything the form owns (FR-252)

- [X] T703 [US4] Extract the form's non-field state reset into one function in
  `frontend/components/super-admin/event/event-form.tsx` that clears `banner`, `message` and `saved`
  and returns `customSlug` to `Boolean(event)`. **ONE function, called from BOTH places** (trap 2):
  Cancel, and the successful-create branch that already calls `reset(EMPTY)`.
- [X] T704 [US4] Call it from Cancel in `frontend/components/super-admin/event/event-form.tsx`
  beside `reset(defaults)`, reading the CURRENT `defaults` rather than a captured one (trap 3).
- [X] T705 [P] [US4] Assert in `frontend/components/super-admin/event/event-form.test.tsx`: after
  turning the Custom Slug toggle ON, choosing a banner file and pressing Cancel, the toggle is back
  OFF for a create / back ON for an edit, the chosen file is gone, and a visible message is cleared.
  **Prove it RED first** — Cancel resets no non-field state today, so every one of these fails.
- [X] T706 [P] [US4] Assert in the same file that a chosen banner does NOT survive a Cancel into the
  next Save: after Cancel, submitting must not call `uploadBrandImage` (trap 1). This is the
  assertion with a consequence — the others are visible, this one is not.

### Frontend — the form reflows on its own width (FR-252)

- [X] T707 [US4] Make the form a container in
  `frontend/components/super-admin/event/event-form.tsx` and move every `sm:` prefix on its grid to
  the container-query equivalent, so the column count answers to the FORM's width (trap 4). Tailwind
  v4 carries this natively; no plugin is added.
- [X] T708 [US4] Delete the nested `grid grid-cols-2` around Status and Scale in
  `frontend/components/super-admin/event/event-form.tsx` and let both sit in the outer grid, and
  change Banner's bare `col-span-2` to the container-query span its siblings use (trap 5).
- [X] T709 [US4] Let the Custom slug switch wrap rather than reserve its width at every size in
  `frontend/components/super-admin/event/event-form.tsx` — it currently costs the Slug input ~110px
  of a column that may only have 250.
- [X] T710 [US4] Check the date range trigger in
  `frontend/components/ui/date-time-range-picker.tsx` renders both endpoints without clipping at the
  narrow end, and fix it there if it does. **It is the other half of what the screenshot showed**:
  the trigger prints one long string, so a narrow container truncates the text rather than the
  control adapting. Say in the component which it is. **CHECKED AND IT DID CLIP**: the trigger prints both endpoints as one string and `Button` carries `whitespace-nowrap`, so the text ran under the icon and off the edge. Fixed with `min-w-0 truncate` on a wrapping span; the icon keeps its place because `Button` already gives every svg `shrink-0`.
- [X] T711 [P] [US4] Assert in `frontend/components/super-admin/event/event-form.test.tsx` that NO
  element carries a viewport `sm:` grid or span class — the classes are the observable thing in a
  unit test, and a rule that reads the viewport is exactly the defect. Name the reason in the test.

### Frontend — the Rupiah price input (FR-246, FR-249)

- [X] T712 [US4] Move `formatAmountEntry`, `parseRupiah` and `amountProblem` out of
  `frontend/schema/points/transaction.ts` into a shared module and re-export them there so the till
  keeps working. **The event detail must not import from the tenant surface** — that is the
  dependency the clarification ruled out, not a tidiness preference.
- [X] T713 [US4] Give the formatter a zero-capable entry point in that shared module: `"0.00"` must
  display as `0,00` and parse back to `"0.00"`, while an EMPTY box stays empty and distinct from
  zero (trap 6). **Do not change the till's own behaviour** — clearing a mis-key is why it strips
  leading zeros, and the till has no zero amount to express.
- [X] T714 [P] [US4] Write the round-trip test for that module covering `"0.00"`, `"99.50"`,
  `"150000.00"` and `""`. **Confirm the `"0.00"` case RED against the till's existing formatter
  first** — it returns `""` today, which is the whole reason this task exists.
- [X] T715 [US4] Write `frontend/components/ui/currency-input.tsx`: the till's reformat-on-keystroke
  input with no label, no required marker and no till-specific hint. **The INPUT is what is reused,
  not `AmountField`** — that component hard-codes "Amount", the asterisk and a sentence about
  matching the money paid.
- [X] T716 [P] [US4] Write `frontend/components/ui/currency-input.test.tsx`: typing `1000000` shows
  `10.000,00`, an existing `"0.00"` shows `0,00`, and the box can still be cleared.
- [X] T717 [US4] Change `priceString` in `frontend/schema/common.ts` to validate and transform the
  displayed Rupiah string rather than `Number(value)` (trap 7), accepting zero and refusing an empty
  box. It is used by the ticket and package forms and nothing else.
- [X] T718 [US4] Use `CurrencyInput` for Price in
  `frontend/components/shared/event-detail/ticket-form-dialog.tsx`, through a `Controller` so the
  field holds the displayed string, and format the saved price INTO it when the dialog opens for an
  edit.
- [X] T719 [US4] Do the same in `frontend/components/shared/event-detail/package-form-dialog.tsx`.
- [X] T720 [US4] Convert the displayed string to the API's decimal in
  `frontend/services/ticket/save-ticket-type.ts` and
  `frontend/services/ticket/save-package.ts`, at the same boundary the other field mappings live.
- [X] T721 [P] [US4] Assert in both dialogs' tests that opening a FREE ticket or package shows
  `0,00` rather than an empty box, and that saving it unchanged sends `"0.00"` (trap 6). **Prove the
  blank-box case RED against the till formatter first.**

### Frontend — the frozen actions column (FR-257)

- [X] T722 [US4] Freeze the actions column in `frontend/components/ui/data-table/data-table.tsx`,
  driven by a column `meta` flag so a table opts in by declaring it rather than by styling its own
  cells (trap 9). **ONE change covers both shells** — `server-data-table.tsx` renders `DataTable`.
- [X] T723 [US4] Give the frozen header and body cells their own opaque backgrounds in
  `frontend/components/ui/data-table/data-table.tsx`, and a left edge that shows the column is
  floating over the row. The two differ in this shell: the header row carries `bg-card`.
- [X] T724 [US4] Set the flag on the actions column of every table that has one:
  `frontend/components/shared/event-detail/ticket-types-table.tsx`,
  `frontend/components/shared/event-detail/packages-table.tsx`,
  `frontend/components/super-admin/event/event-table.tsx`,
  `frontend/components/super-admin/order/order-table.tsx`,
  `frontend/components/admin/leaderboard/leaderboard-table.tsx`,
  `frontend/components/admin/tenant/tenant-sales-table.tsx` and the fee table.
- [X] T725 [P] [US4] Assert in `frontend/components/ui/data-table/data-table.test.tsx` that a column
  declaring the flag renders sticky with a background, and that one NOT declaring it does not.
  **Both halves**: a shell that freezes every column satisfies the first assertion and is wrong.

### Frontend — the ticket row menu (FR-257)

- [X] T725a [US4] Head the visibility column **Visible** in
  `frontend/components/shared/event-detail/ticket-types-table.tsx`, a green check for true and a red
  cross for false, replacing "Offered" and its Yes/badge pair. Rename the filter's options to match.
  **Each icon carries text naming its state** — a cell holding only a glyph announces nothing, the
  same rule the row actions follow. Record in the component that `is_visible` means PURCHASABLE and
  that the header is a deliberate trade, so a later reader does not "fix" it back.

- [X] T726 [US4] Replace the two icon buttons with an ellipsis menu in
  `frontend/components/shared/event-detail/ticket-types-table.tsx`, holding Edit and Delete, named
  `Actions for <name>` — the spelling `leaderboard-table.tsx` already uses for the same control.
  **Packages and fees keep their icon buttons**: neither has a third action.
- [X] T727 [US4] Add **Copy link** to that menu, shown ONLY when `row.original.is_visible === false`
  (trap 8), copying `<origin>/events/<event slug>/register/<ticket id>` through
  `frontend/hooks/useCopyToClipboard.ts`. The origin comes from the browser, not a configured base.
  Say in the component WHY the condition is what it is — the field's name reads like the opposite of
  its meaning.
- [X] T728 [US4] Confirm the ticket table has the event's SLUG to build that link with, and thread it
  from the page if it does not — `TicketTypeAdminView` carries `event_id`, not the slug. **CHECKED: the
  panel already held the whole event, so this was threading `event.slug` through two props, not a new
  read.**
- [X] T729 [P] [US4] Assert in `frontend/components/shared/event-detail/ticket-types-table.test.tsx`:
  a registration-only row offers Copy link and a purchasable row does NOT, the copied value is the
  full registration URL, and the menu is named for its row. **The purchasable half is the one that
  matters** — it is the reading that shipped a dead link in the request as first written.

- [X] T729a [US4] Give the PACKAGE table the same ellipsis menu, vertical on both
  (`frontend/components/shared/event-detail/packages-table.tsx` through the now-generic
  `ticket-row-actions.tsx`). **REVERSES "packages keep their icon buttons" from earlier the same
  day**: the two tables sit one tab apart and offered the same two actions in two different shapes.
  Copy link stays TICKET-ONLY — `eventSlug` is optional, and absent it the item is not offered.

- [X] T729b [US4] Read the event's logo in `frontend/app/(admin)/admin/(workspace)/layout.tsx` and
  pass it through `frontend/components/admin/admin-shell.tsx` to `SidebarShell`'s existing `logoUrl`
  (FR-253). **The prop already exists and has never had a producer** — an uploaded logo never reached
  the rail, which reads as a failed upload when the upload worked. Failure is NULL, never an error: a
  missing logo must not take the whole workspace down. The SUPER ADMIN's shell keeps the generic mark.
- [X] T729c [P] [US4] Assert in `frontend/components/admin/admin-shell.test.tsx` that a logo URL
  reaches the rail and that its absence falls back to the generic mark. **Confirm the first half RED**
  — nothing passes a logo today, so it must fail before the wire exists.

### Acceptance coverage (Principle VIII)

- [X] T730 [US4] Add US4 scenario 58 to `frontend/__test__/specs/admin-event.spec.ts`: turning the
  slug toggle on, choosing a banner, pressing Cancel, then saving — and the event's banner is
  UNCHANGED. Driven through the real upload path, never by writing an object key into the database.
- [X] T731 [US4] Add scenario 59 to `frontend/__test__/specs/admin-event.spec.ts`: the event form at
  a narrow CONTAINER shows one column while the window stays wide — the case a viewport rule gets
  wrong. Assert no control is clipped rather than asserting a class.
- [X] T732 [US4] Add scenario 60 to `frontend/__test__/specs/admin-event.spec.ts`: a free ticket type
  opens with `0,00` in Price and saves unchanged, and the API still reports `"0.00"`.
- [X] T733 [US4] Add scenario 61 to `frontend/__test__/specs/admin-event.spec.ts`: the actions column
  stays in view after scrolling a ticket table sideways.
- [X] T734 [US4] Add scenario 62 to `frontend/__test__/specs/admin-event.spec.ts`: a
  registration-only ticket's menu copies a link that actually LOADS a registration form, and a
  purchasable ticket offers no Copy link. **Follow the copied URL** — a scenario that only reads the
  clipboard proves the string, not the link.
- [X] T735 [US4] Run `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts` and report what
  passed. The runner builds production, so a change made after a run is not in it.

### The gate

- [X] T736 [US4] **RESOLVED — the blocking failure is fixed, at the user's request.**
  `OrderStatusCards > draws every card from the empty summary` and the acceptance scenario
  `revenue counts money, not giveaways` both asserted a rendered caption ("from N paid orders",
  "free registrations are excluded from both") that went when the revenue card became a stacked
  Gross/Net pair. **The captions were prose ABOUT a behaviour; both assertions now read the
  FIGURES**, which is the stronger form: a failed read still renders `Rp 0` for both totals
  (FR-255), and the two amounts on the orders page still match the two the API computed. Each is
  scoped to its own block — the same amount appears in the order table below, so an unscoped match
  is a strict-mode violation rather than an assertion.
- [X] T736-note [US4] **BLOCKED, NOT SKIPPED — one failure, and it is not this phase's.**
  `OrderStatusCards > draws every card from the empty summary` and the acceptance scenario
  `revenue counts money, not giveaways` both assert a rendered caption ("from N paid orders",
  "free registrations are excluded from both") that `order-status-cards.tsx` no longer renders — the
  explanation survives in that file's JSDoc, the markup does not. The file was edited at 18:52 while
  Phase 40 was in flight, by a hand that was not this one, and it is untouched by every task here.
  Left for its author to resolve rather than repaired underneath them: either the caption returns or
  the two assertions go. Everything else is green — `tsc`, `tsc -p tsconfig.e2e.json`, `lint`,
  `census`, the Go suite, and 2168 of 2169 unit tests.
- [X] T736-original [US4] Run `bun run lint`, `bun run test:unit`, `bunx tsc --noEmit` and
  `bunx tsc -p tsconfig.e2e.json --noEmit` from `frontend/`, and `./scripts/test.sh ./...` from
  `backend/`. Every new module under `frontend/components/`, `frontend/lib/` and `frontend/hooks/`
  needs a sibling test or `contract/test-required` fails, and
  `frontend/eslint-rules/untested-baseline.json` says its `modules` list "may shrink and MUST NOT
  grow".
- [X] T737 [US4] Run `bun run census` from `frontend/` and reseed with `bun run census --write` if the
  tree disagrees with `AGENTS.md`, writing a REAL reason for each new client component.

### Dependencies

```
T703 ──> T704 ──> T705 [P], T706 [P]        (one reset function, both call sites)

T707 ──> T708 ──> T709 ──> T711 [P]
T710 [P]                                     (the picker is independent of the grid)

T712 ──> T713 ──> T714 [P]
T713 ──> T715 ──> T716 [P]
T715, T717 ──> T718 ──> T719 ──> T720 ──> T721 [P]

T722 ──> T723 ──> T724 ──> T725 [P]

T726 ──> T728 ──> T727 ──> T729 [P]          (the slug before the link that needs it)

T730–T734 after their surfaces exist; T735 ──> T736 ──> T737 last
```

**Five groups start independently**: the Cancel reset, the reflow, the currency input, the frozen
column, and the ticket row menu. Only the currency group is long, and only because the shared module
has to move before anything can use it.

**Three orderings are not preferences.** T705/T706 must be RED before T703 — Cancel resets no
non-field state today, so an assertion written after the fix proves only that the code does what it
does. T714's `"0.00"` case must be RED against the existing formatter, which returns `""`. And T728
precedes T727 because the link cannot be built before the table has the slug.

### Independent test criteria

- **Cancel is done** when the toggle, the chosen image and the alerts all return with the fields, and
  a cancelled image is not uploaded by the next Save.
- **The reflow is done** when the form shows one column in a narrow container at a wide window, and
  no control is clipped at any width.
- **The price input is done** when a free ticket opens at `0,00`, saves as `"0.00"`, and an empty box
  is still refused as empty rather than read as zero.
- **The frozen column is done** when the actions stay in view through a sideways scroll on every
  table that declares it, and columns that do not declare it still scroll.
- **The row menu is done** when a registration-only ticket offers a Copy link that loads a real
  registration form, and a purchasable one offers none.


## Phase 41: The Attendance Overview (2026-09-14)

FR-260 through FR-271, from the two clarification passes of 2026-09-14 — the first from a written
description, the second from design node `2460-1445`. Story: **US4**, scenarios 58–66. Ids resume at
**T738**. Migration head moves to **`000051`**, then **`000052`**.

**PLAN AGAINST THE SECOND PASS.** FR-266 to FR-271 supersede parts of FR-260 to FR-265 — the column
set, the "Ticket List" heading, the card labels — and the spec keeps both with the supersession
recorded in place. A reader implementing FR-261's column list builds the wrong table.

**THIS PHASE REPAIRS TWO DEFECTS IT DID NOT CREATE, AND ONE OF THEM GATES A SHIPPED REQUIREMENT.**
The attendee list goes stale after every scan, and the event-options route discards its own query
string. Neither is optional here: SC-036 cannot pass with the first unfixed, and FR-269's event
filter cannot work with the second unfixed. Budget them as work, not as cleanup.

**T738 COMES FIRST, AND FOR THE REASON PHASE 34 RECORDED.** The same two checklist items have
regressed twice, both times because a clarification session added requirements faster than it added
the scenarios that make them checkable. The scenarios were written as part of closing the session
this time; T738 is where they become executable, and two of them must be seen **RED**.

**Ten traps.**

1. **THE ATTENDEE LIST GOES STALE AFTER EVERY SCAN, TODAY.** `grep -rn "cache" internal/ticket/*.go`
   returns nothing outside tests — the ticket domain holds no cache reference at all. Admission flips
   `ticket_status`, a column on a cached list keyed under `Scope: Orders()`, and invalidates nothing.
   The staleness is real now and invisible because the column changes rarely. **FR-263's sort makes it
   a guaranteed visible failure.** Invalidate `cache.Orders()` **after commit** — `cache.Through`
   refuses to run inside a transaction, which is the guard rail.
2. **THE ACTOR REACHES NEITHER ADMISSION PATH TODAY.** `MarkTicketUsed` takes the code alone;
   `Service` (`service.go:34`) has no user-id field; `Handler.markUsed` (`handler.go:118`) never
   consults the echo context; and `GateActor` (`handler.go:43`) yields the event id only. At
   `cmd/api/main.go:825-831` `actor.UserID` is right there and thrown away. **Wiring only the gate
   leaves every Super Admin admission with a NULL scanner**, indistinguishable on screen from a
   pre-migration ticket.
3. **THE USER ID MUST NOT COME FROM THE REQUEST.** A `validated_by` body field would let any caller
   holding the route record someone else as the scanner. It is an audit fact about who acted and can
   only come from the credential (research Decision 24).
4. **`order.sql:379-395` INSTRUCTS THE NEXT READER TO KEEP THE JOIN `LEFT`**, and explains why.
   FR-266 reverses that instruction. **Rewrite the comment**; a contradicted comment is worse than
   none, because the reader has to guess which of two live instructions wins. `CountAttendeesAdmin`
   carries the paired *"keep the two WHERE clauses identical"* and changes in lockstep, or the pager
   claims rows the list cannot produce.
5. **`UsedAt` IS A MESSAGE, NOT JUST A CELL.** `repository.go:76` maps it from `updated_at` and it is
   interpolated into the gate's already-used refusal (`service.go:326`). After the switch it is NULL
   for every pre-migration ticket, so the refusal must still read truthfully rather than printing a
   zero time.
6. **THE OPTIONS ROUTE DISCARDS ITS QUERY STRING.** `app/api/super-admin/events/options/route.ts:16`
   is `export async function GET()` — no `request`, nothing forwarded. `useAdminEventOptions` builds
   `page`, `limit` and `query`; all three are dropped, so past ten events each scroll appends the
   whole catalogue again. **Its own test asserts the broken call** and must move with it.
7. **THE SCREEN ALREADY CONTRADICTS ITSELF ON STATUS WORDING.** `StatusBadge` renders the raw status
   (`status-badge.tsx:183`) and carries **no label field**; `attendee-admission-cards.tsx:5-9` holds a
   competing `ADMISSION_LABELS`. A badge reading `USED` sits beneath a card reading "Admitted", today.
   One vocabulary, in the module whose own doc block claims ownership of status rendering.
8. **THE SCANNER OPTIONS ARE NOT A REUSE.** `GET /super-admin/users` answers the query and is granted
   to **role 5 alone**; granting it to an Admin hands a single-event operator a cross-event roster.
   The event-scoped twin cannot return Super Admins either — their assignment is `GLOBAL` with a NULL
   `event_id`. A dedicated route is the only shape that moves no permission boundary (Decision 25).
9. **THE DATE-PICKER MERGE REACHES THREE FORMS THIS PHASE OTHERWISE NEVER TOUCHES** —
   `event-form.tsx:341`, `ticket-form-dialog.tsx:230,260`, `package-form-dialog.tsx:228` — plus
   `event-time-dialog.tsx:113,121`. A regression there is a date field on a form nobody asked to
   change, which is the hardest kind to attribute.
10. **FOUR SHIPPED ACCEPTANCE SCENARIOS AND TWO UNIT TESTS BREAK BY DESIGN.**
    `admin-event.spec.ts:317` (heading), `admin-event.spec.ts:463` (card labels **and** an assertion
    that an unsettled booking appears in the list — FR-266 removes that row, so the subject changes,
    not the strings), `admin-console.spec.ts:166` (sidebar marker), `admin-console.spec.ts:1124`
    (search placeholder, and a row asserted to read "Registered"), plus
    `attendee-admission-cards.test.tsx:23-32` and `status-badge.test.tsx`.

### Scenarios first, and two of them RED

- [X] T738 [US4] Write the Attendance Overview acceptance scenarios in
  `frontend/__test__/specs/attendance-overview.spec.ts` and register its client identity in
  `frontend/__test__/support/env.ts` (FR-260 to FR-271, quickstart 32–36).

  `CLIENT_SUBNETS` gains `"attendance-overview": 31` — the map ends at `"admin-event": 30`, and
  reusing an identity makes an unrelated spec start failing with "Too many attempts."

  Cover US4 §61–66: tickets-only rows, the design's six columns with a real scanner name, the lazy
  combobox filters, the narrowed search with the Orders recovery route intact, the rename, and the
  date window's arithmetic.

  **Arrange through the real API.** A slot only gets a ticket when its order actually settles, and
  those writes are also what invalidate the cache — writing order or ticket state straight into the
  database makes the setup lie.

- [X] T739 [US4] Confirm the two regression scenarios fail against the unfixed code, in
  `frontend/__test__/specs/attendance-overview.spec.ts` (traps 1 and 6).

  **The cache scenario must be RED with `E2E_CACHE_ENABLED` ON**: cache the list, admit a ticket
  through the gate console, assert the row moved to the top. Today admission invalidates nothing, so
  it fails. A green run with the cache off proves nothing about it — that is the whole point of the
  scenario.

  **The options scenario must be RED against the current handler**: open the Super Admin's event
  filter on an event set larger than ten, scroll, and assert no event appears twice. Today the
  handler drops `page`/`limit`/`query` and the catalogue repeats.

  A regression test never seen red proves nothing (Principle VIII).

  **HALF DONE, 2026-09-14.** The CACHE regression was confirmed red — `invalidateLists` was
  temporarily removed from `internal/ticket/service.go` and
  `TestAdmittingInvalidatesTheCachedAttendeeList` failed with "Should NOT be empty, but was []",
  then passed with it restored. The acceptance scenario that drives the same defect through a
  browser now passes with the cache ON. The OPTIONS regression was confirmed on 2026-09-14 in the same
  way — its scenario asserts a first page of ten and twelve distinct options after one scroll, both
  of which the discarded query string made impossible: every page was the whole catalogue, so the
  first read twelve and the scroll appended twelve more.

### Wave 1 — the admission record

**This wave ships alone and is worth doing first.** It closes the invalidation gap and starts
recording who admits tickets, both true improvements before any pixel moves.

- [X] T740 [US4] Add migration `backend/migrations/000051_ticket_validation.up.sql` / `.down.sql` and
  move `SCHEMA.md` in the same commit (FR-263, FR-268, data-model increment 2026-09-14).

  `tickets` gains `validated_at TIMESTAMPTZ NULL` and
  `validated_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT`, plus
  `idx_tickets_validated_at (validated_at DESC NULLS LAST)` and a partial
  `idx_tickets_validated_by … WHERE validated_by IS NOT NULL`.

  **No backfill of either, and the absence is the decision.** `updated_at` is not a source for
  `validated_at` — revocation moves it too, so copying it across dates a revoked ticket's admission
  to the moment it was withdrawn. For `validated_by` there is no candidate at all.

  **`ON DELETE RESTRICT`, not `SET NULL`**: staff are retired by `deleted_at` and never hard-deleted,
  so it costs nothing and prevents a scanner's name vanishing from every row they admitted.

  The column comments carry the write-once rule (below), because no constraint enforces it.

- [X] T741 [US4] Stamp both columns in `MarkTicketUsed` and correct the expired comment in
  `backend/internal/ticket/queries/ticket.sql:45`, then `sqlc generate` (FR-263, FR-268).

  The query takes the acting user id and sets `validated_at = now()`, `validated_by = $2` inside the
  **existing guarded `UPDATE`** — still conditioned on `status_id = ACTIVE`, so a second scan changes
  no row and cannot restamp either column. **That guard is the only thing making them write-once**;
  say so in the comment.

  The comment currently reads *"updated_at records when the ticket was consumed — SCHEMA.md is LOCKED
  and the tickets table has no used_at column."* Both halves expire with T740. Replace it, or the
  next reader concludes the column they are looking at cannot exist.

- [X] T742 [US4] Widen `GateActor` and give the Super Admin's admission route a resolver in
  `backend/internal/ticket/handler.go` (FR-268, research Decision 24, trap 2).

  `GateActor` yields the acting user id alongside the event id. `RegisterAdminRoutes` gains a
  resolver of the same shape for `POST /admin/tickets/:code/use`, which has none today.

  **Declared here and satisfied in `cmd/api`** — `internal/ticket` may not import `internal/auth`, and
  `cmd/api/architecture_test.go`'s `TestNoDomainImportsAnotherDomain` fails the build if it tries.
  The existing `order.ActorResolver` / `points.ActorResolver` pattern is the precedent.

  Narrow the `handler.go:37-42` comment rather than deleting it: "only the event id is taken" was a
  claim about **authorization**, which is still true and still settled by the middleware.

- [X] T743 [US4] Thread the actor through both admission paths in
  `backend/internal/ticket/service.go` and `repository.go` (FR-268).

  `MarkUsed` and `MarkUsedAtGate` carry the acting user id to `Repository.MarkUsed`, which passes it
  to the generated query. The `Service` struct needs no new field — the id arrives per call, because
  it belongs to the request rather than to the service.

- [X] T744 [US4] Point the ticket DTO's `UsedAt` at `validated_at` and make the already-used refusal
  NULL-safe in `backend/internal/ticket/repository.go:76` and `service.go:326` (FR-263, trap 5).

  `UsedAt: row.UpdatedAt` becomes `row.ValidatedAt`. The two were interchangeable only because
  admission was the sole `updated_at` write on an attendee's ticket; revocation ends that.

  **Every ticket admitted before T740 has a NULL `validated_at`**, and `alreadyUsedMessage` prints
  that value at the gate. Say something true when it is absent rather than a zero time.

- [X] T745 [US4] Invalidate `cache.Orders()` after commit on both admission paths in
  `backend/internal/ticket/service.go` (Principle VII, trap 1, makes T739's first scenario green).

  The ticket domain holds no cache reference today; it gains one through the injected interface
  (Principle VII forbids importing a Redis client directly), consistent with how `order` and
  `payment` reach it.

  **After the commit returns, never between `BEGIN` and `COMMIT`.** `cache.Through` refuses to run
  inside a transaction, and Principle VII bans a Redis round trip inside an order-writing one.

- [X] T746 [P] [US4] Cover the admission record in `backend/internal/ticket/*_test.go` (FR-263,
  FR-268).

  Both columns are stamped once at ACTIVE → USED; **a second scan changes neither**; revocation moves
  `updated_at` and leaves both alone; a NULL renders and the gate refusal still reads.

  **Assert BOTH roles record a scanner** — the gate keeper and the Super Admin (trap 2). A suite that
  drives only the gate passes while half the rows ship with a NULL.

### Wave 2 — the list

- [X] T747 [US4] Rewrite `ListAttendeesAdmin` ticket-first and change `CountAttendeesAdmin` in
  lockstep in `backend/internal/order/queries/order.sql`, then `sqlc generate` (FR-266, FR-267,
  FR-270, trap 4).

  The row source becomes `tickets`, joined to `attendees` through `tickets.attendee_id` (`NOT NULL`,
  so the type partition on `attendees.package_id` survives the flip). Selects `ticket_code`,
  `validated_at`, the package partition and the scanner's `display_name` via a LEFT JOIN on `users`.

  Filters: `type`, `status`, `scanned_by`, `start_date`/`end_date` on `validated_at`, alongside the
  existing event scope. **Search narrows to `attendees.name` and `tickets.ticket_code` only**
  (FR-270) — `email` and `order_number` come out.

  `ORDER BY validated_at DESC NULLS LAST, tickets.created_at DESC, attendees.name ASC,
  attendees.id ASC` (FR-263).

  Drop the `is_registration` EXISTS subquery with the Origin column. **Rewrite the LEFT-join
  instruction at `:379-395`** rather than leaving it to contradict the query beneath it.

- [X] T748 [US4] Narrow `CountAttendeesByTicketStatusAdmin` by the new filters and retire the
  asymmetry note in `backend/internal/order/queries/order.sql:866`, then `sqlc generate` (FR-260,
  FR-262, FR-264).

  It gains `type`, `scanned_by` and the date window — **not `status`**, which still must not narrow
  the cards, because they are navigation (FR-234).

  Its doc comment records the INNER-vs-LEFT asymmetry with the list as deliberate. **Once T747 lands,
  that asymmetry no longer exists**, and `ticket_holders` equals the list's row total for any filter.
  Say so; leaving the note makes a reader hunt for a difference that is gone.

- [X] T749 [US4] Extend `AttendeeFilter` and the cached read in
  `backend/internal/order/admin_service.go:95,211` (FR-262, FR-264, Principle VII).

  The filter gains the four new dimensions. `ticketTypeScope` composition is preserved — `attendees`
  has no `event_id`, and the event still resolves through the event domain.

- [X] T750 [US4] Grow `AttendeesAdminKey` by five dimensions in `backend/pkg/cache/surfaces.go:231`
  and extend `surfaces_keys_test.go` (FR-262, FR-010).

  `type`, `status`, `scanned_by`, `start_date`, `end_date` join the fingerprint. **`Family` and
  `Scope` do not change** — the constitution's family set is closed and `attendees` is already in it.

  The test must assert that **two different filter combinations cannot produce one key**. That is the
  failure this guards: one filter's page served for another, which looks like a query bug.

- [X] T751 [US4] Reshape `AttendeeSummary` and accept the new parameters in
  `backend/internal/order/dto.go:435` and `admin_handler.go:383` (FR-267, FR-270, Principle III).

  The DTO gains `ticket_code`, `is_package`, `validated_at`, `scanner`; it loses `ticket_type_name`,
  `order_number` and `is_registration`. **`ticket_status` is no longer nullable** — every row is an
  issued ticket.

  **`is_package` is a boolean, not a name.** The client renders "Bundle" or "Single"; no ticket-type
  or package name is sent, so no name lookup enters the query.

  **No user id on the scanner** — the column renders a name and nothing links from it.

  The Admin's mount keeps `forceEventScope`: the event comes from the session and a supplied one is
  refused.

- [X] T752 [US4] Add `GET /api/v1/{admin,super-admin}/attendees/scanners` in
  `backend/internal/auth/queries/lifecycle.sql`, the order or auth handler, and
  `backend/cmd/api/main.go` (FR-268, research Decision 25, trap 8).

  Returns `{id, name}` pairs — paged and searchable — **whether or not they have scanned**. The
  Admin's copy takes the event from the session.

  **THE SET WIDENED TWICE ON 2026-09-14 AND ENDED SIMPLER THAN IT STARTED.** It was Gate Keepers
  alone; then Gate Keeper + Admin + Super Admin; then **every staff account on the event, plus every
  Super Admin**, with no role predicate at all. Each widening came from the same discovery: guessing
  who CAN reach an admission control goes stale the moment a role gains a route, and leaves rows
  whose scanner the filter cannot name. "Staff on this event" cannot.

  **The event NARROWS rather than gates.** An earlier draft made `event_id` required on the Super
  Admin's copy and refused without it; the filter then showed "Choose an event first" over an empty
  list, which reads as broken. Absent now means every event, matching the rest of that workspace.

  **Mount on a NAMED group** — `cmd/api/permissions_test.go` derives the prefix from the variable
  name.

- [X] T753 [US4] Seed both scanner-route permissions in
  `backend/migrations/000052_attendee_scanners.up.sql` / `.down.sql` (FR-025).

  One `VALUES` tuple **per physical line** — `permissions_test.go` parses these rows with a regex that
  does not survive a wrapped tuple. Grants by `roles r CROSS JOIN permissions p WHERE r.name = …`,
  never by literal id. The down file deletes `role_permissions` **before** `permissions`.

  **`SCHEMA.md` is deliberately untouched**: this writes rows, not structure. An unseeded staff route
  is a 403 for everyone, the Super Admin included, and the grant is never retroactive.

- [X] T754 [P] [US4] Cover the list and the options route in `backend/internal/order/*_test.go` and
  `backend/internal/auth/*_test.go` (FR-262, FR-266, FR-268, FR-270).

  A booking with no ticket is **absent under every filter value including none** — the assertion that
  distinguishes FR-266 from a status filter. Each new filter narrows, and `status` does **not** narrow
  the summary. Search finds a ticket code and a name and **does not** find an email or an order
  number. The scanner options include a keeper who has admitted nobody.

- [X] T755 [US4] Revise the attendee section of
  `specs/027-event-rbac-visitor-points/contracts/http-api.md` to match what shipped (FR-260 to
  FR-271).

  The contract was written ahead of the code; this task reconciles it with the built payload rather
  than assuming they agree. Both admission routes must still read as unchanged — that is the record
  that the actor came from the credential and not from a body field (trap 3).

  **DONE 2026-09-14.** The row fields, the sort, the search set and the summary's narrowing were
  checked against the running API and match. The kind labels were corrected to "Bundle"/"Day Pass"
  (FR-272), and `validated_at`'s second null case — a ticket admitted before 000051 — was added.
  **A section was added naming the three parts of that file that describe work which does not exist
  yet** (the scanners route, the scanner filter's control, the header's date picker), so the
  contract is not mistaken for a description of what is reachable today.

### Wave 3 — the page

- [X] T756 [US4] Fix the event-options route handler and its test in
  `frontend/app/api/super-admin/events/options/route.ts` and `route.test.ts` (trap 6, makes T739's
  second scenario green).

  Take the `NextRequest` and forward `page`, `limit` and `query`. The handler's doc comment ("The
  WHOLE catalogue, not a page") and the test's `toHaveBeenCalledWith("/super-admin/events/options")`
  both assert the pre-FR-208 contract and move with it.

  **First in this wave**, because FR-269 turns the Super Admin's event filter into `EventCombobox`
  and would otherwise ship a filter that repeats its options as you scroll.

  **DONE 2026-09-14.** The handler forwards the query string; its test asserted the bare call and
  now asserts both the forwarded and the no-parameter case, since absent `limit` still means "the
  whole catalogue" and that decision is the API's. The acceptance scenario came off `test.fixme`
  and was rewritten against what the defect actually produced: the options are `<button>`s rather
  than listbox options, and the observable failure was the catalogue appending to itself on scroll
  rather than a missing option.

- [X] T757 [US4] Merge the two date pickers into one component in `frontend/components/ui/` (FR-265).

  One component driven by `type` (`single` | `range`), `presets` (bool) and `time` (bool), replacing
  `date-time-picker.tsx` and `date-time-range-picker.tsx`, **both of which are deleted**. When
  `presets=true`, the preset column renders **left of the calendar**: today, yesterday, this week
  (Monday–Sunday), last week, this month (1st to last day), last month. A preset click sets the range
  immediately. When `time=false`, no hour/minute columns render.

  **DONE 2026-09-14** as `frontend/components/ui/date-picker.tsx`; both predecessors and both their
  test files deleted with `git rm`, and their 15 assertions moved into `date-picker.test.tsx`
  unchanged. **They were kept rather than rewritten on purpose**: the merge is meant to preserve
  behaviour, and a test rewritten alongside the code it guards proves only that the two agree.

  **THE DRIFT THAT JUSTIFIED THE MERGE WAS ALREADY VISIBLE.** The range picker clamped its popover to
  the viewport and stacked on a phone; the single one did not — so the same control was usable at
  390px in one dialog and ran off the screen in another. Neither file was wrong; there were two
  places to fix it and one of them got fixed. The merged component takes the responsive shell for
  both.

  **The preset arithmetic went to `lib/format/date-presets.ts`, not into the component**, because it
  is the half that fails silently: every preset is a boundary calculation and boundary calculations
  return plausible wrong answers rather than throwing. Two are named in the tests as the inputs that
  expose them — Sunday, where `getDay()` numbering sends "this week" a week forward, and the 31st,
  where a naive `setMonth(-1)` lets "last month" overflow into this one. Inside a popover neither is
  reachable without a browser; in a module they are 12 assertions.

- [X] T758 [US4] Migrate all four existing picker call sites with behaviour preserved, in
  `frontend/components/admin/leaderboard/event-time-dialog.tsx`,
  `frontend/components/super-admin/event/event-form.tsx`,
  `frontend/components/shared/event-detail/ticket-form-dialog.tsx` and `package-form-dialog.tsx`
  (FR-265, trap 9).

  `event-time-dialog` → `type="single", time=true`. The other three → `type="range", time=true`,
  including `ticket-form-dialog`'s `min`/`max` bounds, which FR-247 enforces in the picker **and** at
  the API.

  These three forms are otherwise untouched by this phase. Run their existing unit tests unchanged —
  a regression here surfaces as a date field on a form nobody asked to change.

  **DONE 2026-09-14.** Five call sites across the four files (`ticket-form-dialog` holds two), each a
  changed import and an added `type` prop; every other prop, including the `min`/`max` bounds, moved
  across untouched. **Their tests were run unchanged and unchanged is the evidence**: 6 + 9 + 9 + 16
  passing with not one assertion edited. The client-component census and `AGENTS.md` moved with the
  files, and the one prose reference in `admin-event.spec.ts` was re-pointed at the surviving test.

- [X] T759 [US4] Add the URL-owning date-range adapter for the page header in
  `frontend/components/shared/list-summary/` or beside the table (FR-264, FR-240).

  Owns `start_date` and `end_date`, applies **on a pick rather than a submit**, drops both on clear,
  and deletes `page` on change like every other filter control. **No picker in the tree is wired to a
  URL parameter today** — the template is `event-filter.tsx:40-61`, the half that owns the address.

  **It lives on the PAGE HEADER, not the table header** — a deliberate deviation from FR-240, because
  the range changes what the page's caption claims.

  **DONE 2026-09-14**, as two files rather than the one this task named:
  `components/shared/date-range-filter.tsx` owns the address, and
  `components/shared/list-summary/attendance-heading.tsx` is the header that carries it and the
  caption it qualifies. **The adapter sits beside `event-filter.tsx` and `scanner-filter.tsx`**, which
  is where this workspace's URL-owning filter adapters already live — a narrower reading of the
  task's "or beside the table".

  **THE ADDRESS CARRIES DAYS (`YYYY-MM-DD`), NOT `…THH:mm`.** The API accepts either and WIDENS a
  bare `end_date` to the end of that day (`parseBound`), so a day is both shorter and more forgiving:
  a reader who hand-edits `end_date=2026-09-10` gets the whole of the 10th rather than a window
  stopping a minute early. It also keeps readable an address whose entire purpose is surviving a
  paste into a message.

  **BOTH ENDS MOVE TOGETHER OR NEITHER DOES.** A leftover `start_date` reaches the API as an
  open-ended window while the control reads "All dates" — the list and the control disagreeing, with
  only the control visible to the reader. The clear is a separate button beside the trigger rather
  than a row inside the popover, because restoring the full list is the one action taken without
  wanting to see a calendar first.

  **THE CAPTION NEVER READS EMPTY** (FR-264). `formatPeriodLabel` names the current month when no
  range is applied, and the segments are joined rather than concatenated so an absent event name —
  a real state for a Super Admin who has chosen no event — cannot leave "Total Registrations —  —
  September 2026" behind, which reads as a failed lookup. The month names are spelled out rather than
  taken from `Intl`, which reads the server's locale on the server and the reader's in the browser
  and would report a hydration mismatch over a word nobody asked to translate.

  **The backend needed nothing**: `start_date`/`end_date` were already parsed, already narrowed both
  the list and the summary, and were already dimensions of the cache key. What was missing was any
  way for a reader to SET them — the parameters worked and no control on the page wrote them, so the
  filter was reachable only by hand-editing the URL.

  **Acceptance scenario seen RED 2026-09-14** with the picker removed from the header (the preset
  click timed out at 15s), GREEN with it restored; 13/13 in `attendance-overview.spec.ts`
  (Principle VIII).

- [X] T760 [US4] Give `StatusVisual` a display label and delete the competing map, in
  `frontend/components/shared/status-badge.tsx` and
  `frontend/components/shared/list-summary/attendee-admission-cards.tsx` (FR-260, FR-267, trap 7).

  `USED` → "Checked In", `ACTIVE` → "Not Checked In", `REVOKED` → "Revoked". `StatusBadge` renders the
  label instead of the raw status (`:183`); `ADMISSION_LABELS` (`:5-9`) is deleted and the cards read
  from the same module.

  **This fixes a live contradiction**, not just the new design: today a badge reads `USED` directly
  beneath a card reading "Admitted".

  **Order and event statuses keep their current words** — this changes the ticket vocabulary only.
  `lib/list-summary/empty-summaries.ts:36` keeps its list: that is a set of statuses, not labels.

- [X] T761 [US4] Rebuild the summary cards as Total Tickets / Checked In / Not Checked In / Revoked in
  `frontend/components/shared/list-summary/attendee-admission-cards.tsx` (FR-260).

  Four cards with the design's captions — "Registered attendees", "Attendees currently on-site",
  "Remaining to arrive", and "Tickets withdrawn" for the Revoked card the design does not draw.

  **The explanatory sentence about unpaid bookings goes**: FR-266 removes those rows, so the gap it
  explained no longer exists. FR-255 still applies — the row renders zeros rather than vanishing on a
  failed read.

- [X] T762 [US4] Rebuild the table's six columns in
  `frontend/components/super-admin/order/attendee-table.tsx` (FR-267).

  **Attendee** (name, with `ticket_code` muted beneath — **not** the `username` handle FR-261 put
  there), **Ticket** ("Bundle"/"Single"), **Scan Time** (date over time, hyphen when unadmitted),
  **Email**, **Scanner** (display name, hyphen when unadmitted), **Status**.

  Order, Origin, Purchase date and Phone are gone. The card is headed "Attendance Data".

  A hyphen carries an accessible label (FR-205); an empty cell reads as missing data.

- [X] T763a [US4] Convert EVERY event filter in the console to the lazy combobox, moving
  `event-combobox.tsx` and `event-filter.tsx` to `frontend/components/shared/` (FR-269).

  **DONE 2026-09-14, and wider than T763 as written.** The orders list carried the same eagerly-fed
  `SearchParamSelect`, so both lists were converted rather than one — two mechanisms answering one
  question on two pages an operator moves between is the drift `shared/` exists to prevent.

  Both super-admin pages stopped fetching the catalogue. The cascade that clears `tenant_id` and
  `booth_id` became an `alsoClears` PROP: the roster passes it, the lists pass nothing, because
  their other filters are event-independent.

  **The one regression going lazy would have caused is paid for**: a combobox cannot name its own
  value before it loads, so each page resolves the selected event's name server-side and passes it
  as `selectedLabel`. Two `admin-console.spec.ts` scenarios were updated — the options are BUTTONS
  now, not select options — and the "names the event, not its id" assertion is unchanged, which is
  the point.

  **T763 IS NOW COMPLETE TOO** — the type, status and scanner filters landed on 2026-09-14, and the
  two `test.fixme` scenarios came off with them. The spec file runs 12 passed, 0 skipped.

- [X] T763 [US4] Replace the four filters with comboboxes in
  `frontend/components/super-admin/order/attendee-table.tsx` and a new scanner filter component
  (FR-262, FR-268, FR-269).

  Type and status are **closed sets handed to the control inline** — same component, no fetch behind
  them. Scanner and event are **lazy**: nothing fetched until opened, searched on the server, paged on
  scroll (`EventCombobox` / `AsyncCombobox` are the pattern, `event-filter.tsx` the URL half).

  Each owns its parameter — `type`, `status`, `scanned_by`, `event_id` — and offers a row that clears
  it: "All Tickets", "All Statuses", "All Scanners", "All events".

  **A value restored from the address renders its LABEL, not its id** (`fallbackLabel`); a trigger
  showing a UUID over a narrowed list is the defect FR-198 recorded.

  The search placeholder becomes "Search attendee name or ticket ID…" (FR-270).

  **`type` sends `package` while the control reads "Bundle"** — the URL keeps the schema's word.

- [X] T764 [US4] Rename the heading, add the caption and mount the range picker on both pages, in
  `frontend/app/(admin)/admin/(workspace)/attendees/page.tsx` and
  `frontend/app/(super-admin)/super-admin/(workspace)/attendees/page.tsx` (FR-264, FR-271).

  `PageHeading` reads **"Attendance Overview"** with `Total Registrations — {event name} — {period}`;
  the period is the applied range as a compact pair, or the current month and year when none is set.

  The Super Admin's page **drops its eager `adminFetch<EventOption[]>("/super-admin/events/options")`
  prop** — the filter fetches lazily now (T763).

  Both pages stay server components (Principle X).

- [X] T765 [P] [US4] Rename the sidebar entry in `frontend/components/admin/admin-shell.tsx:133` and
  `frontend/components/super-admin/admin/console-shell.tsx:80` (FR-271).

  Label only: **"Attendance Overview"**. The `href` does not change, and neither do the seeded
  permissions — a route rename would need a fresh permission row and would break every saved link.

  **Leave the rail's ORDER alone.** The design draws this entry first in MAIN MENU; reordering is a
  decision nobody has made (FR-271).

- [X] T766 [P] [US4] Reshape `AttendeeSummary` in `frontend/types/order/order.ts:124` to match the
  DTO (FR-267).

  Mirrors T751. `ticket_status` stops being nullable. Keep the doc comments that explain **why** a
  field exists rather than only what it is.

- [X] T767 [US4] Update the attendee query key's callers if the key changes, in
  `frontend/hooks/admin/useAdminAttendees.ts:27`,
  `frontend/app/(admin)/admin/(workspace)/attendees/page.tsx:85` and the super-admin page's `:94`.

  **`scope` is appended in three separate places.** If any drifts, the server's dehydrated entry stops
  matching the client's key and the table silently refetches — or worse, renders the Admin's narrower
  subset on the Super Admin's page.

  **NOTHING TO DO, and that is the finding.** The key is built from the query STRING, and the new
  filters ride that string through `readListParamsFrom` — which puts every unrecognised parameter
  into `filters` — and `buildListQuery`. So `type`, `status`, `scanned_by`, `start_date` and
  `end_date` reach both the request and the cache key with no code change, and the three `scope`
  call sites stay in step because none of them moved. *(Verified 2026-09-14.)*

- [X] T768 [P] [US4] Update the frontend unit tests for the new labels and columns, in
  `frontend/components/shared/status-badge.test.tsx` and
  `frontend/components/shared/list-summary/attendee-admission-cards.test.tsx` (trap 10).

  Both hard-assert the current strings — `attendee-admission-cards.test.tsx:23-32` asserts "Ticket
  holders", "Admitted", "Not yet admitted". They change with the labels, not after them.

- [X] T769 [US4] Reseed the client-component census and review the diff, with `bun run census --write`
  in `frontend/` and `frontend/AGENTS.md` (FR-265).

  Two entries leave — `date-time-picker.tsx` and `date-time-range-picker.tsx` (`AGENTS.md:403-404`) —
  one replaces them, and the scanner filter arrives. The census is a **checked** gate; a file that
  gains or loses the directive cannot slip past, but the per-file *reason* is a record of intent only
  a reader can verify.

  **NO RESEED NEEDED YET** — `bun run census` reports 191 client components, all listed. Nothing in
  the shipped part of this phase gained or lost the directive. It will need one when T757 merges the
  two pickers and T763 adds the scanner filter. *(Verified 2026-09-14.)*

### Acceptance, and the scenarios that break by design

- [X] T770 [US4] Update the four shipped scenarios that FR-266 and FR-271 invalidate, in
  `frontend/__test__/specs/admin-event.spec.ts` and `admin-console.spec.ts` (trap 10, Principle VIII).

  `admin-event.spec.ts:317` — the heading is "Attendance Overview".
  `admin-event.spec.ts:463` — the card labels change **and the scenario's subject changes**: it
  currently arranges an unpaid booking and asserts it appears in the list while the cards exclude it.
  FR-266 removes that row, so the scenario becomes "the unpaid booking is on Orders, not here", which
  is quickstart 32.
  `admin-console.spec.ts:166` — the sidebar marker.
  `admin-console.spec.ts:1124` — the search placeholder, and the row no longer reads "Registered".

  **In this change, not left to the maintainer's run.** Green-because-nobody-looked is not
  verification.

- [X] T771 [US4] Run the feature's own specs and report which, with
  `cd frontend && bun run test:e2e -- specs/attendance-overview.spec.ts` and the two updated files.

  **Run the cache scenario in both modes** (`E2E_CACHE_ENABLED=false` and on). The invalidation fix is
  invisible with the cache off, so only the on-run is evidence about it.

  A scoped pass is evidence about this feature and nothing else — **do not report the acceptance gate
  as passed on the strength of it** (Principle VIII, "Who runs what").

  **RUN 2026-09-14**, cache ON (the default), against the production build the runner makes.
  Latest figures, after Phase 42 and T756: `attendance-overview.spec.ts` **10 passed / 2 skipped**
  (the two remaining `test.fixme` scenarios wait on T763's filter controls);
  `admin-event.spec.ts` + `admin-console.spec.ts` together **86 passed**;
  `user-management.spec.ts` **14 passed** — the surface T756's fix reaches;
  `gate-keeper.spec.ts` **6 passed**. **The cache-OFF run and the full suite are the maintainer's
  and were NOT run.**

  **One flake observed and not chased**: "a booking that never settled…" failed once in a full-file
  run, then passed alone and on the next full run with no code change between.

- [X] T772 [P] [US4] Run the other two tiers, with `cd backend && ./scripts/test.sh ./...` and
  `cd frontend && bun run test:unit`.

  **Never at the same time as an acceptance run** — both tiers point at `ticketing_test` on 5433, and
  every database-backed Go package truncates that schema on setup. Measured 2026-09-04: doing so
  produced 18 failures across unrelated specs, all dying at sign-in, which reads like a code
  regression and is not one.

  **RUN 2026-09-14, both green and sequentially.** Go: **22 packages, all ok**, `cmd/api` included —
  which is what says the domain-isolation and route-permission guards still hold. Frontend: **2177
  unit tests pass**, `bun run lint --max-warnings=0` is clean, `bun run build` type-checks and
  `bun run census` reports 191 client components all listed.
  **`bun run build:check` FAILS, and it failed before this change**: `scripts/route-modes.json` was
  last seeded at commit `ae82ed3` and is missing routes that exist at HEAD (`/api/admin/fees`,
  `/api/admin/event/packages` among them). It was deliberately NOT reseeded here — doing so would
  sweep ~9 unrelated routes into this diff and destroy the review the reseed exists to provide.

### Dependency graph

```
T738 ──> T739 (RED: cache + options)
                │
Wave 1:  T740 ──> T741 ──> T742 ──> T743 ──> T744
                                      └────> T745 [makes T739's cache scenario green]
         T746 [P] after T743

Wave 2:  T747 ──> T748 ──> T749 ──> T750
         T751 after T747
         T752 ──> T753        (route before its seed, same commit)
         T754 [P] after T751, T752
         T755 after T751, T752

Wave 3:  T756 [makes T739's options scenario green]  ──> T763 (event filter)
         T757 ──> T758 ──> T759
         T760 ──> T761
         T762 ──> T763 ──> T764
         T765 [P], T766 [P], T768 [P] anywhere in wave 3
         T767 only if the key changes
         T769 after T757, T763

Acceptance: T770 after wave 3; T771 ──> T772 (never concurrently)
```

**Wave 1 ships alone** and is worth landing first: it closes the invalidation gap and starts
recording scanners before any pixel moves. **Wave 2 needs wave 1's columns.** **Wave 3 needs wave 2's
payload**, except T756, T757 and T758, which are independent and can start immediately.

**Three orderings are not preferences.** T739 must be RED before T745 and T756 — both fix defects that
predate this phase, and an assertion written after the fix proves only that the code does what it
does. T753 lands with T752, because a route whose permission row does not exist is dead rather than
open. And T770 lands with wave 3 rather than after it, because those four scenarios fail the moment
the rename and the row source change.

### Independent test criteria

- **The admission record is done** when both columns stamp once at the gate **and** from the Super
  Admin's console, a second scan changes neither, revocation moves `updated_at` and leaves both, and
  the gate's already-used refusal still reads for a pre-migration ticket.
- **The cache repair is done** when an admitted ticket moves to the top of the list **with the cache
  on**, and the scenario proving it was seen red first.
- **The list is done** when every row is an issued ticket, an unpaid booking appears under no status
  value including "All", the row count equals the Total Tickets card, and search finds a ticket code
  but not an email.
- **The filters are done** when each opens as a combobox offering a row that clears it, the scanner
  list includes a keeper who has admitted nobody, nothing is fetched before the first open, and a
  reloaded address shows names rather than ids.
- **The date range is done** when it hides every unadmitted row, narrows all four cards to the same
  window with Not Checked In at 0, and the caption names the period.
- **The rename is done** when the heading and the sidebar entry both read "Attendance Overview", the
  address is unchanged, and a badge and the card above it use the same word for the same status.
- **The picker merge is done** when one component exists, all four prior call sites behave exactly as
  before, and the census diff shows two entries replaced by one.

## Phase 42: The Attendance Overview's colours, icons and badges (2026-09-14)

FR-272 and FR-273, from the third clarification pass of 2026-09-14 against design node `2460-1445`.
Story: **US4**, scenario 67. Ids resume at **T773**. **No migration, no API change, no new route, no
new permission, no new dependency, no new component file.**

**FRONTEND ONLY, AND SMALLER THAN ANY PART OF PHASE 41.** The wire is untouched: the API already
sends `is_package` as a boolean and `ticket_status` as a master name, so every change here is a word
or a colour chosen at render time. A reader who sees a requirement about "Day Pass" and expects a
ticket-type lookup will be looking for a change that is deliberately not here (FR-272).

**IT REVISES CODE PHASE 41 SHIPPED, rather than adding a surface.** Three files carry the whole
change: the shared status module, the summary cards, and the Ticket badge in the attendee table.

**Six traps.**

1. **"DAY PASS" IS A FIXED WORD, NOT A TICKET TYPE'S NAME.** The partition stays
   `attendees.package_id IS NOT NULL`, the payload still carries no name, and the filter still
   offers exactly two values. **An event selling a "VIP" single will read "Day Pass" on those
   rows** — that cost was accepted on the record (FR-272) and must not be "fixed" by reaching for
   `ticket_types.name`, which would reverse FR-267 and put a join back in a query that no longer
   makes one.
2. **THE CARD AND THE BADGE MUST READ THEIR COLOUR AND ICON FROM THE SAME MAP.** `statusVisual()`
   already carries both per status. `attendee-admission-cards.tsx` currently keeps its own `ICONS`
   record, which is the second map FR-260 deleted once already — delete it again rather than
   recolouring it, or the card and the badge will drift exactly as the labels did.
3. **`--info` KEEPS ITS TOKEN AND LOSES A MEANING.** Events `COMPLETED` still uses it, so the token
   stays; what changes is its comment in `frontend/app/globals.css`, which names "a ticket ACTIVE
   and not admitted" as an example that will no longer be true.
4. **`REVOKED` MOVING TO AMBER PUTS TWO STATUSES ON ONE COLOUR.** An order still `PENDING` is amber
   too. Accepted because no surface renders order and ticket vocabularies together — **a surface
   that ever did would need FR-273 reconsidered**, and that is the sentence to find if one appears.
5. **TOTAL TICKETS IS RED AND MEANS NOTHING BY IT.** `destructive` is "stopped deliberately"
   everywhere else. It is free here only because `REVOKED` vacated red. Do not "correct" it to a
   status colour, and do not wire it to the event's brand — a brand colour can come to resemble the
   status beside it, which is why the status palette is event-independent at all.
6. **`badge.tsx` GAINS NO SHAPE PROP** (FR-273). The two Ticket badges override their own radius at
   the call site; every other badge in the console keeps the pill it has. A shared shape option was
   offered on 2026-09-14 and declined, so adding one here is reversing a decision rather than
   tidying.

### The shared module

- [X] T773 [US4] Recolour the ticket statuses and swap the ACTIVE icon in
  `frontend/components/shared/status-badge.tsx` (FR-273).

  `ACTIVE` becomes `variant: "outline"` with a **clock** icon (it carries `Ticket` today);
  `REVOKED` becomes `variant: "warning"` (it carries `destructive`). `USED` is unchanged —
  `success` with a check-circle.

  **Orders and events keep every colour they have.** This amends FR-244's ticket row only, and the
  concrete list in that requirement is deliberately left as written with the amendment beside it, so
  the change stays visible against what it replaced.

- [X] T774 [P] [US4] Narrow the `--info` comment in `frontend/app/globals.css` (FR-273).

  It reads *"marks a state that is SETTLED BUT NOT YET SPENT: a ticket ACTIVE and not admitted, an
  event COMPLETED"*. The ticket half stops being true with T773. **The token itself stays** —
  events `COMPLETED` still uses it — so this is a comment correction, not a deletion, and leaving it
  would describe a mapping that no longer exists.

### The summary cards

- [X] T775 [US4] Source each status card's icon and colour from the shared module, and tint its tile,
  in `frontend/components/shared/list-summary/attendee-admission-cards.tsx` (FR-273, trap 2).

  **Delete the local `ICONS` record.** `statusVisual(status)` already returns both the icon and the
  variant; reading them is what keeps the card and the badge from disagreeing, which is the whole
  point of SC-043.

  The tile is tinted with its own status colour rather than the neutral `bg-muted` it carries today
  — the design draws a green tile behind the green check, a grey one behind the clock, and so on.

  **Total Tickets is NOT a status** and keeps its own icon and colour at the call site: a **ticket**
  icon in `destructive` (trap 5). It cannot come from `statusVisual`, because there is no status
  called "every ticket".

- [X] T776 [P] [US4] Update the card unit tests in
  `frontend/components/shared/list-summary/attendee-admission-cards.test.tsx` (FR-273, SC-043).

  Assert the icon and colour for a status are **the same values the badge resolves** — through the
  mapping, not by comparing class names. A class-name assertion passes while both render grey, which
  is the failure SC-035 already records for FR-254 and the reason SC-043 names the measurement.

### The Ticket badge

- [X] T777 [US4] Relabel and restyle the Ticket badge in
  `frontend/components/super-admin/order/attendee-table.tsx` (FR-272, FR-273).

  `"Single"` becomes **`"Day Pass"`**; `"Bundle"` is unchanged. The variant moves from `secondary` to
  **`success` for Bundle** and **`outline` for Day Pass**, and both override their radius locally to
  the design's smaller rounding — `badge.tsx` is not touched (trap 6).

  The comment above the cell still has to say the column carries a KIND: it is the thing trap 1
  exists to protect, and the label now looks like a product name.

- [X] T778 [US4] Update the search placeholder's sibling copy and the type filter's option labels
  where they name the partition, in `frontend/components/super-admin/order/attendee-table.tsx`
  (FR-272).

  Wherever the two values are written for a reader — the filter's options and its "All Tickets"
  resting label — they read **Bundle** and **Day Pass**. **The URL values stay `package` and
  `single`**: the schema and the console's Packages tab call the thing a package, and renaming a
  parameter for a display change breaks every saved link.

  **NOTHING TO DO YET, and the check is the point.** Swept 2026-09-14: the badge in T777 is the
  ONLY place either word is written for a reader — the type filter does not exist until Phase 41's
  T763, and no other surface names the partition. The wording above is what T763 must use when it
  builds the control; this task is closed as verified-empty rather than left open to look like
  outstanding work.

### Acceptance

- [X] T779 [US4] Relabel the Ticket assertions in
  `frontend/__test__/specs/attendance-overview.spec.ts` (FR-272).

  The kind scenario asserts `/\b(Bundle|Single)\b/` and an option named `"Single"`. Both become
  **Day Pass**. It stays `test.fixme` until Phase 41's T763 builds the filter — this task corrects
  the words so the scenario is right when it is enabled, rather than leaving a wrong assertion
  parked behind a skip.

- [X] T780 [US4] Add US4 scenario 67 to `frontend/__test__/specs/attendance-overview.spec.ts`
  (FR-273, SC-043).

  Arrange a checked-in and a not-checked-in ticket, then read the cards and the rows **together**:
  each status wears one colour across both, Total Tickets is red and carries no status meaning, and
  **no ticket badge on the page is blue**. The last assertion is the one that catches a half-applied
  T773, because blue is what `ACTIVE` renders today.

  A revoked ticket cannot be arranged — the product has no path that revokes one (recorded in this
  spec file's header) — so the Revoked card and badge are asserted at the unit tier in T776 and not
  here.

- [X] T781 [US4] Run the feature's own specs and the two other tiers, with
  `cd frontend && bun run test:e2e -- specs/attendance-overview.spec.ts`,
  `bun run test:unit`, `bun run lint --max-warnings=0` and `bun run build`.

  **The Go tier needs no run for this phase** — nothing here reaches the backend — but it must not
  be running at the same time as the acceptance specs either way: both point at `ticketing_test` on
  5433 and every database-backed Go package truncates that schema on setup.

  A scoped pass is evidence about this feature and nothing else; **the full suite and the cache-off
  run remain the maintainer's** (Principle VIII, "Who runs what").

### Dependency graph

```
T773 ──> T775 ──> T776            (the module first; the cards read from it)
  └────> T780                     (scenario 67 needs the new colours to assert)
T774 [P]                          (a comment; independent of everything)
T777 ──> T778 ──> T779            (label, then the copy naming it, then the assertions)
T781 last
```

**Two orderings are not preferences.** T773 precedes T775, because the cards are meant to READ the
module's mapping rather than hold a second copy — doing the cards first invites recolouring the
local `ICONS` record instead of deleting it, which is trap 2 and the exact drift FR-260 already
closed once. And T777 precedes T779, because a spec corrected before the component it asserts on
would go green against the old words by way of the `test.fixme` that currently hides it.

**Everything else can land in any order**, and T774 is genuinely independent: it edits one comment.

### Independent test criteria

- **The module is done** when `ACTIVE` resolves to an outline variant with a clock and `REVOKED` to
  a warning variant with a ban, and orders and events resolve to exactly what they did before.
- **The cards are done** when each status card's icon and colour come from `statusVisual` rather
  than a local map, each tile is tinted its own colour, and Total Tickets is a red ticket.
- **The badge is done** when a package row reads "Bundle" in success and a single row reads "Day
  Pass" in outline, both with a smaller radius than the status pills, and `badge.tsx` is unchanged.
- **The colour agreement is done** when the card and the badge for one status resolve to the same
  variant through the mapping, and no ticket badge on the page renders blue.

---

## Phase 43: The copy that worked never said so (2026-09-14)

**Goal**: close FR-259's success half on the ticket table's Copy link.

**Not a new requirement.** FR-259 has demanded both outcomes since 2026-09-12 and named this control
by name: *"the ticket row menu's Copy link (FR-257) announced nothing on success for precisely that
reason; it MUST raise a toast."* The refusal branch shipped. The success branch did not.

**Why it looked done.** The success path sets a `copied` flag that renders "Link copied" onto the
menu item — inside a menu that CLOSES on click. The label was real, the state machine was correct,
and no admin ever saw it. That is the failure mode FR-259's second bullet describes, found in the
wild rather than in review.

- [X] T782 [US4] Raise a success toast from the copy handler in
  `frontend/components/shared/event-detail/ticket-row-actions.tsx` (FR-259).

  **`toast.success("Ticket link copied")`, and NO URL in it.** FR-259 embeds the value only when the
  notice is the last remaining copy of it — true of the refusal beside this, false here, because the
  clipboard now holds it. Putting a registration address in a toast would place it on a surface
  spec 022 FR-006 deliberately keeps it off.

  **The inline `copied` state is LEFT ALONE.** It costs nothing, it is correct, and removing it is a
  second change riding along with a fix.

- [X] T783 [US4] Cover the success branch in
  `frontend/components/shared/event-detail/ticket-row-actions.test.tsx`.

  **The test MUST mount `<Toaster />`.** `toast()` hands its message to a mounted toaster and
  renders nothing by itself, so a component-only render asserts against a screen the notice could
  never reach — which fails the component for a defect in the fixture. The refusal test one block
  below already mounts it; this is the arrangement it needs, not decoration.

  **Assert the words AND the absence of the address**, since "says something" and "says the right
  thing without leaking the URL" are two different guarantees and only the second is FR-259.

  **Seen RED 2026-09-14** with `toast.success` removed from the handler, GREEN with it restored —
  7 pass / 0 fail either side of the restore (Principle VIII).

---

## Phase 44: Refusals stay on the scanner, and earning ends with the leaderboard — scenarios first (2026-09-14)

**Goal**: make the three reported defects executable, and watch each fail, before any fix exists.

Plan increment "Refusals stay on the scanner, and earning ends with the leaderboard (2026-09-14)";
research Decisions 28–33; FR-146 and FR-151 (revised), **FR-274**, **FR-275**; stories **US8** §1, §2,
§4, §7, **US2** §12, **US3** §12; quickstart 37–40. Ids resume at **T784**. **No migration** — `000051`
stays the head.

**ALL THREE ARE BUGFIXES IN COVERED FLOWS.** Principle VIII: each needs a scenario seen RED against the
unfixed code, or the fix is unverified. The three defects:

1. The gate renders every ticket it can read — `gate-keeper/(workspace)/[code]/page.tsx:36-44` redirects
   only when the read THROWS, and a used, revoked or wrong-date ticket reads back `200`.
2. A refused QR held up to the camera is re-read every round trip, and its toasts stack.
3. Tenant sales and booth awards are credited after the leaderboard window closes.

**No new spec file, so no `CLIENT_SUBNETS` entry.** Every scenario extends an existing file.

**The acceptance run and the Go suite share `ticketing_test` and MUST NOT run at the same time**
(`AGENTS.md`, "Things that bite"). Every Go database-backed package truncates that schema on setup; a
browser run in progress dies at sign-in with a 401 that looks like a broken component.

**Run scoped, and name what ran.** `cd frontend && bun run test:e2e -- specs/<file>`. The full run, both
cache modes and both throttling modes, is the maintainer's — a scoped pass is not the acceptance gate.

- [X] T784 [US8] Write the gate scenarios in `frontend/__test__/specs/gate-keeper.spec.ts` (quickstart 37,
  38; FR-151, FR-146; US8 §1, §2, §4, §7).

  **Four changes to this file, one of them a deliberate rewrite:**

  1. **Rewrite `:45` "signs in and lands on the scanner, not a placeholder".** It asserts the camera
     resuming on arrival (`:72` `getByLabel("Camera viewfinder")`, `:73-75` heading "Scan Visitor QR"). FR-146
     now lands the gate on "SCAN TICKET NOW" with the camera closed. Assert the button and the ABSENCE of
     the viewfinder, even with `permissions: ["camera"]` granted. Delete the `resumeOnArrival` reasoning at
     `:55-71` — it records a decision that has been reversed.
  2. **Wrong date (the bugfix scenario).** Issue a ticket that has not been admitted, move its ticket type's window to
     start tomorrow with `updateTicketTypeWindow` (`support/api.ts:400-432`), open a browser that sees the code
     with `browserSeeing(code)` (`support/qr-video.ts:121-140`), sign in as that event's gate keeper, press
     "SCAN TICKET NOW". Assert the URL settles on `/gate-keeper?refused=not_yet_valid&code=<code>…`, that
     `/gate-keeper/<code>` never renders (no "ADMIT VISITOR" button appears), and that a toast says "not
     valid yet" and names the window's day.
  3. **Already used.** Admit a ticket through the real API first, then scan it: stays home, toast names a
     time. Revoked: stays home, toast says not valid.
  4. **Admit end to end.** An admissible ticket: "ADMIT VISITOR" → a dialog with "Not anymore" and "Sure,
     let's go!" → "Not anymore" admits nobody (re-read `GET /gate/tickets/:code`, `refusal` is `null`) →
     press again, confirm → "Success!" → within ~4 s the URL is `/gate-keeper` and the viewfinder is NOT
     shown.

  Keep the API-level scenarios at `:91`, `:130`, `:153`, `:182`, `:211`; extend `:91` to assert the read's
  new `refusal: "ALREADY_USED"` and `admits_from`/`admits_until` beside `admissible: false`.

  **Arrange through the real API** — never write ticket status or admission windows into the database.

- [X] T785 [US2] Write the repeat-read scenario and move the bounce address in
  `frontend/__test__/specs/operator-scan.spec.ts` (quickstart 39; FR-274).

  **Update `:306` "no longer serves the scanner as a route of its own"**: `:325` asserts
  `/\/tenant\?invalid=scan$/`, which becomes `/\/tenant\?refused=not_found&code=scan&t=\d+$/` (research
  Decision 28; `t` is the per-refusal change marker).

  **New scenario — the loop.** `browserSeeing("NOT-A-TICKET")` holds one QR in frame for the browser's whole
  life (the Y4M fake camera loops, `qr-video.ts:36-63`). Sign in as a cashier, press "SCAN TICKET NOW", and
  for **4.5 seconds** after the first refusal record (a) the time of every request whose URL path is
  `/tenant/NOT-A-TICKET`, via `page.on("request")`, and (b) the largest number of toasts visible at once
  (`[data-sonner-toast]`, sampled). Assert **exactly two requests, the second no sooner than 3 s after the
  first**, **never more than one visible toast**, and that the viewfinder is still showing (SC-044).

  **The second request is the point, not slack** *(corrected at analysis)*. A scanner that has stopped
  reading — the no-remount path, where `leaving.current` stays `true` — also produces one request and one
  toast. "Exactly one of each" would pass against that broken camera, and could pass against the unfixed
  code on that path, so it could never be seen red. Two requests spaced by the interval prove the scanner is
  alive AND the ignore is bounded.

  **Then prove other codes are not suppressed** only if it can be done without a second browser launch; if
  not, leave that half to the unit tier (T792) and say so in the scenario's comment. One browser sees one
  code (`qr-video.ts:111-116`).

- [X] T786 [P] [US2] Write the till's leaderboard-window scenarios in
  `frontend/__test__/specs/tenant-pos.spec.ts` (quickstart 40; FR-275; US2 §12).

  API-level, like the rest of the file. Arrange an admitted ticket (the existing `:182` scenario shows how),
  then set the window through `PUT /api/v1/admin/leaderboard` with `{ from, to }` as
  `event-admin.spec.ts:572-577` does:

  - window ended an hour ago → `GET /tenant/scan/:code` answers `409` with numeric code `409016` and
    `data.from` / `data.to`; `POST /tenant/transaction` answers `409016`; the visitor's balance is unchanged;
  - window opening tomorrow → `409015`;
  - both bounds cleared (`null`) → the scan answers `200`;
  - window closed → `POST /admin/points/adjust` still succeeds and moves the balance (FR-275's exemption);
  - window closed → `GET /tenant/scan/NOT-A-TICKET` still answers **`404`**, not `409016` — FR-275's
    precedence keeps FR-078 true after close. Red today only in the sense that `409016` does not exist yet;
    the assertion exists to stop the window check being put before the ticket lookup.

  Compute every window relative to `Date.now()` (`support/api.ts:89-94`); the rig has no clock control.

- [X] T787 [P] [US3] Write the booth's leaderboard-window scenarios in
  `frontend/__test__/specs/booth-awards.spec.ts` (quickstart 40; FR-275; US3 §12).

  On a booth whose limit is **1**: window closed → `GET /game-master/scan/:code` answers `409016`;
  `POST /game-master/award` answers `409016` and no ledger entry appears; **reopen the window** and award
  once → `200`. That second award is the proof the refused one consumed no allowance — assert it explicitly
  rather than inferring it.

- [X] T788 [US2] Confirm T785 and T786 fail against the unfixed code, and record how the loop fails, in
  `frontend/__test__/specs/operator-scan.spec.ts` (Principle VIII).

  Expected today: several requests and several toasts inside the first 3 s; the tenant scan answering `200` outside the
  window. **Read the loop's failure, do not just see it**: if the requests repeat, the bounce-back REMOUNTS
  `ScanWorkspace` (the plan's inference); if exactly one request happens and the viewfinder then never
  decodes again, Next took the 3xx-replay path and `leaving.current` (`scan-workspace.tsx:195`) is blocking
  every later decode instead — and T785's second-request assertion fails on it too, which is what makes T785
  red on either path. Research Decision 32 works on either path (Decision 28's `t`), but write down which one this is
  in this task's note — the plan marks it inferred, not proven.

  **Seen RED 2026-09-15, and the question is SETTLED: it is the REMOUNT path.** 54 lookups of the
  held-up code in 4.5 s — at +0, +82, +155, +228 … +4429 ms, one per round trip, never pausing — with
  **49 toasts visible at once**. A stuck `leaving` ref would have produced ONE lookup; this is the
  redirect committing the `[code]` segment, unmounting `ScanWorkspace`, and mounting a fresh one whose
  refs are new and whose bounce-back reopens the camera onto the same QR. The first run asserted the
  toast count before the lookups and so hid the timings; the assertions were reordered and the scenario
  re-run to read them. T786's closed-window scan answered `200`.

- [X] T789 [US3] Confirm T787 fails against the unfixed code in
  `frontend/__test__/specs/booth-awards.spec.ts`.

  Expected today: the booth scan answers `200` and the award is credited outside the window.

  **Seen RED 2026-09-15**: `Expected: 409 / Received: 200` on the closed-window scan
  (`booth-awards.spec.ts:303`). The till's two window scenarios failed the same way; its "no window
  set", "unrecognised code after close" and "adjustment while closed" scenarios passed, as they should
  — they assert behaviour the fix must preserve.

- [X] T790 [US8] Confirm T784's wrong-date and used-ticket scenarios fail against the unfixed code in
  `frontend/__test__/specs/gate-keeper.spec.ts`.

  Expected today: the URL stays on `/gate-keeper/<code>` and the old status panel renders ("not admissible
  right now" / "Already admitted"). The rewritten `:45` and the admit-flow scenario will also be red — they
  describe behaviour Phase 47 builds, not a defect — so note which reds are bugs and which are pending work.

  **Seen RED 2026-09-15.** BUGS: the wrong-date scan navigated to `/gate-keeper/EPX35KPBF4` and stayed
  (`waitForURL` for `?refused=not_yet_valid` timed out); the used-ticket scan did the same. PENDING WORK:
  `:45` found no "SCAN TICKET NOW" button (the camera resumed on arrival); the admit flow found no dialog;
  `:91` read `refusal` as `undefined`.

  **Two reds were first seen for the WRONG reason and the scenarios were corrected before counting
  them.** The wrong-date scenario asserted the read's new `refusal` field before opening a browser, so it
  failed on the missing field and never reached the redirect — the browser half now runs first. The
  admit scenario's `openScanner` helper waited for a button or a viewfinder, and the unfixed gate had
  already resumed, decoded and navigated to the ticket screen before it looked — the helper now also
  accepts that screen. A red that names the wrong defect proves nothing about the right one.

**Checkpoint**: seven reds, each for a stated reason, before a line of fix is written.

---

## Phase 45: One bounce address, and a scanner that remembers what it refused (2026-09-14)

**Goal**: FR-274 — a refused code is read once, toasted once, and ignored for 3 seconds — and the single
`?refused=<reason>&code=` address every later phase emits (research Decisions 28, 32).

**Serves US2, US3 and US8 alike**; labelled `[US2]` as the earliest story, except where a task touches one
workspace's own files.

**Independent test**: on `/tenant`, hold an unknown QR in front of a granted camera — one request, one toast,
viewfinder still open; T785 green.

**Traps.**

1. **The ignore goes in the HOOK, before the stop.** `useQrScanner` calls `stopQuietly(controls)` and only
   then `handler.current(text)` (`useQrScanner.ts:386-392`). A predicate in `ScanWorkspace`'s callback drops
   the code AFTER the camera stopped — a dead feed behind a live-looking frame.
2. **The memory is the address, not a ref — and the address changes on EVERY refusal.** The `announced` ref
   (`scan-workspace.tsx:171`) is exactly what failed. Do not replace it with a module-level variable or
   `sessionStorage` (Decision 32, alternatives). Every redirect carries `t`, and the re-arming effect keys on
   `t`, not `code`: a second refusal of the same code differs from the first only by `t`.
3. **`resumeOnArrival` STAYS in this phase.** The gate still has "SCAN THE NEXT TICKET" until Phase 47;
   deleting the prop now would land the gate closed after a press.
4. **Toasts need an `id`.** None in the tree has one. Without it the persistent Toaster
   (`components/layout/staff-theme.tsx:43`) stacks a repeat even when the scanner is right.

- [X] T791 [P] [US2] Add an `accept` option to `frontend/hooks/scan/useQrScanner.ts` and cover it in
  `frontend/hooks/scan/useQrScanner.test.ts` (FR-274, Decision 32).

  `options.accept?: (text: string) => boolean`, held in a ref the way `onDecode` is (`:322-325`) so a
  fresh predicate each render does not restart the camera. In the result callback (`:385-393`), **before**
  `stopQuietly`: if `accept` exists and returns `false`, return without stopping and without calling the
  handler — the loop keeps scanning.

  Tests, on the file's existing `@zxing/browser` mock (`emit?.({ getText: () => … })`):
  - a rejected frame neither stops the camera nor calls `onDecode`;
  - a later accepted frame stops and calls `onDecode` exactly once;
  - with no `accept`, behaviour is unchanged — the existing `:328` "stops on the first decode" stays green.

- [X] T792 [US2] Move `frontend/components/operator/scan-workspace.tsx` to the single bounce address, with
  one copy map, toast ids and the 3-second ignore (FR-274, FR-152, Decisions 28 and 32).

  - Read `refused`, `code` and `t` (and `at`, `from`, `until`) from `useSearchParams`; delete the `invalid` and
    `notAdmitted` reads (`:160`, `:170`).
  - A `REFUSAL_COPY` map keyed by the eight reasons of Decision 28, shaped like `FAULT_COPY`; each entry
    builds `{ title, description }` from the code and the instants. Format instants with `formatDateTime`
    from `frontend/lib/format.ts:107`. Keep today's two sentences for `not_found` ("Ticket not recognised" /
    "`<code>` is not a ticket for this event. Try scanning again.") and `not_admitted` ("Not checked in yet"
    / "`<code>` has not been scanned at the entrance. Send the visitor to the gate first.") word for word.
    The six new reasons' copy: `used` — "Already checked in" / "`<code>` was used at `<at>`."; `revoked` —
    "Ticket not valid" / "`<code>` has been revoked."; `not_yet_valid` — "Ticket not valid yet" / "`<code>`
    is valid from `<from>` to `<until>`."; `expired` — "Ticket expired" / "`<code>` was valid from `<from>`
    to `<until>`."; `leaderboard_not_open` — "Points not open yet"; `leaderboard_closed` — "Points have
    closed". **Both leaderboard descriptions name the whole window** (FR-275: both bounds whenever both are
    set) — "Points can be earned from `<from>` to `<until>`." when both are present, "…from `<from>`." or
    "…until `<until>`." when only one is. An unknown `refused` value falls back to `not_found`'s copy.
  - Every refusal toast passes `id: \`refused:${reason}:${code}\``. Keep the `announced` ref for re-render
    dedupe within one mount.
  - **ONE effect keyed on `t`** (Decision 32, as corrected at analysis): it sets `leaving.current = false`
    and `refusedAt.current = Date.now()`. Keyed on `t`, never on `code` — a second refusal of the SAME code
    changes only `t`, and on a path where Next does not remount the screen a `code`-keyed effect would never
    re-arm. Never compare `t` with `Date.now()`; it is a server instant used only as a change marker.
  - Pass `accept: (text) => !(code && text.trim() === code && Date.now() < refusedAt.current + 3000)` to
    `useQrScanner` (refs written in effects, not during render — `react-hooks/refs`).
  - `resumeWhenGranted: resumeOnArrival || refused !== null`.

  Do NOT touch `resumeOnArrival` (trap 3).

- [X] T793 [US2] Rewrite `frontend/components/operator/scan-workspace.test.tsx` and
  `frontend/components/operator/scan-workspace.toast.test.tsx` for the new address (FR-274).

  `scan-workspace.test.tsx`: `:281-290`'s `it.each` becomes "reopens everywhere after a refusal" over the
  `refused` parameter; add "ignores the refused code for three seconds, then reads it again" and "reads a
  different code at once", and "re-arms when the same code is refused again" — change only `t` in the mocked
  search params WITHOUT remounting and assert the code is ignored for another 3 s and `onDecode` can navigate
  again (the no-remount path). Drive the captured `options.accept` with `jest.setSystemTime` (the pattern at
  `components/visitor/payment/expiry-countdown.test.tsx:91`), resetting with `jest.useRealTimers()` in
  `afterEach`. Leave `:261` and `:268` alone until T820.

  `scan-workspace.toast.test.tsx`: one test per reason asserting title and description, including that a
  window reason names both instants formatted day-first; a test that re-mounting with the SAME `refused` and
  `code` leaves ONE toast in the mounted `<Toaster>` (the id). Keep `toast.dismiss()` in `beforeEach` — the
  queue is module-global.

- [X] T794 [P] [US2] Redirect with the new address, and narrow the catch, in
  `frontend/app/(tenant)/tenant/(workspace)/[code]/page.tsx` (Decision 28; plan trap 7).

  **Done differently on one point, 2026-09-15.** The mapping lives in ONE server helper,
  `lib/server/scan-refusal.ts` (`refusalFromScanError`), shared by the till and the booth, and the address
  in `lib/ticket/scan-refusal.ts` (`refusalAddress`). **Unexpected failures are NOT rethrown**: the
  operator workspaces have no error boundary (only `(super-admin)` and `(visitor)` do), so a rethrow would
  put the framework's default error page in front of a cashier. They keep reading as "not recognised",
  and the helper's doc comment and a test pin that gap so closing it is a visible change.

  `404001` → `?refused=not_found&code=`; `409012` (`API_CODES.ticketNotAdmitted`) → `not_admitted`. Every
  redirect ends with `&t=${Date.now()}` (research Decision 28) — build the address in one small local helper
  so the parameter cannot be forgotten on one branch. **Any
  other error is rethrown** after the `redirect` guard, so a 500 reaches the workspace's error boundary
  instead of telling a cashier a real ticket is not recognised. Keep `redirect` outside the `try` — the
  existing comment explains why. The comment block about the refusal's KIND stays true; update its
  parameter names.

- [X] T795 [P] [US3] Same change in `frontend/app/(game-master)/game-master/(workspace)/[code]/page.tsx`.

- [X] T796 [P] [US8] Same change for the one reason the gate raises today, in
  `frontend/app/(gate-keeper)/gate-keeper/(workspace)/[code]/page.tsx`.

  `404001` → `?refused=not_found&code=…&t=…`; any other error rethrown. The read-side refusals (used, revoked,
  window) are Phase 47's T815 — do not add them here.

- [ ] T797 [US2] Make T785 green and look at the toast in a real browser, in
  `frontend/__test__/specs/operator-scan.spec.ts`.

  Run `bun run test:e2e -- specs/operator-scan.spec.ts`. Then open `/tenant` headed
  (`bun run test:e2e:slow -- specs/operator-scan.spec.ts`) and watch the toast across two 3-second cycles:
  **sonner 2.0.8 updates an existing id in place, but whether it re-animates is not established** — the
  complaint is flicker, so a toast that visibly re-enters on each update is not fixed. If it does, record it
  here and raise it; do not paper over it with a longer interval.

  **2026-09-15 — automated half DONE, headed half OUTSTANDING.** `operator-scan.spec.ts` passed 7/7,
  the loop scenario included: exactly two lookups in 4.5 s, the second after the interval, never more
  than one toast visible. The headed look at whether sonner re-animates an updated toast was NOT
  performed — the session that implemented this had no display. It stays unchecked until someone
  watches it.

**Checkpoint**: T785 green; every existing bounce-back toast still reads as before.

---

## Phase 46: Earning ends with the leaderboard (2026-09-14)

**Goal**: FR-275 — a tenant sale and a booth award are refused before the leaderboard window opens and
after it closes, at the scan and again at the write.

**Independent test**: with a window that ended an hour ago, the till's and the booth's scan answer
`409016`, neither write credits anything, the booth's allowance is intact, and an admin adjustment still
succeeds; T786 and T787 green.

**Traps.**

1. **NOT IN `repo.Credit`.** `Adjust` (`backend/internal/points/ledger.go:179`) shares it (`:241`). A guard
   there refuses admin adjustments after close, reversing the 2026-09-10 decision.
2. **Postgres `now()`, not Go `time.Now()`.** The ledger's `created_at DEFAULT now()`
   (`migrations/000021_visitor_points.up.sql:162`) is what the ranking filters on, and `now()` is constant
   across a transaction. A Go check before `BEGIN` is a second clock and is wrong exactly at the cut-off
   (Decision 31).
3. **Half-open `[from, to)`.** Copy the predicate at `backend/internal/points/queries/points.sql:226-227`.
   Do NOT reuse the ticket domain's `windowResult` (`internal/ticket/service.go:254-263`) — it is inclusive
   at both ends, correctly, for a different window.
4. **First statement in the transaction.** The comment at `points/service.go:303-306` forbids work under
   the balance row lock. As the FIRST statement the guard holds no lock and precedes every statement that
   takes one. Anywhere later breaks that comment's rule.
5. **The tenant scan regains a read** that `handler.go:97-98` records removing. It is the price of
   refusing at the scan; leave a comment at the call so it is not removed a second time.

- [X] T798 [US2] Add `LeaderboardWindowState` to `backend/internal/points/queries/points.sql` and run
  `sqlc generate` (FR-275, Decision 31).

  ```sql
  -- name: LeaderboardWindowState :one
  SELECT leaderboard_from, leaderboard_to,
         (leaderboard_from IS NOT NULL AND now() <  leaderboard_from) AS not_yet_open,
         (leaderboard_to   IS NOT NULL AND now() >= leaderboard_to)   AS closed
  FROM event_point_settings WHERE event_id = $1;
  ```

  The comment above it states the half-open rule, that `now()` is deliberate (trap 2), and that it matches
  `SumLedgerByEmail` and `RankLedgerPage`.

- [X] T799 [US2] Expose it on the repository in `backend/internal/points/repository.go`, callable on the
  tx-bound copy returned by `WithTx` (FR-275).

  Return a points-domain struct (`From, To *time.Time; NotYetOpen, Closed bool`), never the sqlc row
  (Principle III). *(Named `EarningWindow` — `LeaderboardWindow` was already taken by the ranking's
  `{From, To}` in `ranking.go`.)* An event with no settings row is an error, as `Settings` treats it.

- [X] T800 [P] [US2] Add `CodeLeaderboardNotOpen` (`409015`) and `CodeLeaderboardClosed` (`409016`) to
  `backend/pkg/apperr/apperr.go`, and extend `backend/pkg/apperr/apperr_test.go` (FR-275).

  Declare both in the const block (`:13-163`) AND register both in `Numeric` (`:170`) — an unregistered code
  silently falls back to `409000` (`:295`; warning at `:124-128`). `TestNumericRegistry` (`apperr_test.go:73`)
  stops at `409011` although `409012`–`409014` exist: extend its table through `409016`.

- [X] T801 [US2] Refuse outside the window at the scan and at the sale in
  `backend/internal/points/service.go` (FR-275, Decision 31).

  - `requireLeaderboardOpen(state)` beside `requireAdmitted` (`:225`): `NotYetOpen` →
    `apperr.Conflict(CodeLeaderboardNotOpen, "Points can't be earned yet.").WithData(map[string]any{"from": state.From, "to": state.To})`;
    `Closed` → `CodeLeaderboardClosed`, "Points can no longer be earned at this event.", same data.
  - **`ResolveTicket` (`:158`)**: read the state and refuse AFTER the ticket resolves — after the two
    not-found returns (`:159-171`) — and BEFORE `requireAdmitted` (`:173`). An unrecognised code stays `404`
    whatever the window (FR-078, FR-142; FR-275's precedence, corrected at analysis — the draft checked the
    window before `HolderOf` and answered a non-ticket QR with "points have closed"). Comment the read per
    trap 5, and the order with those three requirement ids.
  - **`RecordSale` (`:273`)**: inside `db.InTx` (`:311`), make `repo.LeaderboardWindowState(txCtx, req.EventID)`
    the FIRST statement and refuse before `RecordTenantSale` (`:317`). The pre-transaction check via
    `ResolveTicket` (`:293`) stays; the in-transaction one is authoritative.

- [X] T802 [US3] Refuse outside the window at the award in `backend/internal/points/service.go` (FR-275).

  Inside `AwardPoints`'s `db.InTx` (`:533`), the window state is the FIRST statement, before
  `ClaimBoothAward` (`:536`), so a refusal rolls back before any allowance is claimed. `requireAdmitted` at
  `:502` stays where it is. The booth scan needs nothing extra: `ResolveForAward` (`:414`) reaches T801's
  check through `ResolveTicket` (`:415`).

- [X] T803 [US2] Cover FR-275 in a new `backend/internal/points/leaderboard_window_test.go`.

  On the existing fixture (`newFixture`, `repository_test.go:92`; `setWindow`, `ranking_test.go:63`;
  `sale`, `repository_test.go:149`; `award`, `awards_test.go:287`; admitted holders as in
  `admission_test.go`):

  - a window that ended refuses `ResolveTicket` with `409016` and carries `from`/`to` in `Data`;
  - a window not yet open refuses with `409015`;
  - **a window that ended still answers an unknown code, and another event's ticket, with `404`** — the
    precedence test; it fails if the window check is moved above the ticket lookup;
  - a window that ended answers an UNADMITTED ticket with `409016`, not `409012` — the window before admission;
  - NULL bounds (both, and each alone on the open side) never refuse;
  - `from` set to a minute ago admits; `to` set to a minute ago refuses (the half-open shape);
  - a refused sale writes no `tenant_transactions` row, no ledger entry, and leaves the balance unchanged;
  - a refused award writes nothing, and after reopening the window a limit-1 booth still grants once;
  - **open at the scan, closed at the write**: `ResolveTicket` succeeds, `SetLeaderboardWindow` closes the
    window, `RecordSale` is refused — deterministic, no sleeping;
  - an `Adjust` while closed succeeds (trap 1).

  **2026-09-15: 11 tests, all green, and two proven to bite.** With the window check moved above the
  ticket lookup, the precedence test failed; with the award's in-transaction guard deleted, the allowance
  test failed. Both restored and green. The sale's boundary test cannot tell its pre-transaction check
  from its in-transaction one — the award test can, because an award makes no check before its
  transaction — and the test file says so.

  Run with `cd backend && ./scripts/test.sh ./internal/points/... ./pkg/apperr/...` — **not while an
  acceptance run is in progress** (shared database).

- [X] T804 [P] [US2] Correct the stale comment at `backend/cmd/api/adapters.go:191-194`.

  It says the adapter does not forward admission status; `:238` does (`Admitted: h.Status ==
  ticket.StatusUsed`). It describes the field `requireAdmitted` reads, beside the code this phase changes.

- [X] T805 [P] [US2] Document `leaderboard_from`, `leaderboard_to` and `event_point_settings_leaderboard_order`
  in the `event_point_settings` block of `SCHEMA.md` (`:908`) (FR-275; data-model increment 2026-09-14).

  Created by `000021_visitor_points.up.sql:54-59` and never documented. State: nullable, NULL unbounded;
  half-open; `from < to` enforced by the CHECK; they bound the RANKING and — since FR-275 — whether a sale or
  award may be written; admin adjustments exempt. **Documentation only**: no migration accompanies it.

- [X] T806 [P] [US2] Add `leaderboardNotOpen: 409015` and `leaderboardClosed: 409016` to `API_CODES` in
  `frontend/lib/server/api.ts` (`:45`, after `awardAlreadyReversed` at `:117`) and to `SPEAKABLE_CODES` in
  `frontend/lib/server/action-result.ts` (`:94`).

  Without the second, an action result replaces the API's message with "Something went wrong" (`:79`, `:84`).
  Extend the colocated tests for both files if they enumerate codes.

- [X] T807 [US2] Map the window refusals to the bounce address in
  `frontend/app/(tenant)/tenant/(workspace)/[code]/page.tsx` (FR-275, Decision 28).

  `409015` → `?refused=leaderboard_not_open`, `409016` → `leaderboard_closed`, with `from` and `until` taken
  from `ApiError.data.from` / `.to` when they are strings and omitted otherwise, each `encodeURIComponent`-ed,
  and `t` through T794's helper. Builds on T794's narrowed catch.

- [X] T808 [US3] Same mapping in `frontend/app/(game-master)/game-master/(workspace)/[code]/page.tsx`
  (after T806; may run alongside T807, T809 and T810 once T806 has landed).

- [X] T809 [US2] Re-read the page on a window refusal in
  `frontend/components/tenant/transaction/transaction-form.tsx`, and cover it in `transaction-form.test.tsx`
  (after T806, whose `API_CODES` entries it branches on).

  When the sale's result code is `409015` or `409016`, call `router.refresh()` and do NOT toast: the page's
  scan now refuses and redirects home with the toast (Decision 30's reasoning). Every other failure keeps
  its current handling. Test: mock the action to return `409016` → `refresh` called once, no toast, no
  success dialog.

- [X] T810 [US3] Same in `frontend/components/game-master/award/award-panel.tsx`, covered in
  `award-panel.test.tsx` (after T806).

  Before the `409010` branch (`:76`). The allowance warning toast is unchanged.

- [ ] T811 [US2] Make T786 and T787 green:
  `cd frontend && bun run test:e2e -- specs/tenant-pos.spec.ts specs/booth-awards.spec.ts`.

  Then hand-check quickstart 40's UI half on `/tenant`: a closed window's scan stays home with "Points have
  closed" naming the window — its start and its end, when both are set — and a non-ticket QR still reads
  "Ticket not recognised" while the window is closed.

  **2026-09-15 — automated half DONE, hand check OUTSTANDING.** `tenant-pos.spec.ts` 14/14 and
  `booth-awards.spec.ts` 9/9 passed (with `operator-scan.spec.ts`, 28/28 in one run). The wording of the
  closed-window notice is pinned in `lib/ticket/scan-refusal.test.ts` and
  `scan-workspace.toast.test.tsx`, but no browser has been walked through it by hand.

**Checkpoint**: nobody earns outside the window; adjustments still work; T786, T787 green.

---

## Phase 47: The gate refuses on the scanner and ends the way the till does (2026-09-14)

**Goal**: FR-151 and FR-146 — `/gate-keeper/{code}` renders only an admissible ticket; admitting is confirm
→ success → home with the camera closed.

**Independent test**: quickstart 37 and 38 in a browser; T784 green.

**Traps.**

1. **The WRITE's error codes do not change.** Revoked shares `409011` with used; the window is `400001`
   under a 409. The Super Admin's `MarkUsed` shares them and `admin-console.spec.ts` stands. The screen stops
   wording them instead (Decisions 29, 30).
2. **Refresh, and toast only if the refresh did not leave.** A refused admit refreshes; the home toasts. A
   panel that also toasts immediately shows one refusal twice; a panel that never toasts is silent when the
   re-read disagrees with the write (FR-152). T818's pending-message effect is the one place it toasts.
3. **`resumeOnArrival` goes in THIS phase, together with the success dialog** — or the dialog's `onDone`
   drops the gate keeper into a viewfinder, and the admitted QR still in frame is read back as "already used".
4. **The till's confirmation test must pass UNCHANGED** after the extraction. Editing it to pass defeats
   the point of it.

- [X] T812 [US8] Name the refusal on the gate read in `backend/internal/ticket/service.go` (FR-151,
  Decision 29).

  `GateTicket` (`:441-452`) gains `Refusal *string \`json:"refusal"\``, `AdmitsFrom time.Time
  \`json:"admits_from"\``, `AdmitsUntil time.Time \`json:"admits_until"\``. In `LookupAtGate` (`:469-497`):
  `USED` → `ALREADY_USED`; else `REVOKED` → `REVOKED`; else `windowResult(detail, s.now())`
  `ResultNotYetValid` → `NOT_YET_VALID`, `ResultExpired` → `EXPIRED`; else `nil`. `AdmitsFrom`/`AdmitsUntil`
  from `detail.EventStart`/`EventEnd` (`dto.go:46-47`) — always set. `Admissible = Refusal == nil`. Declare
  the four refusal strings as constants beside `ResultNotYetValid` (`dto.go:20-21`). The not-found branches
  are unchanged.

- [X] T813 [US8] Cover the refusal in `backend/internal/ticket/gate_test.go`.

  Extend `TestTheGateReadsATicketWithoutAdmittingIt` (`:150`) to assert `Refusal == nil` and both instants;
  `TestTheGateReadsAnAdmittedTicketWithItsTime` (`:171`) → `ALREADY_USED`; `TestARevokedTicketReadsAsNotAdmissible`
  (`:204`) → `REVOKED`. Add not-yet-valid and expired reads using `WithClock` (`service.go:98`, as
  `serviceAt` does in `service_test.go:~296`), and a used ticket that is ALSO out of window reading
  `ALREADY_USED` (precedence).

- [X] T814 [P] [US8] Add `refusal`, `admits_from` and `admits_until` to `GateTicket` in
  `frontend/types/gate/admission.ts`.

  `refusal: "ALREADY_USED" | "REVOKED" | "NOT_YET_VALID" | "EXPIRED" | null`. Update the doc comment:
  `admissible` is exactly `refusal === null`.

- [X] T815 [US8] Redirect on every read-side refusal in
  `frontend/app/(gate-keeper)/gate-keeper/(workspace)/[code]/page.tsx` (FR-151).

  After T796's read, through the same address helper (so every redirect carries `t`): `ALREADY_USED` →
  `?refused=used&code=…&at=<used_at>` (omit `at` when `used_at` is null
  — pre-migration admissions have none); `REVOKED` → `revoked`; `NOT_YET_VALID` → `not_yet_valid` and
  `EXPIRED` → `expired`, each with `from=<admits_from>&until=<admits_until>`. Render `AdmissionPanel` only
  when `refusal` is `null`. Update the file's doc block: it now renders an admissible ticket only.

- [X] T816 [P] [US8] Extract `OperatorConfirmDialog` into `frontend/components/operator/confirm-dialog.tsx`
  with `frontend/components/operator/confirm-dialog.test.tsx` (FR-151, FR-083, Decision 33).

  Controlled: `open`, `title`, `description: ReactNode`, `pending?`, `onConfirm`, `onCancel`. Move the till's
  markup from `components/tenant/transaction/confirm-dialog.tsx:69-118` verbatim: the `FaShieldHalved` disc,
  the `rounded-[24px]` card, the two-column footer, "Not anymore" and "Sure, let's go!" fixed. `"use client"`
  (a client-only primitive). Tests: renders title and description; "Not anymore" calls `onCancel` only;
  "Sure, let's go!" calls `onConfirm`; closed renders nothing.

  *(Built without a `pending` prop: both answers close the dialog on press, so there is no in-flight
  state inside it to show — the caller's own button carries "Sending…" / "Admitting…".)*

- [X] T817 [US8] Rebuild `ConfirmSaleDialog` on it in
  `frontend/components/tenant/transaction/confirm-dialog.tsx` (Decision 33; trap 4).

  Keep its props, its "SEND & GIVE POINTS" trigger, its "Confirm Sales Details?" title and its rupiah
  sentence. It owns `open` and passes the rest down. **`confirm-dialog.test.tsx` beside it passes without
  edits.**

- [X] T818 [US8] Rebuild `frontend/components/gate-keeper/admission-panel.tsx` as confirm → admit → success
  (FR-151, FR-152, Decisions 30, 33).

  - Remove `StatusMark`, `headline`, `detail`, the `admitted` state, `StatusAlert` and "SCAN THE NEXT
    TICKET". The page only renders admissible tickets now.
  - Keep `BackHeading` and `VisitorCard`; a card showing the ticket type and event name.
  - "ADMIT VISITOR" opens `OperatorConfirmDialog`: title "Admit Visitor?", description "Admit
    **{attendee_name}** with {ticket_type_name}? A ticket can only be admitted once." (the spec's
    provisional copy, FR-151).
  - Confirm → `admitTicket(ticket.ticket_code)` in a transition. Success → `OperatorSuccessModal` open,
    title "Success!", description "The visitor has been admitted.", `onDone={() => router.replace("/gate-keeper")}`.
  - Failure with code `404001`, `409011` or `400001` → store the write's message in `pendingRefusal`
    state, then `router.refresh()`, and do NOT toast yet (trap 2). An effect on the `ticket` prop toasts
    `pendingRefusal` (and clears it) when a refreshed page hands the panel a NEW `ticket` object while a
    message is pending — the case where the re-read disagrees with the write and the page did not redirect
    (research Decision 30, FR-151). A redirect unmounts the panel first, so the home's toast is the only one.
    Any other failure → `toast.error("Not admitted", { description: message })` immediately, as `:52` does today.
  - Rewrite the file's doc block: the read/write separation reasoning stays; the status-screen reasoning goes.

  *(Built with a REF for the pending message, not state: arming it must not render, and the project
  refuses a synchronous setState in an effect. Proven to bite 2026-09-15 — with the effect's toast
  removed, the fallback test failed.)*

- [X] T819 [US8] Rewrite `frontend/components/gate-keeper/admission-panel.test.tsx`.

  Delete `:64` "names when an already-used ticket was used", `:82` "offers no admission for a revoked
  ticket", `:98` "trusts the server about a ticket outside its window" and `:123`'s "…where the camera
  reopens…". Keep `:40` "admits nobody until the button is pressed" (now: nor until confirmed). Add: the
  dialog names the visitor; "Not anymore" admits nobody; confirming admits once and shows "Success!"; after
  3000 ms `replace("/gate-keeper")` *(in real time — fake timers switched on after the dialog has
  armed its timer never see it; the exact 3 s are `success-modal.test.tsx`'s)*; each refusal code calls `refresh` and shows no toast; **a
  refusal followed by a re-render with a new but still-admissible `ticket` prop toasts the write's message
  exactly once** (the fallback — without it the operator sees nothing); a `500` toasts and does not refresh.

- [X] T820 [US8] Stop the gate resuming on arrival: remove `resumeOnArrival` from
  `frontend/app/(gate-keeper)/gate-keeper/(workspace)/page.tsx:31` and delete the prop from
  `frontend/components/operator/scan-workspace.tsx` (FR-146, Decision 33; trap 3).

  In `scan-workspace.tsx`: delete the prop, its long doc block (`:114-139`), and `resumeOnArrival ||` from
  `resumeWhenGranted`; the hook's `resumeWhenGranted` itself stays for bounce-backs. Rewrite the gate page's
  doc comment — the "ONLY workspace that resumes without a press" reasoning is reversed. In
  `scan-workspace.test.tsx`, delete `:268` "reopens for the gate, where scanning is the whole job" and keep
  `:261` "leaves the till closed on a clean arrival", generalised to every workspace. Update the
  `useQrScanner.ts` doc block's references to the gate resuming (`:147-157`, `:281-285`).

- [X] T821 [US8] Reseed the client-component census in `frontend/AGENTS.md` and pass lint.

  `cd frontend && bun run census --write`, then read the diff: one new entry for
  `components/operator/confirm-dialog.tsx` (a client-only primitive, and the part the till and gate share);
  `admission-panel.tsx` (`:286`) revised to state, a transition, the router, a callback passed to a client
  child; `scan-workspace.tsx` no longer mentioning the gate's arrival resume.
  `bun run lint --max-warnings=0`.

  *(2026-09-15: census 195/195 listed, lint clean. The reseed also re-sorted one pre-existing
  `components/shared/` entry, `event-combobox.tsx`, which was out of order — the script's fix, not a
  content change.)*

- [ ] T822 [US8] Make T784 green:
  `cd frontend && bun run test:e2e -- specs/gate-keeper.spec.ts specs/operator-scan.spec.ts`.

  Then run quickstart 38's two-tab race by hand: the second tab lands on `/gate-keeper` with a toast naming a
  time, and no RFC3339 string appears anywhere.

  **2026-09-15 — automated half DONE, hand race OUTSTANDING.** `gate-keeper.spec.ts` passed in full inside
  the 82-scenario scoped run, including the wrong-date and used-ticket refusals that were red before the
  fix and the confirm → success → closed-camera flow. The two-tab race was not walked by hand; its unit
  half — a refusal code re-reads the page, and a re-read that still finds the ticket admissible toasts the
  write's message exactly once — is pinned in `admission-panel.test.tsx`.

**Checkpoint**: quickstart 37–39 hold in a browser; the gate matches the till's ending.

---

## Phase 48: Polish — the gates this increment must pass (2026-09-14)

- [X] T823 Run every tier this increment touched, in `backend/` and `frontend/`, and name what ran.

  - `cd backend && ./scripts/test.sh ./internal/points/... ./internal/ticket/... ./pkg/apperr/... ./cmd/api/...`
    (`cmd/api` for `architecture_test.go` and the permission seeds; nothing new is seeded, so they must pass
    untouched).
  - `cd frontend && bun run lint --max-warnings=0 && bun run test:unit && bun run build:check` — the route
    modes in `scripts/route-modes.json` must NOT change (`/gate-keeper`, `/tenant`, `/game-master` and their
    `[code]` routes stay `dynamic`); if `build:check` reports a difference, the change is wrong, not the file.
  - `cd frontend && bun run test:e2e -- specs/gate-keeper.spec.ts specs/operator-scan.spec.ts
    specs/tenant-pos.spec.ts specs/booth-awards.spec.ts specs/admin-console.spec.ts`. **`admin-console.spec.ts`
    is included because T812 edits `internal/ticket/service.go`**, which also holds the Super Admin's
    `Validate` and `MarkUsed` — ticket validation is a flow the constitution names as covered, so its
    scenarios are part of "the specs whose flows the change touched".

  **Report these as scoped runs. Do not report the acceptance gate as passed** — the full suite, both cache
  modes and both throttling modes are the maintainer's (Principle VIII). Never overlap the Go run with the
  browser run.

  **2026-09-15, what ran, in order, never overlapping:**
  - acceptance, SCOPED — `gate-keeper`, `operator-scan`, `tenant-pos`, `booth-awards`, `admin-console`:
    **82 passed, 0 failed** (2.4 min, cache on, throttle rig on, main API throttling off);
  - Go — `./internal/points/... ./internal/ticket/... ./pkg/apperr/... ./cmd/api/...`: all `ok`;
  - `bun run test:unit` — **2277 pass, 0 fail**; coverage lines 94.70% ≥ 93.00%, functions 89.18% ≥ 84.00%;
  - `bun run lint --max-warnings=0` — clean; `bun run census` — 195 listed;
  - `bun run build:check` — **84 routes match** `scripts/route-modes.json`, no mode moved.

  - acceptance, SCOPED, afterwards — `event-admin.spec.ts`, the one other spec that sets a leaderboard
    window (FR-275 now gates sales on it): **49 passed, 0 failed**.

  Not run: the FULL acceptance suite, and either cache-off or throttling-off mode. Those are the
  maintainer's, and nothing here is evidence about them.

- [X] T824 Verify `specs/028-event-rbac-visitor-points/contracts/http-api.md` against the built payloads,
  AFTER T823 has finished.

  **Not in parallel with T823.** T823's Go packages truncate `ticketing_test` on setup; if the API T824 calls
  points at that database (as the acceptance rig's does, `frontend/.env.e2e`), a concurrent run deletes the
  fixtures mid-check. Run it against the development stack (`docker compose`, database `ticketing`) or
  strictly after T823.

  Call `GET /api/v1/gate/tickets/:code` for an admissible, a used, a revoked and a future ticket, and
  `GET /api/v1/tenant/scan/:code` with a closed window, against the running API. The documented fields,
  codes and `data` shapes must match byte for byte; correct the document, not the code, where only the
  document is wrong — and say which in a "Verified against the built payload, 2026-09-14" note under the
  `/gate-keeper` section, as the Attendance Overview section does.

  **Done 2026-09-15, against the acceptance run's built API rather than a separate call** — the scenarios
  had already driven every endpoint listed and asserted the new fields and codes. The note under
  `/gate-keeper` says which rows were verified end to end and which only in Go (`REVOKED`, `EXPIRED`, and
  the gate write's untouched refusal rows). No discrepancy between document and code was found.

---

## Phase 49: A copy label that stays put, and the edit dialog's password — scenarios first (2026-09-15)

**Goal**: make both defects executable and watch them fail before any fix.

Plan increment "A copy label that stays put, and the edit dialog's password (2026-09-15)"; research
Decisions 34–36; **FR-259** (new sub-bullet) and **FR-196** (revised); quickstart 41–42. Ids resume at
**T825**. **Frontend only** — no backend, migration, API, cache or throttle change.

**Both are fixes in covered console flows**, so Principle VIII wants a scenario seen red first:

1. The ticket row's Copy link keeps reading "Link copied" after one copy, for as long as the page lives
   (`ticket-row-actions.tsx:52`, `:150-155`).
2. The edit dialog offers no copy control for the password it proposes, though FR-196 requires one
   (`edit-user-dialog.tsx:203-229`), and Save is never gated on taking it.

**No new spec file, so no `CLIENT_SUBNETS` entry** — `admin-event` (30) and `user-management` (26) are
extended. Never run the Go suite during a browser run (shared database).

- [X] T825 [US4] Assert the Copy link label survives a copy in `frontend/__test__/specs/admin-event.spec.ts`
  (FR-259; quickstart 41).

  Extend the existing Copy link scenario (the one that grants clipboard permissions at `:1674` and presses
  "Copy link" at `:1698`). After `navigator.clipboard.readText()` confirms the address and BEFORE it
  navigates away: reopen the same row's menu (`getByRole("button", { name: "Actions for Invite Only" })`)
  and assert `getByRole("menuitem", { name: "Copy link", exact: true })` is visible and that
  `getByRole("menuitem", { name: /Link copied/ })` has count 0. Press Escape, then continue to the
  existing `page.goto(copied)`.

- [X] T826 [P] [US5] Write the edit dialog's password scenario in
  `frontend/__test__/specs/user-management.spec.ts` (FR-196; quickstart 42; research Decisions 35, 36).

  A new `test` inside `describe("user management")`, beside `"a finished wizard closes and announces the
  account"` (`:670`), with `{ page, context }`:

  - `const { admin, cashier } = await anEventWithACashier("um-edit-password")`;
    `await context.grantPermissions(["clipboard-read", "clipboard-write"])`.
  - `signInAs(page, admin, "/admin", /\/admin\/leaderboard/)`; `page.goto("/admin/user-management")`.
  - Open the row menu ``getByRole("button", { name: `Actions for ${cashier.username}` })``, press
    `getByRole("menuitem", { name: "Edit" })`. `const dialog = page.locator('[data-slot="dialog-content"]')`;
    expect `"Edit user details"` visible.
  - Press `/generate new password/i`. Assert `dialog.getByRole("button", { name: "Save changes" })` is
    **disabled** and a `"Copy password"` button exists.
  - Press `"Copy password"`; assert Save is **enabled**. Read the password back with
    `page.evaluate(() => navigator.clipboard.readText())` and assert `/^[A-Za-z0-9]{12}$/` (FR-036a).
  - Press Save. Expect the dialog gone; expect **"Password changed"** visible *(Decision 36)*; expect
    `page.getByText(copied)` to have count 0 — no banner repeats it.
  - `expect(await staffLoginAttempt(cashier.username, copied)).toBe(200)` and the old password `401`.

  **Arrange through the real API only** — the account exists because `anEventWithACashier` created it.

- [X] T827 [US4] Confirm T825 fails against the unfixed code, in
  `frontend/__test__/specs/admin-event.spec.ts`.

  `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts -g "Copy link"`. Expected: the reopened
  item reads "Link copied", so the exact "Copy link" menuitem is not found. Record the failure line here.

  **Seen RED 2026-09-15**: `getByRole('menuitem', { name: 'Copy link', exact: true })` — "element(s) not
  found" after 15 s (`admin-event.spec.ts:1714`).

- [X] T828 [US5] Confirm T826 fails against the unfixed code, in
  `frontend/__test__/specs/user-management.spec.ts`.

  `cd frontend && bun run test:e2e -- specs/user-management.spec.ts -g "edit dialog"` (match the title you
  gave it). Expected: `toBeDisabled` on Save fails — Save is enabled with a proposal today — and there is no
  "Copy password" button. Record which assertion failed first.

  **Seen RED 2026-09-15**: `toBeDisabled` on "Save changes" — "Received: enabled"
  (`user-management.spec.ts:706`), the first assertion after Generate.

**Checkpoint**: two reds, each for the defect it names.

---

## Phase 50: The Copy link label stays "Copy link" (2026-09-15)

**Goal**: FR-259's new sub-bullet — the ticket row's item keeps no copied state (research Decision 34).

**Independent test**: copy a registration-only ticket's link, reopen the menu — "Copy link" with the copy
icon; the toast still reports the copy; T825 green.

**Trap**: do NOT remove `useCopyToClipboard`. Only `copied` goes unread; the boolean `copy()` resolves to
is what chooses between the success toast and the refusal toast that carries the address.

- [X] T829 [US4] Drop the copied display from
  `frontend/components/shared/event-detail/ticket-row-actions.tsx` (FR-259, Decision 34).

  Destructure only `copy` from `useCopyToClipboard()` (`:52`). Render `<Copy aria-hidden className="size-4" />`
  and "Copy link" unconditionally (`:150-155`); remove the `Check` import if nothing else uses it. Rewrite
  the success comment at `:103-119`: the toast is the ONLY report, and the item keeps no copied state
  because one that never resets misstates the clipboard (FR-259, 2026-09-15).

- [X] T830 [US4] Pin the label in `frontend/components/shared/event-detail/ticket-row-actions.test.tsx`.

  Beside `"says so when the copy succeeds"` (`:137`), on the same arrangement (clipboard stub + mounted
  `<Toaster />`): after the copy and the toast, reopen the menu and assert
  `screen.findByRole("menuitem", { name: "Copy link" })` resolves and `queryByText("Link copied")` is null.
  Run `bun test --isolate components/shared/event-detail/ticket-row-actions.test.tsx`, then confirm it fails
  with T829 reverted and passes with it restored.

  **2026-09-15: 8/8 green; with the old `copied ? "Link copied" : "Copy link"` label put back, the new test
  failed; restored, green.** The test calls `toast.dismiss()` first — the success test above leaves its
  toast in sonner's module-global queue, which made the first run fail on "multiple elements" rather than
  on the label.

**Checkpoint**: T825 green (run in Phase 52).

---

## Phase 51: The edit dialog uses the wizard's password control, and Save waits for the copy (2026-09-15)

**Goal**: FR-196 as revised — the shared control under the dialog's own heading, Save gated on the
password being taken (research Decision 35), and the roster's post-save banner retired (Decision 36,
FLAGGED).

**Independent test**: quickstart 42 — Generate → Save disabled → Copy → Save enabled → reroll re-locks →
save → "Password changed" toast, no password on the page, and the copied password signs in; T826 green.

**Traps.**

1. **`Field` cannot wrap the control.** It nests children in a `<label>` (`components/ui/field.tsx`); a
   label around the reroll and copy buttons makes the whole row a click target, so pressing near the value
   rerolls. Use a `div` with a `<span className="text-sm font-medium">` heading, exactly as
   `components/shared/change-password-form.tsx:139-151` does and explains.
2. **Reroll must re-lock.** Copy one password, reroll, save — the account gets the second and the admin
   holds the first. The wizard's comment names this failure (`create-user-wizard.tsx:350-358`).
3. **No gate without a proposal.** An edit that only fixes a phone number stays one press.
4. **Banner and toast both** would show the credential while claiming it is gone.

- [X] T831 [US5] Render `GeneratedPasswordControl` with a copy gate in
  `frontend/components/admin/users/edit-user-dialog.tsx` (FR-196, Decision 35).

  - Import `GeneratedPasswordControl` from `@/components/shared/generated-password-control`; drop the
    `RefreshCw` import if unused.
  - Add `const [taken, setTaken] = useState(false);`.
  - Replace the block at `:203-229`: while `proposed` is null keep the "User forgot their password?" text
    and the "Generate new password" button (`onClick={propose}`). Once proposed, render
    `<div className="flex flex-col gap-1.5"><span className="text-sm font-medium">New auto-generated password</span><GeneratedPasswordControl password={proposed} onReroll={() => { setProposed(proposePassword()); setTaken(false); }} onTaken={() => setTaken(true)} /></div>`
    — no second warning sentence; the control carries it.
  - `propose` sets `taken` to `false` as well.
  - Save: `disabled={pending || incomplete || (proposed !== null && !taken)}`.
  - Update the doc block (`:43-47`): the control is the wizard's and the profile page's, the heading is not
    `Field` (trap 1), and Save waits for the password to be taken because saving is the last moment it
    can be seen.

- [X] T832 [US5] Cover the gate in `frontend/components/admin/users/edit-user-dialog.test.tsx`.

  Keep `"proposes a password without calling the reset endpoint"` (`:112`) and `"sends the proposed password
  only when the dialog is saved"` (`:124`) — the latter now presses "Copy password" before Save (stub
  `navigator.clipboard` as `ticket-row-actions.test.tsx:138-141` does). Add:
  - no password control and an enabled Save before Generate; a phone-only edit saves with no password;
  - after Generate: a "Copy password" button and a "Generate a different password" button exist, and Save
    is disabled;
  - a successful copy enables Save;
  - a REFUSED copy (clipboard stub whose `writeText` rejects) also enables Save;
  - reroll after copying disables Save again, and the value changed;
  - the dialog shows ONE warning sentence ("Ensure you copy this password. It will not be shown again.") —
    the old "…once you save" sentence is gone.

  **2026-09-15: 11/11 green, and both rules proven to bite** — with the Save gate removed, two tests
  failed; with the re-lock on reroll removed, one did. Restored, green.

- [X] T833 [US5] Retire the post-save password banner and toast instead, in
  `frontend/components/admin/users/user-management.tsx` (Decision 36 — FLAGGED: drop this task and T834 if
  the maintainer keeps the banner).

  Remove `issued` (`:79`) and its `StatusAlert` (`:111-122`). In the dialog's `onSaved` (`:145-148`),
  capture `editing?.username` BEFORE `done()` clears it, and when a password was sent call
  ``toast.success("Password changed", { description: `${username} must sign in with the new password.` })``
  (import `toast` from `sonner`). A save without a password shows nothing new. The comment that explained
  the banner is replaced with Decision 36's reasoning.

- [X] T834 [US5] Cover the retirement in `frontend/components/admin/users/user-management.edit.test.tsx`.

  With `<Toaster />` mounted and the dialog's save arranged to send a password (stub `updateUser` and the
  clipboard as T832 does): expect "Password changed" with the username, expect the password text nowhere in
  the document, and expect no "New password:" banner. A save with no password raises no toast.

  **2026-09-15: green, and red against the `HEAD` version of `user-management.tsx`** (the banner build).
  The proposed password is read from within the DIALOG — the roster behind it shows a twelve-digit phone
  number that matches the same pattern.

- [X] T835 [P] [US5] Revise the census reasons for `edit-user-dialog.tsx` and `user-management.tsx` in
  `frontend/AGENTS.md`.

  `edit-user-dialog.tsx`: add that the proposal renders through the shared `GeneratedPasswordControl` under
  a plain heading (not `Field`), and that `taken` gates Save. `user-management.tsx`: remove any mention of
  the committed-password banner; note the password-changed toast (Decision 36). No file gains or loses
  `"use client"`, so `bun run census` must still pass untouched.

**Checkpoint**: T826 green (run in Phase 52).

---

## Phase 52: Polish — the gates this increment must pass (2026-09-15)

- [X] T836 Run every tier this increment touched, in `frontend/`, and name what ran.

  - `cd frontend && bun run lint --max-warnings=0 && bun run census && bun run test:unit` (coverage floors
    included);
  - `cd frontend && bunx tsc --noEmit -p tsconfig.json`;
  - `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts specs/user-management.spec.ts`.

  **Scoped runs, and reported as such** — the full suite and both cache and throttling modes are the
  maintainer's. `build:check` is not required: no route, layout or rendering boundary changed.

  **2026-09-15, what ran:** lint clean; `tsc --noEmit` clean; census 195 listed; coverage lines 95.04% ≥ 93%,
  functions 89.26% ≥ 84%; acceptance SCOPED `admin-event` + `user-management` — **56 passed, 0 failed**.
  **The unit suite is NOT fully green, for a reason outside this increment:** 2285 pass, 1 fail —
  `event-time-dialog.test.tsx` "says that changing the duration moves no points". Its subject,
  `components/admin/leaderboard/event-time-dialog.tsx`, carries an uncommitted edit made outside this work
  (09:07 on 2026-09-15) that replaced that sentence with "controls the countdown timer shown on the visitor
  page". Neither file was touched here. A second unit failure appeared once, under coverage, and did not
  reproduce in two re-runs.

---

## Phase 53: The sign-in password's show/hide control (2026-09-15)

**Goal**: FR-276 — the staff sign-in form takes its password through a reusable `PasswordInput` with an
eye button, starting masked and masked again on every submit (research Decisions 37–38).

Plan increment "The sign-in password's show/hide control (2026-09-15)"; quickstart 43. Ids resume at
**T837**. **Frontend only.** A feature, not a fix, so its scenario arrives WITH it rather than red-first —
but T837 is not optional and goes first.

**Independent test**: on `/tenant/login`, type a wrong password, press "Show password" (field reads as
text), press "Let's get started!" — the refusal shows and the field is masked again with the button back to
"Show password"; T838 green, and every existing sign-in scenario still signs in.

**Traps.**

1. **The four locators (T837) BEFORE the component (T841).** Playwright's `getByLabel` matches `aria-label`,
   and `/password/i` matches "Show password": with the component in and any old locator left, every browser
   scenario that signs in fails at the fill with a strict-mode violation.
2. **`type="button"` on the toggle.** A `<button>` in a form defaults to submit; the eye would sign in.
3. **Keyboard attributes always on**, and after the caller's props: `autoCapitalize="none"`,
   `autoCorrect="off"`, `spellCheck={false}`. A field switched to `type="text"` on a phone otherwise
   capitalises and autocorrects the password.
4. **Test the REFUSAL.** A successful sign-in navigates away; the refused one is what FR-276 guards.

- [X] T837 [US1] Find the password field by exact label in the four acceptance lookups (Decision 38):
  `frontend/__test__/support/staff.ts:540`, `frontend/__test__/support/journey.ts:434`,
  `frontend/__test__/specs/admin-console.spec.ts:78`, `frontend/__test__/specs/admin-event.spec.ts:65`.

  Each `form.getByLabel(/password/i)` becomes `form.getByLabel("Password", { exact: true })`. Leave the
  `getByLabel(/username/i)` lookups alone. Add one line at `staff.ts:540` saying why the match is exact —
  the sign-in form's eye button is named "Show password". Confirm
  `grep -rn "getByLabel(/password" frontend/__test__` returns nothing.

- [X] T838 [P] [US1] Write the show/hide scenario in `frontend/__test__/specs/staff-rbac.spec.ts` (FR-276,
  quickstart 43).

  A new `test` with `{ page }` — no account needed, the refusal is generic:

  - `page.goto("/tenant/login")`; `const form = page.getByRole("form", { name: /sign in/i })`;
    `const field = form.getByLabel("Password", { exact: true })`.
  - Fill the username with `"nobody-here"` and the field with `"wrong-password-1"`; expect
    `toHaveAttribute("type", "password")`.
  - Click `form.getByRole("button", { name: "Show password" })`; expect `type` `"text"`,
    `toHaveValue("wrong-password-1")`, and a `"Hide password"` button.
  - Click `form.getByRole("button", { name: /get started/i })`; expect `page.getByRole("alert").first()`
    visible, the URL still `/\/tenant\/login/`, `field` back to `type` `"password"`, and the
    `"Show password"` button visible again.

  It will fail until T841 lands — there is no eye button yet. That is pending work, not a defect to see red.

- [X] T839 [P] [US1] Create `frontend/components/ui/password-input.tsx` (FR-276, Decision 37).

  `"use client"`. `export function PasswordInput({ className, ref, ...props }: React.ComponentProps<"input">)`:
  - `const [revealed, setRevealed] = useState(false)`; `const inner = useRef<HTMLInputElement | null>(null)`.
  - A merged callback ref: sets `inner.current` and forwards to `ref` (function → call it; object → set
    `.current`).
  - `useEffect(() => { const form = inner.current?.form; if (!form) return; const hide = () => setRevealed(false); form.addEventListener("submit", hide); return () => form.removeEventListener("submit", hide); }, [])`.
    The setState runs in a listener, not the effect body, so `react-hooks/set-state-in-effect` does not apply.
  - Render `<span className="relative flex w-full items-center">` containing
    `<input {...props} ref={merged} type={revealed ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={cn(className, "pr-11")} />`
    — the three keyboard attributes AFTER `{...props}` so no caller can undo them — and
    `<button type="button" aria-label={revealed ? "Hide password" : "Show password"} onClick={() => setRevealed((v) => !v)} className="absolute right-4 text-[#9ca3af] transition-colors hover:text-white">`
    holding `EyeOff` (revealed) or `Eye` (masked) from `lucide-react`, `aria-hidden`, `size-4`.
  - The doc comment: why the re-mask is on the form's native submit (Decision 37), why the keyboard
    attributes are permanent, and that a caller must NOT wrap it in `Field`, whose `<label>` would contain
    the button (research Decision 35's trap) — `SignInField` is safe because it labels by `htmlFor`.

- [X] T840 [US1] Cover it in `frontend/components/ui/password-input.test.tsx`.

  Render inside a `<form onSubmit={(e) => e.preventDefault()}>` with a `<label htmlFor="pw">Password</label>`
  and `<PasswordInput id="pw" />`, plus a submit button:
  - starts `type="password"` with a "Show password" button;
  - pressing it sets `type="text"` and the name to "Hide password"; pressing again masks;
  - the toggle is `type="button"` and pressing it does NOT call the form's `onSubmit` (spy);
  - revealed, then submitting the form (click the submit button) returns it to `type="password"`;
  - `autoCapitalize`, `autoCorrect` and `spellcheck` are `none`/`off`/`false` even when the caller passes
    `autoCapitalize="sentences"`;
  - `autoComplete="current-password"` and `placeholder` pass through;
  - a callback ref receives the `<input>` element.

  **2026-09-15: 7/7 green, and two rules proven to bite** — with the form `submit` listener removed, the
  re-mask test failed; with `type="button"` removed, three tests failed (the eye submitted the form).
  Restored, green.

- [X] T841 [US1] Adopt it in `frontend/components/auth/staff-sign-in-form.tsx` (FR-276).

  Replace the password `<input>` (`:170-177`) with
  `<PasswordInput id="password" placeholder="Enter your Password" autoComplete="current-password" className={FIELD_CLASS} {...register("password")} />`
  inside the same `SignInField`. Import from `@/components/ui/password-input`. Nothing else in the form
  changes — `method="post"`, the username field and the submit button stay as they are.

- [X] T842 [US1] Extend `frontend/components/auth/staff-sign-in-form.test.tsx`.

  The existing `getByLabelText("Password")` tests stand (Testing Library matches exact strings, so the
  button's "Show password" does not collide). Add: after typing a password and pressing "Show password", a
  refused `signIn` (mocked as the file's `"shows the API's refusal without navigating"` test does) leaves the
  field `type="password"`; and the typed password still reaches `signIn` — the merged ref did not detach
  react-hook-form (the file's `"sends the typed credential and follows the destination"` test already
  asserts the call; confirm it passes unchanged).

- [X] T843 [US1] Reseed the client-component census in `frontend/AGENTS.md`.

  `cd frontend && bun run census --write`, then replace the new `components/ui/password-input.tsx` entry's
  generated text with: state (masked or revealed), a ref and an effect (the form's native `submit`, which
  re-masks it — FR-276), an event handler. Read the diff; `bun run census` must pass.

**Checkpoint**: T838 green, and the sign-in scenarios in `admin-console` and `admin-event` still sign in.

---

## Phase 54: Polish — the gates this increment must pass (2026-09-15)

- [X] T844 Run every tier this increment touched, in `frontend/`, and name what ran.

  - `grep -rn "getByLabel(/password" __test__` — no output;
  - `bun run lint --max-warnings=0 && bun run census && bunx tsc --noEmit -p tsconfig.json`;
  - `bun run test:unit` — report the known unrelated `event-time-dialog.test.tsx` failure separately if the
    uncommitted edit to `event-time-dialog.tsx` is still in the tree (see T836's note);
  - `bun run test:e2e -- specs/staff-rbac.spec.ts specs/admin-console.spec.ts specs/admin-event.spec.ts`.

  Scoped runs, reported as such — `support/journey.ts` and `signInAs` are used by nearly every spec, so the
  full suite is where the locator change is proven everywhere, and that run is the maintainer's.

  **2026-09-15, what ran:** `grep -rn "getByLabel(/password" __test__` — no output; lint clean; `tsc --noEmit`
  clean; census 196 listed; coverage lines 95.23% ≥ 93%, functions 89.12% ≥ 84%; acceptance SCOPED
  `staff-rbac` + `admin-console` + `admin-event` — **103 passed, 0 failed**, the new show/hide scenario
  included. **Unit suite: 2293 pass, 1 fail** — the same `event-time-dialog.test.tsx` failure T836 recorded,
  caused by the staged edit to `event-time-dialog.tsx` made outside this work; not touched here.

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

**Phase 20 (Point Management) is not optional dressing for US4 — it changes how US2 PRICES.** It is
the only later phase that moves the database, and its migration copies before it drops. Land it as
one unit: a half-applied Phase 20 leaves the till pricing by a rule the console cannot show.

**Phase 29 (adjustment on the leaderboard) has ONE ordering that is not a preference.** T462 asserts
that a blank reason is refused and must be seen RED before T463 makes it true — today that call
returns `201`, and an assertion written after the handler changes proves nothing. Everything else in
the phase can be sequenced freely. Note also that Phase 29 REVERSES part of Phase 27: the adjustment
control returns, on the leaderboard rather than on Visitor History, which stays read-only.

**Phase 27 (Visitor History) is independent of everything after Phase 8 and can land any time**, but
its FIRST task is not optional ordering. T444 writes the search scenario and confirms it RED against
the unfixed query; T445 is what makes it green. Run them in that order or the scenario proves
nothing — it is the only check that observes the search set actually narrowed, and every other search
assertion passes against the old predicate too.

**Phase 41 (the Attendance Overview) SPLITS INTO THREE WAVES, AND WAVE 1 IS WORTH SHIPPING ALONE.**
T740–T746 add the admission record and close a cache-invalidation gap that predates the phase — the
attendee list has been serving stale ticket state after every scan, on a surface the constitution
explicitly admits as cacheable. That is a real improvement before any pixel moves, and it does not
need the redesign to justify it.

**Phase 41 repairs two defects it did not create**, and both gate a shipped requirement rather than
being cleanup: the stale list (SC-036 cannot pass with it unfixed, **with the cache on**) and the
event-options route that discards its own query string (FR-269's event filter repeats its options as
you scroll until it is fixed). T739 must see both RED first. A regression test never seen red proves
nothing.

**Phase 41 is also the first phase to touch the gate.** Every earlier one moved console surfaces;
this one adds a column only the admission path can write, which reaches `internal/ticket`, the actor
plumbing in `cmd/api`, and both admission routes. **Wiring only the gate keeper's route leaves every
Super Admin admission with a NULL scanner** — indistinguishable on screen from a pre-migration
ticket, and invisible to any test that drives only the gate.

**Phase 42 (colours, icons and badges) touches no backend at all** and can land any time after
Phase 41's wave 3, independently of the filters still outstanding there. It is presentation: the API
already sends `is_package` as a boolean and `ticket_status` as a master name, so every change is a
word or a colour chosen at render time.

**It revises what Phase 41 shipped rather than extending it**, and two of its changes reverse
choices made days earlier — `ACTIVE` leaves blue, `REVOKED` leaves red. Both amend FR-244's ticket
row and neither touches orders or events. The one-colour-per-status principle is what they apply,
not what they overturn.

**Phases 44–48 (refusals, the scanner loop, the leaderboard window) are three bugfixes, so Phase 44
is not optional ordering.** T784–T790 write the scenarios and watch seven of them fail before any fix:
a scenario first seen green proves nothing about the defect it names. T788 carries one more duty —
reading HOW the loop fails, which settles an inference the plan could not verify statically.

**Phase 45 must precede Phase 46 and Phase 47.** It introduces the one bounce address
(`?refused=<reason>&code=`) that both later phases emit reasons into; landing either first means a page
redirecting with a reason the scanner cannot read. After Phase 45, **Phase 46 and Phase 47 are
independent of each other** — backend `points` versus backend `ticket`, till and booth versus gate — and
can run in parallel or in either order. Each ships alone: Phase 46 stops points being earned after close;
Phase 47 fixes the gate.

**Two orderings inside them are not preferences.** T801/T802's guard is the FIRST statement of its
transaction and reads PostgreSQL's clock — anywhere else is wrong at the one instant anybody checks. And
T820 removes `resumeOnArrival` in the SAME phase as T818's success dialog, never earlier: between the
two, the gate would land closed after a "SCAN THE NEXT TICKET" press that still exists.

**Phases 49–52 (the copy label and the edit dialog's password) are two independent fixes.** Phase 49
writes both scenarios and sees both red first. After that, **Phase 50 and Phase 51 touch no common file**
and can run in either order or together. **T833 and T834 are Decision 36, flagged**: they retire a banner
nobody explicitly asked to retire, and they are separable — dropping them leaves Phase 51 complete, with
T826's "Password changed" and no-banner assertions removed in the same change.

**Phases 53–54 (the sign-in password's show/hide) have ONE ordering that is not a preference: T837
before T841.** The eye button's name contains "password", and the suite finds the field with
`getByLabel(/password/i)` in four places — change them first, or every browser scenario that signs in
fails at once, in a way that reads like a broken form.

Three things worth holding onto while implementing, because each is easy to get backwards:

- **Auth fails closed; the cache fails open.** Opposite defaults in one codebase (research.md decision 4).
- **Caching the actor resolution is forbidden twice over** — it is the FR-031 bug and an unlisted cacheable surface.
- **The transaction amount reaches ONE column and ONE reader** — `tenant_transactions.amount`, and
  the tenant Overview list. *Corrected: this said "never persisted, its absence is the feature",
  which stopped being true when FR-090 was revised on 2026-09-02 and Principle XI reached v7.0.0,
  then v8.0.0. What is still absolute, and never weakened, is the other half: the amount reaches no
  ledger entry, no log, no metric and no trace.*
