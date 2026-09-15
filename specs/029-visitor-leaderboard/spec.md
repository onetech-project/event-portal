# Feature Specification: Visitor Leaderboard & Self-Service Points

**Feature Branch**: `028-visitor-leaderboard`

**Created**: 2026-08-31

**Status**: Draft — depends on spec 027 landing first

**Input**: A proposed leaderboard design (CQRS-lite, PostgreSQL ledger + Redis sorted set) and a
direct-upload design, plus Figma designs for an onboard leaderboard, visitor sign-in from
tickets/attendees, a logged-in visitor view, a username editor, and an Instagram-upload flow.
Reviewed in the 2026-08-31 session; the technical decisions that survived review are recorded in
[spec 027](../027-event-rbac-visitor-points/) and its [research.md](../027-event-rbac-visitor-points/research.md).

---

## Clarifications

### Session 2026-08-31

- **Q: Should the visitor surface fold into spec 027?**
  → **A: No — a separate spec depending on it.** 027 is at 126 requirements and ready to plan.
  The visitor is a new actor with a new identity surface, a new point source and a public route.

- **Q: How is an Instagram submission verified before points are granted?**
  → **A: It isn't.** A visitor uploads anything and the points are granted. The submission cap is
  therefore the only control on this source (FR-024, A-04).

- **Q: What guards visitor sign-in?**
  → **A: Nothing, deliberately.** A visitor supplies an email that holds a ticket; there is no
  password and no proof of possession, so anyone who knows an attendee's address can act as them.
  Accepted with revisit intent; Constitution **Principle XII** records the exposure, the two
  remedies declined, and the trigger that voids the acceptance (A-01).

- **Q: What does the public leaderboard show for a visitor who has not chosen a name?**
  → **A: `{prefix} - {random number}`**, where the prefix is configured per event by an Admin or
  Super Admin — `jivester` for this event. A visitor's real name is **never** shown publicly.
  (FR-009, FR-010)

---

## ⚠️ Dependencies and governance

**This feature cannot start until [spec 027](../027-event-rbac-visitor-points/spec.md) has
landed.** It has no ledger, no balances, no leaderboard cache and no object store of its own — it
adds a fourth writer to machinery 027 builds.

**Constitution v6.10.0 admits it.** Principle VI's carve-out grew to cover a visitor-facing
surface; Principle XI's closed source set went from three to four and its attribution rule was
rewritten (a visitor entry names the visitor, never a staff user); and **Principle XII** bounds
the whole thing. Principle XII is binding here in a way worth restating: it forbids describing
this identity as authentication, a login, or an account, anywhere.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A visitor finds themselves on the board (Priority: P1)

Someone who attended the event opens the leaderboard, supplies the email address their ticket was
issued to, and sees their own standing — their points, their rank, and where they sit against
everyone else.

**Why this priority**: Without identity there is no "your points", and every other visitor story
depends on it. It is also the smallest slice that delivers something a visitor values.

**Independent Test**: With an event, a ticket issued to a known email, and some points already
credited by 027's staff flows, supply that email and confirm the visitor sees their own balance
and rank without seeing anyone else's private data.

**Acceptance Scenarios**:

1. **Given** an email that holds a ticket on the event, **When** a visitor supplies it, **Then**
   they are recognised and see their points and rank.
2. **Given** an email that holds no ticket on the event, **When** it is supplied, **Then** it is
   refused, and the refusal MUST NOT reveal whether that address exists elsewhere in the system.
3. **Given** a recognised visitor, **When** they return later with their identifier still held,
   **Then** they are still recognised without supplying the address again.
4. **Given** a recognised visitor, **When** they attempt to read another visitor's point history
   or any staff surface, **Then** the request is refused.
5. **Given** a visitor with no points yet, **When** they look at their standing, **Then** they see
   a zero balance and an explicit unranked state, not an error or a blank.

---

