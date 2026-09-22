# HTTP API Contract: Visitor Leaderboard, Story Mission & Default-Name Prefix

**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md) · **Data model**: [data-model.md](../data-model.md) · **Research**: [research.md](../research.md)

**Conventions.** These are spec 028's conventions, unchanged:

- routes live under `/api/v1`;
- bodies are shown without the response envelope that `lib/server/api.ts` unwraps;
- errors carry a string `code`, which `pkg/apperr` maps to a numeric code;
- **the browser never calls these routes.** Principle X puts `lib/server/api.ts` in front of them. The
  acceptance suite's direct calls are the documented exception.

**Terminology (Principle XII).** A *visitor token* is the signed identifier issued by
`POST …/visitor/identify` (research R3). It is an assertion that an email holding a ticket was
supplied. It is **not** authentication, a login, a session or an account. Requests carry it as
`X-Visitor-Token`.

**New error codes.** They join `pkg/apperr`, with numeric codes taken from the next free slots in each
status band at implementation time:

| Code | HTTP | Meaning |
|------|------|---------|
| `VISITOR_NOT_REGISTERED` | 404 | The email holds no live ticket at this event (FR-017) |
| `VISITOR_TOKEN_INVALID` | 401 | The token is missing, malformed, expired, or for another event |
| `VISITOR_SURFACE_UNAVAILABLE` | 503 | `VISITOR_TOKEN_SECRET` is unset |
| `USERNAME_TAKEN` | 409 | Chosen name in use at the event, ignoring case (FR-036) |
| `STORY_SUBMISSIONS_OFF` | 409 | Daily Upload Limit is 0 (FR-061) |
| `STORY_DAILY_LIMIT_REACHED` | 409 | Today's allowance is used (FR-059) |
| `STORY_ALREADY_SUBMITTED` | 409 | Story link already used at the event (FR-062) |
| `STORY_PROOF_MISSING` | 400 | Fewer than three proofs could be claimed (FR-046) |
| `SUBMISSION_ALREADY_REVERSED` | 409 | A second reversal of one submission (FR-069) |
| `OBJECTSTORE_UNAVAILABLE` | 503 | The object store is off or unreachable, so no upload can start (FR-054). New: the tenant flow's 503 used `INTERNAL_ERROR` |

**Reused codes**: `LEADERBOARD_NOT_OPEN` (409015), `LEADERBOARD_CLOSED` (409016),
`TICKET_NOT_ADMITTED`, `VALIDATION`, `EVENT_NOT_FOUND`.

---

## Permissions

The public and visitor routes are on the public `api` group and need no permission row. Staff routes
are seeded by `000054_story_management_permissions` (Story Management folder) and `000055_username_reset_permissions` (reset routes) into their folders. The grants
are explicit, because a folder grant reaches no later row.

| Grouping (folder) | Leaf routes | Held by |
|---|---|---|
| Story Management | `GET /api/v1/admin/story-submissions`, `GET /api/v1/admin/story-submissions/:id/proofs`, `POST /api/v1/admin/story-submissions/:id/reverse` | Admin, Super Admin |
| Story Management | `GET /api/v1/super-admin/story-submissions`, `GET /api/v1/super-admin/story-submissions/:id/proofs`, `POST /api/v1/super-admin/story-submissions/:id/reverse` | **Super Admin only** |
| Leaderboard *(existing folder)* | `POST /api/v1/admin/leaderboard/username-reset` | Admin, Super Admin |
| Event configuration *(existing folder)* | `POST /api/v1/super-admin/events/:id/username-reset` | **Super Admin only** |

`cmd/api/permissions_test.go` fails the build if any of these routes is registered without its seed, or
seeded without its route.

---

## Public — no identifier needed

### ~~`GET /api/v1/events/running`~~ — WITHDRAWN 2026-09-16

It existed only to answer the bare `/leaderboard` forwarder, and that page is gone: a leaderboard is
addressed as `/events/{slug}/leaderboard` and nothing else (FR-001). The endpoint, its query and its
service method were removed with the page — an endpoint with no caller still has to be maintained,
documented and covered.

### `GET /api/v1/leaderboard/:event_id` — the public board (FR-004–FR-010, research R7)

