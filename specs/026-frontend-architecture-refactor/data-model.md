# Data Model: Frontend Architecture Refactor

**Feature**: [spec.md](./spec.md) · **Research**: [research.md](./research.md)

This refactor adds **no database entity, table, column or migration**. `SCHEMA.md` is
unaffected, and that was verified rather than assumed — every value these surfaces render
already has a column, and no requirement in the specification writes one.

What the feature *does* introduce is a small set of runtime and structural entities that
did not previously exist as named things. They are modelled here because their lifecycles,
validation rules and state transitions are what the implementation must get right.

---

## 1. Admin Session Cookie

Replaces the browser-storage token. The single most behaviour-sensitive entity here.

| Field | Value | Constraint |
|---|---|---|
| Payload | The API's HS256 JWT, unmodified | Never re-signed or re-encoded by this application |
| `HttpOnly` | Always | FR-006. Page script must not be able to read it (SC-002) |
| `SameSite` | `Lax` | FR-006b. `Strict` rejected — bounces admins on inbound external links |
| `Path` | `/` | The gatekeeper runs above both route groups |
| `Secure` | Deployed environments only | FR-013 — must work over plain HTTP locally and in the acceptance suite |
| `Max-Age` | Derived from the login response's `expires_at` | See the trap below |

**Derivation trap (research R1).** The API computes `expires_at` as
`time.Now().Add(ttl)` with **no UTC normalisation** (`jwt.go:32-33`), unlike neighbouring
code which does normalise. The value therefore carries the API host's *local* offset.
`Max-Age` MUST be computed by parsing that instant and differencing it against the current
time. Deriving it by string manipulation, or by assuming the value is UTC, produces a
cookie lifetime hours wrong in either direction on any host not set to UTC.

**Default lifetime**: 12 hours (`JWT_TTL`, `config.go:205-206`).

**No revocation exists.** The API has no logout or refresh endpoint; the token is stateless
until it expires. Signing out therefore means *deleting the cookie*, not invalidating the
credential — a copy captured before sign-out remains valid until `exp`. This is unchanged
from today's behaviour and is recorded so it is not mistaken for a regression introduced
here.

### State transitions

```
        ┌──────────────┐
        │  anonymous   │◄──────────────┐
        └──────┬───────┘               │
               │ login action succeeds │ sign out (cookie deleted)
               ▼                       │ OR expiry observed
        ┌──────────────┐               │
        │authenticated │───────────────┘
        └──────────────┘
```

There is **no `loading` state.** Today's three-state model exists only because browser
storage cannot be read during server render or hydration (`lib/auth.ts:21-24`), which is
what made the guard bounce on every refresh. A cookie arrives with the request, so the
gatekeeper decides on the first pass and the state disappears. Removing it is a
simplification the migration earns, not an omission.

---

## 2. Login Redirect Contract

Not a new entity, but an existing contract that must survive being rebuilt server-side.
Research R11 found it undocumented and uncovered by the acceptance suite.

| Parameter | Meaning | Rule |
|---|---|---|
| `next` | Where to return after signing in | **Open-redirect guarded**: only same-origin paths beginning `/admin/` are honoured; `/admin/login` itself folds back to the default |
| `reason=expired` | Why the session ended | Renders a distinct informational message, **suppressed when a real error is present** |

**Producer**: today the client guard (`admin/layout.tsx:37-45`) — the very component the
gatekeeper replaces. **The gatekeeper must produce the same two parameters**, or the login
screen silently loses both its destination memory and its expiry explanation. Neither loss
would fail an existing test.

---

## 3. Server API Wrapper Result

The one shape every server-side call returns. Preserves the existing envelope exactly
(FR-003).

| Field | Meaning |
|---|---|
| `code` | Numeric envelope code — what callers branch on, never message text |
| `message` | The API's message, surfaced to users for business errors (FR-019) |
| `data` | The unwrapped payload |

**Registry gap to close (research R5):** the current client lists 16 codes correctly but is
**missing `400004` (unknown icon) and `409006` (duplicate payment session)**, both reachable
from frontend flows. The source of truth is `pkg/apperr/apperr.go:97-158`.