### User Story 2 - A visitor earns points by submitting a photo (Priority: P1)

A visitor uploads a screenshot of their Instagram post and is immediately credited the event's
configured points for it, up to the number of submissions the event allows them.

**Why this priority**: It is the only way a visitor can affect their own standing, and the reason
the visitor surface exists at all.

**Independent Test**: With a configured award and a cap of 3, submit four times and confirm three
are credited, the fourth is refused naming the cap, and every credit appears in the ledger
attributed to the visitor rather than to a staff member.

**Acceptance Scenarios**:

1. **Given** a recognised visitor below their cap, **When** they submit an accepted image,
   **Then** the configured points are credited immediately and their new balance is shown.
2. **Given** a visitor at their cap, **When** they attempt another submission, **Then** it is
   refused with a message naming the cap, no points move, and no ledger entry is written.
3. **Given** any submission, **When** it is credited, **Then** no verification of the image's
   content, authenticity or origin has occurred — the product grants on trust (A-04).
4. **Given** a submission, **When** the ledger entry is written, **Then** it names the **visitor**
   as its author and its source distinguishes it from a staff-created entry.
5. **Given** a file that is not a JPG, JPEG or PNG, or is over the size limit, **When** it is
   chosen, **Then** it is rejected with the reason before any submission is attempted.
6. **Given** two submissions sent concurrently by one visitor against a cap of 1, **When** both
   are processed, **Then** exactly one is credited.
7. **Given** an upload that never completes, **When** the visitor is told, **Then** the failure
   names the step, no points are credited, and no ledger entry exists.

---

### User Story 3 - A visitor chooses how they appear (Priority: P2)

A visitor sets a display name. Until they do, they appear under a name the event generates for
them, never their real one.

**Why this priority**: The board is usable without it — the generated name already protects
privacy — but visitors will want to be recognisable to their friends.

**Independent Test**: Confirm a new visitor appears as `jivester - NNNN`, set a display name,
confirm the board updates and the real name was never shown at any point.

**Acceptance Scenarios**:

1. **Given** a visitor who has never set a name, **When** they appear anywhere public, **Then**
   they are shown as `{prefix} - {random number}` using the event's configured prefix.
2. **Given** any visitor, **When** they appear anywhere public, **Then** the name captured on
   their ticket is **never** displayed.
3. **Given** a visitor, **When** they set a display name, **Then** it replaces the generated one
   everywhere, immediately.
4. **Given** a display name already in use on that event, **When** another visitor tries to take
   it, **Then** the attempt is refused with that reason.
5. **Given** a generated name, **When** it is issued, **Then** it is unique on that event —
   a collision MUST be retried, not tolerated.
6. **Given** an Admin, **When** they reset a visitor's display name, **Then** it reverts to a
   freshly generated one. *(Because sign-in is unguarded, an offensive name can be set by anyone;
   an admin needs a way to undo it — A-01.)*

---

### User Story 4 - The public board (Priority: P2)

Anyone can see the event's ranking — on a screen at the venue, or on their own phone — without
identifying themselves.

**Why this priority**: It is what makes the points visible and competitive, but the points are
already being earned and recorded without it.

**Independent Test**: With several visitors at different totals, open the board signed out and
confirm the order, the display names, and that no email address or real name appears.

**Acceptance Scenarios**:

1. **Given** any viewer, signed in or not, **When** they open the board, **Then** they see the
   ranking by points, highest first, with display names only.
2. **Given** the board, **When** it is rendered, **Then** no email address, real name, ticket
   code or point-history detail appears anywhere on it.
3. **Given** a board with more entries than fit, **When** the viewer pages through it, **Then**
   ranks stay consistent and continuous across pages.
4. **Given** a visitor who is recognised, **When** they view the board, **Then** their own row is
   identifiable to them even when it falls outside the visible page.
5. **Given** an award credited by any of the four sources, **When** the board is refreshed within
   5 seconds, **Then** the new total is reflected.
