# Frontend Contract: Visitor Leaderboard, Story Mission & Default-Name Prefix

**Feature**: [spec.md](../spec.md) · **API**: [http-api.md](./http-api.md) · **Research**: [research.md](../research.md)

This contract covers the application's own surfaces: its routes, its route handlers, its server actions,
the cookie it holds and the copy it shows. Placement follows `frontend/AGENTS.md`:

- `page.tsx` is always a server component;
- API reads go through a server component or a GET route handler under `app/api/`;
- writes are server actions under `services/`;
- one exported component per file, at most 500 lines.

---

## 1. Pages

| URL | File | Mode | Renders |
|-----|------|------|---------|
| `/events/{slug}/leaderboard` | `app/(leaderboard)/events/[slug]/leaderboard/page.tsx` | dynamic | Server-reads the board and, if a visitor cookie exists, `/me`. Renders `LeaderboardExperience` |
| `/events/{slug}/leaderboard/mission` | `app/(leaderboard)/events/[slug]/leaderboard/mission/page.tsx` | dynamic | No visitor cookie → `redirect("/events/{slug}/leaderboard?view=board&identify=1")` (FR-042). Otherwise reads `/me` and renders `MissionForm` |

`/leaderboard` was a forwarder here until 2026-09-16 and is now **not a route at all**: the framework
answers it as it answers any unknown address (FR-001).

**Shared files**:

- `app/(leaderboard)/events/[slug]/leaderboard/layout.tsx` resolves the event through the cached public
  event read. An unpublished event calls `notFound()` (FR-001). It renders the leaderboard's dark
  background and nothing of `(visitor)`'s chrome.
- Each page gets a `loading.tsx` stating **no figure** (AGENTS.md: no points, no rank, no count).
- `scripts/route-modes.json` gains all three routes as `dynamic`, reseeded through
  `bun run build:check -- --write`.

**Query parameters on the board page**:

| Parameter | Effect |
|-----------|--------|
| `view=board` | Skips the intro and onboarding (FR-003) |
| `identify=1` | Opens the identification dialog on arrival |

Both are removed from the address with a SHALLOW `window.history.replaceState` once applied, so a
reload replays the arrival rather than a bookmark skipping it forever. Not `router.replace`: that is a
navigation, which remounts `LeaderboardExperience` and re-runs its initial stage against an address
that no longer carries the parameter — the visitor lands on the board and is thrown back to the intro
a beat later (measured 2026-09-16).

---

## 2. Route handlers — GET only, under `app/api/`

| Route | Upstream | Notes |
|-------|----------|-------|
| `app/api/leaderboard/[eventId]/route.ts` | `GET /leaderboard/:event_id` | `proxyRead`, `no-store` |
| `app/api/leaderboard/[eventId]/me/route.ts` | `GET /leaderboard/:event_id/me` with `X-Visitor-Token` | Reads the cookie server-side; **no cookie → 401 without calling the API** |
| `app/api/leaderboard/[eventId]/stream/route.ts` | `GET /leaderboard/:event_id/stream` | Pipes SSE untouched with the admin stream proxy's headers (`lib/server/stream-route.ts:43-53`, `proxyStream`); forwards the client address, and the visitor token when the cookie exists — never refuses without one |
| `app/api/admin/story-submissions/[id]/proofs/route.ts` | `GET /admin/story-submissions/:id/proofs` | Staff session |
| `app/api/super-admin/story-submissions/[id]/proofs/route.ts` | `GET /super-admin/story-submissions/:id/proofs` | Staff session |

Each gets a `route.test.ts` beside it (AGENTS.md: route handlers still need tests).

---

## 3. Server actions — `services/`

Every action:

- validates input against a Zod schema in `schema/points/visitor.ts` or `schema/points/story.ts`;
- returns `ActionResult` with field errors;
- authorises itself;
- relies on Next.js's Origin-equals-Host check as its origin verification (research R4).

