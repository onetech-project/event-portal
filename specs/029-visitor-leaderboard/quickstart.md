# Quickstart: validating spec 029

**Feature**: [spec.md](./spec.md) · **Contracts**: [http-api.md](./contracts/http-api.md), [frontend.md](./contracts/frontend.md) · **Data model**: [data-model.md](./data-model.md)

This is a run-and-verify guide: how to bring the stack up, which tests prove which requirement, and a
short manual walk-through. It contains no implementation.

---

## 1. Prerequisites

### 1.1 Services

The object store is **required** here. The story mission cannot be validated without it (research R22).

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit objectstore objectstore-init
```

### 1.2 Migrations — both databases

Three new migrations: `000053_visitor_leaderboard`, `000054_story_management_permissions` and `000055_username_reset_permissions`.

`migrate up` reaches only `ticketing`; both test tiers use `ticketing_test`, which nothing migrates
automatically. A missed permission seed makes the Story Management routes answer 403 for everyone, and
it reads like an RBAC bug.

```bash
docker compose run --rm migrate up
docker compose run --rm --entrypoint migrate migrate -path=/migrations \
  -database='postgres://ticketing:ticketing@postgres:5432/ticketing_test?sslmode=disable' up
```

Confirm both are at 55:

```sql
SELECT version FROM schema_migrations;
```

### 1.3 Visitor secret

Add it to `backend/.env`. It must be at least 32 bytes; shorter refuses startup, and unset disables
identification (research R3).

```bash
VISITOR_TOKEN_SECRET=<32+ random bytes, e.g. openssl rand -base64 48>
```

`frontend/playwright.config.ts` sets its own fixed test value for the `api` and `api-throttle`
servers; nothing to do for the acceptance suite.

### 1.4 Stale servers

Before an acceptance run, kill anything already listening on **3100, 8100, 8101 and 8102**.
Playwright adopts a stale server silently (AGENTS.md).

### 1.5 One tier at a time

**Do not run the Go suite and the acceptance suite at the same time.** Both truncate `ticketing_test`.

---

## 2. Automated validation, by tier

Run only this feature's specs. The full suite, and both cache and throttle modes, are the maintainer's
(Principle VIII, "Who runs what"). A scoped pass is evidence about this feature and nothing more.

### 2.1 Go — unit and database-backed

```bash
cd backend && ./scripts/test.sh ./internal/points/... ./internal/event/... ./internal/order/... \
  ./internal/ticket/... ./pkg/objectstore/... ./pkg/config/... ./cmd/api/...
