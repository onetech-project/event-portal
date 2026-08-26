---

description: "Task list for spec 024 — Event Social Media Links"
---

# Tasks: Event Social Media Links

**Input**: Design documents from `/specs/024-event-social-media/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/)

**Tests**: Test tasks below are **not** the template's optional tier. Three things make them
binding here: AGENTS.md requires the Go and Vitest tiers where they already apply, Principle VIII
makes `e2e/` an acceptance gate, and [research.md](./research.md) D5 established that the cache
tests in particular guard failures that are **invisible without them** — a surface that never
populates and one that works perfectly return identical data.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

## Path Conventions

Web app: `backend/` (Go modular monolith), `frontend/` (Next.js App Router), `e2e/` (Playwright).

---

## Phase 1: Setup & Governance Gate

**Purpose**: Open the constitution gate and land the schema. Nothing else may start until T001
passes — writing the cache `Family` constant before the amendment lands is out of order.

- [X] T001 Amend `.specify/memory/constitution.md` to v6.2.0, admitting the social platform master **by name** in Principle VII's cacheable-surfaces enumeration, with a Sync Impact Report recording the MINOR rationale, and stating that the deferred platform CRUD makes commit-triggered invalidation mandatory the moment a write path exists
- [X] T002 [P] Update `ARCHITECTURE.md` §3.6a cached-surface enumeration and scope table to include the social platform master, and note the two new tables under the event domain
- [X] T003 [P] Update `PRD.md` §1.2 cache-scope bullet to name the social platform master, repeating the by-name-not-by-category limit
- [X] T004 Create `backend/migrations/000018_event_social_media.up.sql` — both tables per [data-model.md](./data-model.md), nine seeded rows with `INSERT … OVERRIDING SYSTEM VALUE` and the `setval(pg_get_serial_sequence(...))` that must follow it, no `BEGIN`/`COMMIT`
- [X] T005 Create `backend/migrations/000018_event_social_media.down.sql` dropping `event_social_media` before `master_social_media`
- [X] T006 Update `SCHEMA.md` in the **same commit** as T004 — a `-- 4e.` master section, a `-- 15.` event-child section, and `idx_event_social_media_event_id` added to the single `INDEXES FOR PERFORMANCE` block (mind the unclosed ```sql fence and the missing trailing newline)
- [X] T007 Apply and verify: `docker compose run --rm migrate up`, then confirm nine rows with WhatsApp at id 1 and that a fresh insert returns id 10 per [quickstart.md](./quickstart.md) Gate 1

**Checkpoint**: Gate open, schema live, seed verified.

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

### Test-fixture correctness (do this first — it makes every later failure legible)

- [X] T008 [P] Exclude `master_social_media` from the TRUNCATE list in `e2e/support/db.ts` (add it to the migration-seeded exclusion comment beside `genders`), and list `event_social_media` explicitly
- [X] T009 [P] Exclude `master_social_media` from the `Truncate` list in `backend/internal/testsupport/testsupport.go`, and list `event_social_media` explicitly

### Data access

- [X] T010 Add the spec-024 query block to `backend/internal/event/queries/event.sql` — `ListSocialPlatforms :many`, `ListEventSocialLinks :many`, `CreateEventSocialLink :one`, `UpdateEventSocialLink :execrows`, `DeleteEventSocialLink :execrows`, every per-event query scoped `WHERE id = $1 AND event_id = $2`
- [X] T011 Run `cd backend && sqlc generate` and verify with `git diff --exit-code internal/` that `backend/internal/event/eventsql/` is in sync (never hand-edit generated files)

### Error codes

- [X] T012 Add `CodeInvalidSocialURL`, `CodeUnknownSocialPlatform` and `CodeSocialPlatformLinked` to the const block in `backend/pkg/apperr/apperr.go` **and** to the explicit `Numeric` switch — an unregistered code silently renders `status * 1000`

### Cached master surface

- [X] T013 Add one `Family` constant to `backend/pkg/cache/surfaces.go`, append it to the `Families` registry slice, update the closed-set doc comment to cite constitution v6.2.0, and add a single key constructor returning `Key{Family: …, Scope: Master(), Fingerprint: …}` — reuse `Master()`, add no new `ScopeKind`, and put no variant in the `Family` (it is a Prometheus label)
- [X] T014 [P] Add key-shape and scope-isolation tests to `backend/pkg/cache/master_test.go` following the existing gender assertions
- [X] T015 [P] Add a reads-never-invalidate test to `backend/pkg/cache/master_test.go` asserting `gen:master` is literally absent before, **unchanged after reads**, and moved only by a real `Invalidate` (copy the `master_test.go:101-131` pattern — without this, the two master surfaces evict each other forever while every functional test passes)
- [X] T016 Add `ListSocialPlatforms` to the repository in `backend/internal/event/social.go` returning the domain's own record type, never an `eventsql` struct
- [X] T017 Add the cached read to `backend/internal/event/service.go` as a small private method whose whole body is a `cache.Through` call over the repository record type, with DTO shaping left above it
- [X] T018 Add a cache-population test to `backend/internal/event/social_cache_test.go` that seeds the fake store with a sentinel the database could never produce and asserts the second read returns it — asserting only the returned list proves nothing
- [X] T019 Add a test to `backend/internal/event/social_cache_test.go` asserting the platform read inside a transaction is refused with `cache.ErrInTransaction`, pinning the hoist-above-`db.InTx` rule against a later refactor