| Action | File | Authorises by | Calls |
|--------|------|---------------|-------|
| `identifyVisitor(eventId, email)` | `services/points/visitor/identify-visitor.ts` | none (the assertion itself) | `POST …/visitor/identify`; on success **sets the cookie** (§4) |
| `changeUsername(eventId, username)` | `services/points/visitor/change-username.ts` | visitor cookie present | `PUT …/visitor/username` |
| `mintStoryUploads(eventId)` | `services/points/visitor/mint-story-uploads.ts` | visitor cookie present | `POST …/story/upload-credentials` (always `image/jpeg`) |
| `submitStory(eventId, input)` | `services/points/visitor/submit-story.ts` | visitor cookie present | `POST …/story` |
| `reverseStorySubmission(id, workspace)` | `services/points/story/reverse-submission.ts` | `requireAdminSession()` | `POST /{admin,super-admin}/story-submissions/:id/reverse` |
| `resetVisitorUsername(email, workspace, eventId?)` | `services/points/reset-username.ts` | `requireAdminSession()` | `POST /admin/leaderboard/username-reset` or `/super-admin/events/:id/username-reset` |

**Errors**: a visitor action receiving `401 VISITOR_TOKEN_INVALID` clears the cookie and returns a
result that reopens identification. `lib/server/action-result.ts`'s `SPEAKABLE_CODES` gains:

- `VISITOR_NOT_REGISTERED`
- `USERNAME_TAKEN`
- `STORY_SUBMISSIONS_OFF`
- `STORY_DAILY_LIMIT_REACHED`
- `STORY_ALREADY_SUBMITTED`
- `STORY_PROOF_MISSING`
- `TICKET_NOT_ADMITTED`
- `OBJECTSTORE_UNAVAILABLE`

`LEADERBOARD_NOT_OPEN` and `LEADERBOARD_CLOSED` are already speakable.

**Byte transfer**: the upload itself is not an action. It is Principle X's bounded object transfer,
performed by `lib/points/upload-story-proofs.ts`: compress (§5), then `mintStoryUploads`, then POST each
file with **every policy field before `file`** and no `Content-Type` header, exactly as
`lib/points/upload-proof.ts` does.

---

## 4. The visitor cookie (research R3, R4)

| Property | Value |
|----------|-------|
| Name | `visitor_<event_id>` |
| Value | The visitor token returned by identification |
| `httpOnly` | `true` — page script cannot read it (Principle XII) |
| `sameSite` | `"lax"` |
| `secure` | `NODE_ENV === "production"` |
| `path` | `/` |
| `maxAge` | Seconds until the token's `expires_at` (≤ 30 days, A-11) |

**Owned by** `lib/server/visitor.ts`:

- `visitorCookieName(eventId)`
- `readVisitorToken(eventId): Promise<string | null>`
- `setVisitorToken(eventId, token, expiresAt)`
- `clearVisitorToken(eventId)`

`lib/server/api.ts`'s `RequestOptions` gains `visitorToken?: string`, which is sent as
`X-Visitor-Token`.

**Not staff state**: `proxy.ts` and `lib/server/gatekeeper.ts` never read it, because the gatekeeper
evaluates no credential on public routes (Principle X).

**Naming (Principle XII)**: identifiers, files and comments say *visitor token* or *visitor
identifier*. None of `session`, `login`, `signIn`, `auth` or `account` may appear in these modules.

---

## 5. Image compression (FR-076, FR-077, research R18)

**API**: `lib/upload/compress-image.ts` exports

```ts
compressForUpload(file: File, deps?: EncoderDeps): Promise<File>   // JPEG, quality 0.7, "<stem>.jpg"
class ImageEncodeError extends Error {}
```

| Caller | Compresses? | Mints with |
|--------|-------------|------------|
| `lib/points/upload-proof.ts` (tenant proof) | yes | `image/jpeg` |
| `lib/event/upload-brand-asset.ts`, `kind: "banner"` | yes | `image/jpeg` |
| `lib/event/upload-brand-asset.ts`, `kind: "logo"` | **no** (FR-077) | the original type |
| `lib/points/upload-story-proofs.ts` (three proofs) | yes | `image/jpeg` |

**Rules**:

- **Order**: compress, then mint, then POST.
- **Pick-time validation**: the type and 5 MB checks keep running on the original at pick time
  (`image-dropzone.tsx`, `schema/points/transaction.ts`), unchanged.