**Three documented exceptions** that do not carry the envelope and must be handled
separately: the payment stream's SSE frames, binary responses (the QR image), and `HEAD`.

---

## 4. Server Action Result

The shape every form binds to through the framework's form-action state (FR-015).

| Field | Meaning | Rule |
|---|---|---|
| Status | success / validation failure / business error | Distinguishes a field problem from a rejected operation |
| Field errors | Keyed to submitted field names | FR-016 — must land on the field that produced them; any that cannot are shown in the form's own alert (FR-016b, entity 18) |
| Submitted values | Echoed back | FR-017 — a failed submission must not clear the form |
| Message | The API's own text for business errors | FR-019 — never a generic failure. **Carried beside field errors, never instead of them** (FR-016b, added 2026-09-17) — whether it is *shown* is entity 18's display rule, not the action's decision |
| Code | The API's registered number | FR-019a — never the status-only default (entity 17) |
| **Invalidated keys** | The keys this write affected, from the shared registry | **FR-005b-i** — the action names them; the browser applies them |

**Authorization is per-action, not inherited.** An action is a reachable endpoint; being
rendered onto an authenticated page authorizes nothing (FR-006e).

**The last row exists because the action cannot do the invalidating itself** (added
2026-08-27). An action runs on the server; the query cache is a browser object, and nothing
reachable from the server touches it — `revalidatePath` invalidates the framework's cache,
`router.refresh()` re-renders server components. So the knowledge and the act are split: the
action is the only thing that knows what its write changed, the browser is the only thing
that can act on it, and this field is the channel between them. It is not an optimisation —
without it the refresh of a hydrated screen rests on the hydration boundary happening to
adopt a newer payload, which nothing asserts and which reaches only the keys that render
happened to dehydrate.

Applied in **one** place reachable from both write shapes — the form library's submit
handler (FR-015) and the shared non-form hook (FR-015c). Two appliers is FR-015c's "six
copies" in miniature, and the failure mode is worse than no applier at all: it works on
whichever screen the author tested.

---

## 5. Query Key Registry

One definition shared by server actions' post-write refresh and surviving client hooks
(FR-005b). A write and a read that disagree about what identifies a piece of data produce a
cache that never converges — the failure being a stale list after a successful save.

Scope shrinks sharply: of 44 hooks, **6** survive as client-side reads (research R2). The
registry must still cover every key a server action invalidates, so it is **larger** than
the surviving hook set, not equal to it.

**Twelve of its admin keys had no caller as of 2026-08-27**, which is what this entry's
"larger than the hook set" was quietly hiding: not one admin write invalidated anything,
while seven admin hooks read through the cache. The keys were correct and unused. FR-005b-i
is what connects them — an action names the keys it affected, and the browser applies them.

---

## 6. Client State Store

**Arrives empty** (FR-032). Modelled here only to record the admission test, so a future
contributor applies it rather than re-deriving it:

> State belongs in the store when it is read or written by components with no common
> parent, **or** must survive a navigation — **and** is not derivable from the URL or from
> server-rendered props.

Excluded by that test today: booking stage (URL-derived), order step (server-derived),
admin list filters (search parameters, FR-032d), dialog state (parent-local), the session
(a cookie, FR-032b), and guest ticket selection (two prop hops in one route, and designed
to die on navigation because it references live inventory).

---

## 7. Structured Log Record

The observability seam (FR-005l–q). Not persisted by this application — written to standard
output for the container runtime to collect.

| Field | Source | Rule |
|---|---|---|
| Trace and span identifiers | Propagated W3C trace context | **Same field names the API already uses** (FR-005o), or the two streams look correlated and are not |
| Route, outcome, envelope code, duration | The server API wrapper | FR-005m — one implementation, because every call passes through one wrapper |
| Level, timestamp, message | The logger | Machine-parseable, not free text (FR-005l) |

**Prohibited fields (FR-005p):** buyer and holder names, email addresses, phone numbers,
payment credentials, session tokens. Verified by searching real log output after a complete
guest journey (SC-044) rather than by reviewing the logging calls.

---

