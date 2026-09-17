# Implementation Plan: Visitor Leaderboard, Story Mission & Default-Name Prefix

**Branch**: `feat/leaderboard` | **Date**: 2026-09-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/029-visitor-leaderboard/spec.md` (FR-001–FR-077, clarified
2026-09-15)

## Summary

Give ticket holders a public, per-event **Top 20 leaderboard** at `/events/{slug}/leaderboard` — the
only address it has (FR-001, clarified 2026-09-16: the bare `/leaderboard` forwarder was withdrawn
and is not a route) — with:

- an intro fade and onboarding;
- a live podium and list;
- an email-only **visitor identification** that shows a personal standing without ever revealing a rank
  outside the Top 20;
- a **chosen username**;
- an **Instagram Story mission**: three browser-compressed proofs straight to MinIO, an optional link, a
  daily cap and a duplicate-link rule. It credits points through the ledger's fourth source.

Staff get **Story Management** for `/admin` and `/super-admin`, where deleting a submission appends a
compensating entry. A prefix change now **re-issues every default name** at the event and leaves chosen
names alone. **Every photo-type upload** in the product is compressed to JPEG at 70% quality in the
browser before transfer; logos are exempt.

**Technical approach — build almost nothing new.**

- **Ledger and ranking**: spec 028's ledger, balances, ranking cache, in-process live hub, point
  settings, prefix editor and presigned-upload mechanism carry the feature. The ledger gains a source;
  the hub gains changed emails; the upload table gains a visitor uploader.
- **New tables**: three, all in `points` — chosen usernames, story submissions, and a daily-allowance
  counter.
- **Visitor identifier**: a signed token in a per-event HttpOnly cookie. It is an assertion, not a
  session (Principle XII).
- **Public board**: one broadcaster per event streams a Top 20 with opaque entry ids, so "YOU" is marked
  without an email leaving the server.
- **The one change inside the order-writing transaction**: a share lock on the event row, which makes
  the prefix re-issue race-free.
- **No new runtime dependency and no new cache surface.**

[research.md](./research.md) records the 25 decisions.

## Technical Context

**Language/Version**: Go 1.24 (backend), TypeScript 5 on Bun (frontend), PostgreSQL 16

**Primary Dependencies**:

- **Backend**: Echo v4, sqlc, pgx, `golang-jwt/jwt/v5` (already present; now also signs the visitor
  token), `redis/go-redis/v9`, `minio-go`.
- **Frontend**: Next.js 16.3 App Router, React 19.2, TanStack Query, React Hook Form, Zod, shadcn/Base
  UI, `tw-animate-css`.
- **Nothing new is added.** The intro uses `tw-animate-css` (research R19). Compression uses the
  platform canvas encoder (research R18).

**Storage**:

- **PostgreSQL**: migrations `000053_visitor_leaderboard`, `000054_story_management_permissions` and `000055_username_reset_permissions`.
- **Redis**: the existing ranking DB (`REDIS_RANKING_URL`); nothing new.
- **MinIO**: new private prefix `stories/`, and the webhook extended to it.

**Testing**:

- `backend/scripts/test.sh` — Go unit and DB-backed, `-p 1`, `ticketing_test`.
- `bun run test:unit` — happy-dom.
- Playwright acceptance, real browser against the production build, with MinIO required. Two new spec
  files; four existing specs change.

**Target Platform**: Linux containers (API, Next.js, PostgreSQL, Redis, MinIO). Visitors on mobile
browsers at the venue; staff on desktop.

**Project Type**: Web application — `backend/` (Go API) + `frontend/` (Next.js).

**Performance Goals**:

- A credit reaches every open board within **5 s** (SC-004). The broadcaster adds at most 1 s of
  coalescing (research R9).
- **One** Top-20 ranking read per change per event, regardless of viewer count.
- `/me` is refetched only when the viewer's own entry changes; rank and gaps are derived live from the
  stream (research R8, R9).

**Constraints**:

- No rank number outside the Top 20 in any response (SC-003).
- No email, real name or ticket code in any public payload (SC-002).
- The daily cap, link uniqueness, username uniqueness and single reversal are all enforced by the
  database (SC-005, SC-006, SC-011, FR-069).
- No network or cache call inside a points-writing transaction.
- The object store is a soft dependency: the mission degrades, the board does not.

**Scale/Scope**:

- Event-scale: thousands of ticket holders, hundreds of concurrent board viewers per event, bursts of
  submissions at peak.
- 7 user stories, 77 FRs.
- About 3 backend services extended (`points`, `event`, `order`), 1 ticket read added.
- 3 visitor pages, 2 staff pages, 5 route handlers, 6 server actions, and about 14 visitor components.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design below.* Evaluated against
constitution **v8.1.0**.

| # | Principle | Verdict | How this plan satisfies it |
|---|-----------|---------|----------------------------|
| I | Closed domain set | ✅ | All visitor, story and username logic in `points`; prefix in `event`; handle re-issue in `order`; ticket reads in `ticket`. **No new domain.** Frontend components under `components/visitor/points/` and `components/admin/story/` use the closed vocabulary |
| II | Domains never import each other | ✅ | Four adapters wired in `cmd/api/main.go`: `points→ticket` (live ticket, admitted), `points→event` (published event), `event→order` (`HandleReissuer`), `event→points` (`LeaderboardNotifier`). The re-issue `UPDATE` writes only `attendees`, owned by `order`; its `FROM ticket_types` is a read, the shape `CreateAttendeeSlot` already has |
| IV | Order-writing transaction | ✅ with note | Gains a **share lock** on the `events` row in `CreateAttendeeSlot` and `UpdateAttendeeDetails` (research R11). No network, cache or gateway call is added. Share locks do not block concurrent buyers. See Complexity Tracking |
| VI | Points carve-out | ✅ | Public ranking, visitor-set name and self-service earning are all admitted by 6.10.0. **No real prize attaches to rank** (clarified 2026-09-15), so the void trigger does not fire |
| VII | Enumerated cache surfaces | ✅ | **No new surface.** The public board reads the admitted ranking cache. `/me`, the running-event read, display names, Story Management and proof links read PostgreSQL. Invalidation: none needed — no cached DTO carries a handle (research R24) |
| VIII | Acceptance gate | ✅ | See the dedicated rows below |
| IX | Throttling | ✅ | `RATE_LIMIT_VISITOR_IDENTIFY`, `_VISITOR_USERNAME`, `_VISITOR_SUBMIT`, `_LEADERBOARD_STREAM`: each env-settable, with a per-surface switch under the master switch, validated at startup and logged. The daily allowance is **not** called a throttle (it keys on a typed email) |
| X | Frontend boundary | ✅ | Browser → application only, plus Principle X's object transfer under per-object credentials. Writes are server actions; reads are server components or GET route handlers under `app/api/`. The client address is forwarded. The visitor identifier is in an HttpOnly, SameSite=Lax cookie with Next's origin check on every write. No personal data in server logs |
| XI | Append-only ledger | ✅ | `VISITOR_SUBMISSION` is the admitted fourth source. Attribution is structural (author CHECK: a visitor entry has no staff user). Deletion is a compensating `ADMIN_ADJUSTMENT`, unrepeatable by unique index. The allowance is an atomic conditional upsert. Awards commit with the cache down. No cache or network call between BEGIN and COMMIT |
| XII | Visitor identity is an assertion | ✅ | Named *visitor token*/*identifier* everywhere, never login, session or account. Cookie hygiene per X. Confined to points. The submission allowance is DB-atomic. Throttled with its own switches. The staff reversal is the remedy. Prefix and username exposure unchanged from the accepted record |
| XIII | The session is the authority | N/A — reasoned | Governs **staff** sessions. The visitor token names no session and nothing is revoked; research R3 records why a server-side row would buy no guarantee |
| Tech stack | Runtime dependency enumeration | ✅ | No new frontend runtime package (framer-motion deliberately not added, R19). No new backend dependency |
| Tech stack | Object store is soft | ✅ | Guest purchase pages untouched. The board and identification never touch the store. The mission refuses with try-again when the store is down (FR-054) |
| Structure | Frontend layout contract | ✅ with note | New route group `(leaderboard)` — ARCHITECTURE.md updated in the same change. One exported component per file, ≤ 500 lines. Census entries, `route-modes.json` reseed, and no growth of `untested-baseline.json` `modules` |
| Governance | SCHEMA.md with migrations | ✅ | Same commit as 000053 (the only migration that changes schema; 000054/000055 seed permissions only) |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a covered flow?** Yes.
  - **Admin console**: the sidebar gains Story Management, and the "Story" label renders →
    `event-admin.spec.ts:1850` inverts.
  - **Event brand upload**: the banner is now compressed → `admin-event.spec.ts` banner scenario asserts
    JPEG, and a new logo scenario asserts a PNG logo is stored unchanged.
  - **Throttling rig** → `rate-limit.spec.ts` gains the identification, username and submission surfaces.
  - **Guest purchase journey**: gains a share lock with no visible change; the Go race test covers it,
    and `guest-purchase.spec.ts` must stay green unchanged.
  - **Operator till**: compression happens before minting. No operator spec attaches a real file today
    (`recordSale` posts `proof_uploads: []`), so `operator-scan.spec.ts` gains a browser till scenario
    that attaches a PNG proof and reads the stored bytes back as JPEG (FR-071).
- [x] **Which new scenarios cover the new flows?** `visitor-leaderboard.spec.ts` (octet 32) and
  `story-mission.spec.ts` (octet 33). The scenario list is in [quickstart.md §2.3](./quickstart.md); it
  covers every item in FR-071.
- [x] **Is it a bugfix in a covered flow?** No. The inverted Go test
  (`TestChangingThePrefixLeavesHandlesAlreadyIssuedAlone` → `…ReissuesDefaultHandlesOnly`) is a
  deliberate behaviour reversal, and must be seen failing against the old statement before the new one
  lands.
- [x] **Does anything change under `E2E_CACHE_ENABLED=false`?** No behaviour change: the public board
  falls back to the ledger aggregate, exactly as the admin board does. Both modes, and both throttle
  modes, are the maintainer's whole-suite runs; nothing an agent runs verifies them.

**Gate result: PASS.** No unjustified violation. Two noted items are carried into Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/029-visitor-leaderboard/
├── spec.md              # clarified 2026-09-15
├── plan.md              # this file
├── research.md          # R1–R25
├── data-model.md        # 3 new tables, 3 changed, derived values
├── quickstart.md        # bring-up, tests per requirement, manual walk-through
├── contracts/
│   ├── http-api.md      # public, visitor and staff API routes
│   └── frontend.md      # pages, route handlers, actions, cookie, components, copy
├── checklists/
│   └── requirements.md
└── tasks.md             # /speckit-tasks — not created here
```

