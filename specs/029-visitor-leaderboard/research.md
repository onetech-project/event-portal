# Research: Visitor Leaderboard, Story Mission & Default-Name Prefix

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Date**: 2026-09-15

Every decision below was open when planning started. Each records what was chosen, why, and what was
rejected. The code facts quoted were read on branch `feat/leaderboard` at the date above; file:line
references are to that tree.

---

## R1 — Where the leaderboard pages live in the route tree

**Decision**: A new top-level route group, `frontend/app/(leaderboard)/`, holding:

- `events/[slug]/leaderboard/layout.tsx` — resolves the event
- `events/[slug]/leaderboard/page.tsx` — the intro, onboarding and board
- `events/[slug]/leaderboard/mission/page.tsx` — the story mission

Components live in `components/visitor/points/`: the visitor audience, the points domain.

**Rationale**:

- The design has its own chrome: the event logo and "COME JOIN US!" or the visitor chip. It shows no
  site header, footer, sales countdown or booking steps.
- Everything under `app/(visitor)/` gets `SiteHeader` and `SiteFooter` from `(visitor)/layout.tsx:15-17`.
- Everything under `(visitor)/events/(journey)/[slug]/` also gets `EventFrame`: a sales countdown, and
  booking steps stuck at "Booking" (`event-frame.tsx:61-64`, `booking-stage.ts:33`).
- `event-frame.tsx:43-46` states a page cannot opt out. A sibling group is the only placement with no
  chrome to fight.
- The URL still reads `/events/{slug}/leaderboard`, as clarified (FR-001).

**Verification owed early**: `(visitor)/events/(journey)/[slug]/…` and
`(leaderboard)/events/[slug]/leaderboard/…` share the `events/[slug]` prefix across two groups. Next.js
allows that when no leaf path collides and the dynamic segment has the same name, which holds here. The
first implementation task builds an empty page at that path and runs `bun run build` before anything
else depends on it.

**Alternatives rejected**:

- *Nest under `(visitor)/events/(journey)/[slug]/leaderboard`.* It inherits two layers of chrome the
  design does not draw. Hiding them needs a pathname regex in two client components, which is exactly
  what `event-frame.tsx` warns against.
- *Move `SiteHeader`/`SiteFooter` into a new `(visitor)/(site)/` group.* That relocates every existing
  guest route file. It churns the census, `route-modes.json` and the untested-baseline paths for a
  feature that touches none of those pages.

---

## R2 — ~~How `/leaderboard` forwards~~ — WITHDRAWN 2026-09-16

The bare `/leaderboard` address is gone (FR-001, clarified 2026-09-16): a leaderboard is reached at
`/events/{slug}/leaderboard`, and nothing forwards. The page, the `GET /api/v1/events/running`
endpoint it read, the query behind it and their tests were removed together.

What the decision got right is worth keeping in view: choosing an event for a visitor is guesswork
whenever zero or several are running, and the forwarder spent a route, an endpoint and three
acceptance scenarios on a case the QR code on a poster answers by naming its event.

---

## R3 — What the visitor identifier is

**Decision**: An **HS256 JSON Web Token**, signed with a dedicated secret `VISITOR_TOKEN_SECRET`.

- **Claims**: `aud: "visitor"`, `event_id`, `email` (canonical), `iat`, `exp` = issue + 30 days (A-11).
- **Library**: `golang-jwt/jwt/v5`, already a backend dependency.
- **Where it is minted and read**: `internal/points` mints it on successful identification and
  verifies it on every visitor read and write. A token whose `event_id` is not the addressed event is
  refused.
- **Configuration**:
  - unset → the identification endpoint answers 503 `VISITOR_SURFACE_UNAVAILABLE`, and the public board
    still works;
  - set but shorter than 32 bytes → the API refuses to start.

**Rationale**:

- Principle XII says the identity is an **assertion, not an account**, and Principle XIII governs
  **staff sessions**: a revocable row PostgreSQL owns.
- The visitor identity has nothing to revoke. Anyone who knows the email can re-assert it, which is the
  accepted exposure.
- A server-side row would therefore buy no guarantee and cost a read on every request. That read could
  not be cached, because Principle VII does not admit a visitor lookup surface.
- The signature still does real work: it proves the identification endpoint — throttled and
  ticket-checked — accepted this email for this event. A forged cookie cannot skip the throttle or the
  ticket check.
- The "unset disables the surface" rule mirrors the object store, which is optional by configuration.
- A too-short secret is invalid configuration, and invalid configuration refuses startup (Principle IX's
  posture).

**Writes re-check the ticket.** Every visitor write re-runs "holds a live ticket" (R5) inside its
transaction, so a ticket revoked since identification stops writes. Reads trust the signature for the
token's life; the worst case is a stale personal standing.

**Wording (Principle XII)**: code and comments call this the *visitor token* or *visitor identifier*.
Never *session*, *login*, *auth* or *account*. The middleware is `visitorIdentity`, not
`visitorAuth`.

**Alternatives rejected**:

- *A `visitor_identities` table with an opaque token* (staff-session style). It adds a per-request DB
  read and a table for a guarantee — revocation — the product does not want.
- *Reuse the staff JWT secret.* A key compromise on one surface would forge the other. Separate
  audiences need separate keys.
- *Email in a plain cookie* (the 2026-08-31 sketch). It lets a client skip the throttled identification
  check, so every visitor endpoint would have to re-run it.

---

## R4 — Where the identifier is held, and how writes verify origin

**Decision**:

- **Cookie**: one per event, named `visitor_<event_id>`, set by the server action
  `services/points/visitor/identify-visitor.ts` with the staff options (`lib/server/session.ts:121-135`):
  - `httpOnly: true`, `sameSite: "lax"`, `path: "/"`
  - `secure` in production
  - `maxAge` derived from the token's `exp`