## 8. Hydrated Read (added 2026-08-26)

A read the server fetches and the browser then owns (FR-005r). Every one has all five
attributes; a read missing any of them is not hydratable and stays a prop.

| Attribute | Rule |
|---|---|
| **Key** | From the shared registry (§5, FR-005b). Carries every input that changes the answer — for admin lists, the page, size, sort and filters (research R15) |
| **Seeding call** | `fetchQuery` when the page branches on the outcome, `prefetchQuery` when it merely seeds (research R14) |
| **Freshness class** | `live` → 30 s, or `master` → the session (FR-005t) |
| **Refetch handler** | A read-only route handler on this application's origin (FR-005r-i). Admin ones authorise against the session cookie and answer 401 without it |
| **Focus policy** | Refetch on focus, **except** the payment screen, whose settlement has exactly one source (FR-005g, FR-005u) |

**Invariant**: a hydrated value is never also a prop. Two sources for one value is two
things that can disagree (FR-005a-i, FR-005r).

**Invariant**: a hydrated figure is a **display** value. No write is authorised against it —
the API re-checks remaining quota inside the order-writing transaction, so a stale number
can disappoint a guest but cannot oversell (FR-004, Principle VII).

### Freshness classes

| Class | Window | Members | Focus refetch |
|---|---|---|---|
| `live` | 30 seconds | Event listing, ticket types and quota, order detail and status, admin lists | Yes, once the window has passed |
| `master` | The session | Gender list, and any later list that varies by nothing | Effectively never — which is the point |

---

## 9. Read Endpoint (added 2026-08-26)

The refetch path for a hydrated read, and the **only** browser-reachable shape of a read
(FR-005r-i, FR-006d-i).

| Attribute | Rule |
|---|---|
| Method | `GET` only |
| Destination | Fixed at the module. **Never** a path, address or credential supplied by the caller |
| Upstream | The server wrapper (FR-003), which is still the only caller of the ticketing API |
| Authorisation | Public reads: none. Admin reads: the session cookie, checked before proxying; **401** without it |
| Response | The same shape the query's key describes, so a refetch and a hydration are interchangeable |

**Eleven are added** by this work — four visitor and five admin as of 2026-08-26
(research R15), plus the two admin inventory handlers of §12 (research R20).

---

## 10. Dead End vs Failure (added 2026-08-26)

Two outcomes that look alike on screen and must not share one (FR-026c).

| | Dead end | Failure |
|---|---|---|
| Meaning | The subject does not exist | The subject could not be read right now |
| Raised by | `notFound()` | The thrown error |
| Rendered by | The nearest `not-found.tsx` | The route's error boundary (FR-026) |
| Status | 404 | 500 / the route's error response |
| Wrong if swapped | A transient outage told to a crawler as permanently gone | A shared link that has expired answering 200 with an inline panel |

**Boundary placement follows the layout, not the page** (research R16): a `not-found.tsx`
renders *inside* its segment's layout, so a raise from a layout is caught **above** it.
The journey needs two boundaries for that reason — one inside the event chrome for a
missing order or registration, one above it for a missing event.

**Not a dead end**: a ticket code that matches nothing. That address is reached by entering
a code, so the answer is a result, not a 404.

---

## 11. Sold-by-Status Bucket (added 2026-08-27)

One order status's share of the units ordered against a ticket type or package. Arrives
from `main` (specification `025-sold-status-breakdown`); recorded here because this
refactor decides where it is **filed**, not what it means.

| Field | Type | Rule |
|---|---|---|
| `status` | `string` | The master-list status **name**, e.g. `PAID`. Never an id |
| `units` | `number` | Units in this bucket. Present and **zero** rather than omitted when empty |
| `holds_inventory` | `boolean` | Whether these units currently reserve quota. True for `PENDING` and `PAID` |

**Placement** (FR-031a): `SoldBucket` lives under `types/ticket/`, beside the
`TicketTypeAdminView` and `PackageAdminView` fields that carry it; `sold-breakdown.tsx`
lives under `components/admin/ticket/`. Filed by **what it describes** — ticket-type and
package inventory — not by what it is computed from. The order status is the axis the
units are cut along.