### Two-catalog icon system

- [X] T020 Extend `frontend/scripts/generate-icon-keys.mjs` to emit a second catalog file `backend/internal/event/iconkeys/brand_icon_keys.txt` in the qualified `brand:<key>` form, leaving `icon_keys.txt` generation byte-identical
- [X] T021 Add a second exact-equality assertion to `frontend/scripts/generate-icon-keys.test.ts` for the brand catalog, keeping the existing lucide `toEqual` untouched
- [X] T022 Run the generator and confirm `git diff --exit-code backend/internal/event/iconkeys/icon_keys.txt` reports no change — the lucide catalog staying byte-identical is the contract
- [X] T023 Extend `Valid` in `backend/internal/event/iconkeys/iconkeys.go` to embed both files and accept the qualified form **and** bare legacy keys as lucide, per [contracts/icon-catalog.md](./contracts/icon-catalog.md)
- [X] T024 Update the embedded-catalog count assertion in `backend/internal/event/content_test.go`, which pins `iconkeys.Count()`
- [X] T025 [P] Add `frontend/components/ui/brand-icons-data.ts` — the brand catalog's name/tags metadata, on the same terms as the hand-maintained `icons-data.ts`, with offered ⊆ accepted
- [X] T026 Extend `frontend/components/event/content-icon.tsx` into a two-catalog renderer: lucide via `DynamicIcon`, brand via an explicit key→component map (react-icons has no dynamic import map), with a neutral **still-clickable** fallback for any unresolvable value

### Shared frontend primitive

- [X] T027 Create `frontend/lib/use-current-event-slug.ts` — `useParams<{slug?: string}>()` returning the slug or `""`. This is the one place that knows whether a single event is identified; it must **not** be a pathname-prefix rule, since `/events` (the list) shares the prefix and identifies no event
- [X] T028 [P] Add `EventSocialLink` and `SocialPlatform` types to `frontend/lib/types.ts` beside the existing block types, and add `social_links` to `EventDetail`

**Checkpoint**: Foundation ready — user stories can now proceed.

---

## Phase 3: User Story 1 — An organiser publishes an event's own social channels (Priority: P1) 🎯 MVP

**Goal**: An admin attaches a platform + URL to an event; guests see that mark in the footer of every page of that event.

**Independent Test**: Add one link to one event through the admin console, load that event's public page as a guest, confirm the mark appears in the footer, links to the saved URL, and opens in a new tab.

### Backend