**Response**:

```jsonc
{
  "event":   { "id": "…", "name": "JIVE 2026", "slug": "jive-2026", "logo_url": "https://…/brand/…" },
  "ends_at": "2026-09-21T15:00:00Z",           // leaderboard_to, else events.end_date (R21)
  "mission": { "points_per_upload": "100", "enabled": true },   // enabled = limit > 0 AND window not closed
  "entries": [                                  // at most 20, rank 1..20, never more
    { "entry_id": "3f9c…a1", "rank": 1, "username": "Dotmod",          "points": "24180" },
    { "entry_id": "b20e…07", "rank": 2, "username": "JAVER_04817263",  "points": "19820" }
  ]
}
```

**Rules**:

- **Never in the response**: an email, a real name, a ticket code, a balance, `last_at`, or any
  participant ranked 21 or below. A handler test asserts the serialized keys against an allowlist
  (SC-002, SC-003).
- **Points**: strings, as elsewhere in the points API, because the column is `NUMERIC(20,2)`. Whole
  numbers are rendered without a fraction.
- **Participants, not scorers** *(clarified 2026-09-17, research R26)*: an email holding a ticket the
  gate has admitted is an entry on `"0"`, ranked among equal totals by its earliest admission. Still at
  most 20: with twenty already on the board, a newly admitted visitor is not in this response (FR-007).
- **Empty window**: `entries: []` — nobody has scored in the window AND nobody has been admitted
  (FR-006, FR-035 of spec 028).
- **Unpublished or missing event**: `404 EVENT_NOT_FOUND`.
- **Cache**: served through the admitted ranking cache (Principle VII), with a ledger fallback.

### `GET /api/v1/leaderboard/:event_id/stream` — live board, SSE (FR-011, FR-012, research R9)

**Headers**: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`,
`X-Accel-Buffering: no`.

**Frames**:

```text
data: {"entries":[ …same shape as above, ≤20… ],"changed":["3f9c…a1"]}

: keep-alive
```

- **First frame**: sent immediately, with `"changed": []`.
- **Later frames**: at most one per second per event, after any credit, reversal, username change or
  prefix re-issue at the event.
- **Optional identity**: the request may carry `X-Visitor-Token`. A valid token makes an identified
  subscriber; an absent or invalid token makes an anonymous one. The stream never refuses for identity.
- **`changed`**: **per subscriber**. It is `["<own entry_id>"]` when the identified subscriber's own total
  or name moved since their previous frame — including after a prefix re-issue — and `[]` otherwise.
  An anonymous subscriber always receives `[]`. No frame carries another participant's `entry_id`, so a
  public response never names anyone ranked below 20 (FR-007).
- **Heartbeat**: every 25 s.
- **Connection cap**: `RATE_LIMIT_LEADERBOARD_STREAM_MAX_CONNS` concurrent streams per client address. The
  next one is refused `429`.
- **Limit**: single-process fan-out, as spec 028's staff stream is; no Redis pub/sub.

---

## Visitor — identified by `X-Visitor-Token`

Every write below re-checks inside its transaction that the token's email still holds a live ticket
(research R3, R5).

### `POST /api/v1/leaderboard/:event_id/visitor/identify` — "COME JOIN US!" (FR-014–FR-021)

**Throttled** by `RATE_LIMIT_VISITOR_IDENTIFY`.

**Request**: `{ "email": "Arjuna@Gmail.com " }` — trimmed and lower-cased before any comparison.

**`200` response**:

```jsonc
{
  "token": "eyJhbGciOiJIUzI1NiIs…",          // aud "visitor", event_id, email, iat, exp (+30 days)
  "expires_at": "2026-10-15T08:00:00Z",
  "visitor": { "entry_id": "3f9c…a1", "username": "JAVER_04817263", "username_is_default": true }
}
```

**Refusals**:

- `400 VALIDATION` when the email is missing or malformed. `data.email` carries `"Email address is
  required"` or a format message.
- `404 VISITOR_NOT_REGISTERED` when no live ticket holds the email at this event. The same answer
  whether or not the address exists anywhere else (FR-017).
