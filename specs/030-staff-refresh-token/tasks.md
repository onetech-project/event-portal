---

description: "Task list for Staff Session Refresh (Better Auth model) and Path-Derived Staff Workspace"
---

# Tasks: Staff Session Refresh and Path-Derived Staff Workspace

**Input**: Design documents from `specs/030-staff-refresh-token/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/http-api.md](contracts/http-api.md), [contracts/configuration.md](contracts/configuration.md), [contracts/frontend.md](contracts/frontend.md), [quickstart.md](quickstart.md)

**REGENERATED 2026-09-18.** The previous list built a rotating refresh token; the clarification
session replaced the model with Better Auth's, and constitution **10.0.0** admitted the one part
of it the constitution forbade. That implementation is in the working tree, uncommitted and
green, and **these tasks delete it as they build** (research §R9). Nothing from it is kept "just
in case" — a half-present second refresh mechanism is what Principle XIII's single-mechanism rule
warns about.

**Tests**: INCLUDED, and not optional here — Principle VIII requires acceptance coverage for a
user-visible flow and unit tests for client components, and spec FR-028 names the scenarios.
Within each story, write the test tasks first and watch them fail.

**Organization**: grouped by user story (spec.md US1–US5).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US5. Setup, Foundational and Polish carry no story label.

## Ground rules

- **Paths**: repository root is `ticketing/`; backend commands run from `backend/`, frontend from
  `frontend/` (Bun only — no `node`, no `npm`).
- **Never run the Go suite and the acceptance suite together** — they share `ticketing_test`.
- **Before any e2e run**, kill anything on 3100, 8100, 8101, 8102 and check the log carries
  `[api]` lines (AGENTS.md).
- **Run only the specs a task names.** The full suite is the maintainer's (Principle VIII).
- **No credential, hash or token in any log, message or test output** (FR-024).
- **SCHEMA.md moves in the same commit as the migration.**
- **Contracts win.** Where a task and a contract disagree, the contract is right and the task is
  the bug.

---

## Phase 1: Setup

**Purpose**: prepare the databases for a migration that is REPLACED rather than followed, and
point the acceptance rig at the new settings.

- [X] T001 Roll back the withdrawn migration on BOTH databases, so `000058` can be rewritten in
      place (research §R7). From the repository root:
      `docker compose run --rm --entrypoint migrate migrate -path=/migrations -database='postgres://ticketing:ticketing@postgres:5432/ticketing?sslmode=disable' down 1`
      and the same with `ticketing_test`. Verify `sessions` no longer has `refresh_generation`.
- [X] T002 [P] In `frontend/playwright.config.ts`, replace the `STAFF_REFRESH_TOKEN_*` pair on the
      `api` (8100) server with the four settings from contracts/configuration.md:
      `SESSION_REFRESH_ENABLED: String(env.staffRefreshEnabled)`, `SESSION_TTL: "24h"`,
      `SESSION_UPDATE_AGE: "0s"`, `JWT_TTL: "15m"`. Comment why the update age is zero
      here: every request refreshes, so a scenario can watch a session slide without waiting out a
      throttle. Leave `api-throttle` (8102) unconfigured and keep its comment.
- [X] T003 [P] In `frontend/.env.e2e.example`, keep the `E2E_STAFF_REFRESH_ENABLED` name and
      rewrite its note for the new model: it drives session RENEWAL, not refresh tokens; `false`
      is the maintainer's second run that verifies SC-002.
- [X] T004 [P] In `frontend/__test__/support/env.ts`, change the run-header segment from
      `staff refresh: on|OFF` to `session refresh: on|OFF`, and update the `staffRefreshEnabled`
      doc comment to describe sliding sessions. Keep the variable name.

---

## Phase 2: Foundational (Blocking)

**Purpose**: replace the schema, the generated queries, the credential, the configuration and the
DTOs, and delete the withdrawn implementation so the tree builds on one model only.

**⚠️ No user story starts until this phase is complete and the checkpoint passes.**

- [X] T005 [P] Delete the withdrawn backend files outright:
      `backend/internal/auth/refresh_token.go`, `refresh_token_test.go`, `refresh_handler_test.go`.
- [X] T006 Replace the migration pair. Delete
      `backend/migrations/000058_session_refresh_rotation.{up,down}.sql` and write
      `backend/migrations/000058_sliding_sessions.{up,down}.sql` per data-model.md §1:
      - **up**: header comment citing SCHEMA.md §23; `DELETE FROM sessions` FIRST, with the reason
        (a pre-change session has no credential in the new shape and one cannot be invented, so
        everyone signs in once — the cost the `admin_session` rename already paid); then
        `ADD COLUMN token_hash BYTEA NOT NULL`, `ADD COLUMN last_renewed_at TIMESTAMPTZ NOT NULL
        DEFAULT now()`, and `CREATE UNIQUE INDEX idx_sessions_token_hash ON sessions (token_hash)`.
        State that the id is not a credential and that no token is stored.
      - **down**: delete the sessions again (same reason), drop the index and both columns.
- [X] T007 Update `SCHEMA.md` §23 for the new shape: both columns, the unique index, `expires_at`
      as a value that MOVES, `created_at` as "when the password was accepted" with no ceiling
      derived from it, and a note that the credential is never stored — only its hash. Remove the
      rotation-counter paragraph the withdrawn design added. Same commit as T006.
- [X] T008 Apply the new migration to both databases (the two `migrate up` commands in
      quickstart.md §0) and verify: both at version `58`; `sessions` has `token_hash` and
      `last_renewed_at`; `idx_sessions_token_hash` exists; no `refresh_*` columns. Then
      `down 1` / `up` once on `ticketing_test` to prove the pair reverses.
- [X] T009 Rewrite the queries in `backend/internal/auth/queries/auth.sql`:
      - **delete** `RotateRefreshGeneration` and `GetRefreshState`;
      - **`CreateSession`** takes `token_hash` and returns `id, user_id, expires_at, created_at`;
      - **`ResolveActor`** becomes the refresh-then-select CTE of research §R2, keyed on
        `token_hash`, taking the lifetime, the update age and a `renewal_enabled` flag as
        parameters. Comment that this is still ONE round trip, that the database's clock decides
        both comparisons, and that the UPDATE only ever touches a live session;
      - keep every existing comment that is still true.
      Run `sqlc generate` in `backend/` and confirm `go build ./internal/auth/...`.
- [X] T010 [P] Create `backend/internal/auth/session_token.go`: `NewSessionCredential() (raw
      string, hash []byte, err error)` using `crypto/rand` (32 bytes, base64url no padding) and
      `HashSessionCredential(raw string) []byte` using SHA-256. Document why a plain hash rather
      than a password KDF (uniform randomness, no dictionary, and this is on the auth path), and
      why the hash exists at all (a leaked backup must not be a bag of working credentials).
- [X] T011 [P] Create `backend/internal/auth/session_token_test.go`: two credentials never
      collide; the hash is stable for one credential and differs across two; a credential is
      ~43 base64url characters; `HashSessionCredential` never returns the input; an empty
      presentation hashes to something that matches no row.
- [X] T012 In `backend/internal/auth/dto.go`: `Session` drops `RefreshGeneration`; `SignInResponse`
      drops `Token`, `RefreshToken` and `RefreshExpiresAt` and gains `SessionToken string` as
      `session_token`, documented as the opaque credential, plus `ExpiresAt` documented as "the
      session's end AS OF THIS RESPONSE — using it moves it"; delete `RefreshRequest`; add
      `TokenResponse` (`token`, `expires_at`) for the stateless token (US4).
- [X] T013 In `backend/internal/auth/repository.go`: `CreateSession` takes the hash instead of
      `renewable bool`; add `ResolveActorByToken(ctx, hash []byte, policy)` wrapping the new CTE
      query; **delete** `RotateRefresh`, `GetRefreshState`, `RefreshRotation` and `RefreshState`.
      Keep `EndSession`, `EndUserSessions`, `EndOtherUserSessions`, `SweepExpiredSessions`
      untouched.
- [X] T014 [P] In `backend/pkg/config/config.go`: delete `StaffRefreshEnabled` and
      `StaffRefreshTTL` with their validation; add the four fields and defaults from
      contracts/configuration.md, and their five startup refusals — remembering that
      `SESSION_UPDATE_AGE=0s` is LEGAL and must not be treated as unset, and that
      `JWT_TTL` is deliberately NOT validated against the session lifetime.
- [X] T015 [P] Rewrite the refresh cases in `backend/pkg/config/config_test.go` for the four
      settings: unset → refresh off with the documented defaults; `7d` refused; a zero session
      lifetime refused while on; a negative update age refused; `0s` update age ACCEPTED; an
      update age exceeding the lifetime refused naming both; a zero JWT lifetime refused; a JWT
      lifetime longer than the session lifetime ACCEPTED (the amendment admits it); every problem
      reported in one pass.
- [X] T016 Strip the withdrawn model from the remaining backend files so the tree builds on one
      model: `backend/internal/auth/session.go` (delete `RefreshPolicy`, `Renew`, `Refresh`,
      `RefreshRefusal`, `ErrRefreshRefused`, `refreshReuseGrace`, `WithRefresh`, `MintRefresh`,
      `ParseRefresh`, `RefreshEnabled`, `RefreshLifetime`), `service.go` (delete `Refresh`,
      `refuseRenewal`, `renewalUnavailable`; KEEP `actingContext`), `handler.go` (delete
      `RegisterRenewalRoutes` and `refresh`), `export_test.go` (delete `SetRefreshGraceForTest`),
      `cmd/api/main.go` (delete the refresh wiring and its startup log), and delete
      `backend/internal/auth/refresh_test.go`. `go build ./...` must pass; failing tests are
      expected until Phase 3.
- [X] T017 Strip the frontend's refresh half: delete `frontend/lib/server/refresh.ts` and
      `refresh.test.ts`; in `frontend/proxy.ts` remove the refresh branch, the cookie-write
      plumbing, the `unavailable` response and the two `/api/*` matcher entries (back to the five
      workspace prefixes), leaving the framework exports and a plain `decide`; in
      `frontend/lib/server/gatekeeper.ts` remove `needsRenewal`, `RENEW_MARGIN_MS`,
      `isStaffRouteHandlerPath`, the `RenewalState` parameter, the `unavailable` decision and
      `decodeClaims`, and rewrite the header. Keep `lib/server/client-address.ts` — it is now
      simply the better home for that rule.
- [X] T018 [P] In `frontend/types/admin/session.ts`, replace `token`, `refresh_token` and
      `refresh_expires_at` on `LoginResponse` with `session_token: string`, keeping `expires_at`
      documented as the end as of that response. Add a `StaffTokenResponse` for US4's endpoint.

**Checkpoint**: `cd backend && go build ./... && ./scripts/test.sh ./pkg/config/...` green;
`cd frontend && bun run typecheck` green. Sign-in does not work yet — Phase 3 rebuilds it.

---

## Phase 3: User Story 1 — Stay signed in for as long as you keep working (P1) 🎯 MVP

**Goal**: a sign-in opens a sliding session; using it pushes its end forward, throttled by the
update age; the console presents an opaque cookie and never refreshes anything itself.

**Independent Test**: with a short lifetime and `SESSION_UPDATE_AGE=0s`, sign in, keep
working past the lifetime and stay signed in; then idle past it and be asked for a password
(quickstart §2).

### Tests for User Story 1 ⚠️ (write first)

- [X] T019 [P] [US1] Create `backend/internal/auth/session_refresh_test.go` (database-backed,
      `testsupport.RequirePool`) with a helper building a service at a given lifetime and update
      age. Cases: sign-in stores a hash and returns a credential that is NOT in the row;
      resolving with the credential returns the actor; **the end moves** when the update age has
      passed; **it does not move** when it has not, while `last_used_at` does; an expired session
      resolves to nothing and is not resurrected; refresh changes neither `created_at`, nor
      `ip_address`, nor `user_agent`, and opens no second row (FR-005); two concurrent resolves
      both succeed; a credential for a deleted session resolves to nothing; an unknown credential
      resolves to nothing without error.
- [X] T020 [P] [US1] Rewrite the carrier cases in `backend/internal/auth/middleware_test.go`: a
      `staff_session` cookie carrying a live credential authenticates; a cookie carrying garbage
      is refused 401 with `outcome=no_credential`; a cookie carrying a session ROW ID is refused
      (it is not a credential); no credential at all is refused. Keep every authorization
      assertion as it stands.
- [X] T021 [P] [US1] Rewrite `frontend/lib/server/gatekeeper.test.ts` to contracts/frontend.md
      §2.2: a cookie present continues; absent with a past marker redirects with
      `reason=expired`; absent with a future or missing marker redirects without it; the
      cross-workspace refusal, login-path handling and `next` sanitisation unchanged. Delete the
      refresh cases with the code they tested.
- [X] T022 [P] [US1] Rewrite `frontend/lib/server/session.test.ts`: `startSession` writes ONE
      credential cookie plus the labels, all with the session's Max-Age, and the marker at the
      reported end plus 30 days; a leftover `staff_refresh` is deleted; `endSession` clears
      everything except the marker.
- [X] T023 [P] [US1] Extend `frontend/lib/server/api.test.ts`: an authenticated call sends the
      credential as a `Cookie: staff_session=…` header and sets NO `Authorization` header.

### Implementation for User Story 1

- [X] T024 [US1] In `backend/internal/auth/session.go`: add `RenewalPolicy{Enabled bool; TTL,
      UpdateAge time.Duration}` and `WithRenewal(RenewalPolicy) *Sessions` (the builder pattern
      `WithPoints` uses, so existing `NewSessions(repo, ttl)` callers still compile). `Issue`
      mints a credential (T010), stores its hash, and sets `expires_at` to now + the refresh TTL
      when enabled, or now + the access TTL when not. `Resolve` takes the presented credential,
      hashes it and calls `ResolveActorByToken` with the policy. Document that resolving IS
      refreshing, and that the policy travels into SQL so one statement does both.
- [X] T025 [US1] In `backend/internal/auth/middleware.go`: `Authenticate` reads the credential
      from the `staff_session` cookie and resolves it. Rewrite the carrier comment: the cookie
      now carries a random secret rather than the row id — the thing that made the earlier
      carrier unsafe — and this path refreshes. Leave the bearer branch out entirely for now; US4
      adds it.
- [X] T026 [US1] In `backend/internal/auth/service.go`: `SignIn` returns `SessionToken` and the
      session's `ExpiresAt`, dropping the JWT it used to mint. Keep the enumeration protections,
      the `StampLogin` best-effort and `actingContext` exactly as they are.
- [X] T027 [US1] In `backend/cmd/api/main.go`: build `auth.NewSessions(authRepo,
      cfg.JWTTTL).WithRenewal(auth.RenewalPolicy{…})` from the four settings, log once at startup
      (`enabled`, `ttl`, `update_age`), and delete the refresh wiring. Keep `authTokens` — US4
      still needs a signer.
- [X] T028 [US1] Frontend: `frontend/lib/server/session.ts` writes one credential cookie plus the
      labels and the marker (contracts/frontend.md §1), deletes any leftover `staff_refresh`, and
      loses `REFRESH_COOKIE` from the credential set; `frontend/services/auth/sign-in.ts` stores
      the new response shape; `frontend/lib/server/api.ts` sends `Cookie: staff_session=…`
      instead of `Authorization: Bearer …`, with a comment that the bearer slot belongs to the
      stateless token this application never holds.

### Acceptance coverage for User Story 1

- [X] T029 [US1] Rewrite `frontend/__test__/specs/staff-session-refresh.spec.ts` for sliding.
      Keep the file header's explanation of what is covered elsewhere and why. Scenarios (skipped
      when the API reports refresh off, detected from the sign-in response as today): a staff
      member working across several requests stays signed in and the session's end moves (read it
      back through the API); a returning browser is still signed in; two pages loading at once
      both succeed; no script can read the cookie.
- [X] T030 [US1] Validate US1: `cd backend && ./scripts/test.sh ./internal/auth/... ./cmd/api/...`;
      then `cd frontend && bun run test:unit`; then, ports free and no Go suite running,
      `bun run test:e2e -- specs/staff-session-refresh.spec.ts specs/admin-console.spec.ts`.
      Report the specs by name.

**Checkpoint**: staff can sign in and stay signed in. US2 must land before this is switched on
anywhere real.

---

## Phase 4: User Story 2 — Ending a sign-in ends the session (P1)

**Goal**: every way access ends deletes the row, and the cookie is refused on the very next
request.

**Independent Test**: copy a live cookie, end the sign-in each way, present the copy, and be
refused first time (quickstart §2f).

### Tests for User Story 2 ⚠️

- [X] T031 [P] [US2] Extend `backend/internal/auth/session_refresh_test.go`: sign-out; a
      self-service password change (other sessions refused, this one still refreshing);
      `ResetPassword`; deactivation; a revoked role; an inactive organisation — each refuses the
      credential on the next resolve. Assert the refusal is indistinguishable, and that the row is
      gone wherever the mechanism deletes it.
- [X] T032 [P] [US2] In `backend/internal/points/handler_stream_test.go`, confirm the existing
      cases still pass and add one: the check runs against a session that has slid, proving a
      long-held stream is not closed by refresh itself.

### Implementation for User Story 2

- [X] T033 [US2] Verify by reading that every revocation path still ends at `DELETE FROM sessions`
      (`backend/internal/auth/lifecycle.go`, `service.ChangePassword`, `Sessions.End*`), and that
      nothing added in Phase 3 introduced a second mechanism. Record the check in the commit
      message rather than in code — there is nothing to add here if the answer is yes.
- [X] T034 [US2] In `backend/cmd/api/adapters.go`, confirm `streamSessionCheck` still compiles
      and resolves through `Sessions.Resolve` after T024's signature change, and adjust the
      closure to pass the credential the request carries.

### Acceptance coverage for User Story 2

- [X] T035 [US2] Add to `frontend/__test__/specs/staff-session-refresh.spec.ts`: sign-out then the
      copied cookie is refused; a deactivated account lands on sign-in with NO `reason=expired`;
      a cashier of a deactivated tenant is refused (the case that proves the actor is re-resolved
      rather than trusted); a password change on one device ends the other while this one keeps
      working.
- [X] T036 [US2] Validate US2: `cd backend && ./scripts/test.sh ./internal/auth/...
      ./internal/points/...`; then `cd frontend && bun run test:e2e -- specs/staff-session-refresh.spec.ts
      specs/profile.spec.ts specs/staff-rbac.spec.ts specs/user-management.spec.ts`.

**Checkpoint**: US1 + US2 is the first releasable increment, and it is safe to ship with the
switch unset.

---

## Phase 5: User Story 3 — Operators control every value from the environment (P2)

**Goal**: the four settings behave as contracts/configuration.md says, and an unconfigured
deployment behaves exactly as it did before this feature.

**Independent Test**: quickstart §1's refusal table, plus the refresh-off scenario.

### Tests for User Story 3 ⚠️

- [X] T037 [P] [US3] Extend `backend/internal/auth/session_refresh_test.go`: with refresh OFF, a
      session lasts `JWT_TTL` and using it does NOT move its end; with the update age at zero
      every resolve moves it; a shortened lifetime applies to sessions that already exist; a
      lengthened one likewise.

### Implementation for User Story 3

- [X] T038 [P] [US3] Replace the `STAFF_REFRESH_TOKEN_*` block in `backend/.env.example` with the
      four settings and all seven points from contracts/configuration.md — including that there
      is no absolute ceiling, that `0s` refreshes on every request, that `168h` is how seven days is
      written, and that `JWT_TTL` is a revocation window rather than a convenience.
- [X] T039 [US3] Add the refresh-off scenario to
      `frontend/__test__/specs/staff-session-refresh.spec.ts`: with refresh off, using the session
      does not move its end and sign-in behaves as it did before the feature.
- [X] T040 [US3] Validate US3: `cd backend && ./scripts/test.sh ./pkg/config/... ./internal/auth/...`;
      run every row of quickstart.md §1 by hand; then
      `cd frontend && E2E_STAFF_REFRESH_ENABLED=false bun run test:e2e -- specs/staff-session-refresh.spec.ts`.

---

## Phase 6: User Story 4 — A stateless token with a bounded window (P3)

**Goal**: an API consumer may present a JWT accepted on signature and expiry alone, minted only
against a live session, never self-renewing.

**⚠️ This story is what constitution 10.0.0 admits.** Re-read Principle XIII's fence before
starting: every clause maps to something below, and none of them is optional.

**Independent Test**: quickstart §3 — a JWT outlives its session's revocation until it expires,
while the cookie is refused at once, and a dead session mints nothing.

### Tests for User Story 4 ⚠️

- [X] T041 [P] [US4] Create `backend/internal/auth/claims_test.go`: claims round-trip; a token
      with the wrong `typ` is refused; an expired one is refused; one signed with another secret
      is refused; the route map resolves a role to exactly the grants the seed gives it, and an
      unknown role to none.
- [X] T042 [P] [US4] Create `backend/internal/auth/stateless_test.go` (database-backed): a JWT
      authenticates with NO session row present (delete the row first — this is the whole point);
      the same JWT is refused after its expiry (use a short `JWT_TTL`); the cookie for that
      session is refused immediately while the JWT still works; a request carrying BOTH is decided
      by the cookie; `POST /auth/token` refuses a JWT-only caller and refuses a dead session.
- [X] T043 [P] [US4] Extend `backend/internal/auth/logging_test.go`: neither carrier's credential,
      nor a hash, appears in any decision record.

### Implementation for User Story 4

- [X] T044 [US4] Create `backend/internal/auth/claims.go`: the claim set from data-model.md §4
      (`sub`, `typ`, `rid`, `scope`, `eid`, `tid`, `bid`, `iat`, `exp`), minted and verified with
      HS256 requiring `exp` and `typ`, plus `RouteMap` — loaded once from `role_permissions` at
      startup and immutable thereafter. Document why the grants are NOT in the token (a role holds
      dozens, and freezing the route table into a credential would lose routes added later) and
      why a startup map is sound (the table is seed data, written only by migrations).
- [X] T045 [US4] Add `backend/migrations/000059_auth_token_permission.{up,down}.sql`, modelled on
      `000024_auth_logout_permission`: insert `POST auth/token` into folder 9 ("Account") and
      grant it to **every role explicitly**, because folder 9's original grant was a one-time
      SELECT and a permission added later is not retroactive — without this the route 403s for
      everyone, Super Admin included. Seeded data only, so SCHEMA.md is deliberately untouched;
      say so in the comment. Apply it to both databases.
- [X] T046 [US4] In `backend/internal/auth/middleware.go`, add the bearer branch per
      contracts/http-api.md §2: the cookie is tried first and wins; otherwise verify the JWT and
      build the actor from its claims with NO row read; authorize against the route map. Name the
      amendment in the comment and state the window in one line.
- [X] T047 [US4] In `backend/internal/auth/service.go` and `handler.go`: `IssueToken(ctx,
      sessionID)` re-resolves the session and mints a token; `POST /auth/token` mounted on the
      AUTHENTICATED group (never the public one), answering `TokenResponse` with
      `Cache-Control: no-store`. A JWT-authenticated caller reaching it is refused — that is what
      makes "never self-renewing" structural rather than a check someone could delete.
- [X] T048 [US4] In `backend/cmd/api/main.go`: build the route map at startup and FAIL startup if
      it cannot be read (a map that silently loaded nothing would authorize nothing and read as a
      permissions bug), pass it and the JWT lifetime into the auth stack, and mount the token
      route. Confirm `cmd/api/permissions_test.go` sees the new route.

### Acceptance coverage for User Story 4

- [X] T049 [US4] Add API-level scenarios to `frontend/__test__/specs/staff-session-refresh.spec.ts`
      (no browser — the console never holds a JWT): mint a token for a live session; revoke the
      session; the cookie is refused while the JWT still works; minting is refused for the dead
      session. Note in a comment that the expiry itself is covered by T042 with a short lifetime.
- [X] T050 [US4] Validate US4: `cd backend && ./scripts/test.sh ./internal/auth/... ./cmd/api/...`;
      run quickstart §3 by hand; then
      `cd frontend && bun run test:e2e -- specs/staff-session-refresh.spec.ts`.

---

## Phase 7: User Story 5 — Staff screens know their workspace from their own address (P3)

**Goal**: already met. This phase only proves it survived the model change.

- [X] T051 [US5] Verify the delivered refactor: quickstart §6's grep prints nothing;
      `cd frontend && bun run typecheck && bun run lint && bun run test:unit` green; then
      `bun run test:e2e -- specs/admin-event.spec.ts specs/event-admin.spec.ts specs/event-fees.spec.ts
      specs/story-mission.spec.ts specs/visitor-leaderboard.spec.ts specs/tenant-pos.spec.ts
      specs/booth-awards.spec.ts specs/operator-scan.spec.ts specs/gate-keeper.spec.ts` passes
      with NO spec edits. If one fails, fix the component, not the spec.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T052 [P] Sweep the backend for comments the model change made false:
      `grep -rnE "refresh token|rotation|replay|generation" backend --include='*.go' --include='*.sql'`
      and rewrite or delete each hit.
- [X] T053 [P] Sweep the frontend likewise, including `frontend/AGENTS.md`'s proxy bullet (it
      currently says the gatekeeper refreshes) and `frontend/app/api/admin/leaderboard/stream/route.ts`'s
      note about refresh happening before it runs.
- [X] T054 [P] Update the root `AGENTS.md`: the session-refresh paragraph describes sliding
      sessions and the two carriers, and the run-header example matches T004.
- [X] T055 Whole backend tier: `cd backend && go vet ./... && ./scripts/test.sh ./...`. Not while
      an e2e run is in progress.
- [X] T056 Whole frontend unit tier: `cd frontend && bun run lint && bun run typecheck &&
      bun run typecheck:e2e && bun run test:unit`.
- [X] T057 Run quickstart.md §2 and §3 by hand against a locally started API and confirm every
      expected result, including the log grep that finds no credential, hash or token.
- [X] T058 Final scoped acceptance run (the implementing agent's last): the specs named in T030,
      T036 and T051. Report them by name and state plainly that this is NOT the acceptance gate.

**End-to-end acceptance gate (Constitution Principle VIII) — the MAINTAINER runs these, not the
implementing agent.**

- [X] T059 MAINTAINER: full suite, refresh on: `cd frontend && bun run test:e2e`
- [X] T060 MAINTAINER: full suite, refresh off: `cd frontend && E2E_STAFF_REFRESH_ENABLED=false bun run test:e2e` (SC-002)
- [X] T061 MAINTAINER: full suite, cache off: `cd frontend && E2E_CACHE_ENABLED=false bun run test:e2e`
- [X] T062 MAINTAINER: full suite, throttling off: `cd frontend && E2E_RATE_LIMIT_ENABLED=false bun run test:e2e`

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (1)**: T001 must precede T006 and T008 — the old migration has to be rolled back before
  its number is reused.
- **Foundational (2)**: blocks every story.
- **US1 (3)**: depends on Phase 2. It is the MVP.
- **US2 (4)**: depends on US1 — it tests what US1 built. **US1 must not be switched on anywhere
  real without it.**
- **US3 (5)**: depends on US1. Independent of US2 and US4.
- **US4 (6)**: depends on US1 (a session must exist to mint against) and on constitution 10.0.0,
  which has landed. Independent of US2 and US3.
- **US5 (7)**: already delivered; T051 can run any time after Phase 2 builds.
- **Polish (8)**: after the stories. T059–T062 are the maintainer's.

### Task-level dependencies worth knowing

| Before | After | Why |
|--------|-------|-----|
| T001 | T006 | roll back before rewriting the migration |
| T006, T007 | T008 | migrate only what is written |
| T009 | T013 | the repository wraps generated queries |
| T012 | T013 | `Session` and the response shape come first |
| T010 | T024 | `Issue` mints through it |
| T024 | T025, T026, T034 | the carrier, sign-in and the stream check use the new signatures |
| T044, T045 | T046, T047, T048 | claims and the grant before the paths that use them |
| any Go suite run | any e2e run | shared `ticketing_test` |

### Within each story

Tests first and failing, then backend, then frontend, then acceptance scenarios, then the story's
validation task.

### Parallel opportunities

```text
Phase 1:  T002 | T003 | T004
Phase 2:  T005 | T010 + T011 | T014 + T015 | T018   (T006→T008→T009→T013 is its own chain)
US1:      T019 | T020 | T021 | T022 | T023          (all tests, before any implementation)
US2:      T031 | T032
US4:      T041 | T042 | T043
Polish:   T052 | T053 | T054
```

---

## Implementation Strategy

### MVP

Phase 1 → Phase 2 → **US1**, then **US2 before anything is enabled**. A sliding session that
survives a sign-out is a credential nothing can stop; US2 is what makes US1 safe rather than
merely working. Ship with `SESSION_REFRESH_ENABLED` unset, which keeps the rollout
reversible.

### Incremental delivery

1. **Foundation + US1 + US2** — sliding sessions that respect revocation, off by default.
2. **US3** — the documented settings; turn it on in UAT and watch a session slide.
3. **US4** — the stateless token, the one part that spends a constitutional guarantee. It can be
   deferred indefinitely without affecting the console, because nothing in the browser uses it.
4. **US5** — already done.
5. **Polish**, then the maintainer's four full runs.

### Two-track option

- **Developer A**: Phase 2 → US1 → US2 → US3.
- **Developer B**: US4 once US1 lands. It shares only `middleware.go`, so coordinate that file;
  then the Polish documentation tasks.
- One acceptance run at a time per machine, never overlapping a Go suite run.

---

## Notes

- `[P]` means different files and no dependency on an incomplete task.
- Commit after each task or logical group. T006 and T007 go in one commit (the SCHEMA.md rule);
  T045 is seeded data and touches no schema.
- The withdrawn refresh-token implementation is deleted by T005, T016 and T017. If a later task
  finds a reference to it, that is a miss in one of those three — fix it there rather than working
  around it.