- **Preview**: shows the original.
- **Failure**: `ImageEncodeError` surfaces as that flow's existing upload-failed message. Nothing is
  uploaded.

---

## 6. Components

**Visitor components** (`components/visitor/points/`) — each client component is added to the AGENTS.md
census with the browser capability that earns it:

| Component | Client? | Capability / purpose |
|-----------|---------|---------------------|
| `leaderboard-experience.tsx` | yes | State (intro → onboarding → board), a timer, the URL (`view`, `identify`). Owns the live hook |
| `leaderboard-intro.tsx` | no | "Welcome to Millions Vault" with `motion-safe:` fade classes |
| `earn-points-onboarding.tsx` | yes | An event handler ("View the Leaderboard") |
| `public-podium.tsx` | no | Ranks 1–3, 2-1-3 order, initials avatar, "YOU" when `entry_id` matches |
| `public-standings-list.tsx` | yes | Ranks 4–20 with `useRankTransition` keyed by `entry_id` |
| `leaderboard-header.tsx` | no | Event logo plus the chip or "COME JOIN US!" slot |
| `visitor-chip.tsx` | yes | An event handler (the edit control). Shows "Rank N" only when `rank` is present |
| `identify-dialog.tsx` | yes | Form state, a transition, the router |
| `change-username-dialog.tsx` | yes | Form state, a transition, the router |
| `standing-card.tsx` | no | Total points, the progress copy (§7), the countdown slot |
| `event-end-countdown.tsx` | yes | State, an effect (1 s interval), mount guard |
| `mission-banner.tsx` | no | Link to the mission. Rendered only when `mission.state` is not `off` or `ended` |
| `mission-form.tsx` | yes | State (three files, link), a transition, the router, the success modal |
| `proof-slot.tsx` | yes | The File API. Shows "[ PENDING ]" or "[ UPLOADED ]" with the file name. Picks from camera or gallery |

**Hooks**:

- `hooks/points/useVisitorLeaderboard.ts` — the EventSource to `/api/leaderboard/{eventId}/stream`;
  replaces entries per frame; reports `ownChanged` when a frame's `changed` is non-empty (research R9).
- `lib/points/standing.ts` — `deriveStanding(entries, ownEntryId, ownPoints)`: the live rank,
  membership, "YOU" and both gaps (data-model §3.3). It never yields a rank for an entry absent from the
  20. The `/me` query is invalidated only on `ownChanged`.
- `hooks/useRankTransition.ts` — `Rankable` becomes `{ key: string; rank: number }`. The admin
  leaderboard passes `key: email`.

**Staff components**:

- `components/admin/story/story-submissions-table.tsx` (client) — `ServerDataTable`,
  `SearchParamInput name="query"`, and `EventFilter` when `showEventFilter`. One component serves
  `/admin` and `/super-admin`, the user-management precedent.
- `components/admin/story/proof-viewer-dialog.tsx` (client) — fetches the proofs route handler and shows
  the three images.
- Deletion uses `components/shared/confirm-destructive-dialog.tsx`; no new dialog.
- Pages:
  - `app/(admin)/admin/(workspace)/story-management/page.tsx`
  - `app/(super-admin)/super-admin/(workspace)/story-management/page.tsx`

**Moved and changed**:

- `components/operator/success-modal.tsx` → `components/shared/success-modal.tsx`, exported as
  `SuccessModal`. The tenant, game-master and gate-keeper consumers update their import (research R20).
- `components/admin/admin-shell.tsx` gains "Story Management" → `/admin/story-management`, between Booth
  Management and Event Management, where the absence comment sits today (lines 107-114).
  `admin-shell.test.tsx:59-70` inverts for "Story Management".
- `components/super-admin/admin/console-shell.tsx` gains "Story Management" →
  `/super-admin/story-management`.
- `components/admin/leaderboard/leaderboard-table.tsx` adds a "Reset username" item to the row's
  actions menu when `username_is_default` is false.
- `components/super-admin/order/attendee-table.tsx` adds the same row action.
- `components/admin/ledger/ledger-table.tsx` renders "Story" for `VISITOR_SUBMISSION`. Its test
  (`ledger-table.test.tsx:83-109`) inverts.