- [X] T029 [US1] Implement the DTOs and `validate()` in `backend/internal/event/social.go` — structural URL validation only (absolute, `http`/`https`, has a host); never fetch the URL
- [X] T030 [US1] Implement the repository CRUD in `backend/internal/event/social.go` with the `isUniqueViolation` idiom (pgconn `23505` → domain sentinel) for the `UNIQUE (event_id, platform_id)` constraint — `content.go` has no such mapping, so this is genuinely new
- [X] T031 [US1] Implement the service methods in `backend/internal/event/social.go`, calling `requireEvent` on Create and List but **deliberately not** on Update or Delete, and mapping the unique sentinel to `CodeSocialPlatformLinked`
- [X] T032 [US1] Implement the handlers and `RegisterAdminSocialRoutes(g *echo.Group)` in `backend/internal/event/social.go`, returning **200 with a null data field** on PUT/DELETE (content.go's convention, not 204) and 201 on POST
- [X] T033 [US1] Implement the `GET /admin/social-media` handler in `backend/internal/event/social.go` serving active platforms from the cached read (T017)
- [X] T034 [US1] Register the routes on the JWT-protected `adminAPI` group in `backend/cmd/api/main.go` beside the content routes — **route registration only**; the existing `cache.Master()` invalidation at `main.go:223` already covers the new family and must not be duplicated
- [X] T035 [US1] Add `SocialLinks []EventSocialLinkDTO` to `EventDetail` in `backend/internal/event/dto.go`, carrying `platform_id`, `platform_name`, `icon` and `url` only — no audit fields, no `is_active`
- [X] T036 [US1] Add the fourth repository read to `GetPublishedEventBySlug` in `backend/internal/event/service.go`, resolving platform name and icon server-side, ordered by platform id, built with `make([]T, 0, len(rows))` so it serializes as `[]` and never `null`
- [X] T037 [P] [US1] Add `backend/internal/event/social_test.go` — CRUD round-trip in stable order, duplicate-platform conflict, malformed-URL refusal, unknown platform refusal, and a link id belonging to **another event returning 404 rather than an edit** (the IDOR guard)

### Frontend — admin authoring

- [X] T038 [P] [US1] Add the admin hooks and query keys to `frontend/lib/queries.ts` for the platform list and the per-event link CRUD
- [X] T039 [US1] Create `frontend/components/admin/social-links-form.tsx` modelled on `content-block-form.tsx` — platform select from the master list, URL input, list/create/edit/delete, surfacing the duplicate-platform conflict and the malformed-URL refusal as field errors, and warning client-side when host and platform disagree
- [X] T040 [US1] Mount the section in `frontend/app/(admin)/admin/events/[id]/page.tsx` beside the existing content manager
- [X] T041 [P] [US1] Add `frontend/components/admin/social-links-form.test.tsx` covering the conflict and validation paths

### Frontend — guest footer

- [X] T042 [US1] Create `frontend/components/layout/social-row.tsx` as a `"use client"` leaf carrying the existing `<ul className="flex items-center gap-4.5">` markup verbatim, reading the slug from `useCurrentEventSlug` and the links from `useEventBySlug`, returning `null` (never an empty `<ul>`) when there is no slug or no links, with an `aria-label` naming each platform
- [X] T043 [US1] Wire `<SocialRow/>` into `frontend/components/layout/site-footer.tsx` in place of the hardcoded `<ul>`, keeping the file a **server** component so `new Date().getFullYear()` stays server-evaluated
- [X] T044 [P] [US1] Add `frontend/components/layout/site-footer.test.tsx` (no tests exist for this directory today), mocking `useParams`/`usePathname` with the mutable module-scope pattern from `event-frame.test.tsx`

**Checkpoint**: US1 fully functional and independently testable.

---

## Phase 4: User Story 2 — The Help link reaches the organiser, with a guaranteed fallback (Priority: P2)

**Goal**: The header Help link resolves to the event's WhatsApp, falling back to the operator's number.

**Independent Test**: Configure WhatsApp on one event and not another; click Help from each event's pages and from the homepage; confirm three destinations.

- [X] T045 [US2] Extract the operator's WhatsApp number from `frontend/components/layout/site-header.tsx` into a named exported constant so a test can pin it rather than duplicating a literal
- [X] T046 [US2] Create `frontend/components/layout/help-link.tsx` as a `"use client"` leaf carrying the existing `<a>` markup and classes **byte-identical** (FR-024), resolving the href to the event's WhatsApp link when present and well-formed, else the operator constant. Resolve WhatsApp **by platform id**, never by display name
- [X] T047 [US2] Wire `<HelpLink/>` into `frontend/components/layout/site-header.tsx`, keeping the file a **server** component and keeping the `FaWhatsapp` icon exactly as it renders today
- [X] T048 [US2] Add tests to `frontend/components/layout/site-header.test.tsx` asserting the **href** for all three destinations, plus the non-event page case — branch on `data` presence, never on `isPending`, since `useEventBySlug("")` is `enabled:false` and therefore `pending` **forever** in TanStack Query v5; a component branching on `isPending` leaves Help in a permanent loading state on every non-event page, violating FR-020
- [X] T049 [US2] Add a test to `frontend/components/layout/site-header.test.tsx` asserting a malformed event WhatsApp URL falls back to the operator destination rather than emitting a dead link

**Checkpoint**: US1 and US2 both work independently.

---

## Phase 5: User Story 3 — Non-event pages stop advertising channels that are not theirs (Priority: P3)

**Goal**: The homepage, event list and ticket-lookup pages show no social row.

**Independent Test**: Load each non-event guest page; confirm no social marks render and the footer is otherwise visually unchanged.

- [X] T050 [US3] Delete the hardcoded `SOCIALS` array and the `react-icons/fa6` imports from `frontend/components/layout/site-footer.tsx`
- [X] T051 [US3] Confirm `frontend/app/(public)/layout.tsx` is **unchanged** — it is a bare fragment on purpose; any wrapper `<div>` breaks the `mt-auto` sticky footer silently on every guest page with no console warning
- [X] T052 [P] [US3] Extend `frontend/components/layout/site-footer.test.tsx` asserting no marks render on a non-event route and that the copyright line is untouched

**Checkpoint**: All three user stories independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T053 [P] Update `api/openapi.yml` with the extended `GET /event/{slug}` response, `GET /admin/social-media`, and the four `/admin/events/{id}/social-media` operations including every error code
- [X] T054 [P] Add a coverage-table row for the new spec to `e2e/README.md`
- [X] T055 Run `cd backend && ./scripts/test.sh ./...` green
- [X] T056 Run `cd frontend && npx vitest run` green
- [X] T057 Walk [quickstart.md](./quickstart.md) Gates 0–7 end to end, including the FLUSHALL and Redis-absent-restart checks

**End-to-end acceptance (Constitution Principle VIII) — NOT optional.**

- [X] T058 Add arrangement and read helpers to `e2e/support/api.ts` for the platform list and per-event link CRUD, in the existing throw-on-unexpected-status style — arrange through the real API, never by writing rows to the database
- [X] T059 Add footer and header locators to `GuestJourney` in `e2e/support/journey.ts` so later specs share them
- [X] T060 Create `e2e/specs/event-social.spec.ts` covering: an event's marks render in the footer with the **exact** accessible name and **exact** href; a non-event page renders no social row; all three Help-link destinations via `toHaveAttribute('href', …)`; and the admin authoring round-trip. This spec MUST **not** skip on `!config.cacheEnabled` — only scenarios whose whole subject is the accelerator may skip
- [X] T061 Confirm the `e2e/specs/event-social.spec.ts` scenarios fail against the unmodified frontend before the implementation lands — all three describe behaviour that does not exist yet, and a scenario never seen red proves nothing
- [X] T062 Add a social-platform-master pair to the existing cache describe in `e2e/specs/cache-refresh.spec.ts`, pointed at the metrics-enabled API instance (the throttle rig reports 0 for every family)
- [X] T063 Run the full suite green: `cd e2e && npm test`
- [X] T064 Run it once more with the cache off: `cd e2e && E2E_CACHE_ENABLED=false npm test`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup & Gate)**: T001 blocks everything. T004–T007 block all data access.
- **Phase 2 (Foundational)**: Depends on Phase 1 — BLOCKS all user stories.
- **Phase 3–5 (User Stories)**: All depend on Phase 2.
- **Phase 6 (Polish)**: Depends on the desired stories being complete.

