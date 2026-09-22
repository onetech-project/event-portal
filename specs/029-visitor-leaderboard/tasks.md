---

description: "Task list for spec 029 — Visitor Leaderboard, Story Mission & Default-Name Prefix"
---

# Tasks: Visitor Leaderboard, Story Mission & Default-Name Prefix

**Input**: Design documents from `specs/029-visitor-leaderboard/`

**Prerequisites**:

- [plan.md](./plan.md)
- [spec.md](./spec.md)
- [research.md](./research.md) (R1–R25)
- [data-model.md](./data-model.md)
- [contracts/http-api.md](./contracts/http-api.md)
- [contracts/frontend.md](./contracts/frontend.md)
- [quickstart.md](./quickstart.md)

**Tests are REQUIRED here, not optional**:

- **The spec asks for acceptance coverage.** FR-071–FR-075 require it, and Constitution Principle VIII
  makes it a gate.
- **The frontend refuses untested modules.** Its `test-required` lint rule refuses a module without a
  colocated `*.test.ts(x)`; route handlers need `route.test.ts`, and client components need tests.
  Server components under `app/` are exempt.
- **Go**: concurrency and constraint guarantees are only provable with DB-backed tests.

Within each story, write the listed tests first and see them fail before the implementation lands.

**Organization**: tasks are grouped by user story (spec.md US1–US7), so each story can be implemented,
tested and demonstrated on its own after Phase 2.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel — a different file from every other unfinished task, and no dependency on
  one.
- **[Story]**: US1–US7, from spec.md. Setup, Foundational and Polish carry no story label.
- Paths are relative to the repository root.

## Standing rules for every task

These are repeated here so no task has to restate them:

- **After editing any `backend/internal/*/queries/*.sql`**, run `cd backend && sqlc generate`. Never edit
  `*sql/` generated packages by hand.
- **A new migration is applied to BOTH databases**, per [quickstart.md §1.2](./quickstart.md).
  `migrate up` alone skips `ticketing_test`.
- **Never run the Go suite and the acceptance suite at the same time.** Both truncate `ticketing_test`.
- **Run only this feature's e2e spec files.** The full suite, and both cache and throttle modes, belong
  to the maintainer. Never report the acceptance gate as passed from a scoped run.
- **Wording (Principle XII).** Visitor code, comments, identifiers and copy say *visitor token* or
  *visitor identifier*, and never *session*, *login*, *sign in*, *auth* or *account*. See
  contracts/frontend.md §4 and §7.
- **Frontend placement** (frontend/AGENTS.md):
  - `page.tsx` is a server component;
  - writes are server actions in `services/`;
  - API reads come from server components or GET route handlers under `app/api/`;
  - one exported component per file, ≤ 500 lines;
  - every new `"use client"` file gets a census entry in `frontend/AGENTS.md` naming the browser
    capability that earns it (`bun run census` must pass);
  - every new route is added to `frontend/scripts/route-modes.json` through
    `cd frontend && bun run build:check -- --write`.
- **No cache call and no network call** between `BEGIN` and `COMMIT` of any points-writing transaction.
  After-commit work goes in `db.AfterCommit`.
- **Arrange acceptance scenarios through the real API**, never by writing orders, tickets, points or
  submissions into the database. Reading the database for an assertion is allowed.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Prove the route placement, and add the configuration and rig entries every later phase
assumes.

- [X] T001 **Spike the route placement** (research R1) — gates everything after it.
  - Create placeholder server components that render a `<main>` with a single text line:
    - `frontend/app/(leaderboard)/events/[slug]/leaderboard/page.tsx`
    - `frontend/app/(leaderboard)/leaderboard/page.tsx`
  - Run `cd frontend && bun run build`, and confirm it succeeds with no route-conflict error against
    `frontend/app/(visitor)/events/(journey)/[slug]/`.
  - If the build refuses the shared `events/[slug]` prefix, STOP. Record the error under R1 in
    `specs/029-visitor-leaderboard/research.md` and raise it before continuing.
- [X] T002 [P] **Add `VISITOR_TOKEN_SECRET`** in `backend/pkg/config/config.go`:
  - an optional string on `Config`, loaded from env;
  - `Config.VisitorSurfaceEnabled() bool`, true when non-empty;
  - startup validation returns an error when it is non-empty and shorter than 32 bytes;
  - tests for unset, too short and valid in `backend/pkg/config/config_test.go`;
  - document it in `backend/.env.example`.
- [X] T003 [P] **Add four throttle policies** in `backend/pkg/config/throttle.go` (research R17):

  | Field | Kind | Env | Default |
  |---|---|---|---|
  | `VisitorIdentify` | `ThrottlePolicy` | `RATE_LIMIT_VISITOR_IDENTIFY_{ENABLED,RATE,BURST}` | true, 0.2, 5 |
  | `VisitorUsername` | `ThrottlePolicy` | `RATE_LIMIT_VISITOR_USERNAME_{ENABLED,RATE,BURST}` | true, 0.2, 5 |
  | `VisitorSubmit` | `ThrottlePolicy` | `RATE_LIMIT_VISITOR_SUBMIT_{ENABLED,RATE,BURST}` | true, 0.5, 10 |
  | `LeaderboardStream` | `StreamPolicy` (`Enabled`, `MaxConns`) | `RATE_LIMIT_LEADERBOARD_STREAM_{ENABLED,MAX_CONNS}` | true, 4 |

  - Add the three rate policies to `ratePolicies()`.
  - Validate all four in `validateThrottle`; `LeaderboardStream.MaxConns` must be ≥ 1 when enabled, with the
    same message shape as `RATE_LIMIT_STATUS_STREAM_MAX_CONNS` (`throttle.go:310-313`).
  - Tests in `backend/pkg/config/throttle_test.go`.
  - Document them in `backend/.env.example`.
- [X] T004 [P] **Update the acceptance rig**:
  - `frontend/playwright.config.ts` — pass `VISITOR_TOKEN_SECRET` with a fixed test value of at least
    32 characters to both the `api` (port 8100) and `api-throttle` (port 8102) webServer env blocks.
  - `frontend/__test__/support/env.ts` — add `"visitor-leaderboard": 32` and `"story-mission": 33` to
    `CLIENT_SUBNETS`.
- [X] T005 [P] **Update the object store bring-up**:
  - In `AGENTS.md` and `frontend/__test__/README.md`, the bring-up command gains
    `objectstore objectstore-init`.
  - In `docker-compose.yml`, the `objectstore-init` service's webhook configuration notifies for the
    `stories/` prefix as well as `proofs/`.
- [X] T006 [P] **Create the two acceptance spec skeletons**, each with `test.use(clientIdentity("<name>"))`
  and an empty `test.describe` block:
  - `frontend/__test__/specs/visitor-leaderboard.spec.ts`
  - `frontend/__test__/specs/story-mission.spec.ts`

  Also create `frontend/__test__/support/points.ts` exporting
  `adjustPoints(adminToken, email, delta, reason)`. It POSTs `/admin/points/adjust` as
  `event-admin.spec.ts:509-517` does inline.

**Checkpoint**: the route placement is proven; configuration and rig entries exist.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The schema, the ledger's fourth source, visitor identity primitives, display-name
resolution, the live hub's changed emails, and frontend plumbing that US1–US7 all build on.

**⚠️ CRITICAL**: no user story work begins until this phase is complete.

### Schema

- [X] T007 **Write `backend/migrations/000053_visitor_leaderboard.up.sql`** implementing
  data-model.md §1.1–§1.3 and §2.1–§2.3 exactly:
  - tables `visitor_usernames`, `story_submissions` and `visitor_story_allowance`, with every CHECK and
    index named there;
  - ledger:
    - drop `visitor_point_ledger_source_check` and re-add it named, with `VISITOR_SUBMISSION`;
    - `created_by DROP NOT NULL`;
    - add `story_submission_id`;
    - add `visitor_point_ledger_author`;
    - replace `visitor_point_ledger_source_scope`;
    - add `idx_visitor_point_ledger_story`;
  - uploads: `created_by DROP NOT NULL`, add `uploaded_by_email` and `uploads_one_uploader`;
  - seed `master_upload_type` ids 4–6 with `OVERRIDING SYSTEM VALUE`.

  Write `000053_visitor_leaderboard.down.sql` in reverse order. It must `RAISE EXCEPTION` if any
  `VISITOR_SUBMISSION` ledger row or visitor upload exists, because the append-only trigger forbids
  deleting ledger rows.
- [X] T008 **Update `SCHEMA.md` in the same commit as T007**:
  - add the three tables;
  - amend the `visitor_point_ledger`, `uploads` and `master_upload_type` sections;
  - rewrite the `attendees.username` comment (SCHEMA.md:339-372) to say default handles are re-issued
    under a new prefix;
  - correct the stale `event_point_settings.username_prefix` reference at SCHEMA.md:343 to
    `events.username_prefix`;
  - rewrite the `events.username_prefix` comment (SCHEMA.md:40-63) from "applies forward" to
    "re-issues every default handle".
- [X] T009 **Apply and verify 000053.** Run `cd backend && sqlc generate` and `go build ./...`. Confirm
  `schema_migrations` is at 53 on both databases.

### Ledger source, uploads, error codes

- [X] T010 **Make the ledger's author and submission fields nullable** in `backend/internal/points/dto.go`
  and `backend/internal/points/repository.go`:
  - add `SourceVisitorSubmission = "VISITOR_SUBMISSION"`;
  - change `Entry.CreatedBy` to `*uuid.UUID` and add `Entry.StorySubmissionID *uuid.UUID`;
  - pass both through `Repository.Credit` → `AppendLedgerEntry` (`repository.go:135-179`, and the SQL at
    `backend/internal/points/queries/points.sql:145-151`, which gains the `story_submission_id` param);
  - update every existing caller in `ledger.go` and `service.go` to pass `&userID`.
- [X] T011 **Make `ListEventLedger` a `LEFT JOIN users`** in `backend/internal/points/queries/points.sql`.
  The ledger response in `backend/internal/points/handler.go` returns a null actor for
  `VISITOR_SUBMISSION`. Update `ledger_test.go` expectations.
- [X] T012 [P] **DB test `backend/internal/points/ledger_author_test.go`** — the constraints refuse:
  - a `VISITOR_SUBMISSION` entry with `created_by`;
  - a staff-source entry without `created_by`;
  - a `VISITOR_SUBMISSION` without `story_submission_id`;
  - an `ADMIN_ADJUSTMENT` carrying `story_submission_id`.
- [X] T013 [P] **Add the story upload types** in `backend/pkg/objectstore/objectstore.go`:
  - constants `TypeStoryFollowJive = 4`, `TypeStoryFollowManjo = 5`, `TypeStoryProof = 6`;
  - `typePolicy` maps them to prefix `stories`, Private;
  - `ObjectKey` produces `stories/<eventID>/YYYY/MM/DD/<uuid>.<ext>` for them.

  Tests in `backend/pkg/objectstore/objectstore_test.go`.
- [X] T014 **Add visitor-attributed upload rows**:
  - `CreateVisitorUpload` query in `backend/internal/points/queries/points.sql` — inserts `object_key`,
    `type_id`, `content_type`, `uploaded_by_email`, with `created_by` NULL;
  - `Repository.CreateVisitorUpload` in `repository.go`;
  - tests in `backend/internal/points/uploads_test.go` that `uploads_one_uploader` refuses both-null and
    both-set rows.
- [X] T015 [P] **Add the new error codes** in `backend/pkg/apperr/apperr.go`:
  - `VISITOR_NOT_REGISTERED` (404)
  - `VISITOR_TOKEN_INVALID` (401)
  - `VISITOR_SURFACE_UNAVAILABLE` (503)
  - `USERNAME_TAKEN` (409)
  - `STORY_SUBMISSIONS_OFF` (409)
  - `STORY_DAILY_LIMIT_REACHED` (409)
  - `STORY_ALREADY_SUBMITTED` (409)
  - `STORY_PROOF_MISSING` (400)
  - `SUBMISSION_ALREADY_REVERSED` (409)

  Give each the next free numeric code in its band, and cover them in
  `backend/pkg/apperr/apperr_test.go`.

### Ticket and event reads through adapters

- [X] T016 [P] **Add two ticket reads** in `backend/internal/ticket/queries/ticket.sql`:
  - `EmailHoldsLiveTicketAt(event_id, email)` — the same join as `EmailHoldsTicketAtEvent`
    (`ticket.sql:160-166`) plus `t.status_id IN (1,2)`;
  - `EmailAdmittedAt(event_id, email)` — `t.status_id = 2`.

  Expose both through `backend/internal/ticket/repository.go` and `service.go`. DB tests cover ACTIVE,
  USED, REVOKED-only and another event.
- [X] T017 **Wire the ticket reads into points**:
  - extend the interface in `backend/internal/points/tickets.go:26-44` with
    `HoldsLiveTicketAt(ctx, eventID, email) (bool, error)` and
    `AdmittedAt(ctx, eventID, email) (bool, error)`;
  - implement both on `pointsTicketsAdapter` in `backend/cmd/api/adapters.go:201-245`;
  - update any test fakes of the interface.
- [X] T018 [P] **Add the running-events read** in the event domain.

  **PARTLY WITHDRAWN 2026-09-16** with the `/leaderboard` forwarder (FR-001): `ListRunningPublishedEvents`,
  `Service.RunningEvents`, `GET /api/v1/events/running` and its test are all **removed** — an endpoint
  whose only caller was the forwarder still has to be maintained and covered. What STAYS, because the
  visitor surface reads it on every request, is `PublishedEventByID` and
  `Service.PublishedEventByID(ctx, id)` in `backend/internal/event/service.go`.
- [X] T019 **Give points a published-event lookup**:
  - create `backend/internal/points/events.go` declaring `EventProvider` with
    `PublishedEvent(ctx, id uuid.UUID) (EventRef, error)`, where
    `EventRef{ID, Name, Slug, LogoURL string, EndDate time.Time}` and a missing or unpublished event
    returns `ErrNotFound`;
  - implement `pointsEventAdapter` in `backend/cmd/api/adapters.go` over
    `event.Service.PublishedEventByID`, including the brand logo URL;
  - attach it to the points service in `backend/cmd/api/main.go`, using the `WithBrandAssets`
    late-attach pattern.

### Visitor identity primitives

- [X] T020 **Create `backend/internal/points/visitor_token.go`** (research R3, R7):
  - `MintVisitorToken(secret, eventID, email, now) (token string, expiresAt time.Time, err error)` —
    HS256 via `golang-jwt/jwt/v5`, claims `aud:"visitor"`, `event_id`, `email`, `iat`,
    `exp = now + 30 days`;
  - `VerifyVisitorToken(secret, token, eventID) (email string, err error)` — rejects a wrong audience,
    expired token, another event or a bad signature;
  - `EntryID(key []byte, eventID uuid.UUID, email string) string` — hex of the first 16 bytes of
    `HMAC-SHA256(key, eventID‖0x00‖email)`;
  - `entryKey(secret)` derives `HMAC(secret, "leaderboard-entry-id")`, or a per-process random key when
    the secret is empty.

  Tests in `backend/internal/points/visitor_token_test.go`: tamper, expiry, wrong event, stable entry
  ids, and different ids across events.
- [X] T021 **Create `backend/internal/points/visitor_handler.go`** with the `visitorIdentity`
  Echo middleware:
  - reads `X-Visitor-Token`;
  - verifies it against the `:event_id` path parameter;
  - stores `(eventID, email)` on the context via `visitorFrom(c)`;
  - refuses with `401 VISITOR_TOKEN_INVALID`, or `503 VISITOR_SURFACE_UNAVAILABLE` when the secret is
    unset.

  Name nothing *auth* or *session*. Tests in `visitor_handler_test.go`.

### Live hub and display names