6. **Given** an event whose leaderboard window excludes everything earned so far, **When** the
   board is opened, **Then** an explicit empty state is shown.

---

### User Story 5 - An admin configures the visitor surface (Priority: P2)

The Admin of an event sets the display-name prefix, how many points a submission awards, and how
many submissions each visitor may make.

**Why this priority**: Seeded defaults let Stories 1–4 work without it, but no event will ship on
someone else's defaults.

**Independent Test**: Change the prefix, the award and the cap; confirm a new visitor's generated
name uses the new prefix and the next submission awards the new value under the new cap.

**Acceptance Scenarios**:

1. **Given** an Admin, **When** they set the display-name prefix to `jivester`, **Then** newly
   generated names use it and existing names are unchanged.
2. **Given** an Admin, **When** they set the submission award and cap, **Then** submissions after
   that moment use the new values and points already granted are untouched.
3. **Given** an Admin, **When** they set a cap below what a visitor has already submitted,
   **Then** existing credits stand and only further submissions are refused.
4. **Given** an Admin, **When** they attempt a negative award, a cap below zero, or an empty
   prefix, **Then** the save is refused naming the offending value.
5. **Given** an Admin reviewing the ledger, **When** they see visitor-earned points they judge
   abusive, **Then** they can reverse them with an adjustment, and both entries remain visible.

---

### Edge Cases

- **An email that holds tickets on several events.** The identity is per event; the same address
  on two events is two independent balances and two independent standings.
- **Someone supplies another attendee's email.** They are recognised as that attendee. This is the
  accepted exposure of A-01: they can rename them and exhaust their cap, but cannot take points,
  spend points, or reach a staff surface.
- **A submission cap raced.** Two concurrent submissions against a cap of 1 must credit exactly
  one — the cap is the only control on this source, so it cannot be advisory.
- **A visitor at their cap whose points are then reversed by an admin.** The cap counts
  submissions made, not points held, so a reversal does not restore an allowance.
- **A display name that is offensive.** Nothing prevents it at write time; FR-013 gives an admin
  the reset.
- **A generated name colliding with a chosen one.** Generation must retry, and a visitor must not
  be able to claim a name that a generated one already occupies.
- **The leaderboard window excludes a visitor's only points.** They appear unranked with a zero
  in-window total, while their overall balance is unchanged.
- **Redis unavailable.** The board degrades to a ledger-derived ranking; submissions still commit.
- **An upload that succeeds at the store but whose submission is never recorded.** The object is
  unreferenced and swept; no points are granted.
- **A visitor with no ticket at all supplying an address.** Refused, disclosing nothing.

---

## Requirements *(mandatory)*

### A. Visitor identity

- **FR-001**: A visitor MUST identify themselves by supplying an email address that holds at least
  one ticket on that event. There is no password, no emailed code, and no proof of possession.
- **FR-002**: This MUST NOT be described as authentication, a login, or an account in any
  specification, contract, document, UI string or code comment (Constitution Principle XII).
- **FR-003**: An address holding no ticket on the event MUST be refused, disclosing nothing about
  whether it exists anywhere else.
- **FR-004**: The identifier MUST be held in a cookie page script cannot read, MUST carry a
  same-site policy, and every visitor write MUST verify its origin. Waiving proof of possession
  does not waive credential hygiene (Principle XII).
- **FR-005**: The identity MUST be confined to the points subsystem. It MUST NOT reach any staff
  surface, any order, any ticket beyond confirming the address holds one, or any other visitor's
  data.
- **FR-006**: The visitor identity MUST be scoped to one event. The same address on another event
  is a separate identity with a separate balance.
- **FR-007**: The identification surface MUST be throttled, with its own switch and env-settable
  thresholds defaulting to the shipped values (Principle IX).
- **FR-008**: Email addresses MUST be compared in the canonical form spec 027 defines — trimmed and
  lower-cased — so one person is one competitor.