```

| Proves | Test (new unless noted) |
|--------|-------------------------|
| **Concurrency** | |
| 10 concurrent submissions against 1 remaining allowance → exactly 1 credit (SC-005) | `points/story_concurrency_test.go` |
| 2 concurrent submissions of one link → exactly 1 credit (SC-006) | same file |
| Two visitors saving "Dotmod"/"DOTMOD" at once → one holder (FR-036) | `points/username_test.go` |
| Two concurrent reversals → one reversal (FR-069) | `points/story_reversal_test.go` |
| **Submission rules** | |
| A refusal after the allowance claim consumes no allowance (FR-059) | `points/story_submit_test.go` |
| Refusal order: ticket → window → admission → off → limit → link → proofs (FR-047) | same file |
| A visitor cannot claim another visitor's, or another event's, uploads | same file |
| **Ledger, uploads and standing** | |
| `VISITOR_SUBMISSION` has no `created_by`; a staff source must (Principle XI, SC-008) | `points/ledger_author_test.go` (DB CHECK) |
| `uploads_one_uploader` CHECK | `points/uploads_test.go` |
| Personal standing: `rank` absent beyond 20; gap floors; fewer than 20 entries (FR-024–FR-027, SC-003) | `points/standing_test.go` |
| Public board payload carries no email, balance or `last_at` key (SC-002) | `points/public_board_handler_test.go` (key allowlist) |
| Broadcaster: one ranking read per change, not per subscriber; `changed` carries only the subscriber's own id, `[]` when anonymous (FR-007) | `points/public_board_test.go` |
| **Prefix re-issue** | |
| Prefix change re-issues default handles only; chosen names untouched (FR-037, SC-007) | `event/admin_event_scope_test.go` — `TestChangingThePrefixReissuesDefaultHandlesOnly`, **inverted** from `TestChangingThePrefixLeavesHandlesAlreadyIssuedAlone` |
| A booking racing a prefix change ends with the new prefix (research R11) | `order/handle_reissue_race_test.go` |
| **Identity, validation and configuration** | |
| Token for another event, or expired → 401 | `points/visitor_token_test.go` |
| Story link normalisation (R15) | `points/story_link_test.go` |
| Refused identification, submissions and deletions log no email, username or link (FR-074) | `points/no_visitor_pii_test.go` |
| Every new staff route is seeded, and every seed routed | `cmd/api/permissions_test.go` (existing, catches omissions) |
| New throttle surfaces validate and refuse bad config at startup | `pkg/config/throttle_test.go` |

### 2.2 TypeScript — logic and components

```bash
cd frontend && bun run test:unit
cd frontend && bun run lint --max-warnings=0 && bun run census && bun run build:check
```

| Proves | Test |
|--------|------|
| JPEG, quality 0.7, white fill, `.jpg` rename, orientation option, throw on decode failure (FR-076) | `lib/upload/compress-image.test.ts` |
| Logo passes through uncompressed; banner is compressed (FR-077) | `lib/event/upload-brand-asset.test.ts` |
| Tenant proof mints `image/jpeg` after compressing | `lib/points/upload-proof.test.ts` |
| Standing copy: #1, 2–20, beyond 20, singular "point", no rank beyond 20 | `components/visitor/points/standing-card.test.tsx`, `visitor-chip.test.tsx` |
| Intro hands over within 3 s; reduced motion is immediate; `view=board` skips (FR-003) | `leaderboard-experience.test.tsx` |
| Submit disabled until three proofs are attached and any link is valid (FR-046) | `mission-form.test.tsx` |
| Live rank, membership and gaps derived from the stream; `/me` refetched only on the viewer's own change | `lib/points/standing.test.ts`, `hooks/points/useVisitorLeaderboard.test.ts` |
| No visitor cookie → 401 without an upstream call | `app/api/leaderboard/[eventId]/me/route.test.ts` |
| Story Management link present; "Story" renders in the ledger (inverted pins) | `admin-shell.test.tsx`, `ledger-table.test.tsx` |
| Success modal behaviour unchanged after the move | `components/shared/success-modal.test.tsx` |

### 2.3 Acceptance — real browser, API, PostgreSQL, Redis and MinIO

```bash
cd frontend && bun run test:e2e -- specs/visitor-leaderboard.spec.ts specs/story-mission.spec.ts
cd frontend && bun run test:e2e -- specs/event-admin.spec.ts specs/admin-event.spec.ts specs/operator-scan.spec.ts   # changed specs
```

The throttle scenario lives in `rate-limit.spec.ts` and runs against `api-throttle` (8102). Check the
run log contains `[api-throttle]` lines.

**`visitor-leaderboard.spec.ts`** (client octet 32):

- Intro → onboarding → board, with podium 1–3 and list 4–20. Exactly 20 of 25 participants shown; no
  email in the page or in its network responses (FR-002–FR-007, SC-002).
- Tie on points → the earlier scorer ranks higher (FR-009).
- A sale to #5 passes #4 on an open board within 5 s, with no reload (FR-011, SC-004).
- **Identification**:
  - empty → Continue disabled;
  - unregistered → the copy, dialog still open, retry succeeds;
  - Cancel leaves the board unchanged (FR-014–FR-018).
- **Standing** for #1, #8 and #127. #127 sees "Need 3,250 points more to reach Top 20!" and no rank in the
  chip, the card or the `/me` response (FR-024–FR-026, SC-003).
- #21 credited past #20 → "YOU", "Rank 20" and the "claim 1st place" copy appear live, and the reverse
  when pushed out (FR-028).
- **Admission is membership** (FR-008, clarified 2026-09-17): a holder admitted through the gate with
  no points is "Rank 4" beside three scorers, and a second one admitted with the board open appears as
  #5 within 5 s; a twenty-first admitted beside twenty scorers is in the staff table and absent from
  the public response; the staff table orders two admitted holders by admission and finds them by
  search.
- Returning visitor recognised after a reload (FR-020).
- Username: change to "Arjuna", empty, taken (FR-034–FR-036).
- Prefix change as the event Admin: two default names re-issued with the same digits, "Arjuna"
  untouched, ranks unchanged (FR-037–FR-039, SC-007).
- Admin resets "Arjuna" → default name returns (FR-041).
- A visitor at #8 overtaken by #9 → the chip reads "Rank 9" within 5 s, with no reload.
- `/leaderboard` is NOT a route and answers 404 like any other unknown address (FR-001, clarified
  2026-09-16 — the forwarder and the `GET /events/running` that powered it were both removed).

**`story-mission.spec.ts`** (client octet 33):

- Not admitted → the admission notice, submit unavailable. Window closed → banner hidden plus the ended
  notice (FR-055).
- **Credited mission**:
  - three **PNG** fixtures attached, "[ UPLOADED ]" on each, no link;
  - "Mission Completed!" dialog with no controls;
  - after 3 s, back on the board with the new total and no intro (FR-044, FR-048);
  - the stored story proof, read back through Story Management's proof link, **starts with
    `FF D8 FF`** — it was compressed to JPEG in the browser (FR-076).
- Invalid link; duplicate link; the sixth submission against a limit of 5 (FR-045, FR-059, FR-062).
- The mission page without a visitor cookie → the board, with the identification dialog open (FR-042).
- **Story Management as Admin**: search, view proofs, delete →
  - the confirmation copy;
  - the total drops by exactly the award;
  - Visitor History shows the "Story" credit and its reversal;
  - the board updates within 5 s (FR-064–FR-069, SC-009).
- Super Admin filters by event and deletes. A Tenant is refused both pages (FR-064).

**Changed existing specs**:

- `event-admin.spec.ts:1850` — "Story" now appears (inverted).
- `admin-event.spec.ts` — the banner scenario also asserts the stored banner is JPEG; a new logo
  scenario asserts a PNG logo is stored unchanged (FR-077).
- `operator-scan.spec.ts` — a new till scenario attaches a PNG proof, and the stored bytes read back
  through the ledger proof link start `FF D8 FF` (FR-071).
- `rate-limit.spec.ts` — the sixth identification, username change and upload-credential call in a
  burst are each refused (research R17).

---

## 3. Manual walk-through (about 10 minutes)

Use the dev stack:

```bash
cd backend && go run ./cmd/api
cd frontend && bun run dev
```

1. As Super Admin, create a published event whose dates include today. As its Admin:
   - set Points per Upload to **100** and Daily Upload Limit to **5**;
   - set the event prefix to `JAVER`.
2. Buy a ticket for `visitor@example.com` through the guest journey, and admit it at `/gate-keeper`.
3. Open `/events/{slug}/leaderboard` — the only address this surface has (FR-001, clarified
   2026-09-16; the bare `/leaderboard` forwarder was removed and answers 404 like any other unknown
   address):
   - the intro fades into the onboarding within 3 s;
   - "View the Leaderboard" shows the board.
   On a RELOAD, once step 4 has recognised this device, the onboarding is skipped: the intro hands
   straight to the standing and nothing has to be pressed (FR-003, 2026-09-21).
4. "COME JOIN US!" → `visitor@example.com` → the chip shows `JAVER_########`. They were admitted in
   step 2, so they are ON the board at 0 (FR-008): the chip shows their rank and the card reads
   "🏆 You're in 1st place! Keep it up!" when nobody else is on it, or "Need {X} points more to
   claim 1st place!" with X = first place's total − theirs. A holder NOT yet admitted reads the same
   sentence, measured the same way, and has no rank.