- [X] T022 **Carry changed emails through `LiveHub`** in `backend/internal/points/live.go`:
  - `Publish(eventID uuid.UUID, emails ...string)`;
  - each subscriber keeps a pending email set, merged on coalesced signals;
  - a `Publish` with **no** emails marks a global change (a prefix re-issue);
  - `Subscribe` returns a receiver that exposes `Drain() (emails []string, all bool)`.

  Update every caller to pass the credited email: `ledger.go` (~lines 296, 404, 488), `service.go`
  (~447, 661) and the `announce` helper. The admin stream ignores emails. Extend `live_test.go` so two
  rapid publishes coalesce into one signal whose drain holds both emails.
- [X] T023 **Resolve chosen names first** (data-model §3.1). In
  `backend/internal/points/queries/points.sql`, every handle reader `LEFT JOIN visitor_usernames vu ON
  vu.event_id = … AND vu.email = lower(a.email)` and selects `COALESCE(vu.username, a.username)` plus
  `(vu.email IS NULL) AS username_is_default`:
  - `HandlesForEmails`
  - the `RankLedgerPage` LATERAL
  - `ListEventLedger`
  - `TenantTransactionsPage`
  - `BoothAwardsPage`

  `Standing` in `backend/internal/points/ranking.go` gains `UsernameIsDefault bool`, carried through
  `withHandles`. `StandingResponse` in `handler.go` gains `username_is_default`. Extend
  `ranking_test.go` and `leaderboard_page_test.go` so a chosen name wins and the default is reported.

### Frontend plumbing

- [X] T024 [P] **Add the `visitorToken` request option** in `frontend/lib/server/api.ts`: when set,
  `send()` adds header `X-Visitor-Token`. Add the new codes to `API_CODES`. Test beside the module.
- [X] T025 [P] **Create `frontend/lib/server/visitor.ts`** plus `visitor.test.ts`
  (contracts/frontend.md §4):
  - `visitorCookieName(eventId)`
  - `readVisitorToken(eventId)`
  - `setVisitorToken(eventId, token, expiresAt)` — `httpOnly`, `sameSite:"lax"`, `path:"/"`, `secure`
    in production, `maxAge` derived from `expiresAt`, mirroring `lib/server/session.ts:121-160`
  - `clearVisitorToken(eventId)`
- [X] T026 [P] **Key `useRankTransition` by `key`** in `frontend/hooks/useRankTransition.ts`:
  `Rankable` becomes `{ key: string; rank: number }`. Update the callers
  `frontend/components/admin/leaderboard/leaderboard-table.tsx` (pass `key: email`) and the podium if it
  uses the hook, and update `useRankTransition.test.ts`.
- [X] T027 [P] **Create `frontend/types/points/visitor.ts`** with the contracts/http-api.md shapes:
  - `PublicBoard`, `PublicEntry`
  - `VisitorStanding` — `rank?: number` optional, never `null`
  - `StandingGap`, `MissionState`
  - `StoryCredential`, `StorySubmissionRow`, `StoryProofLink`

  In `frontend/types/points/admin.ts`, `Standing` gains `username_is_default: boolean`, and the ledger
  source union gains `"VISITOR_SUBMISSION"`.
- [X] T028 [P] **Make the new codes speakable** in `frontend/lib/server/action-result.ts`:
  `VISITOR_NOT_REGISTERED`, `USERNAME_TAKEN`, `STORY_SUBMISSIONS_OFF`, `STORY_DAILY_LIMIT_REACHED`,
  `STORY_ALREADY_SUBMITTED`, `STORY_PROOF_MISSING`, `TICKET_NOT_ADMITTED` and `OBJECTSTORE_UNAVAILABLE`.
  Extend its test.
- [X] T029 **Replace the spike with the real leaderboard layout**:
  - `frontend/app/(leaderboard)/events/[slug]/leaderboard/layout.tsx` — a server component that calls
    `apiFetch<EventDetail>("/event/${slug}")` from `lib/server/api.ts`. A 404 / `404001` calls
    `notFound()`; other errors rethrow to the error boundary. It renders the dark leaderboard background
    wrapper around `children` and none of `(visitor)`'s chrome.
  - `frontend/app/(leaderboard)/events/[slug]/leaderboard/loading.tsx` — skeleton only, no figures.

**Checkpoint**: schema migrated on both databases, the ledger accepts the fourth source, identity and
display-name primitives exist, and the frontend can carry a visitor token. User stories can start.

---

## Phase 3: User Story 1 — Anyone watches the Top 20 (Priority: P1) 🎯 MVP

**Goal**: a public, live, per-event Top 20 at `/events/{slug}/leaderboard`. It opens with the intro and
onboarding, shows no emails, and `/leaderboard` forwards to it.

**Independent Test**:

- With 25 participants, open the board with no identity and confirm:
  - intro → onboarding → podium 1–3 plus list 4–20;
  - nobody below 20 is shown;
  - no email appears in the page or its responses.
- Credit #5 past #4 and see the swap within 5 s.

### Tests for User Story 1

- [X] T030 [P] [US1] **Handler test** `backend/internal/points/public_board_handler_test.go`:
  - `GET /leaderboard/:event_id` returns at most 20 entries, ranks 1..n;
  - serialized keys match the allowlist exactly (`event`, `ends_at`, `mission`, `entries[].{entry_id,
    rank, username, points}`) — no `email`, `balance` or `last_at` anywhere;
  - an unpublished event → 404;
  - an empty window → `entries: []`.
- [X] T031 [P] [US1] **Broadcaster test** `backend/internal/points/public_board_test.go`, with a fake
  ranking counting reads:
  - 50 subscribers and one publish → exactly one Top-20 read;
  - bursts within 1 s → at most one read per second;
  - `changed` is **per subscriber**: an identified subscriber whose email was published gets exactly its
    own entry id; an anonymous subscriber always gets `[]`; a publish with no emails gives every
    identified subscriber its own id; no frame ever carries another participant's id (FR-007);
  - the goroutine stops after the last subscriber leaves.
- [X] T032 [P] [US1] **Frontend hook test** `frontend/hooks/points/useVisitorLeaderboard.test.ts` —
  with a stub `EventSource` class installed on `globalThis`:
  - a frame replaces entries;
  - `ownChanged` is true for one render when a frame's `changed` is non-empty;
  - `connected` is reported;
  - when `EventSource` is undefined, the hook keeps the server-rendered entries.

### Implementation for User Story 1

- [X] T033 [US1] **Create `backend/internal/points/public_board.go`** with
  `Service.PublicBoard(ctx, eventID) (PublicBoard, error)`:
  - `EventProvider.PublishedEvent`;
  - `Service.Leaderboard(ctx, eventID, 20)` (`ranking.go:78`);
  - display names via `HandlesForEmails` (T023);
  - entry ids via `EntryID`;
  - `ends_at = settings.LeaderboardTo ?? event.EndDate`;
  - `mission.points_per_upload` from `Repository.Settings`, and
    `mission.enabled = SocialUploadLimit > 0 && window not closed`.

  Add response DTOs to `backend/internal/points/dto.go`, with points as strings.
- [X] T034 [US1] **Add the per-event broadcaster** to `backend/internal/points/public_board.go`
  (research R9):
  - `Service.SubscribePublicBoard(ctx, eventID, email string) (<-chan []byte, func())` — an empty email is
    an anonymous subscriber; the first subscriber for an event starts its goroutine;
  - the goroutine subscribes to `LiveHub` once, rate-limits reads to one per second, and encodes the
    `entries` array once per read;
  - each subscriber's frame is `{"entries":[…],"changed":[…]}` where `changed` is `[EntryID(email)]` when
    that subscriber's email was drained (or the drain was global) and `[]` otherwise — never another
    participant's id (FR-007);
  - it stops when subscribers reach zero.

  Satisfies T031.
- [X] T035 [US1] **Add the public board routes** in `backend/internal/points/visitor_handler.go`:
  - `GET /leaderboard/:event_id` → `PublicBoard`;
  - `GET /leaderboard/:event_id/stream` → SSE with the headers of `handler.go:1298-1382`, the first frame
    immediately, and a `: keep-alive` every 25 s. It **optionally** verifies `X-Visitor-Token`: valid →
    an identified subscriber; absent or invalid → an anonymous subscriber, never a refusal.

  Register both on the public `api` group in `backend/cmd/api/main.go`. The stream sits behind a
  per-address connection cap from `cfg.Throttle.LeaderboardStream`, using the `WithStreamCap` pattern
  (`main.go:524-526`). Add the policy to `reportThrottleConfig` (`main.go:64-108`).
- [X] T036 [P] [US1] **Board read route handler** `frontend/app/api/leaderboard/[eventId]/route.ts`
  plus `route.test.ts`: GET → `proxyRead(() => apiFetch<PublicBoard>("/leaderboard/${eventId}"))`
  (`lib/server/read-route.ts`).
- [X] T037 [P] [US1] **Stream route handler** `frontend/app/api/leaderboard/[eventId]/stream/route.ts`
  plus `route.test.ts`:
  - `apiRequest("/leaderboard/${eventId}/stream", { signal: request.signal, visitorToken })`, where
    `visitorToken` is `readVisitorToken(eventId)` when the cookie exists and omitted otherwise;
  - pipes the body with `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`,
    `Connection: keep-alive`, `X-Accel-Buffering: no`, as
    `frontend/app/api/admin/leaderboard/stream/route.ts:43-53` does;
  - an upstream error → the same status with the text "stream unavailable".
- [X] T038 [US1] **Create `frontend/hooks/points/useVisitorLeaderboard.ts`** (client):
  - `useVisitorLeaderboard({ eventId, initial: PublicBoard })` →
    `{ entries, connected, ownChanged: boolean }`;
  - opens `EventSource("/api/leaderboard/${eventId}/stream")`, replaces entries per frame, and sets
    `ownChanged` when a frame's `changed` is non-empty (the stream only ever sends the viewer's own id).

  Satisfies T032.
- [X] T039 [P] [US1] **`frontend/components/visitor/points/leaderboard-intro.tsx`** plus test — a server
  component showing "Welcome to Millions Vault" with `motion-safe:animate-in fade-in` classes.
- [X] T040 [P] [US1] **`frontend/components/visitor/points/earn-points-onboarding.tsx`** (client) plus
  test:
  - title "How to Earn Points";
  - three cards: "Treat Yourself", "Do it for the Story", "Game On", with design node `928-2351`'s copy;
  - a "View the Leaderboard" button calling an `onContinue` prop.
- [X] T041 [P] [US1] **`frontend/components/visitor/points/public-podium.tsx`** plus test:
  - props `{ entries: PublicEntry[]; ownEntryId?: string }`;
  - ranks 1–3 in visual order 2-1-3, using `initialsOf(username)` from `frontend/lib/points/visitor-name.ts`;
  - empty placeholders when fewer than three;
  - "YOU" on the entry whose `entry_id === ownEntryId`;
  - thousands separators on points.
- [X] T042 [P] [US1] **`frontend/components/visitor/points/public-standings-list.tsx`** (client) plus
  test:
  - ranks 4–20;
  - row motion from `useRankTransition(entries.map(e => ({ key: e.entry_id, rank: e.rank })))`;
  - "YOU" marker as in the podium;
  - never renders more than 17 rows.
- [X] T043 [P] [US1] **`frontend/components/visitor/points/leaderboard-header.tsx`** plus test: event
  logo (`event.logo_url`) on the left, and a `right` slot prop.
- [X] T044 [US1] **`frontend/components/visitor/points/leaderboard-experience.tsx`** (client) plus test:
  - state `intro | onboarding | board`, exporting `INTRO_HOLD_MS = 2400`;
  - `prefers-reduced-motion: reduce` (via `matchMedia`) → skip straight to onboarding;
  - `?view=board` starts in `board`, then `router.replace` strips the parameter;
  - renders the header, podium and list from `useVisitorLeaderboard`;
  - an explicit empty state when `entries` is empty (FR-006).

  The test pins `INTRO_HOLD_MS < 3000`, the reduced-motion skip and the `view=board` start.
- [X] T045 [US1] **Build the board page** `frontend/app/(leaderboard)/events/[slug]/leaderboard/page.tsx`,
  replacing the spike. It is a server component:
  - read the event with `apiFetch<EventDetail>("/event/${slug}")`;
  - read `apiFetch<PublicBoard>("/leaderboard/${event.id}")`;
  - render `<LeaderboardExperience initial={board} slug={slug} />`.
- [X] T046 [US1] *(WITHDRAWN 2026-09-16: the bare `/leaderboard` address is gone — the page, the
  `GET /events/running` endpoint and their tests were removed. FR-001)* **Build the forwarder** `frontend/app/(leaderboard)/leaderboard/page.tsx`, replacing the
  spike. It is a server component: `apiFetch<{events:{id,slug}[]}>("/events/running")`; exactly one →
  `redirect("/events/${slug}/leaderboard")`, otherwise `redirect("/events")`.
- [X] T047 [US1] **Correct the stale header comment** in `frontend/lib/points/visitor-name.ts:5-20`:
  `Standing` has a `username`, and handles come from `attendees.username` or a chosen name.
- [X] T048 [US1] **Register the new routes and client files**:
  - `cd frontend && bun run build:check -- --write`, then review the `scripts/route-modes.json` diff:
    `/leaderboard`, `/events/[slug]/leaderboard`, `/api/leaderboard/[eventId]` and its `/stream`, all
    `dynamic`;
  - `bun run census -- --write`, then replace each TODO note in `frontend/AGENTS.md` for the new client
    files with their capability (contracts/frontend.md §6).
- [X] T049 [US1] **Add the US1 acceptance scenarios** to `frontend/__test__/specs/visitor-leaderboard.spec.ts`,
  arranged with `eventWithIssuedTicket`, `admitAtGate` and `recordSale` from `support/staff.ts`, and
  `adjustPoints` from `support/points.ts`:
  - intro → onboarding → "View the Leaderboard" → board;
  - 25 participants → podium 1–3 plus list 4–20, exactly 20 names;
  - no seeded email in the DOM or in any JSON response (collect via `page.on("response")`);
  - equal points → the earlier scorer ranks higher;
  - with the page open, credit #5 past #4 → the order swaps within 5 s with no reload;
  - `/leaderboard` with exactly one running event forwards to its board; with none → `/events`; with two
    running at once → `/events`.
- [X] T050 [US1] **Run the scoped spec**: `cd frontend && bun run test:e2e -- specs/visitor-leaderboard.spec.ts`,
  green. Also run `bun run lint --max-warnings=0 && bun run test:unit`.

**Checkpoint**: US1 is demonstrable on its own — a public live Top 20 with no identity involved.

---

## Phase 4: User Story 2 — A ticket holder checks where they stand (Priority: P1)

**Goal**: "COME JOIN US!" → email → the recognised view: chip, standing card with the correct progress
copy, "YOU" marker, countdown and mission banner. No rank outside the Top 20, anywhere.

**Independent Test**: seed holders at #1, #8 and #127, identify as each, and confirm the three standing
messages, "YOU" only for #1 and #8, and no rank for #127 in the UI or in `/me`. An unregistered email
shows the refusal copy with the dialog still open.

### Tests for User Story 2

- [X] T051 [P] [US2] **Standing test** `backend/internal/points/standing_test.go`, DB-backed:
  - #1 → `gap.kind "defend"` with no points;
  - #8 → `rank 8`, `first` gap = #1 − own;
  - tied with #1 but placed #2 → gap 1;
  - #127 → **no `rank` key** in the marshalled JSON, `top20` gap = #20 − own;
  - fewer than 20 entries and the visitor absent → gap 1;
  - a fractional gap rounds up;
  - the total counts only in-window points.
- [X] T052 [P] [US2] **Identification test** `backend/internal/points/visitor_identify_test.go`:
  - accepted for an ACTIVE or USED ticket, with the email canonicalised;
  - `404 VISITOR_NOT_REGISTERED` for no ticket, a REVOKED-only ticket, or a ticket at another event;
  - `503` when the secret is unset;
  - the response carries `token`, `expires_at` and `visitor.entry_id`.
