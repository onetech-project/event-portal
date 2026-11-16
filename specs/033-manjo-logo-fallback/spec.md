# Feature Specification: The Manjo Mark as Every Logo's Fallback

**Feature Branch**: `fix/logo-manjo`

**Created**: 2026-11-11

**Status**: Draft

**Input**: User description: "i want for every logo to have fallback to manjo logo, i have attached the white and green png logo @assets/brand-source/manjo_white.png @assets/brand-source/manjo.png @frontend/public/brand/manjo.png @frontend/public/brand/manjo_white.png"

## Context

Spec 031 gave every event-scoped surface its event's own logo and decided what each
surface shows when there is none. What it shows is not one fallback but five,
depending on where you look:

- **The JIVE wordmark** (the platform mark). The guest header shows it on the event
  listing, on the guest dead ends, and on every event page until that event's brand
  read lands. The ticket email and the e-ticket embed it for an event that has no
  logo, or whose logo cannot be used.
- **A ticket glyph in a tinted square, beside the event's name.** The guest header
  shows this for an event page whose event has no logo, and so do the leaderboard
  board and the mission page.
- **A store glyph in a tinted square, with no name.** The Admin console's sidebar
  shows this for an event with no logo. The Super Admin's sidebar always shows it,
  because that console acts on no single event.
- **The site name as text.** The e-ticket writes it when the renderer cannot draw the
  image it chose.
- **The browser's broken-image icon.** Any web surface shows this when the event's
  logo address exists but the image does not load. A signed link can expire on a
  page left open, the store can be unreachable from the browser, or the object can
  be gone.

This feature replaces all five with **the Manjo mark**. Manjo is the platform's
operator: PT Manjo Teknologi Indonesia, the attribution that every document already
prints as "Powered By Manjo". The product is sold to more than one event, so a
missing logo should fall back to the platform's own mark, not to one client's mark
or to a generic glyph.

**The JIVE mark is retired.** Its files have already been removed on this branch,
both from the web assets and from `assets/brand-source/`. As a result the guest
header's platform mark currently points at a file that no longer exists, and the
branch shows a broken image there until this feature lands. The documents' embedded
copy is still in place.

Two variants of the Manjo mark were supplied, white and green. Only the green one is
used, on every ground (see Clarifications).

## Clarifications

### Session 2026-11-11

- **Q: When an event has no logo, do the event-scoped surfaces show the Manjo mark
  alone, or beside the event's name as the ticket glyph is today?**
  A: **Alone.** The guest journey header, the leaderboard board and the mission page
  show the Manjo mark and nothing beside it, just as the event listing does. The
  event's name no longer accompanies the fallback, which withdraws that part of spec
  031 FR-007 (FR-006, FR-011).
- **Q: The white file is 135×44, too small for the documents and the guest header.
  Regenerate a white variant from the green master, or use another approach?**
  A: **Use the green one instead of the white one.** The green Manjo mark is the
  only variant, and it is used on every ground, dark or light. No surface switches
  it with the theme, and the white file does not ship. The green measures
  4.6–5.2:1 against every dark ground in scope and 3.6–3.8:1 against the light ones,
  so it reads on all of them (FR-002, FR-003, FR-004).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A guest never sees a missing or foreign mark (Priority: P1)

A guest browses the event listing, opens an event that has not uploaded a logo, and
follows it through the purchase journey. Wherever a logo would sit, they see the
Manjo mark. They never see the JIVE mark, a generic glyph, or an empty slot.
The same holds on the leaderboard and on the mission page.

**Why this priority**: The guest header is the most-seen surface in the product, and
on this branch its platform mark is currently a broken image. Shipping anything else
first would leave the purchase journey visibly broken.

**Independent Test**: Open `/events`, a guest dead end, and every page of the
purchase journey for an event with no logo. Then open its leaderboard and mission
page. Each shows the Manjo mark, and none shows a broken image.

**Acceptance Scenarios**:

1. **Given** the event listing, **When** it renders, **Then** the header shows the
   green Manjo mark, announced as "Manjo".
2. **Given** an unknown event address, **When** the not-found page renders, **Then**
   its header shows the green Manjo mark.