- **Reading and forwarding**: `lib/server/visitor.ts` reads it. `lib/server/api.ts` gains a
  `visitorToken` request option and sends it as `X-Visitor-Token`. The browser never sees the token or
  the API.
- **Origin verification**: every visitor write is a server action, so Next.js's Origin-equals-Host check
  runs on it — the same protection every staff write relies on today. The API has no origin middleware
  for either audience (backend grep: no Origin, CSRF or Sec-Fetch handling).

**Rationale**:

- This is Principle XII's hygiene clause, satisfied exactly as Principle X satisfies it for staff.
- One cookie per event keeps two events' identities independent (FR-006) and lets a device hold both.
- The name carries the event id rather than the slug, so an organiser editing a custom slug mid-event
  does not drop everyone's recognition.
- Route handlers resolve the event id from the path: the public API is keyed by event id (R6).

**Alternatives rejected**:

- *Path-scoped cookie (`path=/events/{slug}`).* Route handlers under `/api/…` would never receive it.
- *One cookie holding a map of tokens.* It grows toward the 4 KB limit, and every write races on one
  value.

---

## R5 — What "holds a ticket" and "admitted" mean

**Decision**: Two new ticket-domain reads, reached from `internal/points` through the existing
`pointsTicketsAdapter` (`cmd/api/adapters.go:201-245`):

- **`EmailHoldsLiveTicketAt(eventID, email)`** — a ticket at the event whose attendee email matches,
  trimmed and lower-cased, with status ACTIVE (1) or USED (2).
- **`EmailAdmittedAt(eventID, email)`** — any such ticket with status USED (2).

**Rationale**:

- Tickets exist only after payment settles (`ticket.sql:8-9`), so a ticket row already means "issued"
  (A-08).
- The existing `EmailHoldsTicketAtEvent` (`ticket.sql:160-166`) does not filter status, so a REVOKED
  ticket counts. That is right for FR-114's admin adjustment and wrong for a visitor asserting an
  identity, so a separate query leaves FR-114 unchanged.
- Admission is per email rather than per ticket, because a submission belongs to the email (A-06).
  "Any of their tickets was scanned in" is FR-047's rule.

**Alternative rejected**: *Add a status filter to the existing query.* It would silently change spec
028 FR-114's behaviour for admin adjustments.

---

## R6 — The public API's shape and keying

**Decision**: Public leaderboard endpoints hang off `/api/v1/leaderboard/:event_id` on the public `api`
group (`main.go:518`). Each resolves the event through a points→event adapter
(`EventProvider.PublishedEvent(id)`) and answers 404 for an unpublished or missing event. Full list in
[contracts/http-api.md](./contracts/http-api.md).

**Rationale**:

- The frontend already holds the event id: the `(leaderboard)` layout resolves the slug once through
  the cached public event read.
- Keying by id means route handlers need no second slug lookup, and a custom-slug edit cannot orphan an
  open stream.
- The points domain may not import the event domain (`architecture_test.go:85-105`), so the adapter is
  wired in `main.go` like `pointsTicketsAdapter`.

**Alternative rejected**: *Key by slug (`/event/:slug/leaderboard`).* Every route handler would need the
event id for the cookie name (R4), so every read would cost an extra lookup.

---

## R7 — The public board's payload, and how "YOU" is marked without emails

**Decision**:

- **Top 20**: the public board reads `Service.Leaderboard(ctx, eventID, 20)` (`ranking.go:78`: cache
  `Top`, ledger fallback). Display names are resolved afterwards (R10).
- **Entries**: each carries `entry_id`, `rank`, `username` and `points`. No email, no balance, no
  `last_at`.
- **Entry id**: the first 16 bytes, hex-encoded, of `HMAC-SHA256(k_entry, event_id ‖ canonical email)`.
  `k_entry = HMAC-SHA256(VISITOR_TOKEN_SECRET, "leaderboard-entry-id")`, or a per-process random key
  when the secret is unset.
- **"YOU"**: the visitor's own `entry_id` comes back in their personal standing (R8), and the client
  marks the entry whose id matches.

**Rationale**:

- FR-005 and FR-012 forbid emails on the page and in its data.
- The client still needs a stable per-participant key: for the "YOU" marker, and for
  `useRankTransition`, whose rows are keyed today by `email` (`hooks/useRankTransition.ts:19-23`).
- Usernames can repeat and can change, so they cannot be the key.
- An HMAC is stable, cannot be reversed, and cannot be enumerated without the key.
- Deriving `k_entry` means the token secret is never used directly as two things.

**Consequence**: `useRankTransition`'s `Rankable` changes from `{email, rank}` to `{key, rank}`. The
admin board passes the email as the key.

**Alternatives rejected**:

- *Send emails and hide them in the UI.* That breaks FR-005.
- *A per-viewer stream that marks "YOU" on the server.* It needs one ranking read per subscriber per
  change, against R9's single read per change.

---

## R8 — The personal standing, without a global rank

**Decision**: `GET /api/v1/leaderboard/:event_id/me`, with the visitor token, computes:

1. **The Top 20** — the same read as R7.
2. **The visitor's in-window total** — a new query, `VisitorWindowTotal(event_id, email, from, to)`,
   running `SUM(delta)` over `idx_visitor_point_ledger_event_email` inside the window.
3. **In the Top 20** → the response includes `rank` and the "claim 1st place" gap. First place's total
   minus the visitor's is floored at 1 unless the visitor is #1 (FR-024, FR-025, FR-027).
4. **Not in the Top 20** → the response **omits `rank` entirely**. The gap is #20's total minus the
   visitor's, floored at 1, or 1 when fewer than 20 entries exist (FR-026, FR-027).

It also returns `entry_id`, `username`, `username_is_default`, `ends_at` (R21) and the mission state
(R25).