- [X] T053 [P] [US2] **Mission state test** `backend/internal/points/mission_state_test.go` — the
  data-model §3.5 priority order: `off` beats `ended` beats `not_admitted`, and so on.
- [X] T054 [P] [US2] **`/me` route handler test** `frontend/app/api/leaderboard/[eventId]/me/route.test.ts`:
  - no visitor cookie → 401 **without** calling `apiFetch`;
  - with a cookie → forwards `visitorToken`;
  - upstream 401 → 401.

### Implementation for User Story 2

- [X] T055 [US2] **Add the standing queries** to `backend/internal/points/queries/points.sql`:
  - `VisitorWindowTotal(event_id, email, from, to)` — `COALESCE(SUM(delta),0)` using
    `idx_visitor_point_ledger_event_email`, half-open window, NULL bounds unbounded;
  - `VisitorAllowanceUsed(event_id, email, day)` — reads `visitor_story_allowance.used`, 0 when absent.

  Run `sqlc generate` and add repository methods.
- [X] T056 [US2] **Create `backend/internal/points/visitor_service.go`**:
  - `Identify(ctx, eventID, rawEmail)` — canonicalise, then `HoldsLiveTicketAt`, then mint the token,
    and return the display name and entry id;
  - `Standing(ctx, eventID, email)` — research R8 exactly: Top 20, then `VisitorWindowTotal`, then
    membership, gap and `ends_at`;
  - `MissionState(ctx, eventID, email)` — data-model §3.5, with `used_today` from
    `VisitorAllowanceUsed(PeriodStart(PeriodDay, now))`.

  Satisfies T051–T053.
- [X] T057 [US2] **Add the visitor routes** in `backend/internal/points/visitor_handler.go`:
  - `POST /leaderboard/:event_id/visitor/identify` — on an Echo group with
    `rateLimit(cfg.Throttle.VisitorIdentify…)`;
  - `GET /leaderboard/:event_id/me` — behind `visitorIdentity`; `rank` is omitted from the JSON when
    absent, via `omitempty` on a pointer.

  Register both in `backend/cmd/api/main.go`, and add `VisitorIdentify` to `reportThrottleConfig`. Emit
  structured records with `route`, `outcome` and `event_id`; never the email (research R23).
- [X] T058 [P] [US2] **`frontend/schema/points/visitor.ts`** plus test — `identifySchema`: email trimmed,
  empty → "Email address is required", malformed → "Enter a valid email address".
- [X] T059 [P] [US2] **`frontend/services/points/visitor/identify-visitor.ts`** plus test — a server
  action that:
  - validates;
  - calls `apiFetch("/leaderboard/${eventId}/visitor/identify", {method:"POST", body})`;
  - on success calls `setVisitorToken(eventId, token, expires_at)`;
  - on `VISITOR_NOT_REGISTERED` returns the exact FR-017 copy as a field error;
  - never calls `requireAdminSession`.
- [X] T060 [P] [US2] **`frontend/app/api/leaderboard/[eventId]/me/route.ts`** — GET reads
  `readVisitorToken(eventId)`; none → `Response.json(…, {status:401})`; otherwise `proxyRead` with
  `visitorToken`. Satisfies T054.
- [X] T061 [P] [US2] **`frontend/components/visitor/points/identify-dialog.tsx`** (client) plus test:
  - title "Welcome to the JIVE Challenge!", the line, placeholder `name@email.com`, Continue and Cancel;
  - Continue disabled while empty;
  - a whitespace submit → the required copy;
  - a refusal copy keeps the dialog open with the input intact;
  - Cancel closes without calling the action;
  - success → `router.refresh()`.
- [X] T062 [P] [US2] **`frontend/components/visitor/points/visitor-chip.tsx`** (client) plus test:
  - initials avatar, username, an edit button calling an `onEdit` prop;
  - "Rank {N}" only when `standing.rank !== undefined`;
  - the test asserts no "Rank" text for a standing without `rank`.
- [X] T063 [P] [US2] **`frontend/components/visitor/points/standing-card.tsx`** plus test:
  - "YOUR TOTAL POINTS", the figure and "POINTS";
  - copy per contracts/frontend.md §7: `defend`, `first`, `top20`, with the singular "point" when the
    gap is 1;
  - a `countdown` slot.
- [X] T064 [P] [US2] **`frontend/components/visitor/points/event-end-countdown.tsx`** (client) plus test:
  - props `{ endsAt: string }`, null until mounted (the `sales-countdown.tsx:21-40` pattern);
  - a 1 s interval; "EVENT ENDS IN", DAYS/HOURS/MINUTES/SECONDS;
  - an ended state showing zeros at or after `endsAt`.
- [X] T065 [P] [US2] **`frontend/components/visitor/points/mission-banner.tsx`** plus test:
  - renders nothing when `mission.state` is `off` or `ended`;
  - otherwise a link to `/events/${slug}/leaderboard/mission` with "UPLOAD YOUR EXCITING INSTAGRAM
    STORY!" and "Share your thrilling moments & earn +{award} Points".
- [X] T066 [US2] **Wire the recognised view**:
  - **Page** — `frontend/app/(leaderboard)/events/[slug]/leaderboard/page.tsx`: when
    `readVisitorToken(event.id)` exists, also read `/leaderboard/${event.id}/me` with `visitorToken`,
    and pass `initialStanding`. A 401 → treat as unrecognised.
  - **Experience** — `frontend/components/visitor/points/leaderboard-experience.tsx`:
    - TanStack Query `["visitor-standing", eventId]` → `/api/leaderboard/${eventId}/me`, seeded from
      `initialStanding`;
    - derive the live standing with a pure helper `deriveStanding(entries, ownEntryId, ownPoints)` in
      `frontend/lib/points/standing.ts` (plus `standing.test.ts`), mirroring data-model §3.3: `rank` and
      "YOU" only when `ownEntryId` is among the 20 entries, the `first` gap from `entries[0]`, the `top20`
      gap from `entries[19]` or 1 when fewer than 20 — it never produces a rank for an absent entry, so
      an overtake by #9 moves the chip to "Rank 9" within one frame;
    - invalidate the query **only** when `ownChanged` is true (own total or name moved);
    - header right slot shows the chip when recognised, else "COME JOIN US!" opening `IdentifyDialog`;
    - `?identify=1` opens the dialog;
    - pass `ownEntryId` to the podium and list;
    - render the standing card, countdown and banner above the board.

  Extend `useVisitorLeaderboard.test.ts` and `leaderboard-experience.test.tsx` for the refetch rule.
- [X] T067 [US2] **Register the new route and client files**: `bun run build:check -- --write` (adds
  `/api/leaderboard/[eventId]/me`), then `bun run census -- --write`, then fill the census notes in
  `frontend/AGENTS.md`.
- [X] T068 [US2] **Add visitor helpers** to `frontend/__test__/support/points.ts`:
  - `visitorApiToken(eventId, email)` — POST identify and return the token;
  - `identifyVisitor(page, email)` — open "COME JOIN US!", fill, Continue, wait for the chip.
- [X] T069 [US2] **Add the US2 acceptance scenarios** to `frontend/__test__/specs/visitor-leaderboard.spec.ts`:
  - identification: empty → Continue disabled; unregistered → exact copy, dialog open; retry with a
    registered email succeeds; Cancel leaves the board unchanged;
  - standings for #1, #8 and #127 — for #127 assert the "3,250 more points to reach Top 20!" shape, no
    "Rank" text in the chip or card, and an intercepted `/api/leaderboard/*/me` JSON with no `rank` key;
  - live: #21 credited past #20 → "YOU", "Rank 20" and the "claim 1st place" copy appear without reload;
    then push them out → all three disappear;
  - live: with the visitor at #8, credit #9 past them → the chip shows "Rank 9" within 5 s, with no
    reload and no change to the visitor's own points;
  - a reload keeps the visitor recognised.
- [X] T070 [US2] **Add the identification throttle scenario** to `frontend/__test__/specs/rate-limit.spec.ts`
  (runs against `api-throttle` on 8102): a burst of identify calls from one client address → the sixth
  answers 429. Add the same burst shape for `PUT …/visitor/username` and
  `POST …/story/upload-credentials`. Mark them `skip` when throttling is disabled, as the file's other
  scenarios are.

**Checkpoint**: US1 plus US2 is the full read-side experience for visitors.

---

## Phase 5: User Story 3 — A visitor claims the Instagram Story mission (Priority: P1)

**Goal**:

- three proofs, compressed in the browser, go straight to MinIO;
- an optional link;
- the daily limit and duplicate-link rules are enforced atomically;
- the configured award is credited through `VISITOR_SUBMISSION`;
- a success dialog, then back to the board.

Browser compression for tenant proofs and banners (FR-076, FR-077) lands here too, because the mission
depends on it.

**Independent Test**: with Points per Upload 100 and a limit of 5, attach three PNG proofs and submit
six times. Five are credited and shown on the board, the sixth is refused with the limit copy, every
credit has no staff author, the stored proofs are declared JPEG (their bytes are read back in US4), and
a reused link is refused.

### Tests for User Story 3

- [X] T071 [P] [US3] **Link normalisation test** `backend/internal/points/story_link_test.go`, table-driven
  per research R15: `https` only; `instagram.com` or `www.instagram.com` only; `/stories/` prefix; host
  case, `www.`, query, fragment and trailing slash ignored; path case kept.
- [X] T072 [P] [US3] **Submission rules test** `backend/internal/points/story_submit_test.go`, DB-backed:
  - refusal order: no ticket → not open → closed → not admitted → off → limit → invalid or duplicate
    link → proofs;
  - a duplicate-link refusal leaves `visitor_story_allowance.used` unchanged;
  - uploads belonging to another email, or keyed under another event, are not claimable (400
    `STORY_PROOF_MISSING`);
  - the award equals the settings at submission, unchanged by a later settings update;
  - the ledger entry has `created_by IS NULL` and `story_submission_id` set;
  - with the object store disabled, `MintStoryUploads` answers `OBJECTSTORE_UNAVAILABLE` while
    `PublicBoard` and `Identify` still succeed (FR-054).
- [X] T073 [P] [US3] **Concurrency test** `backend/internal/points/story_concurrency_test.go`:
  - 10 goroutines submitting against one remaining allowance → exactly 1 credited;
  - 2 goroutines submitting the same link → exactly 1 credited;
  - both assert ledger row counts.
- [X] T074 [P] [US3] **No personal data in logs** `backend/internal/points/no_visitor_pii_test.go`,
  modelled on `no_amount_test.go` — capture logs through identify, a credited submission, refused
  submissions, a username change, a reversal and a prefix re-issue, and assert each emits its structured
  record (FR-074) and no email, username or story link appears.
- [X] T075 [P] [US3] **Compression test** `frontend/lib/upload/compress-image.test.ts`, with injected
  `deps.decode` and `deps.encode` (happy-dom has no canvas):
  - the encoder is called with `type "image/jpeg"`, `quality 0.7`;
  - a white fill is drawn before the image;
  - decode receives `{ imageOrientation: "from-image" }`;
  - the result is a `File` named `<stem>.jpg` of type `image/jpeg`;
  - a decode failure throws `ImageEncodeError`.

### Implementation for User Story 3

- [X] T076 [US3] **Add the submission queries** to `backend/internal/points/queries/points.sql`:
  - `ClaimStoryAllowance` — the conditional upsert in research R12 step 4, `RETURNING used`;
  - `InsertStorySubmission` — `RETURNING id`;
  - `ClaimStoryUpload` — the `UPDATE uploads … WHERE id AND type_id AND ref_id IS NULL AND
    uploaded_by_email AND object_key LIKE 'stories/'||event_id||'/%'` of research R12 step 6.

  Run `sqlc generate` and add repository methods.
- [X] T077 [US3] **Create `backend/internal/points/story.go`**:
  - `normaliseStoryLink(raw) (key string, err error)` — satisfies T071;
  - `Service.SubmitStory(ctx, eventID, email, SubmitStoryRequest)` in one `db.InTx`, exactly the steps
    of research R12:
    - a 23505 on `story_submissions_one_per_link` → `STORY_ALREADY_SUBMITTED`;
    - claimed uploads ≠ 3 → `STORY_PROOF_MISSING`;
    - `repo.WithTx(tx).Credit(Entry{Source: SourceVisitorSubmission, CreatedBy: nil, StorySubmissionID: &id, Delta: award})`;
    - after commit, separately: `ranking.Apply` and `live.Publish(eventID, email)`;
  - add counter `points_story_submissions_total{outcome}` to `backend/pkg/observability/points.go`.

  Satisfies T072–T074.
- [X] T078 [US3] **Add `Service.MintStoryUploads(ctx, eventID, email, files)`** to
  `backend/internal/points/story.go` (research R14):
  - validate the role set `{follow_jive, follow_manjo, story}`, each exactly once, and the content-type
    allowlist;
  - advisory pre-checks: live ticket, window, admission, limit > 0, and `VisitorAllowanceUsed < limit`;
  - store disabled → `OBJECTSTORE_UNAVAILABLE`;
  - for each role, `proofs.MintUpload(UploadSpec{Type: 4|5|6, EventID, ContentType})` then
    `repo.CreateVisitorUpload(key, type, contentType, email)`.

  No network I/O.
- [X] T079 [US3] **Add the story routes** in `backend/internal/points/visitor_handler.go`, on a group with
  `rateLimit(cfg.Throttle.VisitorSubmit…)` behind `visitorIdentity`:
  - `POST /leaderboard/:event_id/story/upload-credentials`
  - `POST /leaderboard/:event_id/story`

  Register them in `backend/cmd/api/main.go`, add `VisitorSubmit` to `reportThrottleConfig`, and emit
  structured records with the refusal code, never an identifier.
- [X] T080 [US3] **Create `frontend/lib/upload/compress-image.ts`**:
  - `compressForUpload(file, deps?)` per research R18 — `createImageBitmap(file, {imageOrientation:"from-image"})`;
    `OffscreenCanvas`, falling back to `document.createElement("canvas")`; white `fillRect`;
    `drawImage`; `convertToBlob`/`toBlob` with `("image/jpeg", 0.7)`; returns
    `new File([blob], stem + ".jpg", {type:"image/jpeg"})`;
  - `class ImageEncodeError extends Error`.

  Satisfies T075.
- [X] T081 [P] [US3] **Compress tenant proofs** in `frontend/lib/points/upload-proof.ts`: compress first
  (`ImageEncodeError` → `{error: UPLOAD_FAILED}`), mint with `"image/jpeg"`, POST the compressed file,
  and return `sizeBytes: compressed.size`. Update `upload-proof.test.ts`, stubbing `compressForUpload`.
- [X] T082 [P] [US3] **Compress banners, not logos** in `frontend/lib/event/upload-brand-asset.ts`:
  `kind === "banner"` → compress then mint `image/jpeg`; `kind === "logo"` → unchanged original file and
  type (FR-077). Update `upload-brand-asset.test.ts` to cover both kinds.
- [X] T083 [US3] **Move the success modal to `components/shared/`**:
  - `git mv frontend/components/operator/success-modal.tsx frontend/components/shared/success-modal.tsx`,
    and its test alongside;
  - rename the export `OperatorSuccessModal` → `SuccessModal`;
  - update the imports in `frontend/components/tenant/transaction/transaction-form.tsx`,
    `frontend/components/game-master/award/award-panel.tsx` and
    `frontend/components/gate-keeper/admission-panel.tsx`, and their tests if they mock the path;
  - move its census entry in `frontend/AGENTS.md` from `components/operator/` to `components/shared/`.
- [X] T084 [P] [US3] **`frontend/schema/points/story.ts`** plus test:
  - `storyLinkSchema` — optional; when present, the research R15 rule with message "Please enter a valid
    Instagram Story link.";
  - `storySubmissionSchema` requires the three upload ids.