- `404 EVENT_NOT_FOUND` for an unpublished event.
- `503 VISITOR_SURFACE_UNAVAILABLE` when the secret is unset.
- `429` when throttled.

### `GET /api/v1/leaderboard/:event_id/me` — the recognised standing (FR-022–FR-030, research R8, R25)

**In the Top 20**:

```jsonc
{
  "entry_id": "3f9c…a1",
  "username": "Arjuna",
  "username_is_default": false,
  "points": "18120",                               // in-window total, the ranking's figure (FR-023)
  "rank": 8,                                       // PRESENT ONLY when rank ≤ 20
  "gap": { "kind": "first", "points": "6060" },    // "defend" (rank 1, no points) | "first" | "top20"
  "ends_at": "2026-09-21T15:00:00Z",
  "mission": {
    "state": "open", "points_per_upload": "100", "used_today": 2, "daily_limit": 5,
    // WHO THE MISSION IS ABOUT (FR-080, added 2026-09-16). Handles carry NO '@' —
    // the page adds it. `follow_event` is the account the event marked with
    // `leaderboard` on one of its social links, and is EMPTY when it has marked
    // none; the page then reads "our Instagram" and still asks for three proofs.
    // `follow_platform` and `platform_name` are Manjo's own, from the API's
    // environment, and are the same at every event.
    "accounts": {
      "follow_event": "jive.expo",
      "follow_platform": "manjoindonesia",
      "platform_name": "Manjo"
    }
  }
}
```

**Outside the Top 20** — the `rank` key is **absent**, not null:

```jsonc
{ "entry_id": "…", "username": "…", "username_is_default": true, "points": "15250",
  "gap": { "kind": "top20", "points": "3250" }, "ends_at": "…", "mission": { "state": "not_admitted", … } }
```

**Rules**:

- **`mission.state`**: one of `open`, `off`, `not_started`, `ended`, `not_admitted`, `limit_reached`
  (data-model §3.5).
- **Gap floor**: always ≥ 1, except `defend`, which carries no points (FR-027).
- **`first` without `rank`** *(changed 2026-09-17)*: a visitor not on a board holding fewer than 20
  gets `first` — the distance to first place — and still no `rank` key. `top20` is only ever sent
  below a FULL board (data-model §3.3).
- **Refusals**: `401 VISITOR_TOKEN_INVALID`; `404 EVENT_NOT_FOUND`.
- **Not cached.**
- **Initial render only**: after the first render the client derives rank, membership and gaps from the
  stream's entries plus `points`, and re-reads `/me` only when a frame's `changed` is non-empty.

### `PUT /api/v1/leaderboard/:event_id/visitor/username` — Change Username (FR-034–FR-036)

**Throttled** by `RATE_LIMIT_VISITOR_USERNAME`.

**Request**: `{ "username": "Arjuna" }`

**`200` response**: `{ "username": "Arjuna", "username_is_default": false }`. The live stream is
signalled after commit.

**Refusals**:

- `400 VALIDATION`. `data.username` carries one of:
  - `"Username must not be empty"`;
  - the length rule (3–24);
  - the character rule;
  - the default-shape rule.
- `409 USERNAME_TAKEN` → "This username is already taken."
- `401 VISITOR_TOKEN_INVALID`; `404 VISITOR_NOT_REGISTERED` when the ticket has been revoked since
  identification.

### `POST /api/v1/leaderboard/:event_id/story/upload-credentials` — mint three proofs (FR-052, research R14)

**Throttled** by `RATE_LIMIT_VISITOR_SUBMIT`.

**Request**:

```jsonc
{ "files": [
    { "role": "follow_event",  "content_type": "image/jpeg" },
    { "role": "follow_platform", "content_type": "image/jpeg" },
    { "role": "story",        "content_type": "image/jpeg" }
] }
```

- **`role`** is exactly the set `{follow_event, follow_platform, story}`, each once, mapping to upload
  types 4, 5 and 6.
- **`content_type`** is checked against `{image/jpeg, image/png}`. The frontend always sends
  `image/jpeg`, because it compresses first (FR-076).

