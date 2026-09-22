# Data Model: Visitor Leaderboard, Story Mission & Default-Name Prefix

**Feature**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · **Date**: 2026-09-15

`SCHEMA.md` is the database's source of truth and changes in the same commit as each migration below.
This file records what the feature needs and why; SCHEMA.md records what exists.

**Migrations**:

- `000053_visitor_leaderboard` — every table and column change below.
- `000054_story_management_permissions` and `000055_username_reset_permissions` — permission rows and grants only, each landing with its routes (research R16).

---

## 1. New tables — all owned by `internal/points`

### 1.1 `visitor_usernames` — a visitor's chosen name (FR-032–FR-036, FR-041)

| Column | Type | Rules |
|--------|------|-------|
| `event_id` | `UUID NOT NULL` | `REFERENCES events(id) ON DELETE RESTRICT` |
| `email` | `VARCHAR(255) NOT NULL` | Canonical: trimmed and lower-cased (spec 028 A-35) |
| `username` | `VARCHAR(24) NOT NULL` | See CHECK below |
| `set_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |

- **Primary key** `(event_id, email)` — one chosen name per visitor per event.
- **Unique index** `visitor_usernames_unique_per_event ON (event_id, lower(username))` — FR-036
  uniqueness, ignoring case, enforced by the database.
- **CHECK `visitor_usernames_shape`**:
  - `username ~ '^[A-Za-z0-9 ._-]{3,24}$'`
  - `AND username = btrim(username)`
  - `AND username !~ '_[0-9]{8}$'`

  This is FR-035. The last clause makes a chosen name unable to take a default name's shape, under any
  prefix.
- **Lifecycle**:
  - Absent → the visitor shows their default name.
  - An `INSERT … ON CONFLICT (event_id, email) DO UPDATE` sets or changes the name.
  - A `DELETE` is the staff reset (FR-041).
- **Not the ledger**: updates and deletes are allowed. The row is presentation state, not a points
  record.

### 1.2 `story_submissions` — one claim of the Instagram Story mission (FR-056)

| Column | Type | Rules |
|--------|------|-------|
| `id` | `UUID PRIMARY KEY DEFAULT uuid_generate_v4()` | |
| `event_id` | `UUID NOT NULL` | `REFERENCES events(id) ON DELETE RESTRICT` |
| `email` | `VARCHAR(255) NOT NULL` | Canonical |
| `story_link` | `TEXT NULL` | The link as the visitor typed it; NULL when not given (FR-045) |
| `story_link_key` | `TEXT NULL` | Normalised key (research R15); NULL exactly when `story_link` is NULL |
| `points_awarded` | `NUMERIC(20,2) NOT NULL` | `CHECK (points_awarded >= 0)`; Points per Upload at submission (FR-049) |
| `jakarta_day` | `DATE NOT NULL` | The Asia/Jakarta calendar day it counted against (FR-057) |
| `submitted_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `deleted_at` | `TIMESTAMPTZ NULL` | Set by a staff reversal (FR-068) |
| `deleted_by` | `UUID NULL` | `REFERENCES users(id) ON DELETE RESTRICT` |

- **CHECK `story_submissions_link_paired`**: `(story_link IS NULL) = (story_link_key IS NULL)`.
- **CHECK `story_submissions_deletion_paired`**: `(deleted_at IS NULL) = (deleted_by IS NULL)`.
- **Unique index `story_submissions_one_per_link`**: `ON (event_id, story_link_key) WHERE
  story_link_key IS NOT NULL`. It deliberately **ignores `deleted_at`**, so a deleted submission's link
  stays used.
- **Index `idx_story_submissions_event_active`**: `ON (event_id, submitted_at DESC) WHERE deleted_at IS
  NULL` — the Story Management list.
- **Index `idx_story_submissions_event_email`**: `ON (event_id, email)`.

**Relationships**:

- **Proofs**: exactly three `uploads` rows claim it through `ref_id`, one per role (§2.3).
- **Credit**: exactly one `visitor_point_ledger` entry with `source = 'VISITOR_SUBMISSION'` names it
  through `story_submission_id`.