- `components/shared/event-detail/prefix-form.tsx`:
  - the warning (lines 20-28) becomes "Changing the prefix renames every visitor still on a default
    name. Names visitors chose themselves are not changed." (FR-039);
  - the preview keeps `${prefix}_04817263`.
- `lib/points/visitor-name.ts`: the stale header comment (lines 5-20) is corrected.

---

## 7. Copy — the strings acceptance scenarios assert

| Where | String |
|-------|--------|
| Intro | `Welcome to Millions Vault` |
| Onboarding title / action | `How to Earn Points` / `View the Leaderboard` — shown only to a device with NO recognised visitor; the intro hands straight to the board for one that has one (FR-003, 2026-09-21) |
| Board heading / subtitle | `LEADERBOARD` / `Earn the most points to win the grand prize!` |
| Entry point | `COME JOIN US!` |
| Dialog | `Welcome to the JIVE Challenge!` · `Enter the email address associated with your e-ticket` · placeholder `name@email.com` · `Continue` · `Cancel` |
| Empty email / malformed email | `Email address is required` / `Enter a valid email address` |
| Not registered | `Email address not registered. Please contact the organizing committee if you're already registered.` |
| Standing label | `YOUR TOTAL POINTS` |
| Rank 1 | `🏆 You're in 1st place! Keep it up!` — node 1524-30067, changed 2026-09-17. No arrow, no figure |
| Ranks 2–20 | `Need {X} points more to claim 1st place!` where X = first place's total − the visitor's, from the LIVE board (singular `point` when X = 1) — reversed back to points 2026-09-21. The figure and its unit are BOLD against the pill's cyan, led by an up arrow (node 933-3173) |
| Not on a board with room left | `Need {X} points more to claim 1st place!` — the race is for first, not the Top 20 (changed 2026-09-17). On an EMPTY board the floor makes it `Need 1 point more to claim 1st place!` |
| Below a full board | `Need {X} points more to reach Top 20!` where X = twentieth's total − the visitor's (singular `point` when X = 1). It differs from the sentence above only in its last three words |
| Marker / chip rank | `YOU` / `Rank {N}` |
| Countdown | `EVENT ENDS IN` · `DAYS` `HOURS` `MINUTES` `SECONDS` |
| Banner | `UPLOAD YOUR EXCITING INSTAGRAM STORY!` · `Share your thrilling moments & earn +{award} Points` |
| Username dialog | `Change Username` · `Save` · `Cancel` · `Username must not be empty` · `This username is already taken.` |
| Mission title / instruction | `Claim Mission Instagram Story` · `Complete this mission to earn +{award} Points! Make sure you submit the correct proof for the points to be validated by the system.` |
| Objectives | `OBJECTIVE 01: FOLLOW ACCOUNTS` · `1. Proof of Following @jive.expo` · `2. Proof of Following @manjoindonesia` · `OBJECTIVE 02: UPLOAD STORY` · `3. Proof of Uploading Story` · `4. Your Story Link` · `Must tag Jive and Manjo` |
| Proof state | `[ PENDING ]` / `[ UPLOADED ]` |
| Submit | `SUBMIT YOUR DATA` |
| Refusals | `Please upload the required proof.` · `Please enter your story link.` · `Please enter a valid link.` · `Daily submission limit reached. You can submit again tomorrow.` · `This Instagram Story has already been submitted.` · `The challenge hasn't started yet.` · `The challenge has ended. Submissions are closed.` · `This mission opens once your ticket has been scanned at the entrance.` |
| Store unavailable | `Uploads are unavailable right now. Please try again in a few minutes.` |
| Success | `Mission Completed!` / `+{award} Points` (3 s, no controls, then the board) |
| Story Management | `Visitor Submissions` · `Manage Instagram story proofs and validate visitor points.` · `Delete Point?` · `This will deduct {points} points from {username} total score and cannot be undone.` · `Cancel` · `Delete` |

**Forbidden in any string above or any identifier behind it**: "login", "log in", "sign in",
"account", "session", "authenticate" (Principle XII). "COME JOIN US!" is the entry point's label.