**`200` response** — one presigned POST per role, spec 028's credential shape. Each is pinned to one
key, one content type and ≤ 5 MB:

```jsonc
{ "credentials": [
    { "role": "follow_event", "upload_id": "…", "url": "https://objectstore/…",
      "fields": { "key": "stories/{eventID}/2026/09/18/{uuid}.jpg", "Content-Type": "image/jpeg", "policy": "…", … },
      "expires_at": "2026-09-18T10:10:00Z", "max_bytes": 5242880 },
    …
] }
```

**Pre-checks before minting** (research R25): the same refusals `POST …/story` would give for
eligibility.

- `409 STORY_SUBMISSIONS_OFF`, `LEADERBOARD_NOT_OPEN`, `LEADERBOARD_CLOSED`, `TICKET_NOT_ADMITTED`,
  `STORY_DAILY_LIMIT_REACHED`.
- `503 OBJECTSTORE_UNAVAILABLE`.

These are advisory; the submission re-checks everything transactionally.

**Minting performs no network I/O**, as spec 028's does.

### `POST /api/v1/leaderboard/:event_id/story` — submit the mission (FR-047–FR-063, research R12)

**Throttled** by `RATE_LIMIT_VISITOR_SUBMIT`.

**Request**:

```jsonc
{
  "uploads": { "follow_event": "<upload_id>", "follow_platform": "<upload_id>", "story": "<upload_id>" },
  "sizes":   { "follow_event": 412331, "follow_platform": 398120, "story": 802144 },
  "story_link": "https://www.instagram.com/stories/arjuna/3471…?igsh=abc"   // required (2026-09-22)
}
```

**`201` response**:

```jsonc
{ "submission_id": "…", "points_awarded": "100", "points": "18220" }   // points = new in-window total
```

**Evaluation order** — one transaction, first refusal wins, every refusal rolls back and consumes
nothing:

| # | Check | Refusal |
|---|-------|---------|
| 1 | Email holds a live ticket | `404 VISITOR_NOT_REGISTERED` |
| 2a | Window opened | `409 LEADERBOARD_NOT_OPEN` → "The challenge hasn't started yet." |
| 2b | Window not closed | `409 LEADERBOARD_CLOSED` → "The challenge has ended. Submissions are closed." |
| 2c | A ticket of this email is USED | `409 TICKET_NOT_ADMITTED` → "This mission opens once your ticket has been scanned at the entrance." |
| 3 | Daily Upload Limit > 0 | `409 STORY_SUBMISSIONS_OFF` |
| 4 | Allowance claim succeeds | `409 STORY_DAILY_LIMIT_REACHED` → "Daily submission limit reached. You can submit again tomorrow." |
| 5 | Story link GIVEN, valid and unused | `400 VALIDATION` (`data.story_link` → "Please enter your story link." when absent, "Please enter a valid link." when unreadable) · `409 STORY_ALREADY_SUBMITTED` → "This Instagram Story has already been submitted." |
| 6 | Three uploads claimable — right type, unclaimed, this email, this event's key prefix | `400 STORY_PROOF_MISSING` → "Please upload the required proof." |
| 7 | Credit `VISITOR_SUBMISSION` = Points per Upload | — |

**Guarantees**:

- **Concurrency**: N concurrent submissions against one remaining allowance credit exactly one
  (SC-005). Two concurrent submissions of one link credit exactly one (SC-006).
- **After commit**: the ranking is applied and the stream signalled with this email.
- **Authentication refusal**: `401 VISITOR_TOKEN_INVALID`.

---

## Staff — Story Management (FR-064–FR-070, research R16)

The admin routes take the event from the session (spec 028 FR-030). The super-admin routes take it
from the `event_id` filter, or from the submission itself. Neither list is cached (Principle VII).

### `GET /api/v1/admin/story-submissions?page&limit&query`

### `GET /api/v1/super-admin/story-submissions?page&limit&query&event_id`