**Initial render, then live derivation.** The server computes this once for the first render. After
that the client derives rank, Top-20 membership, "YOU" and both gaps from the streamed Top 20 plus the
visitor's own total (data-model §3.3), so a rank move caused by other participants shows within one
frame. `/me` is read again only when the visitor's own total or name changes (R9).

**Rationale**:

- FR-026 forbids the rank number outside the Top 20 on any surface *or response*. The cheapest way to
  guarantee that is never to compute it.
- The existing `RedisRanking.Rank` shares ranks between ties (`ranking_redis.go:215-235`), which would
  disagree with the board's `ROW_NUMBER()` anyway.
- Membership in a 20-row list plus one indexed `SUM` is O(1) in visitor count.

**Alternative rejected**: *Compute the global rank and strip it in the handler.* The number would exist
in memory and logs, and one serializer change would leak it.

---

## R9 — Live updates for the public board

**Decision**:

- **Stream route**: `GET /api/v1/leaderboard/:event_id/stream` (SSE), proxied by the route handler
  `app/api/leaderboard/[eventId]/stream/route.ts`, modelled on the admin stream proxy.
- **Broadcaster**: `internal/points/public_board.go` runs one goroutine per event with at least one
  public subscriber. It subscribes to `LiveHub` once, re-reads the Top 20 when signalled — at most once
  per second per event — and fans the same encoded frame out to every subscriber. It stops when the
  last subscriber leaves.
- **Frame**: `{"entries":[…20…], "changed":[…]}`, with a `: keep-alive` comment every 25 s, as in the
  admin stream. `changed` is **per subscriber**: it holds the subscriber's own `entry_id` when that
  visitor's total or name moved since their previous frame, and `[]` otherwise — always `[]` for an
  anonymous viewer. No other participant's id is ever sent, so a public frame carries nobody ranked
  below 20 (FR-007).
- **Identity on the stream**: the route handler forwards the visitor token when the visitor's cookie
  exists. The API verifies it and remembers the subscriber's email. An absent or invalid token makes an
  anonymous subscriber, never a refusal.
- **Changed emails**: `LiveHub.Publish(eventID)` becomes `Publish(eventID, emails ...string)`. The hub
  accumulates emails per subscriber between drains, so coalescing loses no change. Every existing
  caller passes the email it credited. A publish with **no** emails means every entry may have changed.
- **Username and prefix changes** publish too: a rename passes that email; a prefix re-issue passes no
  emails, which re-reads the board and marks every identified subscriber's own entry as changed.
- **Client**: `hooks/points/useVisitorLeaderboard.ts` replaces the board on each frame. Rank,
  membership, "YOU" and both gaps are derived from the entries plus the visitor's own total (R8).
  `/me` is refetched through TanStack Query **only** when `changed` is non-empty — which can only mean
  the visitor's own entry.
- **Connection cap**: per client address, like the checkout status stream (`WithStreamCap`,
  `main.go:524-526`), under a new `LEADERBOARD_STREAM` policy (R17).

**Rationale**:

- The admin stream does one `LeaderboardView` read **per subscriber** per signal
  (`handler.go:1298-1382`). That is fine for a handful of staff and wrong for a venue full of phones.
  One read per change per event, broadcast, stays flat as viewers grow.
- The one-second coalescing bound keeps FR-011's 5-second budget with room to spare.
- A per-subscriber `changed` lets a visitor outside the Top 20 see their own total move within
  5 seconds without a per-viewer ranking read, while no public frame carries another participant below
  rank 20. Selecting one id per subscriber is a set lookup, not a ranking read.
- Redis pub/sub stays out (Principle VI; spec 028 FR-176). The single-process limit spec 028 recorded
  is inherited, not widened.

**Alternatives rejected**:

- *Refetch `/me` on every frame.* N viewers × every change in the room; the request rate grows with the
  crowd.
- *Polling.* It is 5 s stale at best and costs more requests than a stream.
- *Broadcast every changed id to every subscriber.* Simpler, but a public frame would then carry
  participants ranked below 20, which FR-007 forbids.
- *Refetch `/me` only when #1 or #20 changes.* It misses a visitor at #8 being overtaken by #9: their
  chip would keep the old rank.

---

## R10 — Where chosen usernames are stored

**Decision**:

- **Table**: `visitor_usernames (event_id, email, username, set_at)` in the points domain.
  - primary key `(event_id, email)`;
  - unique index on `(event_id, lower(username))`;
  - CHECK: 3–24 characters of `[A-Za-z0-9 ._-]`, already trimmed, and **not** ending in `_` plus 8
    digits.
- **Display name**: `COALESCE(chosen username, default handle)`. Every reader that shows a visitor
  handle — `HandlesForEmails`, the `RankLedgerPage` LATERAL, the ledger and booth/tenant activity
  readers — gains that `LEFT JOIN`.
- **Reset** (FR-041) deletes the row, so the visitor shows their own default handle, which already
  follows the prefix (R11).

**Rationale**:

- A separate table makes "default vs chosen" (FR-032) a fact of the schema, not a flag that can
  disagree with the data.
- A prefix re-issue (R11) then never has to ask which `attendees.username` values are chosen: every one
  of them is a default by construction.
- `lower(username)` gives case-insensitive uniqueness in the database, so two visitors saving "Dotmod"
  and "DOTMOD" at once leave exactly one holder (FR-036).
- The "not ending in `_` + 8 digits" CHECK makes a chosen name unable to collide with a default one
  (FR-035).

**Spec alignment**: FR-041 said "a freshly issued default name". A reset now restores the visitor's
**own** default name, the one issued with their ticket. It is equally anonymous and needs no
generator, and the spec wording is updated to match.

**Alternatives rejected**:

- *A `username_chosen BOOLEAN` on `attendees`.* The handle is copied across several attendee rows per
  email (`UpdateAttendeeDetails` reconciliation, `order.sql:660-680`), so the flag must stay consistent
  across rows. It would also put a points-surface decision in the order domain's table.