### B. Display name

- **FR-009**: Every visitor MUST have a display name. Until they choose one it MUST be generated
  as `{prefix} - {random number}`, using the event's configured prefix.
- **FR-010**: A visitor's real name — the name captured on their ticket — MUST NEVER appear on any
  public surface.
- **FR-011**: A display name MUST be unique within its event. A generated name that collides MUST
  be regenerated; a chosen name that collides MUST be refused with that reason.
- **FR-012**: A visitor MUST be able to change their own display name, and the change MUST take
  effect everywhere immediately.
- **FR-013**: An Admin or Super Admin MUST be able to reset any visitor's display name to a freshly
  generated one. Because identification is unguarded (A-01), anyone can set an offensive name, so
  the remedy has to exist.
- **FR-014**: A display name MUST have a stated maximum length and MUST reject control characters
  and markup, since it is rendered on a public screen.

### C. Self-service submission

- **FR-015**: A visitor MUST be able to submit an image and be credited the event's configured
  award for it.
- **FR-016**: Submissions MUST NOT be verified. No check of the image's content, authenticity,
  origin or uniqueness gates the award — the product grants on trust (A-04).
- **FR-017**: Points MUST be credited immediately on submission; there is no review queue and no
  approval state.
- **FR-018**: A submission MUST accept JPG, JPEG and PNG only, at most 5 MB, from either the device
  camera or its gallery.
- **FR-019**: A file failing the type or size constraint MUST be rejected with the reason before
  any submission is attempted.
- **FR-020**: The image MUST be uploaded directly to object storage under a server-minted,
  time-limited, single-object credential that constrains the key, the content type and the maximum
  size — reusing the mechanism spec 027 establishes, not a second one.
- **FR-021**: Recording the submission and crediting the points MUST be all-or-nothing.
- **FR-022**: A submission's ledger entry MUST name the **visitor** as its author and MUST be
  distinguishable from a staff-created entry by its source alone (Principle XI, as amended).
- **FR-023**: An uploaded object with no submission referencing it MUST be unreachable from every
  surface and MUST be swept, exactly as spec 027 requires of payment proofs.

### D. The submission cap

- **FR-024** *(revised 2026-09-09)*: Each event MUST carry a maximum number of submissions one
  visitor may make **per day**, refilling at **midnight Asia/Jakarta**. Because submissions are
  unverified, this is the **only** control on this point source.

  *This said "a maximum number of submissions per visitor" with no period, which was written before
  the configuring surface existed. Spec 027's FR-216 owns the setting and its screen (design node
  `2144-1396`, which labels it "Daily Upload Limit" and draws no period selector); the period is
  fixed rather than configurable. The boundary rule is spec 027's FR-071, reused rather than
  restated: the server runs UTC and a UTC boundary would refill allowances at 07:00 local,
  mid-event.*
- **FR-025**: The cap MUST be enforced on the server and atomically by the database, never by a
  read-then-write and never by the client. Two concurrent submissions against a cap of one MUST
  credit exactly one.
- **FR-026**: At the cap, a submission MUST be refused with a message naming it, writing no ledger
  entry and moving no points.
- **FR-027**: The cap MUST count submissions made, not points held. An admin reversing a
  visitor's points MUST NOT restore their allowance.
- **FR-028**: Lowering the cap below what a visitor has already used MUST leave existing credits
  intact and refuse only further submissions.

### E. The public board

- **FR-029**: The ranking MUST be readable without identifying oneself.
- **FR-030**: The board MUST show display names and points only. No email address, real name,
  ticket code or point-history detail may appear on it.
- **FR-031**: The board MUST rank by points earned within the event's configured leaderboard
  window, which spec 027 owns.
- **FR-032**: The board MUST paginate, with ranks consistent and continuous across pages.
- **FR-033**: A recognised visitor MUST be able to see their own position even when it falls
  outside the visible page.