### Source Code (repository root)

```text
backend/
├── migrations/
│   ├── 000053_visitor_leaderboard.{up,down}.sql         # tables, ledger source, uploads uploader, upload types
│   ├── 000054_story_management_permissions.{up,down}.sql # Story Management folder, routes, grants (lands with US4's routes)
│   └── 000055_username_reset_permissions.{up,down}.sql   # reset routes and grants (lands with US7's routes)
├── pkg/
│   ├── config/throttle.go                # + VISITOR_IDENTIFY / _USERNAME / _SUBMIT, LEADERBOARD_STREAM
│   ├── config/config.go                  # + VISITOR_TOKEN_SECRET (≥32 bytes or unset)
│   ├── objectstore/objectstore.go        # + TypeStoryFollowEvent/Manjo/Proof → private "stories" prefix
│   ├── apperr/apperr.go                  # + visitor/story codes (contracts/http-api.md)
│   └── observability/points.go           # + points_story_submissions_total{outcome}
├── internal/
│   ├── points/
│   │   ├── events.go                     # EventProvider: published-event lookup through an adapter
│   │   ├── visitor_token.go              # mint/verify HS256, aud "visitor"; entry-id HMAC
│   │   ├── visitor_handler.go            # identify, me, username, upload-credentials, story
│   │   ├── visitor_service.go            # standing (R8), mission state (R25), username set/reset
│   │   ├── story.go                      # SubmitStory (R12), ReverseStorySubmission (R16), link normalise (R15)
│   │   ├── story_handler.go              # admin + super-admin Story Management routes
│   │   ├── public_board.go               # per-event broadcaster (R9) + public board read
│   │   ├── live.go                       # Publish(eventID, emails ...string); per-subscriber pending set
│   │   ├── ranking.go / repository.go    # display-name COALESCE; VisitorWindowTotal
│   │   ├── dto.go                        # SourceVisitorSubmission, public DTOs (key allowlist)
│   │   └── queries/points.sql            # new + changed queries (data-model §3)
│   ├── event/
│   │   ├── admin_service.go              # SetEventPrefix in InTx + HandleReissuer + LeaderboardNotifier
│   │   └── queries/event.sql             # (ListRunningPublishedEvents WITHDRAWN with the
│   │                                     #  forwarder, 2026-09-16 — no caller)
│   ├── order/
│   │   ├── queries/order.sql             # + ReissueDefaultHandles; FOR SHARE OF e in slot + details
│   │   └── repository.go                 # ReissueDefaultHandles(ctx, tx, eventID, prefix)
│   └── ticket/
│       └── queries/ticket.sql            # + EmailHoldsLiveTicketAt, EmailAdmittedAt
└── cmd/api/
    ├── main.go                           # visitor groups + limiters, stream cap, adapters wiring
    └── adapters.go                       # orderHandleReissuerAdapter, pointsEventAdapter, leaderboardNotifierAdapter

frontend/
├── app/
│   ├── (leaderboard)/
│   │   ├── leaderboard/page.tsx                          # forwarder (R2)
│   │   └── events/[slug]/leaderboard/
│   │       ├── layout.tsx · page.tsx · loading.tsx
│   │       └── mission/page.tsx · loading.tsx
│   ├── (admin)/admin/(workspace)/story-management/page.tsx
│   ├── (super-admin)/super-admin/(workspace)/story-management/page.tsx
│   └── api/
│       ├── leaderboard/[eventId]/{route.ts, me/route.ts, stream/route.ts}   # + route.test.ts each
│       ├── admin/story-submissions/[id]/proofs/route.ts
│       └── super-admin/story-submissions/[id]/proofs/route.ts
├── components/
│   ├── visitor/points/                   # ~14 components (contracts/frontend.md §6)
│   ├── admin/story/                      # story-submissions-table, proof-viewer-dialog
│   ├── shared/success-modal.tsx          # MOVED from operator/ (R20)
│   ├── admin/admin-shell.tsx · super-admin/admin/console-shell.tsx   # + Story Management
│   ├── admin/leaderboard/leaderboard-table.tsx · super-admin/order/attendee-table.tsx  # + reset username
│   ├── admin/ledger/ledger-table.tsx     # "Story" label
│   └── shared/event-detail/prefix-form.tsx   # FR-039 warning
├── hooks/
│   ├── points/useVisitorLeaderboard.ts
│   └── useRankTransition.ts              # Rankable {key, rank}
├── lib/
│   ├── server/visitor.ts                 # cookie read/set/clear
│   ├── server/api.ts                     # + visitorToken option → X-Visitor-Token
│   ├── server/action-result.ts           # + speakable codes
│   ├── upload/compress-image.ts          # FR-076 (R18)
│   ├── points/upload-proof.ts            # compress → mint → POST
│   ├── points/upload-story-proofs.ts     # three proofs
│   ├── points/standing.ts                # deriveStanding: live rank, membership, gaps
│   ├── points/visitor-name.ts            # stale comment corrected
│   └── event/upload-brand-asset.ts       # compress banners, not logos
├── services/points/
│   ├── visitor/{identify-visitor, change-username, mint-story-uploads, submit-story}.ts
│   ├── story/reverse-submission.ts
│   └── reset-username.ts
├── schema/points/{visitor.ts, story.ts}
├── scripts/route-modes.json              # + 10 routes (5 pages, 5 route handlers), reseeded
├── playwright.config.ts                  # + VISITOR_TOKEN_SECRET for api and api-throttle
└── __test__/
    ├── specs/visitor-leaderboard.spec.ts · story-mission.spec.ts        # NEW
    ├── specs/event-admin.spec.ts · admin-event.spec.ts · operator-scan.spec.ts · rate-limit.spec.ts   # changed
    └── support/{env.ts (+ octets 32, 33), points.ts (NEW helpers)}

docker-compose.yml                        # objectstore-init webhook prefix + stories/
SCHEMA.md · ARCHITECTURE.md · AGENTS.md · frontend/AGENTS.md · specs/028-…/spec.md   # synced in step
```