- *Uniqueness in application code.* It can be raced, against FR-036's "enforced by the database".

---

## R11 — Re-issuing default names when the prefix changes

**Decision**:

1. **One transaction.** `event.Service.SetEventPrefix` runs `db.InTx`:
   - `UpdateEventUsernamePrefix` — which takes the `events` row lock;
   - then `HandleReissuer.ReissueDefaultHandles(ctx, tx, eventID, prefix)`, an interface the event
     domain declares and `order` implements (`orderHandleReissuerAdapter` in `cmd/api/adapters.go`).
2. **The order domain's statement**:
   ```sql
   UPDATE attendees a
      SET username = @prefix || '_' || right(a.username, 8)
     FROM ticket_types tt
    WHERE tt.id = a.ticket_type_id AND tt.event_id = @event_id
      AND a.username ~ '_[0-9]{8}$'
      AND a.username <> @prefix || '_' || right(a.username, 8);
   ```
3. **Closing the booking race.** `CreateAttendeeSlot` and `UpdateAttendeeDetails` read the prefix, or a
   peer's handle, through a sub-select that gains `FOR SHARE OF e` on the `events` row.
4. **After commit**, the event domain calls a `LeaderboardNotifier` adapter onto `LiveHub.Publish(eventID)`,
   so open boards re-read.
5. **The test is inverted.** `TestChangingThePrefixLeavesHandlesAlreadyIssuedAlone`
   (`internal/event/admin_event_scope_test.go:261`) becomes
   `TestChangingThePrefixReissuesDefaultHandlesOnly`. A DB-backed test races a booking against a prefix
   change.