- [X] T085 [P] [US3] **`frontend/services/points/visitor/mint-story-uploads.ts`** plus test — a server
  action: read `readVisitorToken(eventId)` (missing → an `ActionResult` telling the UI to identify);
  POST `/leaderboard/${eventId}/story/upload-credentials` with three roles, all `image/jpeg`;
  `VISITOR_TOKEN_INVALID` → `clearVisitorToken` plus an identify result.
- [X] T086 [P] [US3] **`frontend/services/points/visitor/submit-story.ts`** plus test — a server action:
  validate with `storySubmissionSchema`; POST `/leaderboard/${eventId}/story`; map every refusal code to
  the exact contracts/frontend.md §7 copy.
- [X] T087 [US3] **`frontend/lib/points/upload-story-proofs.ts`** plus test:
  - compress the three files, then `mintStoryUploads(eventId)`;
  - for each credential, POST `FormData` with every `fields` entry appended **before** `file` and no
    `Content-Type` header, as `upload-proof.ts:64-75` does;
  - return `{ uploads: {role: upload_id}, sizes: {role: bytes} }` or `{ error }`.
- [X] T088 [P] [US3] **`frontend/components/visitor/points/proof-slot.tsx`** (client) plus test:
  - label, required marker and helper text props;
  - hidden `<input type="file" accept="image/jpeg,image/png">`, with no `capture`, so camera or gallery
    is offered;
  - pick-time rejection of other types or files over 5 MB, using `proofRejection` from
    `frontend/schema/points/transaction.ts`, on the original file;
  - "[ PENDING ]" until attached, then "[ UPLOADED ]" with the file name;
  - replaceable.
- [X] T089 [US3] **`frontend/components/visitor/points/mission-form.tsx`** (client) plus test:
  - title, instruction and objectives copy (contracts/frontend.md §7);
  - three `ProofSlot`s and a story link input;
  - "SUBMIT YOUR DATA" disabled until three files are attached and any link is valid;
  - when `mission.state !== "open"`, the matching notice and submit disabled;
  - submit: `uploadStoryProofs`, then `submitStory`; errors show the exact copy, including
    `OBJECTSTORE_UNAVAILABLE` → "Uploads are unavailable right now. Please try again in a few minutes."
    (FR-054), which the test covers;
  - on success, `SuccessModal` with `title "Mission Completed!"`, `description "+{award} Points"`, and
    `onDone={() => router.replace("/events/${slug}/leaderboard?view=board")}`.
- [X] T090 [US3] **Build the mission page**:
  - `frontend/app/(leaderboard)/events/[slug]/leaderboard/mission/page.tsx` — server component: read
    the event; no `readVisitorToken(event.id)` → `redirect("/events/${slug}/leaderboard?view=board&identify=1")`;
    otherwise read `/me` with `visitorToken` (401 → the same redirect) and render a back link to
    `?view=board` plus `<MissionForm …/>`;
  - `mission/loading.tsx` with no figures.
- [X] T091 [US3] **Show story credits in Visitor History**:
  - `frontend/components/admin/ledger/ledger-table.tsx` — ACTIVITY renders "Story" for
    `VISITOR_SUBMISSION`, and the actor cell renders "Visitor" when `created_by` is null;
  - invert `frontend/components/admin/ledger/ledger-table.test.tsx:83-109` so it asserts "Story" renders
    for that source.

  The sidebar pin at `frontend/__test__/specs/event-admin.spec.ts:1850` is not touched here; it inverts
  in T109.
- [X] T092 [US3] **Register the mission route and client files**: `bun run build:check -- --write` (adds
  `/events/[slug]/leaderboard/mission`), then `bun run census -- --write`, then fill the notes.
- [X] T093 [US3] **Add a submission helper** to `frontend/__test__/support/points.ts`:
  `submitStoryViaApi(token, eventId, {link?})`. It mints credentials, uploads a tiny JPEG buffer to each
  presigned POST from Node, and submits — for arranging limit and duplicate cases fast.
- [X] T094 [US3] **Add the US3 acceptance scenarios** to `frontend/__test__/specs/story-mission.spec.ts`:
  - **eligibility notices**:
    - not admitted → the admission notice, submit disabled;
    - window closed (`setLeaderboardWindow` in the past) → banner hidden on the board and the ended
      notice on the mission page;
  - **credited mission**:
    - three **PNG** buffers attached through `setInputFiles`, an inline base64 PNG of at least 64×64
      with transparency; each shows "[ UPLOADED ]"; no link;
    - "Mission Completed!" visible with no buttons; within about 4 s the URL is the board, the intro is
      absent and the total rose by 100;
    - assert through a DB **read** that the three `uploads` rows have `content_type = 'image/jpeg'`. This
      proves the declared type only; the stored bytes are verified in T111 through the staff proof
      link;
  - invalid link → copy; a duplicate link (arranged with `submitStoryViaApi`) → copy;
  - limit 5 set via `setPointSettings`, five arranged → the sixth in the browser → the limit copy;
  - `/events/{slug}/leaderboard/mission` with no visitor cookie → the board with the identify dialog
    open.
- [X] T095 [US3] **Extend the banner scenario** in `frontend/__test__/specs/admin-event.spec.ts`
  ("a banner chosen while creating is attached once the event exists", ~line 1446): fetch the recorded
  public banner URL and assert the body starts with `FF D8 FF` (JPEG) although a PNG was chosen.

  In the same file, add a logo scenario (FR-077): as the event Admin on `/admin/event?tab=others`, upload
  an inline transparent PNG logo and save; fetch the recorded public logo URL and assert the body starts
  with `89 50 4E 47` and equals the uploaded bytes.
- [X] T096 [US3] **Prove proof compression at the till** in `frontend/__test__/specs/operator-scan.spec.ts`
  (FR-071):
  - arrange an event, a tenant with a tenant user, and an admitted ticket through the existing helpers
    (`createTenant`, `createTenantUser`, `eventWithIssuedTicket`, `admitAtGate`) and the QR video helper
    the file already uses;
  - as the tenant, scan the ticket, enter an amount, attach an inline PNG of at least 64×64 through the
    "Select Document" input, confirm, and wait for the success modal;
  - as the event Admin, `GET /admin/ledger/:entry_id/proofs`, fetch the presigned URL, and assert the body
    starts with `FF D8 FF`.

- [X] T097 [US3] **Run the scoped specs green**:
  `cd frontend && bun run test:e2e -- specs/story-mission.spec.ts specs/admin-event.spec.ts specs/operator-scan.spec.ts`, and Go
  `./scripts/test.sh ./internal/points/... ./pkg/objectstore/...` — never both at once.

**Checkpoint**: US1–US3 deliver every P1 story. Visitors can see, identify and earn.

---

## Phase 6: User Story 4 — Staff review and remove story submissions (Priority: P2)

**Goal**: Story Management for Admin (own event) and Super Admin (any event): list, search, view the
three proofs, delete — a compensating entry, with the history kept.

**Independent Test**: credit two submissions and delete one as the event Admin. The total drops by
exactly the award, Visitor History shows the credit and the reversal, the board updates within 5 s, and
a Tenant is refused.

### Tests for User Story 4

- [X] T098 [P] [US4] **Reversal test** `backend/internal/points/story_reversal_test.go`, DB-backed:
  - the reversal delta equals minus the award, with `reverses_ledger_entry_id` set to the credit and
    `created_by` set to the staff user;
  - it succeeds when the total goes below zero;
  - two concurrent reversals → one success and one `SUBMISSION_ALREADY_REVERSED` or 404;
  - another event's submission → 404 for an Admin;
  - a deleted submission leaves the list;
  - `visitor_story_allowance.used` is unchanged.
- [X] T099 [P] [US4] **List and proofs test** `backend/internal/points/story_management_test.go`:
  - paging and total;
  - case-insensitive search over username, email and ticket name;
  - newest first;
  - the super-admin `event_id` filter;
  - proofs return three presigned URLs with roles, scoped by event.

### Implementation for User Story 4

- [X] T100 [US4] **Add the Story Management queries** to `backend/internal/points/queries/points.sql`:
  - `ListStorySubmissions` — active rows, optional `event_id`, `query` ILIKE over the display username
    (COALESCE as in T023), email and the earliest attendee name, `ORDER BY submitted_at DESC`,
    `COUNT(*) OVER()`;
  - `StorySubmissionForReversal … FOR UPDATE`;
  - `MarkStorySubmissionDeleted`;
  - `StorySubmissionProofs` — `object_key` and `type_id` for `ref_id`, with an event check.

  Run `sqlc generate` and add repository methods.
- [X] T101 [US4] **Add the Story Management service** to `backend/internal/points/story.go`:
  - `ListStorySubmissions(ctx, filter)`;
  - `StoryProofs(ctx, eventID *uuid.UUID, id)` — `PresignRead`, 5-minute TTL;
  - `ReverseStorySubmission(ctx, actor, id)` — one `db.InTx`: lock the row, then
    `Credit(ADMIN_ADJUSTMENT, -award, Reverses: &creditID, CreatedBy: &actor.UserID)`, then mark it
    deleted. Map a 23505 on `visitor_point_ledger_one_reversal_per_entry` → `SUBMISSION_ALREADY_REVERSED`.
    After commit: `Apply` and `Publish(eventID, email)`.
  - emit a structured record for each reversal outcome with `route`, `outcome`, `event_id` and
    `submission_id` — never the email or username (FR-074).

  Satisfies T098–T099.
- [X] T102 [US4] **Create `backend/internal/points/story_handler.go`**:
  - admin routes on `staffAPI`, with the event from `h.actor(c)`:
    - `GET /admin/story-submissions`
    - `GET /admin/story-submissions/:id/proofs`
    - `POST /admin/story-submissions/:id/reverse`
  - the same three on `adminAPI` under `/super-admin/story-submissions`, with an `event_id` query
    filter.

  Register them in `backend/cmd/api/main.go`, with the response shapes of contracts/http-api.md.
- [X] T103 [US4] **Write `backend/migrations/000054_story_management_permissions.up.sql`** plus `.down.sql`:
  - insert the "Story Management" permission folder, then the six leaf permissions — each
    `(name, parent_id, method, path, description)` tuple on one physical line, which
    `permissions_test.go`'s regex requires;
  - grant role 3 the three admin routes and role 5 all six, explicitly in `role_permissions`;
  - the down migration deletes `role_permissions` before `permissions`.

  Apply to both databases. `cd backend && go test ./cmd/api/ -run Permission` passes.
- [X] T104 [P] [US4] **Proof read route handlers** plus `route.test.ts` each:
  - `frontend/app/api/admin/story-submissions/[id]/proofs/route.ts`
  - `frontend/app/api/super-admin/story-submissions/[id]/proofs/route.ts`

  Both are GET via `proxyRead(() => adminFetch(…))`.
- [X] T105 [P] [US4] **`frontend/services/points/story/reverse-submission.ts`** plus test — a server
  action: `requireAdminSession()`; POST `/${workspace}/story-submissions/${id}/reverse`; `revalidatePath`
  the story-management page and `/admin/ledger`; failures through `actionFailure`. The test fails if the
  guard line is removed (stub `readSessionToken`, not the guard).
- [X] T106 [P] [US4] **`frontend/components/admin/story/proof-viewer-dialog.tsx`** (client) plus test —
  on open, fetches `/api/${workspace}/story-submissions/${id}/proofs` and shows the three images labelled
  @JIVE, @MANJO and Story.