- **FR-034**: A newly credited award from **any** of the four sources MUST be reflected within
  5 seconds.
- **FR-035**: A window with no qualifying movements MUST render an explicit empty state.
- **FR-036**: The ranking MUST derive from the ledger and MUST remain correct with the cache
  flushed or unavailable — spec 027's rule, inherited unchanged.

### F. Admin configuration

- **FR-037**: An Admin MUST be able to set, per event: the display-name prefix, the points a
  submission awards, and the submission cap.
- **FR-038**: A Super Admin MUST be able to do the same on any event.
- **FR-039**: Every event MUST have these settings seeded and usable from the moment it exists.
- **FR-040**: A configuration change MUST apply only to submissions made after it is saved and
  MUST NOT re-evaluate points already granted.
- **FR-041**: The system MUST refuse a negative award, a cap below zero, or an empty prefix, naming
  the offending value.
- **FR-042**: An Admin MUST be able to reverse visitor-earned points with an adjustment, leaving
  both the original entry and the correction visible. This is the remedy for abuse, since neither
  the identity nor the submissions are verified.

### G. Verification and observability

- **FR-043**: The visitor flows MUST arrive with end-to-end acceptance coverage: identification
  accepted and refused, a submission credited, a submission refused at the cap, a concurrent
  submission racing the cap, a generated display name, a chosen one colliding, an admin reset, and
  the public board hiding real names.
- **FR-044**: The acceptance spec file MUST present its own client address so no scenario shares a
  throttling allowance with another.
- **FR-045**: The suite MUST pass with the cache enabled and disabled, and with throttling enabled
  and disabled.
- **FR-046**: Visitor identification outcomes and every point movement MUST emit a structured
  record carrying the route, the outcome and correlation identifiers, and MUST NOT carry email
  addresses, real names or display names.

---

## Key Entities

- **Visitor Identity**: An email address that holds a ticket on an event. Not an account — it has
  no password and no credential. Carries the display name and the submission count.
- **Visitor Submission**: One self-service point-earning event. Carries the visitor, the event, the
  uploaded object, the points awarded and the time. Never verified.
- **Visitor Display Name**: Unique per event. Generated as `{prefix} - {random number}` until
  chosen. Never the visitor's real name.