**Rationale — atomicity**: FR-038 requires the re-issue to be all-or-nothing for the event. One
transaction spanning the prefix write and the attendee update does that, and repositories join a
transaction through `WithTx(tx)` (`points/repository.go:32`, order's `queries.WithTx`).

**Rationale — the race, stated precisely**:

- Without step 3, a booking transaction T2 can read the old prefix inside `CreateAttendeeSlot` before
  the prefix transaction T1 commits.
- T1's `UPDATE attendees` cannot see T2's uncommitted row. T2 then commits a default handle under the
  old prefix after the re-issue has "finished".
- `FOR SHARE` closes that window both ways:
  - if T1 holds the row lock, T2 waits and re-reads the new prefix;
  - if T2 already holds the share lock, T1 waits for T2 to commit, and T1's update then sees T2's row.
- Share locks do not conflict with each other, so bookings never wait on bookings. They wait only on a
  prefix change or an event edit, both rare and milliseconds long.
- Lock order is acyclic:
  - T2 locks the quota row, then the event row (share);
  - T1 locks the event row, then updates attendee rows, which T2's share holders have not yet locked
    for update.

**Principle IV note**: this adds a **share lock**, not a network or cache call, to the order-writing
transaction. The rules against a Redis or gateway call inside that transaction are untouched. The lock
blocks no concurrent buyer. It is recorded in plan.md's Complexity Tracking because it does sit in the
hot path.

**Where the statement lives**:

- `attendees` belongs to `order`. `UPDATE … FROM ticket_types` reads the event's ticket types without
  writing them, the same shape `CreateAttendeeSlot` already uses.
- Principle II forbids cross-domain JOINs only on writes to another domain's table. This statement
  writes only `attendees`, and it lives in `order`.

**Cache**: none. `ListAttendeesAdmin` does not select `username` (`order.sql:421-435`), and no cached
DTO carries a handle.

**Alternatives rejected**:

- *Derive the display name at read time as `prefix || '_' || right(username, 8)`.* It is race-free with
  no locks, but every present and future reader of `attendees.username` must remember to derive. A
  stored value that lies once any reader forgets is how drift starts.
- *Re-run the rename after commit to catch stragglers.* It narrows the race without closing it.
- *Lock `ticket_types` rows `FOR UPDATE` in the prefix transaction.* That serializes buyers behind an
  admin edit, which is what Principle IV exists to prevent.

---

## R12 — Recording a story submission atomically

**Decision**: `points.Service.SubmitStory` runs one `db.InTx`, performing FR-047's steps in order.

**Tables**:

- `story_submissions`
- `visitor_story_allowance (event_id, email, day DATE, used INT)`, primary key
  `(event_id, email, day)`
- three `uploads` rows

Full definitions are in [data-model.md](./data-model.md).

**Steps**:

1. **Holds a live ticket** (R5). Otherwise 404 `VISITOR_NOT_REGISTERED`.
2. **Window and admission.**
   - `LeaderboardWindowState` gives 409 `LEADERBOARD_NOT_OPEN` or `LEADERBOARD_CLOSED` — existing
     codes 409015 and 409016.
   - `EmailAdmittedAt` false gives 409 `TICKET_NOT_ADMITTED` (existing code).
3. **Settings** (`Repository.Settings`) inside the transaction. `social_upload_limit = 0` gives 409
   `STORY_SUBMISSIONS_OFF`.
4. **Claim a daily allowance slot** — the booth-award claim's shape (`points.sql:104-111`):
   ```sql
   INSERT INTO visitor_story_allowance (event_id, email, day, used) VALUES ($1,$2,$3,1)
   ON CONFLICT (event_id, email, day) DO UPDATE SET used = visitor_story_allowance.used + 1
    WHERE visitor_story_allowance.used < @limit
   RETURNING used;
   ```
   No row gives 409 `STORY_DAILY_LIMIT_REACHED`. `day` is `PeriodStart(PeriodDay, now)` in
   Asia/Jakarta (`period.go:71-97`).
5. **Insert the submission.** A unique violation on `(event_id, story_link_key)` gives 409
   `STORY_ALREADY_SUBMITTED`.
6. **Claim the three uploads**:
   ```sql
   UPDATE uploads SET ref_id = @submission_id, file_size_bytes = …
    WHERE id = @id AND type_id = @role_type AND ref_id IS NULL
      AND uploaded_by_email = @email AND object_key LIKE 'stories/' || @event_id || '/%'
   ```
   The claimed count must be 3, or 400 `STORY_PROOF_MISSING`.
7. **Credit.** `repo.Credit` with `Source: VISITOR_SUBMISSION`, `CreatedBy: nil`,
   `StorySubmissionID: &id`, and `Delta` set to the Points per Upload read in step 3. Balance and ledger
   are written in the same transaction (`repository.go:135-179`).
8. **After commit**: `ranking.Apply` and `live.Publish(eventID, email)`, registered separately as the
   sale does.

**Rationale**:

- Every refusal rolls back everything before it. A duplicate link found after the allowance claim
  undoes the claim, so a refused submission never spends an allowance (FR-059).
- The allowance is enforced by an atomic conditional upsert, never read-then-write (Principle XII, XI;
  FR-058).
- The duplicate link is enforced by a unique index. Two concurrent submissions of one link credit
  exactly one (FR-062).
- Step 6's email and key-prefix guards stop a visitor claiming another visitor's, or another event's,
  uploads.
- No cache or network call sits inside the transaction (Principle XI).

**Alternative rejected**: *Count today's submissions with `SELECT count(*)` before inserting.* It can
be raced, and "a cap that can be raced is not a cap" (Principle XII).

---

## R13 — The ledger's fourth source

**Decision**: One migration.

1. Drop the column CHECK `visitor_point_ledger_source_check` — the name Postgres gives an unnamed
   column check. Recreate it named, with `'VISITOR_SUBMISSION'` added.
2. `ALTER COLUMN created_by DROP NOT NULL`.
3. Add `story_submission_id UUID REFERENCES story_submissions(id) ON DELETE RESTRICT`.
4. Add `visitor_point_ledger_author CHECK ((source = 'VISITOR_SUBMISSION') = (created_by IS NULL))`.
5. Replace `visitor_point_ledger_source_scope` so that:
   - `VISITOR_SUBMISSION` requires `story_submission_id` and no tenant or booth;
   - every other branch requires `story_submission_id IS NULL`.

The name `VISITOR_SUBMISSION` is the one SCHEMA.md already reserves (SCHEMA.md:1137-1150).

**Rationale** — Principle XI's attribution rule, made structural:

- A staff source **must** name a user.
- A visitor source **must not**, because inventing a staff author "is worse than none".
- The visitor identity it names is the entry's own `(event_id, email)` plus the submission it came from.
- Distinguishing by source alone holds by the CHECK.
- The trigger refusing UPDATE and DELETE is untouched.

**Consequences for readers**:

- `ListEventLedger` joins `users` for the actor, and becomes a `LEFT JOIN`.
- Visitor History renders the actor as "Visitor" and the activity as "Story" (spec 028 FR-221's
  deferred value).
- The admin ledger table test that asserts "Story" never renders
  (`ledger-table.test.tsx:83-109`) is inverted.

---

## R14 — Visitor uploads to the object store

**Decision**:

1. **Upload types**: seed `master_upload_type` ids 4 `STORY_FOLLOW_EVENT`, 5 `STORY_FOLLOW_PLATFORM` and
   6 `STORY_PROOF`, with `OVERRIDING SYSTEM VALUE` as the first three were.
2. **Store policy**: `typePolicy` maps them to a new **private** prefix, `stories`. Keys are
   `stories/<event_id>/YYYY/MM/DD/<uuid>.jpg`.
3. **`uploads` table**: `created_by` becomes nullable, and `uploaded_by_email VARCHAR(255)` is added,
   with CHECK `(created_by IS NULL) <> (uploaded_by_email IS NULL)`.
4. **Credential endpoint**: `POST /api/v1/leaderboard/:event_id/story/upload-credentials` mints one
   presigned POST per role — three credentials, each constrained to one key, one content type and 5 MB.
   It creates the three `uploads` rows with `uploaded_by_email`.
5. **Pre-checks**: before minting, the endpoint runs steps 1–3 of R12 plus a non-claiming allowance
   read. A visitor who cannot submit is told so before uploading three images (FR-055). The
   authoritative checks still run at submission.
6. **Webhook**: `docker-compose.yml`'s `objectstore-init` adds `stories/` to the webhook prefixes, so
   the existing scan worker verifies the bytes (`verify.go:57-116`).
7. **Sweeper and reads**: the orphan sweeper is type-blind already. Staff read proofs through a
   presigned GET, as spec 028 FR-094 does (R16).

**Rationale**:

- Principle X admits browser-direct transfer only under a per-object, single-purpose credential.
  Spec 028's mechanism already mints exactly that; only the actor changes.
- Three types rather than a role column keep FR-091's `(type_id, ref_id)` addressing intact.
- The nullable-plus-email pair mirrors R13's attribution: a staff upload names a user, a visitor upload
  names the email.
- A separate `stories/` prefix keeps the bucket policy's public `brand/*` rule unable to match
  submissions.

**Degradation (FR-054)**: with the store disabled or unreachable, the credential endpoint answers 503
`OBJECTSTORE_UNAVAILABLE` (the existing refusal), which the frontend words as "Uploads are unavailable
right now. Please try again in a few minutes." The mission page shows its try-again message. The
board, identification and username flows do not touch the store.

---

## R15 — Validating and normalising the story link

**Decision**:

- **Normalisation**: `normaliseStoryLink(raw)` (Go, in points) parses the URL and requires all of:
  - scheme `https`;
  - host `instagram.com` or `www.instagram.com`, compared case-insensitively;
  - a path beginning `/stories/`.

  The duplicate key is `instagram.com` plus the path with any trailing slash removed. Query, fragment,
  host case and a leading `www.` are ignored.
- **Storage**: the raw link and the key are stored separately; the unique index is on the key.
- **Client check**: the frontend runs the same rule in `schema/points/visitor.ts` for immediate
  feedback (FR-045). The server remains the enforcement.
- **Path case is preserved.** Instagram usernames in story paths are case-insensitive but story ids are
  not, and folding the whole path could merge two different stories.

**Alternative rejected**: *Store only the raw link with a case-insensitive unique index.*
`?igsh=…` share parameters differ per share, so the same story would pass as new.

---

## R16 — Story Management endpoints and reversal

**Decision**:

**Admin endpoints** (`staffAPI`; the event comes from the session):

- `GET /admin/story-submissions?page&limit&query` — case-insensitive substring over display username,
  email and ticket name, newest first;
- `GET /admin/story-submissions/:id/proofs` — three presigned GETs, 5-minute TTL, filtered by the
  session event in the WHERE clause as `ProofsForEntry` is;
- `POST /admin/story-submissions/:id/reverse` — mirroring `POST /admin/booths/:id/awards/:entry_id/reverse`
  (`handler.go:855`).

**Super-admin endpoints** (`adminAPI`) — the same three under `/super-admin/story-submissions`, with an
`event_id` filter on the list.

**Reversal** (`Service.ReverseStorySubmission`) runs one transaction:

1. Select the submission `FOR UPDATE`, scoped to the event and `deleted_at IS NULL`.
2. `repo.Credit` an `ADMIN_ADJUSTMENT` of minus the award, with `Reverses` pointing at the submission's
   ledger entry and `CreatedBy` set to the staff user.
3. `UPDATE story_submissions SET deleted_at = now(), deleted_by = @user`.
4. After commit: `ranking.Apply` and `Publish`.

**Why a reversal cannot be doubled or blocked**:

- The unique index `visitor_point_ledger_one_reversal_per_entry` makes a doubled reversal impossible:
  a 23505 maps to 409 `SUBMISSION_ALREADY_REVERSED` (FR-069).
- No negative-balance refusal applies. FR-069 reverses the full award even below zero, as `VoidSale`
  already can (spec 028 A-31).

**Permissions**: migration `000054_story_management_permissions` seeds the Story Management routes into a new permission folder
"Story Management". It grants role 3 (Admin) the admin routes and role 5 (Super Admin) both sets,
explicitly, because the folder grant in 000019 does not reach later rows. `permissions_test.go` enforces
coverage.

**Username reset (FR-041)**:

- `POST /admin/leaderboard/username-reset {email}` and
  `POST /super-admin/events/:id/username-reset {email}`.
- The email is in the body, not the path, so it stays out of access logs.
- In the UI it is a row action on the admin leaderboard table, next to Adjust points, shown only when
  the row's name is chosen. For a Super Admin it is a row action on the super-admin attendees list.

---

## R17 — Throttling

**Decision**: New policies in `pkg/config/throttle.go`, each with `_ENABLED`, `_RATE` and `_BURST`
(or `_ENABLED` and `_MAX_CONNS` for the stream, following `RATE_LIMIT_STATUS_STREAM_MAX_CONNS`), listed
in `ratePolicies()` and `reportThrottleConfig`:

| Surface | Covers | Shipped default |
|---------|--------|-----------------|
| `RATE_LIMIT_VISITOR_IDENTIFY` | identification | rate 0.2/s, burst 5 |
| `RATE_LIMIT_VISITOR_USERNAME` | username change | rate 0.2/s, burst 5 |
| `RATE_LIMIT_VISITOR_SUBMIT` | upload credentials and submission | rate 0.5/s, burst 10 |
| `RATE_LIMIT_LEADERBOARD_STREAM` (`_MAX_CONNS`) | concurrent public streams per client address | 4 connections |

Each group is mounted with the `rateLimit(active, rate, burst, idle)` helper (`main.go:50-55`). The
master switch `RATE_LIMIT_ENABLED` still gates all of them.

**Rationale**:

- Principle XII and FR-021 each require their own switch and env thresholds.
- Identification is the enumeration-sensitive surface: it confirms whether an address attended. It gets
  the tightest rate that still lets a visitor retype a mistyped address a few times.
- Submission needs a looser burst, because one mission is one credential call followed by one submit.
- The public board read is not throttled. It is served from the admitted ranking cache, and existing
  public reads such as the event list are not throttled either.
- The daily allowance is **not** one of these and is never called a throttle (Principle IX; FR-021). It
  keys on an email any caller can type.

**Acceptance**: `rate-limit.spec.ts`, against `api-throttle` on port 8102, gains a scenario refusing
the sixth identification in a burst.

---

## R18 — Compressing uploads in the browser (FR-076, FR-077)

**Decision**:

- **The function**: `lib/upload/compress-image.ts` exports `compressForUpload(file, deps?)`:
  1. `createImageBitmap(file, { imageOrientation: "from-image" })` — keeps a sideways phone photo the
     right way up;
  2. draw onto an `OffscreenCanvas`, falling back to a detached `<canvas>`, over a white fill;
  3. `convertToBlob` / `toBlob` with `type: "image/jpeg", quality: 0.7`;
  4. return a `File` named `<stem>.jpg`.

  Any failure throws `ImageEncodeError`.
- **Where it runs**:
  - `uploadProof` (`lib/points/upload-proof.ts:51`) — tenant proofs;
  - `uploadBrandImage` (`lib/event/upload-brand-asset.ts:54`) — **only when `kind === "banner"`**. A
    logo passes through untouched (FR-077);
  - the new story upload.
- **Order**: all of them **compress, then mint, then POST**. Minting follows compression because the
  credential pins the content type, which is now always `image/jpeg` for compressed kinds, and the
  claimed `file_size_bytes` is the compressed size.
- **Validation before compression**: pick-time type and 5 MB checks stay where they are
  (`image-dropzone.tsx:154-174`, `schema/points/transaction.ts:26-51`) and run on the original, as
  clarified.
- **Failure**: a throw becomes the flow's existing failure message (`UPLOAD_FAILED`,
  `BRAND_UPLOAD_FAILED`, or the mission's).

**Rationale**:

- The bytes never reach the API or Next.js (Principle X; FR-092), so the browser is the only place the
  step can run.
- The platform encoder is enough: JPEG at a quality number is exactly what canvas does. That keeps the
  frontend's runtime dependency enumeration unchanged (Technology Stack Requirements).
- The white fill makes a transparent PNG proof deterministic instead of black.

**Tests**:

- **Unit**: happy-dom has no canvas, so `deps` injects `decode` and `encode`. The unit test pins
  quality 0.7, `image/jpeg`, the white fill, the renamed extension, the orientation option and the
  throw path.
- **Acceptance**: a scenario attaches a **PNG** fixture, and reading the stored proof back shows JPEG
  magic bytes (`FF D8 FF`). That proves the conversion happened in the browser that ships.
- **Server**: the scan worker still sniffs bytes against the declared type (`verify.go`), so a client
  that lies about the type is caught as today.

**Alternatives rejected**:

- *`browser-image-compression` or similar.* It adds a runtime dependency for a few lines of platform
  code.
- *Server-side re-encoding.* The server never has the bytes, and routing them through the server is
  what Principle X's transfer exception exists to avoid.

---

## R19 — The intro fade

**Decision**:

- **Library**: none new. `tw-animate-css`, already imported (`app/globals.css:2`) and already used with
  `motion-safe:` prefixes on the admin podium, runs the intro.
- **Component**: `leaderboard-experience.tsx` holds a three-state machine: `intro` → `onboarding` →
  `board`.
  - "Welcome to Millions Vault" renders with `motion-safe:animate-in fade-in`, holds, then
    `animate-out fade-out`.
  - After 2.4 s it hands to the onboarding. That is inside FR-003's 3-second bound, and a test pins the
    constant.
  - `prefers-reduced-motion` makes every animation class inert through `motion-safe:`, and the state
    machine skips the hold, so the change is immediate.
- **Skipping the intro**: `?view=board` starts in `board`. The mission page's back link and the
  post-submission redirect use it (FR-003, FR-048).

**Rationale**: the user said framer-motion *may* be used, not that it must be. The constitution's
Technology Stack bullet is a binding enumeration of frontend runtime dependencies. Adding `motion`
would need that enumeration extended, with PRD and ARCHITECTURE synced, for one fade that the existing
animation utility already does.

**Alternative, recorded so it is a choice rather than an omission**:
`motion` (`motion/react`: `AnimatePresence mode="wait"`, `MotionConfig reducedMotion="user"`). It is
worth adopting if later visitor screens need spring, layout or gesture animation the utility classes
cannot express. At that point the enumeration amendment is justified by more than one fade.

---

## R20 — The success dialog after a submission

**Decision**:

- **Move**: `components/operator/success-modal.tsx` moves to `components/shared/success-modal.tsx` as
  `SuccessModal`. Its three consumers — `transaction-form.tsx:177-205`, `award-panel.tsx:145-164` and
  `admission-panel.tsx:159-171` — import the new path, and its test moves with it.
- **Visitor use**: the mission form opens it with title "Mission Completed!" and description
  "+{award} Points". `onDone` calls `router.replace("/events/{slug}/leaderboard?view=board")`.
- **Unchanged**: the 3-second timer, the absence of controls and the undismissable dialog.

**Rationale**:

- AGENTS.md reserves `components/shared/` for a component more than one audience renders. `operator/`
  is the operator workspaces' folder, and a visitor page importing from it would blur that line.
- The component's own header says the behaviour is fixed and the words are the caller's, which is
  exactly this reuse.

---

## R21 — The "EVENT ENDS IN" countdown

**Decision**:

- **Target**: `ends_at` is `event_point_settings.leaderboard_to` when set, else `events.end_date`. The
  API returns it on the public board and on `/me`.
- **Component**: `components/visitor/points/event-end-countdown.tsx` renders days, hours, minutes and
  seconds. It borrows `sales-countdown.tsx`'s mount-guard pattern (null until mounted, to avoid
  hydration drift), and shows an ended state at zero rather than rendering nothing.