3. **Given** an event with no logo, **When** any page under `/events/<slug>/`
   settles, **Then** the header shows the green Manjo mark alone, announced as
   "Manjo", with no ticket glyph and no event name beside it.
4. **Given** an event with no logo, **When** its leaderboard board or mission page
   renders, **Then** the header shows the green Manjo mark alone on the first
   paint.
5. **Given** an event with a logo, **When** any of those surfaces settles, **Then**
   it shows the event's logo, exactly as spec 031 requires.

---

### User Story 2 - The buyer's documents carry the Manjo mark when the event has none (Priority: P1)

A buyer completes a purchase for an event with no logo. The confirmation email and
the e-ticket PDF carry the Manjo mark where they carry a brand mark today.

**Why this priority**: The documents are what the buyer keeps. Every unbranded order
already produces them, so after this feature they would otherwise carry the retired
mark indefinitely.

**Independent Test**: Buy a ticket for an event with no logo, read the message off
the mail catcher, and confirm that the email's inline mark and the mark in the
e-ticket are the green Manjo artwork.

**Acceptance Scenarios**:

1. **Given** an event with no logo, **When** its ticket email is sent, **Then** the
   email's header mark is the green Manjo mark and its text alternative reads
   "Manjo".
2. **Given** an event with no logo, **When** its e-ticket is rendered, **Then** the
   band carries the green Manjo mark.
3. **Given** the object store is unreachable, **When** a ticket email is sent,
   **Then** it is delivered and carries the Manjo mark.
4. **Given** a stored logo whose bytes cannot be decoded, **When** the documents
   render, **Then** both carry the Manjo mark and the failure is logged.
5. **Given** a logo that passes decoding but that the e-ticket renderer refuses,
   **When** the e-ticket renders, **Then** it carries the Manjo mark and not the
   site name as text.

---

### User Story 3 - The staff console wears the Manjo mark (Priority: P2)

An Admin whose event has no logo signs in and sees the Manjo mark at the top of the
sidebar instead of the store glyph. A Super Admin always sees it there. The same
green mark shows in both the light and the dark theme.

**Why this priority**: Staff see it all day, but it decides nothing a guest buys, and
the console works the same either way.

**Independent Test**: Sign in as an Admin of an event with no logo, and separately
as a Super Admin. In both themes, confirm that the sidebar shows the green Manjo
mark.

**Acceptance Scenarios**:

1. **Given** an Admin of an event with no logo, **When** the console renders in
   either theme, **Then** the sidebar shows the green Manjo mark, announced as
   "Manjo".
2. **Given** a Super Admin, **When** any console page renders, **Then** the sidebar
   shows the green Manjo mark.
3. **Given** an Admin of an event with a logo, **When** the console renders,
   **Then** the sidebar shows the event's logo, unchanged.

---

### User Story 4 - A logo that fails to load falls back instead of breaking (Priority: P2)

An event has a logo, but in this browser, at this moment, the image will not load.
The surface shows the Manjo fallback instead of a broken-image icon.

**Why this priority**: This is rare, but when it happens it looks like a defect,
and it is reachable without anyone doing anything wrong. A brand link expires, so
a page held open past its lifetime will meet it.

**Independent Test**: Render an event-scoped surface whose event logo address points
at an image that fails to load, and confirm that the Manjo fallback replaces it.

**Acceptance Scenarios**:

1. **Given** an event whose logo address does not load, **When** the guest header,
   the leaderboard, the mission page or the Admin sidebar renders it, **Then** the
   surface shows exactly the fallback it shows for an event with no logo.
2. **Given** a surface whose Manjo mark also fails to load, **When** it renders,
   **Then** it shows the text "Manjo" and makes no further attempts.

---

### User Story 5 - An organiser knows what shows without a logo (Priority: P3)

An organiser on the event's logo control reads that an event without a logo shows
the Manjo mark, so leaving it empty is an informed choice.

**Why this priority**: It is information only, and nothing breaks without it.

**Independent Test**: Open the logo control for an event with no logo and read the
guidance.

**Acceptance Scenarios**:

1. **Given** the logo control, **When** it renders, **Then** its guidance states
   that an event without a logo shows the Manjo mark.

---

### Edge Cases

- **Expired brand link on a long-open page.** A brand link is valid for 7 days and
  reused for 6. A board left running on a venue screen can outlive it. FR-008
  covers this.
- **The Manjo mark itself fails to load.** The fallback must end somewhere. FR-009
  stops it at text, so a failing mark never triggers a retry loop.
- **The email accepts a logo that the e-ticket renderer refuses**, for example a
  16-bit or interlaced PNG small enough to embed verbatim. The email shows the
  event's logo and the e-ticket shows the Manjo mark. This divergence is accepted,
  because either alternative is worse: withholding a usable logo from the email, or
  breaking the e-ticket.
- **The Manjo mark is much wider than the JIVE mark.** Its ratio is about 3.1:1
  against JIVE's 1.76:1. In the height-capped guest header it takes about 1.75 times
  the width, and in the width-capped email band it stands about 40% shorter. FR-012
  bounds the header. The shorter email mark is accepted.
- **The e-ticket band at the Manjo mark's width.** At the band's 14 mm height the
  mark is about 43 mm wide, against JIVE's 25 mm. It must not overlap anything else
  in the band (SC-005).
- **An unbranded leaderboard no longer names its event in its header.** A venue
  screen for an event without a logo shows the Manjo mark where it showed the
  glyph and the event's name. This is accepted (2026-11-11 clarification), and an
  organiser who wants the event named there uploads a logo.
- **Theme switched mid-session.** Nothing changes. The one green mark reads on the
  staff sidebar's light ground and on its dark one.
- **Green on the dark guest header.** The guest header, the leaderboard, the email
  band and the e-ticket band are all dark, and they carried a white mark until now.
  The green mark is less bright on them than white was, but it measures above 4.5:1
  on each. This is accepted (2026-11-11 clarification).
- **Collapsed staff rail.** The sidebar header is hidden at icon width, as it is
  today. Nothing changes there.
- **An operator-configured platform mark is set.** It keeps its precedence over the
  Manjo mark on the documents (FR-017).

## Requirements *(mandatory)*

### Functional Requirements

#### The mark

- **FR-001**: The Manjo mark MUST be the platform's single fallback mark. It
  replaces the JIVE mark everywhere the platform mark was presented, and it replaces
  every generic glyph that stood in for a missing logo.
- **FR-002**: The mark is **one artwork in one colour: the green Manjo mark**. Every
  surface presents it, whatever its ground, and no surface switches it with the
  theme.
- **FR-003**: The mark MUST be supplied at no less than twice its largest on-screen
  display size, and large enough for the e-ticket band to print it at 200 DPI or
  better.
- **FR-004**: The JIVE mark MUST NOT ship, either among the web assets or embedded in
  the documents. Neither may the unused white Manjo file. The artwork the documents
  embed and the artwork the web serves MUST come from one source, so the two cannot
  drift. Spec 016 FR-023c set this rule for the mark it retired.

#### Web surfaces

- **FR-005**: Every guest surface that resolves no event MUST present the Manjo
  mark. That covers the event listing, the guest group's loading, error and
  not-found boundaries, and the guest header before its event resolves or after
  the event's brand read fails. This changes which mark spec 031 FR-005 presents,
  not where it applies. The root not-found page has drawn no site chrome since
  2026-09-03, so it carries no mark, and it continues to carry none.
- **FR-006**: Every event-scoped surface named in spec 031 FR-004 and FR-006 MUST,
  for an event without a logo, present the Manjo mark **alone**, with
  nothing beside it. Those surfaces are the guest header under `/events/<slug>/`,
  the leaderboard board and the mission page. No such surface may present a generic
  glyph, a blank slot, the event's name in the mark's place, or the JIVE mark. This
  amends spec 031 FR-007 and withdraws its requirement that the event's name
  accompany the fallback.
- **FR-007**: The staff console's sidebar MUST present the Manjo mark where it now
  presents the store glyph. For an Admin that means an event without a logo. For a
  Super Admin it means always. The mark is the same in both themes.