- [X] T107 [US4] **`frontend/components/admin/story/story-submissions-table.tsx`** (client) plus test:
  - `ServerDataTable` with a `SearchParamInput name="query"` header, plus `EventFilter` when
    `showEventFilter`;
  - columns: visitor name, username (initials avatar), email, story link with a copy action (via
    `useCopyToClipboard`), @JIVE / @MANJO / Story view buttons (`ProofViewerDialog`), points `+{n}`,
    time submitted (FR-065, formatted in the console's existing date-time style), and delete;
  - delete opens `frontend/components/shared/confirm-destructive-dialog.tsx` with "Delete Point?" and
    "This will deduct {points} points from {username} total score and cannot be undone.", then calls
    `reverseStorySubmission`.
- [X] T108 [US4] **Build the two Story Management pages**:
  - `frontend/app/(admin)/admin/(workspace)/story-management/page.tsx` — `readListPage` (the
    `ledger/page.tsx` pattern), `adminFetch("/admin/story-submissions?…")`, `PageHeading` "Visitor
    Submissions" plus subtitle, and the table;
  - `frontend/app/(super-admin)/super-admin/(workspace)/story-management/page.tsx` —
    `readListParamsFrom` with `event_id` (the `attendees/page.tsx` pattern) and `showEventFilter`.
- [X] T109 [US4] **Add the navigation entries**:
  - `frontend/components/admin/admin-shell.tsx` — add `{ href: "/admin/story-management", label:
    "Story Management", icon: <Camera/> }` between Booth Management and Event Management, replacing the
    absence comment at lines 107-114;
  - update `admin-shell.test.tsx` — the positive list at 21-43, and remove "Story Management" from the
    must-be-absent loop at 59-70;
  - add the same entry to `frontend/components/super-admin/admin/console-shell.tsx` and its test;
  - invert `frontend/__test__/specs/event-admin.spec.ts:1850`, which currently asserts "Story" has
    count 0.
- [X] T110 [US4] **Register the new routes and client files**: `bun run build:check -- --write` (two pages,
  two route handlers), then `bun run census -- --write`, then fill the notes.
- [X] T111 [US4] **Add the US4 acceptance scenarios** to `frontend/__test__/specs/story-mission.spec.ts`:
  - as the event Admin:
    - search by email narrows the list;
    - "@JIVE" opens the proof; fetching the story proof's presigned URL returns bytes starting with
      `FF D8 FF`;
    - delete → the exact confirmation copy → Delete → the row is gone;
    - `/admin/ledger` shows the "Story" credit and its reversal;
    - an open board page shows the total dropped within 5 s;
  - as Super Admin: filter to the event, delete another submission;
  - as a Tenant: `/admin/story-management` and `/super-admin/story-management` are refused.

  Run `bun run test:e2e -- specs/story-mission.spec.ts specs/event-admin.spec.ts` green.

**Checkpoint**: abuse of the unverified source can be corrected by staff.

---

## Phase 7: User Story 5 — A visitor chooses their username (Priority: P2)

**Goal**: the pencil on the chip opens Change Username. A valid, unique name replaces the default
everywhere within 5 s.

**Independent Test**: change a default-named visitor to "Arjuna", and see it on the board within 5 s.
An empty name and a taken name are refused with their copy.

### Tests for User Story 5

- [X] T112 [P] [US5] **Username test** `backend/internal/points/username_test.go`, DB-backed:
  - valid names are saved;
  - 2 and 25 characters are refused, a disallowed character is refused, and `Foo_12345678` is refused
    as default-shaped (the CHECK maps to `VALIDATION`);
  - "dotmod" is taken when "Dotmod" exists → `USERNAME_TAKEN`;
  - two goroutines saving "Dotmod"/"DOTMOD" → one holder;
  - a revoked-only visitor → `VISITOR_NOT_REGISTERED`;
  - saving publishes to `LiveHub` with the email.

### Implementation for User Story 5

- [X] T113 [US5] **Add the username upsert** in `backend/internal/points/queries/points.sql`:
  `UpsertVisitorUsername` — `INSERT … ON CONFLICT (event_id,email) DO UPDATE SET username, set_at =
  now() RETURNING username`. Run `sqlc generate`.
- [X] T114 [US5] **Add `Service.SetUsername(ctx, eventID, email, raw)`** in
  `backend/internal/points/visitor_service.go`:
  - trim and validate (3–24, charset, not ending `_\d{8}`) with field messages;
  - `HoldsLiveTicketAt`;
  - upsert in a transaction; a 23505 on `visitor_usernames_unique_per_event` → `USERNAME_TAKEN`; a
    CHECK violation → `VALIDATION`;
  - after commit, `Publish(eventID, email)`;
  - emit a structured record for saved and refused outcomes with `route`, `outcome` and `event_id` —
    never the email or the name (FR-074).

  Satisfies T112.
- [X] T115 [US5] **Add `PUT /leaderboard/:event_id/visitor/username`** in
  `backend/internal/points/visitor_handler.go`, on a group with
  `rateLimit(cfg.Throttle.VisitorUsername…)` behind `visitorIdentity`. Register it in
  `backend/cmd/api/main.go`, and add `VisitorUsername` to `reportThrottleConfig`.
- [X] T116 [P] [US5] **Add `usernameSchema`** to `frontend/schema/points/visitor.ts`, plus tests —
  trimmed, empty → "Username must not be empty", length and charset messages, and a refusal of the
  `_` + 8 digits ending.
- [X] T117 [P] [US5] **`frontend/services/points/visitor/change-username.ts`** plus test — a server
  action: validate; PUT with `visitorToken`; `USERNAME_TAKEN` → "This username is already taken.";
  `VISITOR_TOKEN_INVALID` → `clearVisitorToken` plus an identify result.
- [X] T118 [US5] **`frontend/components/visitor/points/change-username-dialog.tsx`** (client) plus test:
  - title "Change Username", an input with placeholder "{prefix} Name" when default, Save and Cancel;
  - Save disabled while empty; a blank submit → the empty copy; the taken copy inline;
  - success → invalidate `["visitor-standing", eventId]` and `router.refresh()`.

  Wire the chip's `onEdit` to open it in `leaderboard-experience.tsx`.
- [X] T119 [US5] **Register the new client file**: `bun run census -- --write`, then fill the note.
- [X] T120 [US5] **Add the US5 acceptance scenarios** to `frontend/__test__/specs/visitor-leaderboard.spec.ts`:
  - identify, open the pencil, save "Arjuna" → the chip and the board row (arranged in the Top 20) show
    "Arjuna" within 5 s;
  - an empty save → "Username must not be empty";
  - a second visitor trying "ARJUNA" → "This username is already taken."

**Checkpoint**: visitors can be recognisable to friends.

---

## Phase 8: User Story 6 — An organiser changes the default-name prefix (Priority: P2)

**Goal**: changing the prefix re-issues every default name at the event, before and after the change,
keeping its 8 digits. Chosen names stay. The change is race-free against concurrent bookings.

**Independent Test**: take two default names issued under `JAVER`, one issued after the change, and one
chosen "Arjuna". Change the prefix to `JIVER`: every default becomes `JIVER_<same digits>`, "Arjuna"
stays, and ranks are unchanged.

### Tests for User Story 6 — write first, SEE THEM FAIL

- [X] T121 [US6] **Invert the prefix test** in `backend/internal/event/admin_event_scope_test.go:261`:
  rename `TestChangingThePrefixLeavesHandlesAlreadyIssuedAlone` to
  `TestChangingThePrefixReissuesDefaultHandlesOnly`. It asserts:
  - after `PUT /admin/event/prefix` to `second`, the fixture handle `first_00000001` reads
    `second_00000001`;
  - a `visitor_usernames` row inserted by the test fixture for another email is unchanged;
  - the response carries `reissued`.

  Run it against the current code and **confirm it FAILS** before T123–T125 (Principle VIII).
- [X] T122 [P] [US6] **Race test** `backend/internal/order/handle_reissue_race_test.go`, DB-backed:
  - start a booking transaction that runs `CreateAttendeeSlot` and holds the transaction open;
  - concurrently run the prefix change (event service with the real reissuer);
  - commit the booking;
  - assert the booking's handle carries the **new** prefix.
  Repeat with `UpdateAttendeeDetails` copying a peer handle.

### Implementation for User Story 6

- [X] T123 [US6] **Re-issue handles and close the race** in `backend/internal/order/queries/order.sql`:
  - add `ReissueDefaultHandles(event_id, prefix)` — the `UPDATE attendees … FROM ticket_types …` of
    research R11, `RETURNING count`;
  - in `CreateAttendeeSlot` (~588-601), rewrite the prefix sub-select to
    `(SELECT e.username_prefix FROM ticket_types tt JOIN events e ON e.id = tt.event_id WHERE tt.id = $2 FOR SHARE OF e)`;
  - in `UpdateAttendeeDetails` (~660-680), add a join to `events` with `FOR SHARE OF e` for the row's
    own event inside the peer sub-select.

  Run `sqlc generate` and add `Repository.ReissueDefaultHandles(ctx, tx pgx.Tx, eventID, prefix) (int64, error)`
  in `backend/internal/order/repository.go`, using `queries.WithTx(tx)`.
- [X] T124 [US6] **Run the prefix change in one transaction** in
  `backend/internal/event/admin_service.go:700-712`:
  - declare the interfaces `HandleReissuer { ReissueDefaultHandles(ctx, tx pgx.Tx, eventID uuid.UUID, prefix string) (int64, error) }`
    and `LeaderboardNotifier { PrefixChanged(eventID uuid.UUID) }`, attached with `WithHandleReissuer`
    and `WithLeaderboardNotifier`;
  - `SetEventPrefix` runs `db.InTx`: `repo.WithTx(tx).UpdateUsernamePrefix`, then
    `reissuer.ReissueDefaultHandles(txCtx, tx, …)`; after commit, `notifier.PrefixChanged(eventID)`;
    return `reissued`;
  - emit a structured record with `route`, `outcome`, `event_id` and the `reissued` count (FR-074);
  - rewrite the "applies forward" comments at `backend/internal/event/queries/event.sql:597-600` and
    `admin_service.go:696-699`;
  - add `reissued` to the prefix response DTO in `admin_dto.go`.
- [X] T125 [US6] **Wire the adapters** in `backend/cmd/api/adapters.go`: `orderHandleReissuerAdapter`
  (order repository) and `leaderboardNotifierAdapter` (`pointsSvc.Live().Publish(eventID)`). Attach both
  in `backend/cmd/api/main.go`. T121 and T122 now pass.
- [X] T126 [US6] **Update the prefix editor warning** in
  `frontend/components/shared/event-detail/prefix-form.tsx` (lines 20-28) to "Changing the prefix renames
  every visitor still on a default name. Names visitors chose themselves are not changed." Update
  `prefix-form.test.tsx`, and add `reissued` to the prefix type in `frontend/types/`.
- [X] T127 [US6] **Add the US6 acceptance scenario** to `frontend/__test__/specs/visitor-leaderboard.spec.ts`:
  - two visitors with default names on the board, one with the chosen "Arjuna" (set via the API);
  - as the event Admin, change the prefix on `/admin/event?tab=others`;
  - the open board shows both defaults with the new prefix and the same last 8 characters within 5 s;
  - "Arjuna" unchanged, rank order unchanged;
  - a ticket bought afterwards gets the new prefix.

  Run `bun run test:e2e -- specs/visitor-leaderboard.spec.ts specs/guest-purchase.spec.ts` green — the
  second file confirms the booking share lock changed nothing visible.

**Checkpoint**: the prefix behaves as the user asked, with no straggler handles.

---

## Phase 9: User Story 7 — Staff reset an offensive username (Priority: P3)

**Goal**: an Admin (own event) or Super Admin (any event) resets a chosen username back to the visitor's
own default name.

**Independent Test**: set the chosen name "Arjuna" and reset it as the Admin. The board shows the
visitor's `{prefix}_########` within 5 s, and a later prefix change renames it.

### Tests for User Story 7

- [X] T128 [P] [US7] **Reset test** `backend/internal/points/username_reset_test.go`:
  - reset deletes the row, and the display name returns to the default;
  - resetting again → 200 with the same body;
  - an email holding no ticket → `VISITOR_NOT_REGISTERED`;
  - a publish is sent;
  - an Admin cannot reset a visitor of another event.

### Implementation for User Story 7

- [X] T129 [US7] **Add the reset**:
  - `DeleteVisitorUsername` in `backend/internal/points/queries/points.sql` (then `sqlc generate`);
  - `Service.ResetUsername(ctx, eventID, email)` in `visitor_service.go`;
  - routes `POST /admin/leaderboard/username-reset` (staffAPI, event from session) and
    `POST /super-admin/events/:id/username-reset` (adminAPI), in `backend/internal/points/handler.go` or
    `story_handler.go`, registered in `backend/cmd/api/main.go`.
- [X] T130 [US7] **Write `backend/migrations/000055_username_reset_permissions.up.sql`** plus `.down.sql`:
  - the admin route goes under the existing Leaderboard folder (id 4), granted to roles 3 and 5;
  - the super-admin route goes under the existing event-configuration folder, granted to role 5 only;
  - one tuple per physical line.

  Apply to both databases. `go test ./cmd/api/ -run Permission` passes.
- [X] T131 [P] [US7] **`frontend/services/points/reset-username.ts`** plus test — a server action:
  `requireAdminSession()`; POST to the workspace route with `{email}`; `revalidatePath`.
- [X] T132 [US7] **Add the reset row actions**:
  - `frontend/components/admin/leaderboard/leaderboard-table.tsx` — add a "Reset username" item to the
    row actions menu when `username_is_default === false`, with confirmation through
    `ConfirmDestructiveDialog`, then call `resetVisitorUsername`. Update its test.
  - `frontend/components/super-admin/order/attendee-table.tsx` — add the same row action for rows with
    an email. It is always shown there, because the attendee list does not carry the flag and the API
    is idempotent.

    **Built as `frontend/components/super-admin/order/attendee-row-actions.tsx`** with its own test,
    rather than inside the table: the table has no test of its own (it is on `test-required`'s
    committed baseline, and rendering it needs a hydrated query cache), and `order-row-actions.tsx`
    beside it already establishes the per-row island. One departure from the task as written — this
    table serves BOTH workspaces (`scope`), and its rows carry no event id, so the item resolves to
    the Admin's credential-scoped route under `scope="admin"` and to the Super Admin's
    `/super-admin/events/:id/username-reset` only while the event filter names one. Across the
    UNFILTERED super-admin list it is disabled and says "filter to one event first": one address may
    be a visitor at several events, and nothing on the row says which.
- [X] T133 [US7] **Add the US7 acceptance scenario** to `frontend/__test__/specs/visitor-leaderboard.spec.ts`:
  - a visitor with the chosen "Arjuna" in the Top 20;
  - the Admin opens `/admin/leaderboard` → the row menu → "Reset username" → confirm;
  - the open board shows `{prefix}_########` for that visitor within 5 s.

**Checkpoint**: every user story is independently functional.

---

## Phase 3b: Typography (FR-078, clarified 2026-09-16)

- [X] T143 **Load the board's two faces** in `frontend/app/layout.tsx` through `next/font/google`
  (self-hosted at build, FR-078): `Outfit` as `--font-outfit`, `Overlock` at weights 700/900 as
  `--font-overlock`, both variables on `<html>`.
  - `frontend/app/globals.css`: `--font-display: var(--font-overlock)` in `@theme inline`, and in
    `body:has(.leaderboard-theme)` set BOTH `--font-sans: var(--font-outfit)` and
    `font-family: var(--font-sans)` — `html { font-family: var(--font-sans) }` resolves at `<html>`,
    so body inherits a computed family and re-pointing the variable alone changes nothing.
  - `frontend/components/visitor/points/leaderboard-intro.tsx`: `font-display font-black` on the
    title (Overlock has no 800, so `font-extrabold` would be synthesised).
- [X] T144 **Assert the typography** in `frontend/__test__/specs/visitor-leaderboard.spec.ts`:
  the intro title computes to a family matching `/Overlock/`, the board heading to `/Outfit/`.

---

## Phase 3c: Recognition without a gate scan (FR-016, clarified 2026-09-16)

**No code changed.** `Identify` already asks `HoldsLiveTicketAt` — ACTIVE or USED — so a ticket the
gate has never scanned is recognised, and nothing on the visitor surface reads the leaderboard
window's start. Admission gates the story mission and nothing else (FR-047); a visitor on no points
sees their handle, 0 points and the Top-20 gap, with no rank number (FR-026). Both tasks below PIN
that, because narrowing the surface to `AdmittedAt` would read as a tightening rather than a change
of behaviour and would turn every early arrival away with "Email address not registered".

> **Superseded in part, 2026-09-17.** Recognition is unchanged; what the visitor READS is not. On a
> board with room left they read a count of participants (Phase 3m), and once admitted they are ON
> the board (Phase 3n). The strings T145 and T146 pinned were changed by T179 and T180.

- [X] T145 [P] **Pin recognition** in `backend/internal/points/visitor_identify_test.go`:
  `TestATicketTheGateHasNotScannedIsStillRecognised` — the `notAdmitted` fixture (a real ACTIVE
  ticket), a window that opens in an hour, identification accepted, and the standing on `"0"` with
  no `rank` key and a `top20` gap.
- [X] T146 **Add the zero-points scenario** to `frontend/__test__/specs/visitor-leaderboard.spec.ts`:
  a holder registered through the real API and never adjusted, identified on the board — "YOUR TOTAL
  POINTS", `0 POINTS`, "1 more point to reach Top 20!" (FR-027's singular), no `Rank N`, no "YOU",
  and the three who did score still on the podium.

---

## Phase 3d: The duration stays inside the event (FR-079, clarified 2026-09-16)

An organiser set "1–30 September" and asked why a visitor could not use their email. Two findings:
the API had no `VISITOR_TOKEN_SECRET` (a configuration state, documented — see quickstart §3 step 8),
and the duration editor had **no bounds at all**, in the calendar or at the API.

- [X] T147 **Refuse an out-of-range duration** in `backend/internal/points/`:
  `EventDates` in `queries/points.sql` (read in-domain: the event provider answers for PUBLISHED
  events only, and a duration is routinely set before publishing), and `Service.insideTheEvent`
  called from `SetLeaderboardWindow` — both bounds against both edges, day-granular in
  `APP_TIMEZONE`, `null` still meaning unbounded. Seven tests in `leaderboard_window_test.go`,
  two of which were confirmed RED first.
- [X] T148 **Bound the calendars**: `min`/`max` on `DatePicker`'s **single** variant (it had none —
  only the range variant did), and `event-time-dialog.tsx` bounding Start by the event and End by
  the later of the event's start and the chosen start day. The day is derived in the BROWSER from
  the API's instant, never by slicing an ISO string on the server, which lands a day early wherever
  the API renders UTC. `leaderboard/page.tsx` reads `/admin/event` beside the ranking and tolerates
  its failure. Tests for both components.
- [X] T150 **Fix the address being restored after identification** in
  `frontend/components/visitor/points/leaderboard-experience.tsx`. Found while re-running spec 029's
  specs after T149: "keeps them recognised across a reload" began failing on a CLICK, fifteen seconds
  and two stages from the cause. Probed in the browser — the address went clean after mount and back
  to `?view=board` on identification, because a server action's response re-applies Next's own router
  state, which a shallow `replaceState` never told. The strip effect now runs after every render and
  is guarded by a ref plus the address itself, so it re-applies without costing a `replaceState` per
  live frame. Unit test added that restores the query and asserts it is cleaned again.
- [X] T149 **Cover it end to end** in `frontend/__test__/specs/event-admin.spec.ts`: an event 30 days
  out, a duration of "today" refused with 400, the stored duration untouched, and today's cell
  disabled in the calendar. Two fixtures had to change with the rule — `setLeaderboardWindow` in
  `__test__/support/staff.ts` now widens the event through the real API first (never the database),
  and the Go fixture's `setWindow` does the same to its row.

---

## Phase 3e: The mission page matches its design (FR-043, clarified 2026-09-16)