**Rationale**: earning stops at the window's end (spec 028 FR-275), so that is the moment the
countdown is honest about. An unbounded window falls back to the event's own end.

---

## R22 — Acceptance rig changes

**Decision**:

1. **Object store in the bring-up.** `AGENTS.md`'s bring-up becomes
   `docker compose up -d postgres redis mailpit objectstore objectstore-init`. The API already defaults
   to `localhost:9100` and reads `backend/.env`. The story specs need a real store, just as the
   existing banner scenario (`admin-event.spec.ts:1446-1502`) already does implicitly.
2. **Visitor secret.** `playwright.config.ts` passes `VISITOR_TOKEN_SECRET` (a fixed 32+ byte test
   value) to both `api` and `api-throttle`.
3. **New spec files**, each with its own `CLIENT_SUBNETS` entry:
   - `visitor-leaderboard.spec.ts` — octet 32
   - `story-mission.spec.ts` — octet 33
4. **Existing specs that change**:
   - `event-admin.spec.ts:1850` — the "Story" count-zero assertion inverts;
   - `admin-event.spec.ts` — the banner scenario additionally asserts the stored banner is JPEG, and a new
     logo scenario asserts a PNG logo is stored unchanged (FR-077);
   - `operator-scan.spec.ts` — a new till scenario attaches a PNG proof and reads the stored bytes back
     as JPEG through the existing ledger proof link (FR-071);
   - `rate-limit.spec.ts` — the identification throttle.