- **FR-008**: When an event's logo address is present but the image fails to load,
  every surface in FR-006 and FR-007 MUST present the fallback it presents for an
  event with no logo. It must not show a broken image or an empty slot.
- **FR-009**: The fallback MUST terminate. If the Manjo mark itself fails to load,
  the surface presents the text "Manjo" and attempts nothing further.
- **FR-010**: The fallback rule in FR-005 to FR-009 MUST be defined once and shared
  by every web surface that presents a logo. The staff sidebar, which spec 031 left
  on its own copy, MUST share it too, so that no surface can drift.
- **FR-011**: The Manjo mark MUST be announced to assistive technology as "Manjo" on
  every surface that presents it. It always stands alone (FR-006, FR-007), so it is
  never decoration beside some other label, unlike the ticket glyph it replaces.
- **FR-012**: The mark MUST sit in the existing height-capped slot (spec 016
  FR-023b): no header or bar grows to fit it. Space MUST be reserved at the mark's
  own ratio, so that resolving to an event's logo, or to the fallback, does not
  change the bar's height.

#### Documents

- **FR-013**: The ticket email and the e-ticket MUST present the Manjo mark
  wherever they now present the embedded platform asset. That covers: an event with
  no logo; a logo that cannot be read, cannot be decoded, or exceeds the pixel
  bound; and an unreachable store. This amends the asset named in spec 031 FR-009
  and FR-016.
- **FR-014**: When the e-ticket renderer cannot draw the image it was given, it MUST
  step down exactly one rung and try again, in this order: the event's logo, then
  the operator-configured platform mark if one is set, then the Manjo mark, then
  the site name as text. Text is reached only when no image can be drawn.
- **FR-015**: The email's mark MUST carry a text alternative that names whose mark
  it is: "Manjo" for the fallback, and the event's name for the event's own logo.
  Today it carries the configured site name in both cases.
- **FR-016**: No failure in FR-013 to FR-015 may fail a delivery, a document
  download or a render. This restates spec 031 FR-016, which remains in force.
- **FR-017**: The operator-configured platform mark MUST keep its precedence over
  the Manjo mark when it is set. The Manjo mark is the default when nothing is
  configured.

#### Organiser guidance

- **FR-018**: The event logo control's guidance MUST state that an event without a
  logo shows the Manjo mark.

### Key Entities

No stored data changes, and there is no migration.

- **Platform mark**: the green Manjo artwork, one file at 408×132. It is shipped
  with the product, not uploaded, and is the same for every event and every ground.
  It replaces the JIVE asset in both places that asset lived: the web assets, and
  the documents' embedded copy.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Across every surface named in FR-005 to FR-007 and FR-013, under each
  of four conditions (no logo, store disabled, a logo that fails to load, an
  undecodable logo), zero renders show a broken image, an empty logo slot, a
  generic glyph or the JIVE mark.
- **SC-002**: No copy of the JIVE mark remains anywhere in the delivered product.
- **SC-003**: The Manjo mark shows no upscaling blur on a 2× display on any web
  surface, and prints at 200 DPI or better on the e-ticket.
- **SC-004**: At a 360 px wide viewport, the guest header and the leaderboard header
  keep their current height and show no horizontal overflow while presenting the
  Manjo mark.
- **SC-005**: On the e-ticket, the Manjo mark overlaps no other element in its band.
- **SC-006**: With the object store disabled, the full purchase journey completes
  and the ticket email is delivered carrying the Manjo mark, every time.
- **SC-007**: For an event with no logo, the guest header's mark is the same between
  the first paint and the settled page: no visible change at any point.

## Governance Amendments

Per AGENTS.md, these land in the same change as the implementation.

1. **specs/031-event-logo-everywhere/spec.md**:
   - FR-007 is amended per FR-006 above: the fallback becomes the Manjo mark
     alone, and the requirement that the event's name accompany it is withdrawn.
   - The fallback asset named in FR-009 and FR-016, in User Story 4 scenarios 3
     and 4, and in SC-002 becomes the Manjo mark.
   - The assumption "the fallback icon is a ticket glyph" is superseded.
   - FR-005's scope stands, and only its mark changes.