- [X] T151 **Redraw the mission page to nodes 548-1793 and 551-2139**:
  - `frontend/app/(leaderboard)/events/[slug]/leaderboard/mission/page.tsx` — the heading and a square
    back control above the card, at the BOARD's width (`max-w-250`), not the old reading column;
  - `frontend/components/visitor/points/mission-form.tsx` — one `bg-card` card holding the instruction
    against a crimson rule, two objective panels in `--highlight`, the link field with its icon
    inside, and the design's lit crimson outline for Submit;
  - `frontend/components/visitor/points/proof-slot.tsx` — a 100px drop target carrying its own state,
    cyan and dashed while empty, `--success` with a check and the file's name once attached; the
    label names the target for a screen reader, and the pink note never replaces the accessible
    "(required)".

  Every colour is a token (`--card`, `--highlight`, `--success`): the design's literals are what those
  tokens already hold in `leaderboard-theme`, and a hex here would be a second place to change them.
  Both component tests updated; `story-mission.spec.ts` passes unchanged — 12 scenarios — which is the
  point of asserting behaviour rather than markup.

---

## Phase 3f: The mission's accounts are configuration (FR-080, clarified 2026-09-16)

Both accounts the mission names were **literals in a component** — "@jive.expo" and
"@manjoindonesia" — on a product sold to more than one event, and so was the "Jive" in
"Must tag Jive and Manjo".

- [X] T152 **Migration 000056 + SCHEMA.md §15**: `event_social_media` gains a nullable `username`
  (stored without its `@`) and a `leaderboard` flag, with three rules the DATABASE holds — the
  handle's shape, a flag that cannot be set without one, and a **partial unique index** making at
  most one account per event the leaderboard's. Applied to both databases.
- [X] T153 **Carry them through the event domain**: queries, `SocialLinkDTO`, `SocialLinkRequest`
  (the `@` is stripped, not refused), and a constraint-NAME-aware mapping so the partial index's
  23505 answers "Another account is already the one the leaderboard uses" rather than the
  one-link-per-platform sentence. Six tests in `social_admin_test.go`.
- [X] T154 **Serve them to the visitor surface**: `LeaderboardSocialAccount` in the points domain
  (read in-domain, like `EventDates`, because the event provider answers for published events only),
  `PLATFORM_NAME` / `PLATFORM_INSTAGRAM_USERNAME` in `pkg/config` with working defaults, and a
  `mission.accounts` block on `/me`. Three tests in `mission_accounts_test.go`.
- [X] T155 **Compose the copy from them**: `mission-form.tsx` builds both labels, both hints and the
  "Must tag {event} and {platform}" note from the payload plus the event's own name; an event that
  has marked no account reads "our Instagram" and still asks for three proofs.
- [X] T156 **Let an organiser choose**: `social-links-card.tsx` gains the username field on the same
  row as Platform and URL, and a **switch** marking the account the leaderboard uses — disabled until
  there is a handle to name, with the API's 409 for a second one.
- [X] T157 **Cover it end to end** in `story-mission.spec.ts`: an event that marks an account through
  the real admin route sees it named on the mission, with Manjo's half from the environment; an event
  that has marked none sees "our Instagram" and three proofs.

---

## Phase 3g: The story link is only a link (FR-045, relaxed 2026-09-16)

- [X] T158 **Withdraw the Instagram-Story shape** from both validators — `normaliseStoryLink` in
  `backend/internal/points/story.go` and `frontend/schema/points/story.ts`. What remains is
  `http`/`https` and a host, so `javascript:` and `file:` are still refused. The message becomes
  "Please enter a valid link." everywhere it is fixed (spec, both contracts, both validators).
  **The duplicate key is unchanged for every link already stored**: normalising to `host + path`
  produces exactly what `"instagram.com" + path` produced, so nothing is re-keyed. Tests rewritten
  around what is now accepted rather than refused, in four places plus the acceptance scenario that
  used to assert the old rule.

---

## Phase 3h: Story Management matches its design (FR-065, FR-066, clarified 2026-09-16)

- [X] T159 **Extract the till's proof viewer** to `frontend/components/shared/proof-dialog.tsx` with
  its own test: every image rather than the first, a counter, captions where a set is mixed, and a
  shell while a caller mints its links. `tenant/receipt-dialog.tsx` becomes an adapter keeping spec
  027's vocabulary; the census entry moves with it.
- [X] T160 **Open the story proofs in that carousel**: `admin/story/proof-viewer-dialog.tsx` keeps the
  fetch-on-open and renders `ProofDialog` with captions — "Event account", "Platform account",
  "Story", none of which names an account, because the accounts are configuration now (FR-080).
- [X] T161 **Narrow the table to node 1244-5376**: Username, Email, Proofs, Link Story, Points, and a
  FROZEN delete. Time and Name go as columns and stay in the search. The three proof chips collapse to
  one — all three opened the same dialog, so two of them did nothing the first did not. The delete
  confirmation already matched node 1458-7567 and is unchanged.

---

## Phase 3i: One link check (clarified 2026-09-16)

- [X] T162 **Consolidate the browser's**: `frontend/lib/url.ts` exports `isLink` and `linkHost`, with
  its own test. It replaces `isStoryLink` in `schema/points/story.ts` and `isRenderableUrl` in
  `lib/social.ts` — the same rule under two names, one guarding a field and one guarding an `href` on
  a guest page — and `social-links-card.tsx`'s own `new URL(...)` host comparison.
- [X] T163 **Consolidate the API's**: `backend/pkg/weblink` (`Parse`, `Host`, and sentinels saying
  WHICH rule failed), replacing the same twelve lines in `internal/event/social.go`,
  `internal/points/story.go` and `pkg/config/config.go`. Each caller keeps its own wording: an admin's
  form, a visitor's field and a boot log are read by three different people. Five tests.

---

## Phase 3j: The carousel and the gap sentence (clarified 2026-09-16)

- [X] T164 **Centre the proof carousel**: every slide a fixed height with the image centred, so the
  picture's middle does not move between slides — and the arrows brought INSIDE the frame
  (`left-3`/`right-3`). shadcn hangs them 48px outside, which this dialog's `overflow-hidden` clipped
  away entirely, so a three-proof set looked like a one-proof set with a counter. The caption moved
  out of the slide, where it had been pushing the image off centre by half a line. Two tests pin both.
- [X] T165 **Count participants, live** (FR-025 reversed): the standing card reads "Need {rank − 1}
  more participants to claim 1st place!" from node 1680-9964, derived from the LIVE rank that
  `deriveStanding` recomputes on every frame — so being overtaken changes the sentence within FR-011's
  bound. The Top-20 sentence still counts points (FR-026: no rank below twenty). The card's own
  comment, which argued the opposite, is rewritten rather than deleted. Acceptance scenario 7 now
  asserts the sentence moving from "7" to "8" as somebody goes past.
- [X] T166 **Set the figure apart** as node 1680-9964 draws it: the count and its noun bold and in the
  foreground colour, the words around them in the pill's cyan, an up arrow leading. `progressCopy`
  returns a node rather than a string, and the sentence is wrapped in one `<span>` — the pill is a
  flex row, so each text run would otherwise become its own flex item and take the `gap`. The unit
  assertions now read the sentence THROUGH its bold part, which pins the emphasis and the wording
  together.

---

## Phase 3k: One animation, one podium, generic roles (clarified 2026-09-16)

- [X] T167 **Rename the proof roles**: `follow_event` / `follow_platform` / `story` on the wire, in
  both domains' code and in the seeded upload types (migration 000057 renames `code` and `name` for
  ids 4 and 5 — **the ids do not move**, since `uploads` rows point at them and object keys already
  carry their prefix). SCHEMA.md and the contract updated with it.
- [X] T168 **`frontend/hooks/useRowFlip.ts`** plus test — FLIP in thirty lines: measure, invert,
  animate, honour reduced motion. The only layout effect in the project, because an effect after
  paint would show the row in its new place for a frame first. Its arithmetic is asserted against
  stub nodes, since happy-dom reports every `offsetTop` as 0.
- [X] T169 **Rows that leave stay long enough to go**: `useRankTransition` gains `departing` and a
  `signature`. A promoted competitor is re-drawn at the rank they held, with the exit animation,
  until it finishes — before this, "left" was a move nothing could ever play.
- [X] T170 **Both tables use the hook**: `public-standings-list.tsx` and, through a new `rowRef` on
  `DataTable`/`ServerDataTable`, `admin/leaderboard/leaderboard-table.tsx`. The slide-in classes go
  where FLIP replaces them; the climb's brief light stays.
- [X] T171 **One podium**: `components/shared/leaderboard-podium.tsx` (+ test) draws the plinths for
  both consoles. It takes a `key` it never renders — the board's entry id, the console's email — so
  the "leave the email out" prop the old note feared does not exist, and the pencil arrives as an
  `action` the board does not pass. `admin/.../leaderboard-podium.tsx` keeps only the action and its
  dialog; `visitor/points/public-podium.tsx` keeps only the mapping.
- [X] T172 **`frontend/hooks/useChangedKeys.ts`** plus test — the podium's only movement: a name that
  changes scales and glows once, and a name that merely arrived does not.

---

## Phase 3l: A way out, and it asks first (FR-081, clarified 2026-09-16)

- [X] T173 **`frontend/components/shared/sign-out-button.tsx`** plus test — the icon, the dialog, and
  the caller's words. It is never a submit itself: the staff shells wrap it in their existing
  `<form action={logout}>` and the CONFIRMATION submits, so the POST the framework's origin check
  covers is unchanged while a mis-tap no longer ends a shift.
- [X] T174 **Every staff surface asks**: `layout/sidebar-shell.tsx` (console and Admin) and
  `operator/operator-header.tsx` (till, booth, gate). `staff-rbac.spec.ts`'s three sign-out flows go
  through the confirmation now, via one helper.
- [X] T175 **The board's own way out**: `services/points/visitor/forget-visitor.ts` deletes the
  per-event cookie and tells the API nothing — there is no session row to revoke. The control sits
  beside the chip, and its strings never call the identity a session (Principle XII).
- [X] T176 **The standing follows `recognised`, not the cache**: `initialData` re-seeds a query the
  moment its entry is removed, so emptying the cache put the forgotten visitor's standing straight
  back. Found by the test that asserts the board goes anonymous.
- [X] T177 **Acceptance scenario** in `visitor-leaderboard.spec.ts`: identify, forget through the
  confirmation, the board offers "COME JOIN US!" without a reload, and a reload proves it was the
  DEVICE that forgot.

---

## Phase 3m: The standing copy follows the design (FR-024, FR-027, changed 2026-09-17)

A recognised visitor with no points on a board of three read "1 more point to reach Top 20!" while
everybody ON the board read a count of people — the board had room, so the Top 20 was never the
race. And first place now reads node 1524-30067's own words. Done and verified 2026-09-17; recorded
here so the task list matches the tree.

- [X] T178 [US2] **Say node 1524-30067's first-place sentence**: `progressCopy` in
  `frontend/components/visitor/points/standing-card.tsx` returns "🏆 You're in 1st place! Keep it
  up!" for `defend`, with no arrow and no figure (FR-024). Unit test in `standing-card.test.tsx`.
- [X] T179 [US2] **Race a visitor who is not on a board with room left for first place** (FR-027):
  - `backend/internal/points/visitor_service.go` `standingOf`: fewer than 20 entries and the visitor
    absent → `GapFirst` with `gapTo(top[0].Points or 0, mine)`, still no rank. Tests
    `TestWithFewerThanTwentyOnTheBoardTheRaceIsForFirst` and
    `TestOnAnEmptyBoardFirstPlaceIsOnePointAway` in `standing_test.go`; the `top20` expectation in
    `visitor_identify_test.go`'s `TestATicketTheGateHasNotScannedIsStillRecognised` became `first`/`1`.
  - `frontend/lib/points/standing.ts` `deriveStanding` mirrors it and returns `ahead` — `rank − 1` on
    the board, `entries.length` off a board with room, absent below a full one (FR-026).
  - `StandingCard` takes `ahead` instead of `rank`; `ahead < 1` (an empty board) or absent falls back
    to "Need {X} more points to claim 1st place!". `leaderboard-experience.tsx` passes `derived.ahead`.
  - Docs: data-model.md §3.3, contracts/frontend.md §7, contracts/http-api.md `/me` rules,
    quickstart.md step 4.
- [X] T180 [US2] **Acceptance** in `frontend/__test__/specs/visitor-leaderboard.spec.ts`: the leader
  scenario asserts the new sentence, and the zero-points scenario asserts "Need 3 more participants
  to claim 1st place!". Both seen RED against the unfixed build first; the whole file then passed,
  25 of 25, scoped.

---

## Phase 3n: Admission puts a visitor on the board (FR-007–FR-009, FR-011, clarified 2026-09-17)

**Goal**: a visitor the gate admits is a participant at 0 points — on the public Top 20 when they
rank inside it, and in the staff table's podium, pager and search always.

**Independent test**: three scorers; register a fourth holder and admit them through the real gate
with no points; identify as them → "Rank 4", "YOU", "Need 3 more participants to claim 1st place!".
Admit a fifth → they appear as #5 within 5 seconds without a reload. With twenty already on the
board, a newly admitted holder appears in the staff table and nowhere on the public board.

**What the code does today, verified 2026-09-17:**