### User Story Dependencies

- **US1 (P1)**: Independent once Phase 2 completes. The MVP.
- **US2 (P2)**: Consumes `EventDetail.social_links` from **T035/T036** (Phase 3). If US2 is built in parallel with US1, those two tasks are the shared prerequisite — everything else in US2 is independent.
- **US3 (P3)**: Fully independent of US1 and US2. It only deletes hardcoded data and can ship first if desired.

### Within Each Story

Repository → service → handlers → routes; types before components; tests alongside.

### Parallel Opportunities

- **T002, T003** — the two governance docs, different files.
- **T008, T009** — the two truncation lists, different files.
- **T014, T015** — different test cases (same file: coordinate or sequence).
- **T025** — brand metadata, independent of the Go-side catalog work.
- **T037, T041, T044** — three test files, three tiers.
- **T053, T054** — docs.
- **US3 entirely** — it shares no file with US1's footer work except `site-footer.tsx`, so sequence T043 before T050 if both are in flight.

---

## Parallel Example: Phase 2 Foundational

```bash
# Fixture correctness — two different files, no dependency:
Task: "Exclude master_social_media from TRUNCATE in e2e/support/db.ts"
Task: "Exclude master_social_media from Truncate in backend/internal/testsupport/testsupport.go"

# Icon catalog metadata, independent of the Go-side work:
Task: "Add frontend/components/ui/brand-icons-data.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 — open the gate, land the schema.
2. Phase 2 — foundational (blocks everything).
3. Phase 3 — US1.
4. **STOP and VALIDATE** against US1's independent test.
5. Deploy/demo.

### Incremental Delivery

Setup + Foundational → US1 (MVP) → US2 → US3. US3 could ship at any point — it is a deletion.

### Suggested sequencing note

T001 is a genuine gate, not paperwork. Spec 023's task list made the same check its first task and
said: if the amendment is missing, **stop**. Writing T013's `Family` constant before T001 lands
puts the repository in knowing violation of a NON-NEGOTIABLE principle.

---

## Notes

- `[P]` = different files, no dependencies.
- `sqlc generate` is manual and verified with `git diff --exit-code internal/`; generated files are never hand-edited.
- The cache tests (T015, T018) guard failures that are **invisible** otherwise — a surface that never populates and one that works perfectly return identical data.
- Commit after each task or logical group; `SCHEMA.md` moves in the same commit as the migration.