2. **specs/016-receipt-ticket-email/spec.md**: the platform asset becomes the Manjo
   mark. FR-023c's rule of one mark with no second asset to drift stands unchanged:
   one green file, held to one source by FR-004. The documents' band was drawn for
   a white mark, and it now carries a green one.
3. **PRD.md and ARCHITECTURE.md**: no change expected. Both say "platform mark"
   without naming it. The plan confirms this.

The constitution is **not** amended, because no principle changes.

## Acceptance Coverage

Constitution Principle VIII makes this a gate. Scenarios land in
`frontend/__test__/specs/` in the same change, and no new spec file is expected, so
`CLIENT_SUBNETS` needs no new entry.

**Existing assertions this changes**, found by search rather than guessed:

- `guest-purchase.spec.ts`:
  - the platform-mark source;
  - "an event with no logo shows the icon mark and its name";
  - the platform inline part's name in the delivered email, which today is
    `jive-logo-white.png`.
- `dead-ends.spec.ts`: three assertions on an image named "JIVE".
- `staff-rbac.spec.ts`: two assertions that an operator 404 shows no image named
  "JIVE". These remain absences, with the name changed.
- `visitor-leaderboard.spec.ts` and `story-mission.spec.ts`: "an event with no logo
  gets the icon mark and its name". These now assert the Manjo mark, and assert
  that the event's name is absent from the header.

**New scenarios:**

- The Admin rail and the Super Admin rail show the Manjo mark (FR-007).
- A logo address that fails to load falls back on the guest header and on the
  leaderboard (FR-008).
- The delivered email's fallback inline part is byte-identical to the shipped
  Manjo artwork (FR-004, FR-013).

**Seen red first.** FR-008 (broken image) and FR-014 (the e-ticket writing text
instead of an available mark) fix behaviour that ships today. Each needs a test
confirmed to fail against the unfixed code: FR-008 in the acceptance suite, and
FR-014 in the Go tier.

The unit tiers move with the surfaces. That covers the event-mark, header-mark,
leaderboard-header, sidebar and shell tests, and the notification service, SMTP and
PDF tests that name the platform part.

## Out of Scope

- **The platform's name in text.** The `BRAND_SITE_NAME` default ("JIVE"), the
  e-ticket footer's wordmark and site address, the guest footer's "© Jive", the
  "JIVE Challenge" title and the JIVE colour palette are naming, not logos. Renaming
  the platform is a separate decision. The only text this feature touches is the
  email mark's text alternative (FR-015).
- **The favicon.** It is not a fallback for anything.
- **Operator workspaces** (tenant, gate keeper, game master). They have no logo
  slot to fall back from, and spec 031 left them on a role icon on purpose.
- **The receipt PDF.** It carries no mark at all (spec 031 FR-009's exclusion
  stands).
- **The logo control's empty state.** It stays an empty drop zone. Only its
  guidance changes (FR-018).

## Assumptions

- **Grounds and contrast.** The guest header, the leaderboard surfaces, the email
  band and the e-ticket band are dark in both themes. The staff sidebar is light in
  the light theme and dark in the dark theme. The green (`#259743`) measures 4.63:1
  on the email and e-ticket band (`#151a26`), 5.13:1 on the guest header and
  leaderboard (`#0a0e17`), and 3.6–3.8:1 on the light sidebar. Logotypes are exempt
  from WCAG's contrast minimum, but every figure clears its 3:1 non-text threshold
  regardless.
- **The green file meets FR-003.** At 408×132 it covers twice the guest header's
  55 px height (110 px needed), the leaderboard's 62 px (124 px), the sidebar's
  40 px (80 px) and the email's 108 px width (216 px). It also prints the
  e-ticket's 14 mm height at about 240 DPI. The white file (135×44) would have met
  none of these, which is one reason it is dropped.
- **The operator override is unset everywhere we know of.** Its default is empty,
  so in practice FR-017 changes nothing and the documents fall back to Manjo.
- **The mark swaps after hydration on the guest journey only for a branded event**,
  as spec 031 accepted. An unbranded event's header renders the Manjo mark first
  and settles on the same Manjo mark, so it shows no visible swap at all (SC-007).