- **Event Visitor Settings** *(extends spec 027's `event_point_settings`)*: the display-name
  prefix, the submission award, and the submission cap.
- **Visitor Point Ledger Entry** *(spec 027's, extended)*: gains a fourth source and a visitor
  author. A staff-created entry names a staff user; a submission names the visitor.

---

## Success Criteria *(mandatory)*

- **SC-001**: A visitor goes from opening the board to seeing their own standing in under
  20 seconds, without a password.
- **SC-002**: 0 public surfaces display a visitor's real name, email address or ticket code.
- **SC-003**: 0 submissions are credited beyond an event's configured cap, when 10 are submitted
  concurrently against a cap of 1.
- **SC-004**: 100% of visitor-earned ledger entries are attributable to the visitor that made
  them, and 0 are attributed to a staff user.
- **SC-005**: A credited award appears on the board within 5 seconds, from any of the four sources.
- **SC-006**: 100% of visitors have a display name at all times — 0 appear blank, unnamed, or
  under a real name.
- **SC-007**: 0 display names collide within an event.
- **SC-008**: The board returns the identical ranking with the cache flushed, differing only in
  latency.
- **SC-009**: 0 visitor requests succeed against a staff surface, another visitor's history, or
  another event's data.
- **SC-010**: An admin reversal of abusive points is visible in the ledger alongside the original
  entry, in 100% of cases.

---

## Assumptions

- **A-01**: **Identification is deliberately unguarded, and this is an accepted risk with revisit
  intent.** Anyone who knows an attendee's email can act as them: rename them on the public board,
  and exhaust their submission cap. They cannot take points, spend points, reach a staff surface,
  or affect an order. Two cheap remedies were identified and declined — the ticket code as a shared
  secret, and a one-time code to the address. Constitution **Principle XII** carries the full
  record, including the trigger that voids the acceptance: **if a point ever acquires monetary or
  redeemable value, this must be reopened before that change ships.**
- **A-02**: What bounds the damage is that points are worth nothing outside the game. Principle VI
  bars spendable, redeemable or monetary points, so the worst outcome of impersonation is a
  distorted ranking.
- **A-03**: The display-name prefix for this event is `jivester`, giving names of the form
  `jivester - 4821`. The prefix is per-event configuration, not a constant.
- **A-04**: Submissions are unverified by product decision. "Upload" is functionally a
  points button with a file attached; the file is evidence for a human to look at later, not a
  gate. This is why FR-024's cap carries the entire weight of controlling this source, and why
  FR-042's admin reversal is the remedy rather than prevention.
- **A-05**: This feature adds a **fourth writer** to spec 027's ledger, balances, leaderboard cache
  and object store. It builds none of them. If 027 changes any of those contracts, this spec
  follows rather than forking.
- **A-06**: The visitor identity is per (event, email), matching how 027 keys balances. A person
  attending two events is two identities with two standings.
- **A-07**: The random component of a generated name is wide enough that collisions are rare and
  handled by retry rather than by widening it later. Four digits over an event-scale population is
  sufficient; the retry is what makes it correct.
- **A-08**: The public board is a read of the same ranking spec 027's admin leaderboard reads.
  There is one ranking, two audiences — not two rankings that could disagree.
- **A-09**: Nothing here changes the guest purchase journey. A visitor identifying themselves after
  the event has no effect on their order, their tickets, or anything Principle XI keeps points out
  of.

---

## Dependencies

- **D-01**: **Spec 027 must land first.** This feature has no ledger, balances, leaderboard cache
  or object store of its own.
- **D-02**: Constitution v6.10.0 — done, 2026-08-31. Principle VI's carve-out widened, Principle
  XI's source set and attribution rule amended, Principle XII added.
- **D-03**: `SCHEMA.md` updated in the same commit as every migration this feature carries.
- **D-04**: The acceptance suite's `CLIENT_SUBNETS` map extended with an entry for the new spec
  file — 027 takes 19–22, so this takes 23.
- **D-05**: Figma designs for the onboard board, visitor identification, the logged-in view, the
  username editor and the upload flow, consumed at plan time.

---

## Out of Scope

- Verifying that a submitted image is genuine, is an Instagram post, or belongs to the submitter
  (A-04).
- Any real authentication of a visitor — no password, no one-time code, no social sign-in (A-01).
- Points that can be spent, redeemed, transferred or expired, and any monetary value attaching to a
  point. Still barred by Constitution Principle VI.
- Prizes, badges, achievements or tiers.
- A global leaderboard spanning events.
- Historical leaderboard snapshots.
- Automatic moderation of display names — FR-013's admin reset is the whole remedy.
- Deduplicating submitted images. The same screenshot may be submitted until the cap is reached.
- Visitor-facing views of anyone's point history but their own.

---

## Design References

Within the `Project---JIVE` Figma file (`kelTjyctfqKz5pJQ90U6BM`), consumed at plan time.

| Surface | Nodes |
|---------|-------|
| Onboard leaderboard (FR-029) | `928-1919`, `928-2351`, `501-5` |
| Visitor identification (FR-001) | `1524-29760`, `1005-178`, `1638-258`, `1046-1597` |
| Recognised visitor view (FR-033) | `1493-53`, `1524-30027` |
| Display name editor (FR-012) | `518-2713`, `1429-7770`, `1127-546` |
| Submission flow (FR-015) | `518-3145`, `548-1793`, `1670-8088`, `551-2139`, `1670-9529` |