- **Membership is the ledger's.** `SumLedgerByEmail` and `RankLedgerPage` in
  `backend/internal/points/queries/points.sql` group `visitor_point_ledger`, so nobody without an
  entry exists. The points domain's SQL already reads `attendees`, `ticket_types` and `orders`
  in-domain (`RankLedgerPage`'s handle LATERAL), so reading `tickets` there has precedent.
- **Nothing tells points about an admission.** `MarkUsed` and `MarkUsedAtGate` in
  `backend/internal/ticket/service.go` invalidate the attendee list and stop. The shape for a
  cross-domain signal already exists: `event.LeaderboardNotifier`, satisfied by
  `leaderboardNotifierAdapter` in `backend/cmd/api/adapters.go`.
- **The cached `Top` is wrong for large ties.** `RedisRanking.Top` reads `limit+1` members by
  score, then re-sorts by time. That survives one tie across the boundary, but not hundreds of
  people on 0: which of them make the cut is decided by Redis's member order, not by admission
  time.
- **The two sorts disagree about a missing time.** Go's `sortStandings` puts a zero `LastAt`
  FIRST (zero is before everything) and breaks ties by email. The cache's `sortRanked` puts it
  LAST and has no email tie-break. No row carried a zero time until now.
- **The Go fixture's holder is already admitted.** `newFixture` seeds `ada@example.com` with a USED
  ticket and a NULL `validated_at`. Once this lands, ada ranks at 0 in every points test that does
  not credit her.
- **No write path takes a ticket from USED to REVOKED today** (no such statement in any
  `queries/*.sql`). The query's status filter covers one if it is ever added; the cache would keep
  that person until its TTL or the next reconciliation.

### Gate — before any code

- [X] T181 **Reconcile the ranking rule with Constitution Principle XI.** Its bullet "Rankings
  derive from the ledger … no ranking may be presented that the ledger cannot reproduce"
  (`.specify/memory/constitution.md`, Principle XI) is contradicted by a participant who has no
  ledger entry. Take it to the maintainer through `/speckit-constitution`: the amendment this phase
  needs says a ranking's **points** derive from the ledger and its **membership** from the ledger
  plus the gate's admission record in `tickets`. Both are authoritative in PostgreSQL, and the cache
  holds neither authoritatively. Per AGENTS.md, an amendment updates PRD.md, ARCHITECTURE.md and
  SCHEMA.md in the same change. **If the amendment is declined, stop: this phase does not ship.**

  **Done 2026-09-17 — Constitution v9.0.0 (MAJOR).** Principle XI's bullet is now "Rankings derive
  from PostgreSQL: points from the ledger, membership from the ledger and the gate", with two MUSTs
  this phase must honour: reading the admission record never writes a ledger entry or moves a
  balance, and the admission signal is OPTIONAL to `ticket` — T195's `WithAdmissionNotifier` with
  no notifier must admit exactly as before, which T184 already asserts. Principle VII now admits an
  admission adding a member at zero in place, and requires the rebuild and the reconciliation to
  read both records (T190, T191). PRD.md, ARCHITECTURE.md and SCHEMA.md updated in the same change.

### Tests for Phase 3n — write first, SEE THEM FAIL

- [X] T182 [P] [US1] **Ledger-path ranking tests** in `backend/internal/points/ranking_test.go`.
  Add a helper `seedAdmitted(t, email string, at *time.Time)`: `testsupport.SeedAttendee` and
  `testsupport.SeedTicket(…, "USED")` on the fixture's event, then set `tickets.validated_at` to `at`
  (NULL when nil). Go-tier seeding, as `newFixture` already does. Then:
  - `TestAnAdmittedHolderOnNoPointsIsAParticipant`: bo credited 100 → `[bo 100, ada 0]`.
  - `TestZeroPointParticipantsRankByEarliestAdmission`: three admitted at t1 < t2 < t3 plus the
    undated fixture holder → t1, t2, t3, then the undated one (FR-009).
  - `TestAnAdmissionOutsideTheWindowStillCounts`: window set, admitted the day before it opens →
    listed at 0.
  - `TestAHolderTheGateHasNotAdmittedIsNotAParticipant`: the `notAdmitted` fixture → empty ranking.
  - `TestAnAdmittedTicketWithNoAddressIsNotListed`: an attendee seeded with email `""`, USED → absent
    (FR-008 says "an **email** holding a ticket"; a placeholder key joins only by scoring, as today).
  - `TestAZeroTotalFromMovementsTiesWithAdmissionsByTime`: credit +50 then −50, plus an admission
    before and after → ordered by those instants.
  - Extend `TestTheLedgerFallbackReturnsTheSameOrderAsTheCache` with an undated participant and
    three dated zero-point participants.
- [X] T183 [P] [US1] **Cache tests** in `backend/pkg/cache/ranking_test.go` (miniredis):
  - `Admit` adds a member at score 0 with its time, and does nothing to a window that is not
    materialised.
  - `Admit` is idempotent and never touches an existing member's score or time (NX on both). It
    admits regardless of the window's dates.
  - `Top(20)` over 30 members tied at 0 returns the 20 earliest, and a member with no time sorts
    last.
  - `sortRanked` breaks an exact tie on email, matching `sortStandings`.
  - `Page` across the tie boundary returns the right rows.
- [X] T184 [P] [US1] **Ticket-domain tests** in `backend/internal/ticket/admission_notifier_test.go`
  (one file of their own rather than spread across `gate_test.go` and `service_test.go`), with a
  recording `AdmissionNotifier`. After a successful `MarkUsedAtGate`, and
  after a successful `MarkUsed`, it is called once with the ticket's event, code and stored
  `validated_at`. It is not called for a refusal, a second scan, a revoked ticket or a lost race. A
  service with no notifier still admits.
- [X] T185 [P] [US1] **Projection tests** in `backend/internal/points/ranking_projection_test.go`:
  `Service.RecordAdmission` admits into the all-time ranking once when no duration is set, and into
  both all-time and the set duration when one is. It announces the email on the live hub. It skips a
  blank or placeholder key. A failing `Admit` is logged, never returned, and the announce still
  happens. `recordingRanking` gains an `admits` slice.
- [X] T186 [P] [US2] **Standing test** in `backend/internal/points/standing_test.go`:
  `TestAnAdmittedVisitorOnNoPointsHasAPlace` — bo 100, ada admitted and uncredited → rank 2,
  `GapFirst` 100. The two tests T179 added are about a visitor NOT on the board, so they move onto
  `notAdmitted` fixtures.
- [X] T187 [US1] **Acceptance: the visitor board** in
  `frontend/__test__/specs/visitor-leaderboard.spec.ts` (spec.md US2 scenario 12). Arrange only
  through the real API: `scoredBoard(…, 3)`, register a holder, `admitHolder` through the gate.
  - Identify → "Rank 4", "YOU", "Need 3 more participants to claim 1st place!", and their handle in
    the list at `0`.
  - Register and admit a second holder with the page open → they appear as #5 within 5 s and the
    page never reloaded (the `__notReloaded` pattern).
  - **The Top-20 cap (FR-007)**: `scoredBoard(…, 20)`, admit a 21st holder → their handle appears
    neither on the page nor in `/api/leaderboard/:id`'s response. Give it `test.setTimeout(180_000)`,
    like the other twenty-plus boards.

  Confirm the existing zero-points scenario still reads "Need 3 more participants" — its holder is
  never admitted.
- [X] T188 [US1] **Acceptance: the staff board** in `frontend/__test__/specs/event-admin.spec.ts`,
  describe "An admin runs the leaderboard". A holder admitted through `admitHolder` with no points is
  in the ranking at 0, found by the table's search, and counted in `total`. Two admitted in order
  rank in that order.

### Implementation for Phase 3n

- [X] T189 [US1] **Record the decision** as **R26** in `specs/029-visitor-leaderboard/research.md`.
  Cover: membership = ledger ∪ admitted emails, read in-domain; the undated admission as a zero time
  sorting last in BOTH sorts; the cache's `Admit`; the boundary-tie read and its cost (one HMGET per
  tied member per board read, bounded by the public broadcaster's one read per second); the ticket →
  points notifier through `cmd/api`; addressless tickets excluded; no revoke path today. In
  `data-model.md`, §3.3's `top` input becomes "the ranking over participants". Add §3.7
  **Participant**: an email with an in-window ledger entry, or holding a USED ticket at the event;
  points = in-window `SUM(delta)` or 0; tie instant = last in-window movement, else earliest
  `validated_at`, else none.
- [X] T190 [US1] **Query the participants** in `backend/internal/points/queries/points.sql`, then
  `cd backend && sqlc generate`:
  - Add `RankingTotals :many`. It starts from `SumLedgerByEmail`'s body as a `ledger` CTE and adds:
    ```sql
    admitted AS (
        SELECT lower(trim(a.email)) AS email, MIN(t.validated_at) AS admitted_at
          FROM tickets t
          JOIN attendees a     ON a.id = t.attendee_id
          JOIN ticket_types tt ON tt.id = a.ticket_type_id
         WHERE tt.event_id = @event_id
           AND t.status_id = (SELECT id FROM master_ticket_status WHERE name = 'USED')
           AND NULLIF(trim(a.email), '') IS NOT NULL
         GROUP BY 1
    )
    ```
    It returns `ledger` rows plus `admitted` rows with no `ledger` match, as
    `(email, 0::numeric, admitted_at)`. `last_at` is nullable, since `MIN` ignores NULLs and is NULL
    only when every admission is undated.
  - Give `RankLedgerPage`'s `totals` CTE the same union, and order `ranked` by
    `total DESC, last_at ASC NULLS LAST, email ASC`.
  - **Leave `SumLedgerByEmail` alone**: `TotalsByEmail` rebuilds balances from it, and a balance row
    for someone who never scored would be invented data.
- [X] T191 [US1] **Read them** in `backend/internal/points/repository.go`: `TotalsByEmailWithTimes`
  calls `RankingTotals` and maps a NULL `last_at` to the zero `time.Time`. The `RankLedgerPage` row
  mapping in `LeaderboardView` (`ranking.go`) takes the same nullable. Then in `ranking.go`:
  `sortStandings` sorts a zero `LastAt` after every dated one, before the email tie-break, matching
  `sortRanked`.
- [X] T192 [US1] **Admit into the cache** in `backend/pkg/cache/`:
  - `ranking.go`: `Ranking.Admit(ctx, w Window, email string, at time.Time) error`, documented as
    window-agnostic, plus a `NoOpRanking.Admit`.
  - `ranking_redis.go`: an `admitScript`. Return when the marker is absent; otherwise
    `ZADD z NX 0 email` and `HSETNX t email <micros>`. ~~`Materialise` writes nothing to `t` for a
    zero `LastAt`.~~ **Not needed**: a zero `LastAt` already round-trips as its (negative) microsecond
    value and reads back as the zero time, which `sortRanked` ranks last —
    `TestAnUndatedMemberMaterialisesAndSortsLast` passed before any change and now pins it.
  - `Top`: when the member at `limit` shares the boundary score, add every member at that score
    (`ZRANGEBYSCORE z s s`) before `withTimes`, and dedupe.
  - `sortRanked`: add the email tie-break.
- [X] T193 [US1] **Carry `Admit` through the port**: the `points.Ranking` interface in
  `backend/internal/points/service.go`, `pointsRankingAdapter.Admit` in `backend/cmd/api/adapters.go`
  (via `windowOf`), and the test doubles `noRanking` (`repository_test.go`) and `recordingRanking`
  (`ranking_projection_test.go`).
- [X] T194 [US1] **`Service.RecordAdmission(ctx, eventID uuid.UUID, email string, at time.Time)`**
  in a new `backend/internal/points/admission_projection.go` (telemetry through the existing
  `observeProjection(admittedAt)`, the interval every award path reports):
  - canonicalise the email; return on a blank or `IsPlaceholderEmail` key;
  - read `s.repo.Settings` for the duration;
  - `Admit` into the all-time ranking, and into the duration when one is set — the same two-key
    rule and comment shape as `project`;
  - report a failure through `projectionFailed` and the log, never to the caller;
  - `s.announce(eventID, email)`.

  No transaction is open here, so there is nothing to defer.
- [X] T195 [US1] **Tell points about an admission** from `backend/internal/ticket/`:
  - Declare `AdmissionNotifier { Admitted(ctx context.Context, eventID uuid.UUID, ticketCode string, at time.Time) }`
    and `WithAdmissionNotifier` on `Service`, in the shape of `event.LeaderboardNotifier`.
  - Change `MarkTicketUsed` in `queries/ticket.sql` from `:execrows` to
    `:one … RETURNING validated_at`, then `sqlc generate`. `Repository.MarkUsed` returns
    `(applied bool, admittedAt time.Time, err error)`, with `pgx.ErrNoRows` meaning not applied.
  - In `MarkUsed` and `MarkUsedAtGate`, after `invalidateLists`, call the notifier when attached,
    with `detail.EventID`, the code and `admittedAt`.
  - Update every caller and test double of `Repository.MarkUsed`.
- [X] T196 [US1] **Wire it** in `backend/cmd/api/`:
  - `adapters.go`: `pointsAdmissionAdapter{tickets *ticket.Service; points *points.Service}`.
    `Admitted` resolves the holder with `tickets.Holder(ctx, code)` and calls
    `points.RecordAdmission(ctx, eventID, points.CanonicalEmail(h.AttendeeEmail), at)`; a lookup
    error is logged and dropped.
  - `main.go`: `ticketSvc.WithAdmissionNotifier(pointsAdmissionAdapter{…})` right after `pointsSvc`
    is built (~line 690), with a comment like the prefix notifier's.
  - `architecture_test.go` must still pass unchanged.
- [X] T197 [US1] **Make the points package agree with its fixture**: run
  `cd backend && ./scripts/test.sh ./internal/points/ ./pkg/cache/ ./internal/ticket/ ./cmd/api/ -count=1`
  with no acceptance run in progress. For each failure caused by ada now ranking at 0, decide
  whether her presence is the point (update the expectation) or noise (use `notAdmitted`). Expect
  it in `ranking_test.go` (`TestAnEmptyRankingIsEmptyRatherThanAnError` among others),
  `leaderboard_page_test.go`, `leaderboard_window_test.go`, `public_board_handler_test.go`,
  `repository_test.go` and `username_reset_test.go`. Never delete a test to get green.
- [X] T198 [P] [US1] **Frontend truth-in-comments and a 0 row**: `frontend/types/points/visitor.ts`
  (~41) says "Empty for a window with no points yet"; it becomes "empty until someone is admitted or
  scores". Add a case rendering an entry on `"0"` to
  `frontend/components/visitor/points/public-standings-list.test.tsx`, and to
  `frontend/components/admin/leaderboard/leaderboard-table.test.tsx`. No component change is
  expected; if one is needed, it is a finding, recorded on this task.
- [X] T199 [US1] **Sweep the specs that admit AND read a leaderboard**, scoped, one at a time:
  `attendance-overview`, `booth-awards`, `booth-management`, `event-admin`, `point-settings`,
  `story-mission`, `tenant-pos`, `user-management`, `visitor-leaderboard`. An assertion that assumed
  an admitted, unscored holder is absent (row counts, `total`, "#1 is …", an empty board) is updated
  to the new rule — through the real API, never by un-admitting in the database. Record each change
  on this task.

  **Run 2026-09-17: 149 passed, 7 failed** across the nine files, every failure an admitted holder now
  on a board the scenario expected empty. Changed:
  - `event-admin.spec.ts` "excludes a movement that falls outside the window" — the movement is still
    excluded; the board now holds the admitted holder at 0 instead of nothing.
  - `event-admin.spec.ts` "pushes the new podium to an open stream when a sale commits" — no longer
    arranged through `eventAdmin` (which admits at once). The page opens on an EMPTY board, so the
    "subscribed even while empty" regression is still exercised; the gate then admits the holder and
    the podium arrives LIVE at 0, and the sale moves it to 50.
  - `visitor-leaderboard.spec.ts` `watchedBoard` (five FR-132 scenarios) — the read that builds the
    cached ranking now expects the admitted holder at `[0]` rather than `[]`.

  `attendance-overview`, `booth-awards`, `booth-management`, `point-settings`, `story-mission`,
  `tenant-pos` and `user-management` passed unchanged. Re-run of the seven plus the three new
  scenarios: 10 passed.
- [X] T200 [P] **Docs**: `contracts/http-api.md` — the board's `entries` and the staff leaderboard
  include zero-point participants. `quickstart.md` §2 gets "admit a holder with no points → on the
  board at 0 within 5 s", and step 4 notes that an admitted visitor has a place. `handoff.md` — add
  the behaviour change, and name the cache change (`Admit`, the boundary-tie read) as the reason the
  `E2E_CACHE_ENABLED=false` whole-suite run matters for this branch.
- [X] T201 **Gates**, in this order and never overlapping:
  - `cd frontend && bun run lint --max-warnings=0 && bun run typecheck && bun run test:unit`;
  - `cd backend && ./scripts/test.sh ./...`;
  - `cd frontend && bun run test:e2e -- specs/visitor-leaderboard.spec.ts specs/event-admin.spec.ts`
    plus every file T199 changed, after killing 3100/8100/8101/8102.

  **A scoped pass is not the acceptance gate.**

  **Run 2026-09-17**:
  - frontend lint clean at `--max-warnings=0`, typecheck clean, `test:unit` 2586 pass with lines
    94.95% and functions 89.33%;
  - `./scripts/test.sh ./...` — 23 packages ok, none failing;
  - `visitor-leaderboard.spec.ts` + `event-admin.spec.ts` — **78 passed, 2.3m**, header
    `cache: on | throttle rig: on | main api throttling: OFF`. The other seven files T199 swept passed
    earlier the same day against the finished backend.

  One Go test, `TestAnUnsetBoundNeverRefuses`, failed once in the first package run while seven
  others were failing for the fixture reason, then passed alone, five times in a row, and in both full
  runs after. Recorded rather than dismissed; it did not recur.

---

## Phase 11: The standing counts points again, and a known device skips the onboarding (2026-09-21)

Node `933-3173` draws the standing pill with the POINTS gap, withdrawing node `1680-9964`'s
participant count that T179/T180 adopted. Frontend only — `standingOf` has always sent
`GapFirst.Points`, so no Go change and no migration.

- [X] T202 [US2] **Both sentences count points, in one shape** (FR-025, FR-026, node 933-3173):
  - `standing-card.test.tsx` first: the four participant assertions become
    `Need {X} points more to claim 1st place!` and the two Top-20 ones
    `Need {X} points more to reach Top 20!`, with the bold part `{X} points`. Seen RED — five
    failures, each on the bold text still reading `{X} more points`.
  - `standing-card.tsx` `progressCopy` drops the `ahead` parameter and the participant branch; both
    non-`defend` kinds render `Need <Figure>{X} points</Figure> more to …`. The empty-board special
    case goes with it: `gapTo` already floors at 1, so nothing else needs to know.
  - `leaderboard-experience.tsx` stops passing `ahead`.
- [X] T203 [US2] **Remove the count nothing reads** (refactor, green throughout): `ahead` off
  `DerivedStanding` and off both `deriveStanding` returns, plus its assertions in `standing.test.ts`.
  FR-026 is still enforced by `rank` being absent, which is what the chip reads.
- [X] T204 [US2] **A recognised device skips the onboarding** (FR-003, changed 2026-09-21):
  - `leaderboard-experience.arrival.test.tsx` first — a NEW file, which also takes the three arrival
    tests (the hold, intro → onboarding → board, reduced motion) out of
    `leaderboard-experience.test.tsx`, where they were the only ones that drive the stage machine:
    with `initialStanding`, advancing the hold lands on `LEADERBOARD` and never renders
    `How to Earn Points`. Seen RED.
  - The hold's effect hands over to `recognised ? "board" : "onboarding"`, with `recognised` in the
    dependencies. Nothing can flip it mid-intro: the controls that do live on the board, and
    `?identify=1` never arrives without `?view=board`.
- [X] T207 [US2] **The gap and the total come from the LIVE entry, not the read** (defect found in
  review, 2026-09-21):
  - `standing.test.ts` first: `deriveStanding(TWENTY, "entry-8", "300")` — a board that has the
    visitor on 1300 and a `/me` read that still says 300 — must answer 2000 − 1300, and must report
    1300 as the total. Seen RED at `points: '1700'`, which is the leader's 2000 less the stale 300.
  - `leaderboard-experience.test.tsx`: a frame that moves the visitor's OWN total is an
    INVALIDATION, so the entries land a round trip before the fresh `/me` does. The card and the
    pill must follow the frame, not wait for the refetch. Seen RED.
  - `deriveStanding` resolves `own` first and derives everything from `own?.points ?? ownPoints`;
    `DerivedStanding` gains `points`, which the experience writes into `live` beside `rank` and
    `gap`. Off the board the read is still the only source — the twenty rows cannot carry a total
    for somebody absent from them (FR-007), which is why `/me` is re-read there at all.
  - The `still owes one point when level with the leader` fixture was corrected in the same step: it
    passed `TWENTY`, where second holds 1900, with an `ownPoints` of "2000", and was level with the
    leader only because the distance was measured from the argument.
  - **No acceptance scenario.** The defect is a one-round-trip window; an e2e assertion with FR-011's
    five-second bound passes against the unfixed code because the refetch lands in ~100 ms, and the
    only way to hold the window open is to intercept the app's own `/me` route — substituting the
    real API, which this suite does not do for anything but the payment provider. A regression test
    that cannot be seen red proves nothing (Notes, above), so it is pinned at the tier that can hold
    the world still.
- [X] T205 **Acceptance** in `frontend/__test__/specs/visitor-leaderboard.spec.ts`:
  - the seven copy assertions take the new sentences, computed from each fixture's own totals;
  - the reload scenario asserts the standing arrives with NO press and no `How to Earn Points`;
  - the overtake scenario is re-aimed: the sentence no longer moves when #9 goes past — neither total
    moved — and a new step moves it by having the LEADER earn 300, which is what FR-025's liveness
    now means.
- [X] T206 [P] **Docs**: `spec.md` FR-003, FR-025, FR-026, FR-027, the design-deviation table, edge
  cases, acceptance scenarios 7/8/10/11/12 and a 2026-09-21 clarification session;
  `contracts/frontend.md` §7; `data-model.md` §3.3; `quickstart.md` steps 3 and 4.
  - *(Completed 2026-09-21, second pass.)* Three statements of the OLD rule survived the first pass
    and contradicted the FR-003 they were amended alongside: **FR-002** and **acceptance scenario 1**
    both still required the onboarding of every viewer, and **assumption A-10** still asserted the
    two stages were shown "for recognised and unrecognised viewers alike" — the precise proposition
    FR-003 forbids. `frontend/AGENTS.md`'s client-component census still described the stage machine
    as "intro → onboarding → board" for everybody; the census check verifies the FILES, not the
    reasons, so nothing caught it.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: documents that must change with the code, the final quality gates, and the maintainer
handoff.

- [X] T134 [P] **Update `ARCHITECTURE.md`**:
  - document the `(leaderboard)` route group beside the audience route groups, and why it is separate
    (research R1);
  - add `components/visitor/points/` and `components/admin/story/` to the audience-directory table
    (~690-704);
  - document the public leaderboard stream as a single-process fan-out (research R9).
- [X] T135 [P] **Add dated pointers to spec 029** in `specs/028-event-rbac-visitor-points/spec.md`:
  - FR-169's final sentence and its clarification ("Can a prefix change affect previous lists? → NO")
    → superseded by spec 029 FR-037;
  - FR-093 → credentials are also minted for visitors (spec 029 FR-052);
  - FR-104 and Key Entities → four sources;
  - FR-218 → Story Management is now rendered;
  - FR-221 → "Story" is now rendered;
  - the proof and banner upload requirements → compressed per spec 029 FR-076.

  Do not rewrite spec 028's decisions in place; add the pointers.
- [X] T136 [P] **Review the census** in `frontend/AGENTS.md`: every new or moved client file has a real
  capability note, with no `TODO` or `REVIEW` left, and the operator section no longer lists the success
  modal. `bun run census` passes.
- [X] T137 [P] **Reconcile the env documentation**: `backend/.env.example` and the deployment docs
  (`docker-compose.yml` API env, ~194-216) list `VISITOR_TOKEN_SECRET` and the four
  `RATE_LIMIT_VISITOR_*` / `RATE_LIMIT_LEADERBOARD_STREAM_*` surfaces with their shipped defaults, and
  document the blast radius of disabling each at its switch (Principle IX).
- [X] T138 **Run the frontend gates**: `cd frontend && bun run lint --max-warnings=0 && bun run census &&
  bun run build:check && bun run test:unit`, all green, with no new entry in
  `eslint-rules/untested-baseline.json` `modules`.
- [X] T139 **Run the Go gate**: `cd backend && ./scripts/test.sh ./...`, green — with no acceptance run
  in progress.
- [X] T140 **Run every spec file this feature added or changed**, scoped:
  `cd frontend && bun run test:e2e -- specs/visitor-leaderboard.spec.ts specs/story-mission.spec.ts
  specs/event-admin.spec.ts specs/admin-event.spec.ts specs/operator-scan.spec.ts specs/rate-limit.spec.ts
  specs/guest-purchase.spec.ts`.

  First kill anything listening on 3100, 8100, 8101 and 8102, and confirm the log shows
  `[api-throttle]` lines.

  **Run 2026-09-16: 171 passed, 2 skipped, 5.5m**, header reading
  `cache: on | throttle rig: on | main api throttling: OFF`, with `[api-throttle]` lines present. The
  two skips are `rate-limit.spec.ts`'s "With throttling off, nothing is refused" pair, which run only
  under `E2E_RATE_LIMIT_ENABLED=false` — the maintainer's run in T142. **A scoped pass is evidence
  about this feature and nothing else; the acceptance gate is NOT reported as passed.**
- [ ] T141 **Walk through [quickstart.md §3](./quickstart.md)** manually, steps 1–8, including step 8
  (unset secret → board works, identification unavailable).

  **Left OPEN deliberately, and it is a HEADED check** — the same standing spec 028 left its three
  manual walk-throughs in. What has been done (2026-09-16):
  - **Step 3's address was stale and is fixed**: it said "Open `/leaderboard`", which stopped being a
    route on 2026-09-16 (FR-001).
  - **Step 8 was performed by hand** against an API started with no `VISITOR_TOKEN_SECRET`: the board
    answered 200 with entries, the stream stayed open, identification answered 503/503002. Recorded
    in the quickstart beside the step.
  - **Steps 1–7 are driven end to end by T140's run** — intro→onboarding→board, identification, the
    mission with a PNG that arrives in the store as JPEG, the live prefix change, a chosen name
    surviving it, Story Management's delete and its compensating entry.

  What is OWED is the part no suite can assert: a human looking at the screens on a phone-sized
  viewport and agreeing they are the design.
- [X] T142 **Hand off to the maintainer**. State in the PR description that only scoped specs were run,
  and request the whole-suite runs that verify the kill switches:
  - default;
  - `E2E_CACHE_ENABLED=false`;
  - `E2E_RATE_LIMIT_ENABLED=false`.

  **Do not describe the acceptance gate as passed.**

  Written as [handoff.md](./handoff.md) — the PR description, ready to paste. Nothing is committed
  and no PR is opened: that is the maintainer's call, and this branch has not been asked to push.

---

## Dependencies & Execution Order

### Phase dependencies

| Phase | Depends on |
|---|---|
| Phase 1 — Setup | Nothing. **T001 gates everything.** |
| Phase 2 — Foundational | Phase 1. **Blocks every user story.** |
| Phases 3–9 — User stories | Phase 2 (details below) |
| Phase 3m — Standing copy | US2. **Done** |
| Phase 3n — Admission on the board | US1, US2 and Phase 3m. **T181 gates the whole phase**; then T182–T188 (tests, RED) before T189–T196; T197–T201 last, in order |
| Phase 10 — Polish | All stories in scope |

### User story dependencies

| Story | Depends on | Why |
|---|---|---|
| **US1** (P1) | Phase 2 only | The MVP |
| **US2** (P1) | Phase 2 | Its UI mounts inside US1's `leaderboard-experience.tsx` and page, so build US1 first. The backend (T051–T057) is independent of US1 |
| **US3** (P1) | Phase 2 plus US2's identity plumbing (T056 `MissionState`, T059, T060, T066) | The mission page requires a recognised visitor. The backend submit path (T071–T079) depends only on Phase 2 |
| **US4** (P2) | Phase 2 | End-to-end it needs submissions to exist, so US3's backend (T076–T079), or arrange them via T093 |
| **US5** (P2) | Phase 2 | Backend independent; the dialog hangs off US2's chip (T062, T066) |
| **US6** (P2) | Phase 2 only | Backend and prefix form are independent of every other story. Its e2e scenario reads the public board (US1) and sets a chosen name through the US5 endpoint |
| **US7** (P3) | Phase 2 and US5's table queries (T113) | T113 lets a chosen name exist; its e2e uses the admin leaderboard, which already exists |

### Within each story

**Tests → queries → service → routes → frontend plumbing → components → page → census/route-modes →
acceptance.**

### Shared-file serialization

These tasks edit a common file, so run them in ID order rather than in parallel:

- `backend/internal/points/queries/points.sql` — T011, T014, T023, T055, T076, T100, T113, T129, T190
- `backend/cmd/api/main.go` — T018, T019, T035, T057, T079, T102, T115, T125, T129, T196
- `backend/cmd/api/adapters.go` — T193, T196
- `backend/internal/points/ranking_test.go` — T182, T197
- `backend/internal/points/ranking_projection_test.go` — T185, T193
- `backend/pkg/cache/ranking_redis.go` — T192 (after T183)
- `backend/internal/points/visitor_handler.go` — T021, T035, T057, T079, T115
- `frontend/__test__/specs/visitor-leaderboard.spec.ts` — T049, T069, T120, T127, T133, T180, T187, T199
- `frontend/__test__/specs/event-admin.spec.ts` — T188, T199
- `frontend/__test__/specs/story-mission.spec.ts` — T094, T111
- `frontend/components/visitor/points/leaderboard-experience.tsx` — T044, T066, T118
- `frontend/AGENTS.md` census — T048, T067, T083, T092, T110, T119, T136

---

## Parallel Examples

### Phase 2

```text
T012 ledger_author_test.go · T013 objectstore types · T015 apperr codes · T016 ticket reads
T018 running-events read · T024 api.ts visitorToken · T025 lib/server/visitor.ts
T026 useRankTransition key · T027 types/points/visitor.ts · T028 speakable codes
```

### User Story 1

```text
Tests:       T030 public_board_handler_test.go · T031 public_board_test.go · T032 useVisitorLeaderboard.test.ts
Components:  T039 leaderboard-intro · T040 earn-points-onboarding · T041 public-podium
             T042 public-standings-list · T043 leaderboard-header
Handlers:    T036 board route handler · T037 stream route handler
```

### User Story 2

```text
Tests:       T051 standing_test.go · T052 visitor_identify_test.go · T053 mission_state_test.go · T054 me route.test.ts
Frontend:    T058 visitor schema · T059 identify-visitor action · T060 me route handler
Components:  T061 identify-dialog · T062 visitor-chip · T063 standing-card
             T064 event-end-countdown · T065 mission-banner
```

### User Story 3

```text
Tests:       T071 story_link_test.go · T072 story_submit_test.go · T073 story_concurrency_test.go
             T074 no_visitor_pii_test.go · T075 compress-image.test.ts
After T080:  T081 upload-proof.ts · T082 upload-brand-asset.ts
Frontend:    T084 story schema · T085 mint-story-uploads action · T086 submit-story action · T088 proof-slot
```

### User Story 4

```text
Tests:       T098 story_reversal_test.go · T099 story_management_test.go
Frontend:    T104 proofs route handlers · T105 reverse-submission action · T106 proof-viewer-dialog
```

### Phase 3n (after T181)

```text
Tests:       T182 ranking_test.go · T183 pkg/cache/ranking_test.go · T184 ticket gate/service tests
             T185 ranking_projection_test.go · T186 standing_test.go
Then:        T187 visitor-leaderboard.spec.ts → T188 event-admin.spec.ts (both read the same rig; serial)
Impl:        T190 → T191 (points SQL, then its reader) · T192 cache (independent) · T195 ticket domain
             T193, T194 after T192 · T196 after T193–T195 · T198 frontend any time
```

---

## Implementation Strategy

### MVP first

1. **Phase 1**, with T001's spike proven, then **Phase 2**.
2. **US1** — the public live Top 20. **STOP and validate** with T049/T050. This is already demoable on a
   venue screen.
3. **US2** — personal standing. Together, US1 plus US2 are the visitor-facing MVP.

### Incremental delivery after the MVP

| Step | Delivers |
|---|---|
| US3 | Visitors can earn; every upload is compressed |
| US4 | Staff can correct abuse. **Ship US3 and US4 together in production**: US3 alone ships an unverified point source with no remedy but raw adjustments |
| US6 | Can land any time after Phase 2; it is independent. **Lands early if an organiser needs to fix a prefix mid-event** |
| US5 | Chosen usernames |
| US7 | Staff reset of chosen usernames |
| Phase 3n | Admission is membership. **Not before T181's constitution decision**, and ship its cache change (T192) with its ledger change (T190–T191) — either alone makes the cached and fallback rankings disagree |
| Phase 10 | Docs and gates, then the maintainer handoff |

### Parallel team strategy (after Phase 2)

| Developer | Stream |
|---|---|
| A | US1, then US2 (frontend-heavy, shares `leaderboard-experience.tsx`) |
| B | US3 backend (T071–T079), then US4 |
| C | US6, then US5 and US7 backend, then compression (T080–T082) |

---

## Notes

- `[P]` means a different file and no unfinished dependency. Shared files are listed under
  "Shared-file serialization".
- **A test that is inverted or added for a changed behaviour must be seen RED first.** That applies to
  T121 above all: a regression test never seen failing proves nothing.
- Commit after each task or logical group. Every migration commit carries its `SCHEMA.md` change:
  T007 with T008; T103 and T130 seed permissions only.
- The acceptance gate is the maintainer's whole-suite run in both cache and both throttle modes. Scoped
  green is evidence about this feature only.