**Invariant**: the buckets are **not summable against `quota`**. `ticket_types.quota` is
REMAINING quota, and the buckets whose `holds_inventory` is false already handed their
seats back. `holds_inventory` is what stops a reader subtracting released units twice, and
it is why the split is driven by the server's flag rather than by a list of status names
held in the frontend.

**Invariant**: the status set comes from the data, never from a constant in the frontend.
A status added to the master list appears with no frontend change. The label map is
presentation only, and an unrecognised status renders under its own name rather than being
dropped.

**Invariant**: a merged sold figure is forbidden on **any** admin surface — Constitution
Critical Data Flow Rules, as narrowed by `main` and versioned by FR-042a. Three sites
still render one (`ticket-types-section.tsx:158`, `packages-section.tsx:134`,
`ticket-type-form.tsx:184`); all three are replaced by the rebase.

---

## 12. Admin Inventory Read (added 2026-08-27)

The hydrated half of the admin event-detail screen (FR-005r-ii). An instance of §8, listed
separately because it is the first **admin** screen where hydration meets an open form.

| Attribute | Value |
|---|---|
| Members | The event's ticket types and its packages — quota and sold buckets |
| Upstreams | `GET /admin/ticket-types?event_id=` and `GET /admin/packages?event_id=` (research R20) |
| Handlers | Two, not one: `/api/admin/events/[id]/ticket-types` and `/api/admin/events/[id]/packages` |
| Keys | Two, each carrying the event id |
| Freshness class | `live` — 30 seconds (FR-005t) |
| Authorisation | Session cookie, checked before proxying; **401** without it (FR-005r-i) |
| Seeding call | `prefetchQuery` — the page has already branched on the event read before it gets here |

**What stays a prop**: the `EventAdminDetail` record's own fields. They move only when this
admin acts, and their own write already revalidates; putting them on a focus-refetching
query would replace the record that `EventEditor` and `TicketTypeForm` are open forms over.

**Invariant**: the sections read ticket types and packages from the **query**, not from
`event.ticket_types` as well. The embedded array stops being their source (FR-005r's
no-two-sources rule). This costs nothing upstream — `GetEventDetail` already delegates to
the same `ListTicketTypes` the list endpoint calls (research R20).

### Refetch under an open form (FR-005u-i)

The case FR-005u was never written for. The quota field is written **absolutely** — it
replaces remaining quota rather than being decremented by sales.

| Situation | Behaviour |
|---|---|
| Row has no open form | Refresh in place, silently. As FR-005u already requires |
| Row has an open form, quota or buckets moved | Refresh in place **and state the change on that row** |
| Row has an open form, nothing moved | Silent |
| Any of the above | The typed draft is **never** discarded — the query owns the displayed figures, the form owns the input |

**Why the announcement is load-bearing**: an admin who reads 40 remaining, computes 50, and
submits after guests have taken 8 writes an absolute number derived from a value that moved.
`ticket_types.quota` being REMAINING quota is this repository's first-listed footgun.

**Verified observable** (research R21): both admin cache keys are scoped `cache.Event(eventID)`
and invalidated on commit by booking, free registration, settlement, expiry and
cancellation. The 30-second browser window is the only staleness layer that governs, so a
focus refetch genuinely sees the movement it announces.

---
## 13. Route Rendering Mode List (added 2026-08-27)

The committed expectation of how each route renders, and the only artifact in this project
that can observe a rendering regression (FR-024h). Read from the build's own output; not
instrumented, not inferred from source.

**Three modes, and the third is the default once `cacheComponents` is on** (research R23):

| Mode | Meaning | Expected members |
|---|---|---|
| `○` static | prerendered entirely | `/_not-found`, `/tickets`, `/admin`, `/admin/validate` — the four that read nothing |
| `ƒ` dynamic | nothing prerenderable | the 17 `app/api/**` handlers, correctly and permanently |
| `◐` partial | static shell, streamed regions | **every remaining page** |