5. Open the banner → the mission. Attach three phone photos, **one PNG**, and submit:
   - the success dialog closes by itself;
   - you are back on the board, with no intro and 100 points.
6. Change the prefix to `JIVER` in another tab → the chip becomes `JIVER_########`, same digits, within
   5 s. Change your username to `Arjuna`, change the prefix again → `Arjuna` stays.
7. As Admin, open `/admin/story-management`:
   - view the three proofs — the PNG is now a JPEG;
   - delete the submission → your total returns to 0 on the board within 5 s;
   - `/admin/ledger` shows both entries.
8. Unset `VISITOR_TOKEN_SECRET` and restart the API → the board still renders, and "COME JOIN US!"
   answers that the challenge is unavailable.

   Checked 2026-09-16 against a real API started with no secret: `GET /api/v1/leaderboard/{id}`
   answered 200 with its entries, the SSE stream stayed open, and
   `POST /api/v1/leaderboard/{id}/visitor/identify` answered **503 / 503002 — "The challenge is
   unavailable right now. Please try again later."** Note that `backend/.env` carries no secret, so a
   dev stack is in this state by default; set one to walk steps 4–7.

---

## 4. Documents that change with the code

These live in the same change (Principles VIII and XI; spec D-02, D-04):

- **Constitution**: nothing (research R19, R24).
- **`SCHEMA.md`**: `visitor_usernames`, `story_submissions`, `visitor_story_allowance`, and the ledger
  and `uploads` changes. Also the `attendees.username` and `events.username_prefix` comments.
- **`ARCHITECTURE.md`**: the `(leaderboard)` route group and `components/visitor/points/` in the
  audience directory table.
- **`AGENTS.md`** (repo): the bring-up line gains `objectstore objectstore-init`.
- **`frontend/AGENTS.md`**: census entries for every new client component; the Story Management and
  success-modal moves.
- **`specs/028-event-rbac-visitor-points/spec.md`** — each gets a dated pointer to spec 029:
  - FR-169's final sentence and its clarification;
  - FR-093, FR-104, FR-218, FR-221 and Key Entities;
  - its upload requirements for proofs and banners (FR-076).
- **`docker-compose.yml`**: `objectstore-init` notifies for `stories/` as well as `proofs/`.
- **`backend/.env.example`** and deployment env: `VISITOR_TOKEN_SECRET`, plus the four new
  `RATE_LIMIT_*` surfaces.