- **Reversal**: when deleted, one `ADMIN_ADJUSTMENT` entry names that credit through
  `reverses_ledger_entry_id`.

**State transitions**:

```text
        SubmitStory (R12, one transaction)
(none) ─────────────────────────────────────▶ ACTIVE        deleted_at IS NULL
                                                │
          ReverseStorySubmission (R16, one tx)  │  appends the reversal entry
                                                ▼
                                             DELETED        deleted_at, deleted_by set
                                             (terminal — no restore, FR-069)
```

A refused submission creates **no** row. Every refusal in R12 rolls back.

### 1.3 `visitor_story_allowance` — the daily cap counter (FR-057–FR-060)

| Column | Type | Rules |
|--------|------|-------|
| `event_id` | `UUID NOT NULL` | `REFERENCES events(id) ON DELETE RESTRICT` |
| `email` | `VARCHAR(255) NOT NULL` | Canonical |
| `day` | `DATE NOT NULL` | Asia/Jakarta calendar day |
| `used` | `INTEGER NOT NULL` | `CHECK (used >= 1)` |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |

- **Primary key** `(event_id, email, day)`.
- **Claimed** by the conditional upsert in research R12 step 4: the increment happens only while
  `used < limit`, and "no row returned" means the limit is reached. Atomic under concurrency.
- **Never decremented.** A deletion does not give an allowance back (FR-060).
- **Lowering the limit** below today's `used` refuses further claims and changes nothing already
  recorded.

---

## 2. Changed tables

### 2.1 `visitor_point_ledger` — the fourth source (research R13)

| Change | Detail |
|--------|--------|
| Source CHECK | Unnamed `visitor_point_ledger_source_check` recreated **named**: `source IN ('TENANT_SALE','BOOTH_AWARD','ADMIN_ADJUSTMENT','VISITOR_SUBMISSION')` |
| `created_by` | `DROP NOT NULL` |
| `story_submission_id` | **New** `UUID NULL REFERENCES story_submissions(id) ON DELETE RESTRICT` |
| Author CHECK | **New** `visitor_point_ledger_author CHECK ((source = 'VISITOR_SUBMISSION') = (created_by IS NULL))` |
| Scope CHECK | `visitor_point_ledger_source_scope` replaced (below) |
| Index | **New** partial `idx_visitor_point_ledger_story ON (story_submission_id) WHERE story_submission_id IS NOT NULL` |

```sql
CONSTRAINT visitor_point_ledger_source_scope CHECK (CASE source
  WHEN 'TENANT_SALE'        THEN tenant_id IS NOT NULL AND booth_id IS NULL AND story_submission_id IS NULL
  WHEN 'BOOTH_AWARD'        THEN booth_id IS NOT NULL AND tenant_id IS NULL AND story_submission_id IS NULL
  WHEN 'ADMIN_ADJUSTMENT'   THEN tenant_id IS NULL AND booth_id IS NULL AND story_submission_id IS NULL
  WHEN 'VISITOR_SUBMISSION' THEN tenant_id IS NULL AND booth_id IS NULL AND story_submission_id IS NOT NULL
  ELSE FALSE END)
```

**Unchanged**:

- the append-only trigger;
- `reverses_ledger_entry_id` and its unique index, which makes a story reversal unrepeatable;
- `ticket_id`, which is NULL for a visitor submission, because a submission belongs to an email, not a
  ticket.

**Attribution** (Principle XI):

- A staff entry names `created_by`.
- A `VISITOR_SUBMISSION` entry names the visitor through its own `(event_id, email)` and
  `story_submission_id`, and **must not** name a staff user.
- The CHECKs make both true by construction.

### 2.2 `uploads` — visitor-attributed uploads (research R14)

| Change | Detail |
|--------|--------|
| `created_by` | `DROP NOT NULL` |
| `uploaded_by_email` | **New** `VARCHAR(255) NULL` (canonical) |
| CHECK | **New** `uploads_one_uploader CHECK ((created_by IS NULL) <> (uploaded_by_email IS NULL))` |

**Unchanged**:

- `content_type IN ('image/jpeg','image/png')`;
- the 5 MB size CHECK;
- `scan_state`, and the orphan index `ref_id IS NULL`, which the sweeper already uses.

### 2.3 `master_upload_type` — three seeded rows

| id | code | name | Store prefix | Read regime |
|----|------|------|--------------|-------------|
| 4 | `STORY_FOLLOW_EVENT` | Proof of following @jive.expo | `stories` (private) | Staff of the owning event, time-limited link |
| 5 | `STORY_FOLLOW_PLATFORM` | Proof of following @manjoindonesia | `stories` (private) | same |
| 6 | `STORY_PROOF` | Proof of uploading story | `stories` (private) | same |

- Ids are fixed with `OVERRIDING SYSTEM VALUE`, as ids 1–3 were.
- Go constants join `pkg/objectstore/objectstore.go:101-107`.
- The key shape is `stories/<event_id>/YYYY/MM/DD/<uuid>.jpg`.

### 2.4 `attendees` — no schema change

`username` keeps its column, type, index and non-uniqueness. Two statements change behaviour:

- **`ReissueDefaultHandles`** (new, order domain) rewrites every default handle at an event to
  `{prefix}_{same 8 digits}` in the prefix change's transaction (research R11).
- **`CreateAttendeeSlot` and `UpdateAttendeeDetails`** read the prefix, or a peer's handle, through a
  sub-select that takes `FOR SHARE OF e` on the `events` row, closing the booking race (research R11).

SCHEMA.md's comment at `SCHEMA.md:339-372` ("stamped when the slot is created and never changed") is
rewritten: stamped at slot creation, **re-issued under a new prefix when the prefix changes**. Its stale
reference to `event_point_settings.username_prefix` (SCHEMA.md:343) is corrected to
`events.username_prefix`.

### 2.5 `events` — no schema change

`username_prefix` is unchanged. Its SCHEMA.md comment (SCHEMA.md:40-63) changes from "applies forward"
to "re-issues every default handle at the event when changed".

---

## 3. Derived values — computed, never stored

### 3.1 Display name

```text
display_name(event, email) = COALESCE(visitor_usernames.username,
                                      default handle of that email at that event)
```

- **Default handle**: the `attendees.username` of the earliest attendee row for that email at the
  event, by `orders.created_at, attendees.id` — the winner rule `HandlesForEmails` already applies
  (`points.sql:497-506`).
- **Readers that change** to prefer the chosen name: `HandlesForEmails`, `RankLedgerPage` (LATERAL),
  and the ledger, tenant-sales and booth-activity readers that show a handle.
- **Chosen flag**: `username_is_default` is true exactly when no `visitor_usernames` row exists.

### 3.2 Entry id (research R7)

```text
k_entry  = HMAC-SHA256(VISITOR_TOKEN_SECRET, "leaderboard-entry-id")   -- per-process random if unset
entry_id = hex(HMAC-SHA256(k_entry, event_id || 0x00 || canonical_email)[0:16])
```

It is stable per visitor per event, opaque, and not enumerable. It is the only per-participant key a
public payload carries.

### 3.3 Personal standing (FR-022–FR-027, research R8)

The server computes this for the first render (`/me`). The client re-computes the same table live from
the streamed Top 20 plus `mine`, through `deriveStanding` in `frontend/lib/points/standing.ts` (research
R9).

**Inputs**:

- `top` — the Top 20 **participants** (§3.7) by points desc, then `last_at` asc with an undated one
  last, then email asc;
- `mine` — the visitor's in-window `SUM(delta)`, 0 when none.

| Condition | `rank` | `gap.kind` | `gap.points` | Copy |
|-----------|--------|------------|--------------|------|
| visitor is `top[0]` | 1 | `defend` | — | FR-024 |
| visitor in `top[1..19]` | its position | `first` | `max(top[0].points − mine, 1)` | FR-025 |
| visitor not in `top`, `len(top) = 20` | **omitted** | `top20` | `max(top[19].points − mine, 1)` | FR-026 |
| visitor not in `top`, `0 < len(top) < 20` | **omitted** | `first` | `max(top[0].points − mine, 1)` | FR-027 — the race is for first, not the Top 20 |
| visitor not in `top`, `len(top) = 0` | **omitted** | `first` | `1` | FR-027 — no total to measure against, so the floor names the point |