`◐` being the default inverts how a discrepancy reads. A page reporting `ƒ` after the flag is
on is not "still dynamic" in the old sense — it means nothing in it could be prerendered,
which for a page is a **boundary in the wrong place** (FR-024, FR-024g), not a property of the
route. That is the diagnostic this list exists to make available.

**A list, not a derived rule**, and deliberately. The correct mode for a route is a decision
rather than a computation, so the list is the place a change has to be argued. A regression
then presents as a diff someone must justify instead of a letter in build output nobody
reads — which is exactly how one line in the root layout made all 38 routes render per
request, unnoticed, for months.

**Two sources exist and are not interchangeable.** `.next/prerender-manifest.json` is stable
and machine-shaped but does not by itself separate `◐` from `○`; the build's stdout carries
the exact glyph per route but is formatted for people. Which one the check asserts against is
an implementation choice (research R26).

---

## 14. Coverage Baseline (added 2026-08-28)

The two numbers the commit gate refuses against, and the record of what they were measured
from. Not a target — a floor (FR-059).

| Field | Type | Notes |
|---|---|---|
| `lines` | ratio | Measured line coverage, **rounded down** before it is committed |
| `functions` | ratio | Measured function coverage, rounded down the same way |
| *(measured at)* | commit ref | Which tree the measurement came from, recorded beside the numbers |

**Two fields, not four, and the constraint is the runner's** (research R38). `bun test`
reports `% Funcs` and `% Lines`. Branch and statement coverage do not exist here, so a
threshold naming them would be a threshold that never fires.

**Measured 2026-08-28 at `8daa9aa`**, over 843 tests in 97 files:

| Metric | Observed | Floor pinned |
|---|---|---|
| lines | 94.08 / 94.06 / 94.06% over three runs | **0.93** |
| functions | 87.18 / 87.03 / 86.88% over three runs | **0.86** |

**The floor sits below the lowest run, not at the measurement**, because the function metric
drifts ~0.3pt with parallel worker scheduling (research R46). A floor set at the exact figure
would fail intermittently, and a flaky gate is one contributors learn to bypass.

**The values are derived from `coverage/lcov.info`, not from the runner's text table.** The
two disagree over the same 163 files — the table reports 90.68% lines / 92.12% functions for
the same run — and the floor must come from the source the gate actually reads.

**It is not enforced by the runner's own `coverageThreshold`**, which is applied per file and
reports nothing when it trips. `frontend/scripts/check-coverage.mjs` computes the aggregate
and names what failed. The floor itself lives in `frontend/scripts/coverage-baseline.json`.

**The denominator is not the tree.** Coverage measures only files a test **loaded**, so these
ratios describe depth over the tested set — never breadth over the codebase. A module with no
test does not lower them; it is absent from them. That is why entity 15 exists, and why
reading these two numbers as "the frontend is N% tested" is wrong in a way that gets worse
over time: adding untested modules moves the figure **up**.

**State transition — the only one permitted**: the pair may be **raised** in a deliberate
commit that says why. It may not be lowered, and it may not be rewritten by the runner: an
auto-updating threshold inside a commit hook leaves an unstaged edit behind every commit
(FR-059).

---

## 15. Untested-Module Baseline (added 2026-08-28)

The committed list of source modules that exist today with no colocated test, and the only
thing in the project that can observe breadth (FR-058). It is the structural counterpart to
entity 14: that one measures how deeply the tested set is exercised, this one bounds how
large the untested set may be.

| Field | Type | Notes |
|---|---|---|
| entries | list of repo-relative paths | **134** at creation; **133** after the first test was written against it |
| ordering | stable | So a review diff shows exactly what was added or removed |

**Measured, not estimated** — 134 modules at creation, by directory: `components` 70 ·
`app` 24 · `hooks` 22 · `lib` 10 · `schema` 3 · `services` 2 · `providers` 1, plus
`instrumentation.ts` and `proxy.ts`.

R33's first pass counted **138** against a hand-written approximation of the rule. The
committed list is **generated from the rule's own output**, so the two cannot disagree — and
the difference is the refinement that closed the gap: a module exporting **only types** has no
runtime behaviour to exercise, which is precisely why FR-057 excludes `types/**` and `*.d.ts`.
It is detected from the syntax rather than the filename, because these are ordinary `.ts`
files sitting among modules that do have behaviour (`lib/action-state.ts` is the shape).