**Structure Decision**: The existing web-application layout, `backend/` (Go, domain packages under
`internal/`) plus `frontend/` (Next.js App Router, audience route groups). The only structural addition
is the `(leaderboard)` route group (research R1), because the leaderboard's chrome is incompatible with
`(visitor)`'s inherited header, footer and event frame.

## Work, by layer — the order `/speckit-tasks` should preserve

1. **Spike the route placement** (R1). An empty `(leaderboard)/events/[slug]/leaderboard/page.tsx` must
   pass `bun run build` before anything depends on it.
2. **Schema**: `000053`, with SCHEMA.md in the same commit. The permission migrations `000054` and `000055` land with their routes, because `permissions_test.go` fails on a seed without a route as well as a route without a seed. Migrate `ticketing` **and**
   `ticketing_test`.
3. **Ledger source and uploads** (R13, R14). Ledger author CHECK tests; the ledger reader becomes a
   `LEFT JOIN`; "Story" label and inverted ledger-table test.
4. **Prefix re-issue** (R11): invert the Go test first and watch it fail; the order statement,
   `FOR SHARE`, the adapters; the race test; the prefix-form copy; spec 028 FR-169 pointer.
5. **Visitor identity** (R3–R5): secret config, token, ticket reads, identify route plus throttle, the
   cookie helpers, the identify action.