5. **New support helpers** in `__test__/support/points.ts`:
   - `identifyVisitor(page, eventId, email)`
   - `visitorApiToken(eventId, email)` — calls the identify endpoint
   - `submitStoryViaApi(token, …)`
   - `adjust(adminToken, email, delta)` — replacing the inline adjust calls the report found

   Arrangement stays through the real API (Principle VIII; FR-075).

**Rationale**: a story submission cannot be proven without an object store, and "compressed in the
browser" cannot be proven without reading the stored bytes back. Both are what the gate exists to
verify.

---

## R23 — Observability

**Decision**:

- **Structured records**: every visitor-surface outcome emits one record through the existing slog
  logger with `route`, `outcome`, `event_id` and `trace_id`/`span_id`. That covers identify
  accepted/refused, username saved/taken, submission credited/refused plus the refusal code, and
  reversal. Emails, usernames, story links and ticket names are **not** included (FR-074; Principle X).
- **Metric**: one counter, `points_story_submissions_total{outcome}`, joins
  `pkg/observability/points.go`. The outcome label is the refusal code or `credited`, never an
  identifier.
- **Test**: a log-capture test beside `no_amount_test.go` asserts no email appears.

---

## R24 — Cache posture

**Decision**: **No new cacheable surface.**

- The public board reads the ranking through the surface Principle VII already admits: the per-email
  totals and the ranking over them.