**Changed 2026-09-17.** A visitor not on a board with room left used to get `top20` with a gap of 1,
and read "1 more point to reach Top 20!". Joining a board with room is not the race; first place is.

**Changed 2026-09-21.** The `gap` above is now the whole story: every non-`defend` kind is rendered as
"Need {X} points more to …", so the table's last column is what the visitor reads. `deriveStanding`
used to return `ahead` as well — the people between the visitor and first — for a sentence that
counted participants between 2026-09-16 and 2026-09-21 (node 1680-9964). Node 933-3173 draws the
points gap instead, so `ahead` is gone: nothing reads it, so nothing computes it (FR-025, FR-026).

Points are displayed as integers with thousands separators. `NUMERIC(20,2)` totals with no fractional
part are the norm; a fractional gap rounds **up**, so "need X more" is never an understatement.

### 3.4 Countdown target (FR-029, research R21)

`ends_at = COALESCE(event_point_settings.leaderboard_to, events.end_date)`

### 3.5 Mission state (FR-055, research R25)

First match wins:

| State | Condition |
|-------|-----------|
| `off` | `social_upload_limit = 0` |
| `not_started` | the window has not opened |
| `ended` | the window has closed |
| `not_admitted` | no ticket for the email at the event is USED |
| `limit_reached` | today's `visitor_story_allowance.used >= social_upload_limit` |
| `open` | none of the above |

### 3.6 Running event (FR-001, research R2)

```sql
SELECT slug FROM events
 WHERE status = 'PUBLISHED' AND start_date <= now() AND now() < end_date
 ORDER BY start_date
 LIMIT 2
```

Exactly one row forwards to it; zero or two forward to the events list.

### 3.7 Participant (FR-008, FR-009, research R26 — Constitution v9.0.0)

An email is a participant at an event when **either**:

- it has a `visitor_point_ledger` entry inside the leaderboard window, **or**
- it holds a ticket at the event whose status is USED — whenever it was admitted.

| Value | Rule |
|-------|------|
| points | in-window `SUM(delta)`; `0` for an admitted email with no in-window entry |
| tie instant (`last_at`) | the last in-window movement; else the earliest `validated_at`; else none, which ranks after every dated one |

An attendee with no email is not a participant by admission; their placeholder key joins by scoring.
Admission moves no points and writes no ledger row (Principle XI).

---

## 4. Validation rules, by where they are enforced

| Rule | Browser | Server action | API | Database |
|------|:-------:|:-------------:|:---:|:--------:|
| Email present and well-formed (FR-015) | ✓ | ✓ | ✓ | — |
| Email holds a live ticket (FR-016, R5) | — | — | ✓ | — |
| Username 3–24, allowed characters, not default-shaped (FR-035) | ✓ | ✓ | ✓ | ✓ CHECK |
| Username unique per event, ignoring case (FR-036) | — | — | maps 23505 | ✓ unique index |
| Proof type JPG/JPEG/PNG, ≤ 5 MB as picked (FR-044) | ✓ | — | ✓ credential policy | ✓ CHECK |
| Proof compressed to JPEG 70% (FR-076) | ✓ | — | — (byte sniff verifies declared type) | — |
| Three proofs present (FR-046) | ✓ | ✓ | ✓ claimed count = 3 | — |
| Story link shape (FR-045) | ✓ | ✓ | ✓ | — |
| Story link unused at event (FR-062) | — | — | maps 23505 | ✓ unique index |
| Window open, visitor admitted (FR-047) | display only (R25) | — | ✓ in tx | — |
| Daily allowance (FR-057–FR-058) | display only (R25) | — | ✓ in tx | ✓ conditional upsert |
| Reversal at most once (FR-069) | — | — | maps 23505 | ✓ unique index |
| Visitor entry has no staff author (Principle XI) | — | — | ✓ | ✓ CHECK |
| Upload has exactly one uploader (R14) | — | — | ✓ | ✓ CHECK |