6. **Public board and standing** (R6–R8): board read, `/me`, display-name COALESCE, route handlers, the
   `(leaderboard)` pages and components, intro and onboarding.
7. **Live** (R9): `LiveHub` emails, the broadcaster, the stream route plus cap,
   `useVisitorLeaderboard`, `useRankTransition` keyed by `key`.
8. **Usernames** (R10): table queries, set and reset routes, dialogs, admin and super-admin row actions.
9. **Compression** (R18): `compressForUpload`, and wiring into proof, banner and story uploads.
10. **Story mission** (R12, R15, R25): credentials, submit, mission page, success modal move (R20), the
    countdown (R21).
11. **Story Management** (R16): list, proofs, reverse, pages, navigation entries plus inverted pins,
    permissions test.
12. **Observability** (R23), then the acceptance specs (R22). Then the doc sync list in
    [quickstart.md §4](./quickstart.md).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|------|------------|-------------------------------------|
| `FOR SHARE OF e` on the `events` row inside `CreateAttendeeSlot` / `UpdateAttendeeDetails` — a lock in the order-writing transaction (Principle IV hot path) | FR-038 makes the prefix re-issue all-or-nothing; without the lock, a booking in flight at the moment of change commits a default name under the old prefix, and nothing ever corrects it (R11) | *Read-time derivation* (`prefix || right(username, 8)`) relies on every present and future reader remembering to derive. *Post-commit re-sweep* narrows the race without closing it. *Locking `ticket_types` rows* would serialize buyers. Share locks block no buyer, only a concurrent prefix or event edit, for milliseconds |
| A new top-level route group `(leaderboard)` alongside the six audience groups | The design's chrome cannot coexist with `(visitor)`'s header and footer or `EventFrame`, and a page cannot opt out of inherited layouts (R1) | *Nesting under `(visitor)`* needs pathname regexes in two client layouts, which `event-frame.tsx` itself warns against. *Moving the site chrome into a sub-group* relocates every guest route file for a feature that touches none of them |
| `uploads.created_by` and `visitor_point_ledger.created_by` become nullable | A visitor has no staff user, and inventing one is forbidden (Principle XI) | Each is replaced by a CHECK that makes exactly one author mandatory, so nullability does not admit an unattributed row |

## Post-Design Constitution Re-check

Re-evaluated after writing [data-model.md](./data-model.md) and [contracts/](./contracts/):

- **XI** — the data model's author and scope CHECKs make "a visitor entry names no staff user" and
  "every staff entry names one" schema facts. The reversal uses the existing unique index. **Holds.**
- **XII** — the API contract names the credential *visitor token* throughout. The frontend contract
  forbids session, login and account wording in identifiers and copy. **Holds.**
- **VII** — the contracts mark every new read as uncached, except the public board's use of the
  admitted ranking surface. **Holds.**
- **X** — the frontend contract places every write in `services/`, every API read in a server
  component or GET route handler, and the only browser egress in the object transfer. **Holds.**
- **IX** — four surfaces, each with `_ENABLED` plus thresholds. The allowance appears only as
  "allowance". **Holds.**
- **VIII** — every FR-071 item maps to a named scenario in quickstart.md §2.3. **Holds.**

**No new violation introduced by design. Gate: PASS.**