**Shares FR-057's exemption list rather than restating it.** Shells (`loading`, `layout`,
`error`, `not-found`), `types/**`, `*.d.ts`, configuration, `scripts/`, `__test__/` and the
tests themselves are out of scope for both. Two copies of one list is two lists that drift.

**State transitions**:

| From | To | Allowed? |
|---|---|---|
| listed | removed | **Yes** — a test was written for it. The intended direction |
| absent | added | **No.** A new module without a test is what the rule refuses |
| listed | listed, path changed | Only with the move that renamed it, in the same commit |

**A list, not a threshold, and for entity 13's reason.** A count would let one module's test
pay for another's deletion. Naming them makes each removal a diff someone can read, and makes
growth impossible to land quietly.

**What it cannot do.** ESLint sees one file at a time, which the existing colocation rule's
own header already explains — it can confirm a sibling exists, never that the sibling tests
anything. And because the commit hook lints **staged files only**, a listed module stays
unexamined until someone touches it. The list's guarantee is bounded accordingly: it stops
the untested set growing; it does not certify the tested set.

---

## 16. Validation Field Map (added 2026-09-17)

The `data` of a `400001` refusal, as the API sends it (FR-016a). It is an API-side shape, and
it is recorded here because every silent form in the 2026-09-17 audit began as a value in it
that was not what this entity now says.

| Field | Type | Rule |
|---|---|---|
| key | request JSON field name, dotted/indexed for nested values (`attendees[0].email`) | **Exactly** the name the request used. One documented exception: `gender` for `gender_id` (research R52) |
| value | sentence | Written for the person filling the form, in the house voice. Never a timestamp, identifier, enum spelling or fragment ("required", "too_short") |

**Absent when no single field owns the refusal** — the refusal is then its message alone.
`tenant_rule` on the point settings document is the example (research R52): no input
carries it, so an entry for it would be a field error nothing can place.

**Context never lives here.** A parent event's dates, a current balance, a limit: they go in
the message, or — where only the frontend can format them — the frontend supplies them
(entity 19). The shape this replaced put the event's dates in as values, and a client
reading values as messages filed them under names no input carries.

**Validation rules**: enforced by review and by the frontend's defensive filter, which drops a
value that contains no letter or parses as an RFC3339 timestamp (research R53). The filter is
not the guarantee; it is what stops a regression in this entity from being silent again.

---

## 17. Error Code Registry Entry (added 2026-09-17)

One declared error code, as `backend/pkg/apperr/apperr.go` holds it and the frontend reads it
(FR-019a).

| Field | Type | Rule |
|---|---|---|
| code | string constant `Code*` | Declared in `apperr.go`; never a string literal at a raise site (two operational exceptions recorded in research R51) |
| number | status × 1000 + sub-code | **MUST appear as a `case` in `Numeric`.** Falling through to the status-only default is the defect this entity exists to forbid |
| shared group | optional | A number several codes deliberately share because clients branch on the group: `400001` validation, `400008` "something depends on this", `401001` session, `404001` not found |
| speakable | frontend flag | The code's message is written for the reader and is shown verbatim (`SPEAKABLE_CODES`); otherwise the generic line |

**Numbers assigned on 2026-09-17** (research R50, R54):

| Code | Number | Speakable |
|---|---|---|
| `SLUG_NOT_UNIQUE` | 400010 | yes |
| `ORDER_NOT_PAID` | 400011 | yes |
| `EVENT_HAS_ORDERS` | 400008 (joins the group) | yes, already |
| `PACKAGE_COMPOSITION_LOCKED` | 409022 | yes |
| `LEADERBOARD_ACCOUNT_TAKEN` (new) | 409023 | yes |
| `INVALID_CREDENTIALS` | 401003 (leaves `401001`) | yes |
| `FORBIDDEN` | 403001, unchanged | **becomes** speakable |