- Display-name resolution, `/me`, the running-event read, Story Management lists and proof links all
  read PostgreSQL directly.
- ARCHITECTURE.md §3.6a is not touched by this feature.

**Rationale**: every one of those reads is either time-derived, per-visitor, or a staff list not on
Principle VII's enumeration. Adding one would need an amendment, and none is slow enough to justify it.

---

## R25 — Telling a visitor they cannot claim before they upload

**Decision**:

- **State**: `/me` returns `mission: {state, points_per_upload, used_today, daily_limit}`.
- **Priority**: `state` is one of the following, first match wins:

  | State | Condition |
  |-------|-----------|
  | `off` | limit 0 |
  | `not_started` | window not yet open |
  | `ended` | window closed |
  | `not_admitted` | no ticket scanned in |
  | `limit_reached` | today's allowance used |
  | `open` | none of the above |

- **Banner**: hidden for `off` and `ended`.
- **Mission page**: shows the matching FR-047 notice and disables submission for every state except
  `open`.
- **Enforcement**: the server re-checks everything at submission (R12).

**Rationale**: FR-055 asks that a visitor never be made to attach three screenshots they cannot claim.
The authoritative checks stay transactional; this is the same answer, computed earlier for display.

---

## R26 — Admission is membership (clarified 2026-09-17, Constitution v9.0.0)

**Decision**: a visitor whose email holds a ticket the gate has admitted is a **participant** on zero
points. The ranking is the ledger's participants plus the admitted ones, and both paths — the
PostgreSQL aggregate and the cached sorted set — produce the same order.

- **The ledger path** reads membership in-domain. `RankingTotals` and `RankLedgerPage` in
  `internal/points/queries/points.sql` union the windowed ledger aggregate with the event's USED
  tickets, keyed `lower(trim(attendees.email))`. An admitted email with no in-window entry stands on
  `0` with `MIN(validated_at)` as its instant. ARCHITECTURE.md §3.2 forbids cross-domain JOINs only
  for writes, and `RankLedgerPage` already read `attendees` for handles.
- **`SumLedgerByEmail` is untouched.** It also rebuilds balances, and a balance row for somebody who
  never scored would be invented data (Principle XI).
- **The undated admission is the zero `time.Time`, sorting LAST, in both sorts.** `validated_at` is
  NULL for every admission before migration 000051. The cache's `sortRanked` already put a zero
  instant last; the ledger path's `sortStandings` put it FIRST — harmless while no row could carry
  one, and the first thing a flush would have re-ordered once one could. Both now end in the email.
- **The cache gains `Admit`**: marker absent → nothing; otherwise `ZADD NX 0` and `HSETNX` the
  instant. NX on both, so a second ticket, a late signal or a rebuild that already counted the
  visitor changes nothing. Window-agnostic: the window decides which points count, never who is on
  the board.
- **`Top` reads the whole tie at its boundary.** It read `limit+1` members by score and re-sorted by
  time, which survives one tie across the cut and not hundreds of admissions on zero — which of them
  made the Top 20 was decided by Redis's reverse-lexicographic member order. When the member after
  the cut shares its score, every member at that score is read (`ZRANGEBYSCORE s s`) before sorting.
  **Cost**: one HMGET per tied member per board read, bounded on the public side by the
  broadcaster's one read per second per event.
- **The signal**: `ticket.Service` declares `AdmissionNotifier` and calls it after a guarded UPDATE
  that applied, with the DATABASE's `validated_at` (`MarkTicketUsed … RETURNING validated_at`), so
  the cached instant and the rebuilt one are the same instant. `cmd/api` satisfies it by resolving
  the holder and calling `points.Service.RecordAdmission`, which admits into the all-time ranking
  and the set duration (the two-key rule of `project`) and wakes the boards with the email.
  Optional, as Principle XI requires: no notifier, no change to admission.
- **Addressless tickets are not listed on admission.** FR-008 names an email. Their points still
  rank under the placeholder key, as before.
- **No USED → REVOKED write path exists today.** The status filter covers one if it is added; the
  cache would keep that member until its TTL or a reconciliation.

**Rationale**: the alternatives each broke a rule. A zero-delta ledger entry on admission is
forbidden twice over — gate admission may not write the ledger, and four sources is a closed set.
Reading admissions only into the cache would make a ranking PostgreSQL cannot reproduce.
