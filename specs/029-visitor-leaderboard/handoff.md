# Spec 029 — Visitor leaderboard: maintainer handoff

*Written 2026-09-16 for the PR description of `feat/leaderboard`. Task T142.*

## What this adds

A public leaderboard at `/events/{slug}/leaderboard` that a venue full of phones can watch, and the
**fourth point source** Constitution Principle XI has admitted since v6.10.0: a visitor's own
Instagram Story submission.

- **US1** the Top 20 — podium, list, live over SSE, usernames and totals only.
- **US2** a ticket holder is recognised by email and sees their own standing, with a rank only inside
  the Top 20.
- **US3** the Instagram Story mission: three proofs and a story link, uploaded browser → object store,
  a daily allowance the database enforces, one story link per event.
- **US4** Story Management for staff: review the proofs, remove a submission as a compensating ledger
  entry.
- **US5** a visitor chooses a username, unique per event, case-insensitively.
- **US6** a prefix change re-issues every **default** handle and leaves chosen names alone.
- **US7** staff reset a username that cannot stay on a public board.
- **Typography** (FR-078) and two clarifications recorded on 2026-09-16: the bare `/leaderboard`
  forwarder and `GET /events/running` are **removed**, and recognition does not require a gate scan.
- **Admission is membership** (clarified 2026-09-17, Constitution v9.0.0): a visitor the gate admits
  is on the leaderboard at zero, ordered among equal totals by admission — on the public Top 20 when
  they rank inside it, and in the staff table always. The standing copy follows the designs: "🏆 You're
  in 1st place! Keep it up!", and a count of participants for a visitor not yet on a board with room.

## Before this runs anywhere

1. **Migrations 000053, 000054, 000055** — the leaderboard schema, Story Management's permissions,
   and the username reset's. `docker compose run --rm migrate up` does not touch `ticketing_test`;
   migrate it separately or both test tiers fail in ways that do not look like a missing migration.
2. **`VISITOR_TOKEN_SECRET`** — at least 32 bytes, or the API refuses to start. **Unset is a valid
   deployment**: the board renders and streams, and identification answers "the challenge is
   unavailable". Documented in `backend/.env.example` and the compose API env, with the four
   `RATE_LIMIT_VISITOR_*` / `RATE_LIMIT_LEADERBOARD_STREAM_*` switches and what turning each off costs.
3. **The public board's live feed is single-process.** One goroutine per event fans one read out to
   every subscriber; Redis pub/sub stays out (Principle VI). A second API instance serves its own
   subscribers from its own reads — inherited from spec 028's hub, not widened here, and the reason
   this must stay one process until an amendment says otherwise.

## What was run, and what was not

**Only scoped specs were run. The acceptance gate is NOT reported as passed.**

| Gate | Result |
|---|---|
| `bun run lint --max-warnings=0` | clean |
| `bun run census` | 209 client components, all listed |
| `bun run build:check` | 93 routes match the committed list |
| `bun run test:unit` | 2520 pass, lines 94.82%, functions 89.42%, no new `untested-baseline.json` entry |
| `./scripts/test.sh ./...` (Go) | all packages ok |
| Scoped e2e — 7 spec files | **171 passed, 2 skipped, 5.5m** |

The scoped run covered `visitor-leaderboard`, `story-mission`, `event-admin`, `admin-event`,
`operator-scan`, `rate-limit` and `guest-purchase`, with `[api-throttle]` lines in the log and the
header `cache: on | throttle rig: on | main api throttling: OFF`. The two skips are
`rate-limit.spec.ts`'s "With throttling off, nothing is refused" pair, which run only in the mode
requested below.

**2026-09-17 — admission is membership and the standing copy (Phases 3m and 3n).** Scoped again:

| Gate | Result |
|---|---|
| `bun run lint --max-warnings=0`, `bun run typecheck` | clean |
| `bun run test:unit` | 2586 pass, lines 94.95%, functions 89.33% |
| `./scripts/test.sh ./...` (Go) | 23 packages ok |
| Scoped e2e — `visitor-leaderboard`, `event-admin` | **78 passed, 2.3m** |
| Scoped e2e — `attendance-overview`, `booth-awards`, `booth-management`, `point-settings`, `story-mission`, `tenant-pos`, `user-management` | passed in the nine-file sweep (T199) |

### Three whole-suite runs are requested, and they are yours

Nothing above verifies Principle VII's or Principle IX's kill switches — a scoped pass is evidence
about this feature and nothing else:

```bash
cd frontend && bun run test:e2e                              # default
cd frontend && E2E_CACHE_ENABLED=false bun run test:e2e      # Principle VII's switch
cd frontend && E2E_RATE_LIMIT_ENABLED=false bun run test:e2e # Principle IX's switch
```

Kill anything on 3100, 8100, 8101 and 8102 first — `8102` is the one that gets forgotten, and a stale
instance passes `/healthz` at start-up, dies mid-run and surfaces as five failures near test 147 that
read like a throttling regression.

### One manual check is still owed (T141)

[quickstart.md §3](./quickstart.md) steps 1–7 are driven end to end by the scoped run, and step 8
(unset secret → board renders, identification unavailable) was performed by hand against a real API
and recorded there. What no suite can assert is a human looking at these screens on a phone-sized
viewport and agreeing they are the design.

## Decisions a reviewer should look at first

- **Spec 028 FR-169 is reversed in part** (D-02): a prefix change now re-issues default handles. The
  test that pinned the old behaviour changed with it, and spec 028 carries dated pointers at every
  requirement this feature amends — FR-169, FR-093, FR-104, FR-218, FR-221, FR-091/FR-092 and the
  prefix clarification.
- **Every visitor rule is enforced by the database**, not by read-then-write: the daily allowance is a
  conditional upsert, the story link and the username are unique indexes, the username's shape is a
  `CHECK`, one reversal per entry is an index, and the prefix/booking race is a `FOR SHARE OF e`.
  Principle XI's attribution is structural too — `(source = 'VISITOR_SUBMISSION') = (created_by IS NULL)`.
- **Principle XII holds throughout**: the visitor identity is an assertion. No password, no emailed
  code, and the words "login", "sign-in", "session" and "account" appear nowhere on that surface,
  including code comments. It stays acceptable only while no prize of real value attaches to rank.
- **FR-074**: no visitor email, username or story link reaches a log line.
- **Constitution v9.0.0 (MAJOR) — a ranking's membership is no longer the ledger's alone** (research
  R26). Points still come only from the ledger; membership also comes from `tickets`, read in SQL by
  the points domain. The Sync Impact Report names the two failure modes this creates. Look at:
  - `RankingTotals` / `RankLedgerPage` in `internal/points/queries/points.sql` — the union, and why
    `SumLedgerByEmail` (which rebuilds balances) is untouched;
  - `RedisRanking.Top`'s boundary-tie read — the old `limit+1` read chose WHICH of many tied
    visitors made the Top 20 by reverse member order, and a test proves it did;
  - `sortStandings` now ranks an undated admission last, as the cache always did;
  - `ticket.AdmissionNotifier` → `pointsAdmissionAdapter` → `points.Service.RecordAdmission`: optional
    to the ticket domain, told the DATABASE's `validated_at`, never able to fail an admission.
- **This branch changes the cached ranking** (`Admit`, the tie read), so the
  `E2E_CACHE_ENABLED=false` whole-suite run below is what proves the ledger path and the cache still
  agree across every spec — not only the ones that were run.