**Enforcement**: a `go/ast` test reading the constants and `Numeric`'s case clauses, not a
hand-kept list (research R51). Two hand-kept lists already exist in `apperr_test.go` and both
had drifted.

**State transitions**: a code, once numbered, keeps its number. Moving one out of a shared
group (`INVALID_CREDENTIALS`) is a contract change and moves every client that branched on the
group in the same change.

---

## 18. Placed and Unplaced Errors (added 2026-09-17)

What a form does with a refusal, owned by one shared piece (FR-016b, FR-016c).

| Field | Type | Rule |
|---|---|---|
| rendered | list of field names the form renders an error slot for | Declared by the form, explicitly. Matches exactly or as a path prefix (`attendees` covers `attendees.0.email`) |
| placed | field name → sentence | Field errors whose name is rendered; handed to the form's own error mechanism (RHF `setError`, or local state) |
| unplaced | list of sentences | Field errors whose name is **not** rendered — shown in the form's alert |
| message | sentence, optional | From the action result (entity 4) |

**Display rule**: the alert shows `unplaced`, and shows `message` **when anything is unplaced
or nothing was placed**. When every field error landed on an input, the message is omitted —
"Some fields are missing or invalid." above errors that already name the fields is noise.

**Where the alert renders**: inside the open form or dialog, never on the page behind it
(FR-016b). Four surfaces routed the message outward on 2026-09-17 — tenant, booth, edit user,
delete user — and the text sat under a blurred backdrop.

**Why the form declares `rendered`** rather than the piece inferring it: a zod schema's keys
are not error slots (a switch has none; a range shows one of two), most forms have no schema,
and the library's own registry is internal (research R55). A wizard passes the current step's
names, and moves back to the step owning a placed error.

**State transitions**: `apply(result)` replaces the previous refusal entirely; `clear()` runs on
a new submission and when a dialog reopens. A refusal never accumulates onto the last one.

---

## 19. Window Refusal Sentence and Datetime Bound (added 2026-09-17)

The one form-specific entity in this addendum (FR-016d), because it is the one whose words
the API cannot write.

**Sentence**: *"Must fall within the event: {start} — {end}"*.

| Part | Source | Rule |
|---|---|---|
| start, end | the event the ticket form already holds | Formatted as the range control formats a value, `DD/MM/YYYY, HH.mm`, in the browser's zone |
| separator | the range control's own | `" — "` (`date-picker.tsx:326-330`) |
| trigger | a placed field error on `eventStart`, `eventEnd` or `salesEnd` | **And** the form's own values fall outside the event it holds. Otherwise the API's sentence stands — the event may have moved after the dialog opened, and stale dates would be a confident wrong answer |

**Datetime bound**: the date picker's `min`/`max` accept `YYYY-MM-DD` (day-granular, today's
behaviour) or `YYYY-MM-DDTHH:mm`. With a datetime, the day part drives the calendar and a
value merged on the bound's own day is clamped to the bound's time.

| Bound given | Calendar | Time on the bound's day |
|---|---|---|
| `2026-09-01` | days before the 1st disabled | any |
| `2026-09-01T09:23` | days before the 1st disabled | clamped to ≥ 09:23 |

Only the ticket form passes datetimes. The leaderboard dialog keeps day bounds because its
server rule is day-granular (`ranking.go:478-480`), which is the condition the picker's own
documentation set.

---

## Order Step Routing (existing state machine, relocated)

Not new — but it moves from client effects to a server-side redirect issued before render
(FR-010d), so its rules are restated here as the specification of what must not change.

Inputs: the order's `status`, its `payment_started` flag, and whether the order belongs to
the event in the address.

| Condition | Destination |
|---|---|
| `PAID` | Confirmation |
| `PENDING` **and** payment started | Payment screen |
| `PENDING` **and** payment not started | Holder forms |
| `EXPIRED` or `CANCELLED` | **No redirect** — stays put |
| Order belongs to another event | **No redirect** — explanatory state |

The last two rows are the ones defined by absence, and the ones a happy-path test would
never notice losing (SC-040). A terminal-but-unpaid order must not reach the confirmation
screen: the journey ended without a purchase, and a success screen would misreport that.