```jsonc
{
  "items": [
    {
      "id": "…",
      "event": { "id": "…", "name": "JIVE 2026" },       // super-admin only
      "submitted_at": "2026-09-18T10:12:41Z",
      "visitor_name": "Ahmad Razif B. Zamri",             // ticket name, earliest attendee row
      "username": "Jivester_23",                           // display name (data-model §3.1)
      "email": "name@example.com",
      "story_link": "https://instagram.com/stories/…",    // null only on a submission stored before 2026-09-22
      "points_awarded": "320",
      "proofs": ["follow_event", "follow_platform", "story"]
    }
  ],
  "page": 1, "limit": 8, "total": 50, "total_pages": 7
}
```

- **Rows**: active submissions only, newest first.
- **`query`**: case-insensitive substring over username, email and visitor name.
- **Paging**: page and limit use the console's shared paging clamps (`pkg/httpx/page.go`).

### `GET /api/v1/admin/story-submissions/:id/proofs`

### `GET /api/v1/super-admin/story-submissions/:id/proofs`

```jsonc
{ "proofs": [
    { "role": "follow_event",  "url": "https://objectstore/…?X-Amz-Signature=…", "expires_at": "…" },
    { "role": "follow_platform", "url": "…", "expires_at": "…" },
    { "role": "story",        "url": "…", "expires_at": "…" }
] }
```

- **Links**: presigned GETs with a 5-minute TTL.
- **Scope**: the admin route scopes by the session event in the WHERE clause, so another event's
  submission id answers `404`.
- **Cache**: never cached. The stored proofs are private (`stories/` prefix).

### `POST /api/v1/admin/story-submissions/:id/reverse`

### `POST /api/v1/super-admin/story-submissions/:id/reverse`

**Request**: no body.

**`200` response**:

```jsonc
{ "submission_id": "…", "reversal_entry_id": "…", "delta": "-320" }
```

- **Transaction**: select the active submission `FOR UPDATE`; append an `ADMIN_ADJUSTMENT` of minus the
  award, with `reverses_ledger_entry_id` set to its credit and `created_by` set to the staff user; mark
  the submission deleted.
- **Balance**: reverses the full award even when the total goes below zero (FR-069).
- **After commit**: the ranking is applied and the stream signalled.
- **Refusals**: `404` when not found, not in the admin's event, or already deleted;
  `409 SUBMISSION_ALREADY_REVERSED` when a concurrent reversal won the unique index.

---

## Staff — username reset (FR-041, research R10)

### `POST /api/v1/admin/leaderboard/username-reset`

### `POST /api/v1/super-admin/events/:id/username-reset`

**Request**: `{ "email": "name@example.com" }`. The email is in the body, not the path, so it stays out
of access logs.

**`200` response**:

```jsonc
{ "username": "JAVER_04817263", "username_is_default": true }
```

- **Effect**: deletes the visitor's `visitor_usernames` row, then signals the stream.
- **Idempotent**: resetting a visitor already on their default name answers `200` with the same body.
- **Refusal**: `404 VISITOR_NOT_REGISTERED` when the email holds no ticket at the event.

---

## Changed existing routes

| Route | Change |
|-------|--------|
| `PUT /api/v1/admin/event/prefix`, `PUT /api/v1/super-admin/events/:id/prefix` | The same transaction now re-issues every default handle at the event (FR-037, research R11). The response gains `reissued: <count>`. The live stream is signalled after commit. |
| `GET /api/v1/admin/leaderboard` | Each `Standing` gains `username_is_default` (drives the reset row action). `username` is the display name. **Since 2026-09-17** the podium, the table, `total` and the search cover admitted visitors on `"0"` too (FR-008, research R26); an admission with no recorded moment carries the zero `last_at`, `0001-01-01T00:00:00Z`. |
| `POST /api/v1/gate/tickets/:code/use`, `POST /api/v1/admin/tickets/:code/use` | Response unchanged. An admission that applied now also puts the holder on every cached ranking at zero and wakes the open boards within FR-011's bound (research R26). |
| `GET /api/v1/admin/ledger` | `source` may be `VISITOR_SUBMISSION`; its `created_by` is null. The row's actor renders as the visitor, the activity as "Story". |
| `POST /api/v1/tenant/upload-credential`, brand upload routes | Unchanged. The frontend now always asks for `image/jpeg` for proofs and banners, because it compresses first (FR-076). A logo may still ask for `image/png` (FR-077). |
