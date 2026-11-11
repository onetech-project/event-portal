# Feature Specification: The Event's Logo Everywhere It Belongs

**Feature Branch**: `031-event-logo-everywhere`

**Created**: 2026-09-22

**Status**: Draft

**Input**: User description: "currently all logo of an event still uses the same static logo, i want to get it from the logo upload instead, currently we've only implemented on the admin dashboard, now i want the logo change to applied on event detail, emails, leaderboard page, and other things" — followed by "the leaderboard currently uses event title on the header, it should be image url, fallback to icon and event title".

## Context

Spec 027 (FR-252, FR-253) gave an event a logo: an organiser uploads a JPEG or PNG,
`ReplaceBrandAsset` makes it the event's live asset, and it is served from the
object store's public-read prefix. Two surfaces wear it today — the Admin rail
and the Super Admin's event form — plus the visitor leaderboard board, which
spec 029 wired through `pointsEventAdapter`.

Everywhere else still shows the platform's own JIVE mark:

- **The guest purchase journey.** `SiteHeader` hardcodes `/brand/jive-logo-white.png`.
  That header wraps the event detail page, ticket selection, checkout, QRIS,
  the success screen and free registration — every screen a buyer sees for one
  named event.
- **The ticket email and both PDF documents.** `notification/assets.go` embeds
  `jive-logo-white.png` into the binary with `go:embed`.
- **The leaderboard mission page**, which has no header at all.

The public event payload is the structural reason the guest side cannot change
on its own: `EventDetail` carries no logo field, so no guest-facing page has
anything to render. `events.logo_object_key` exists as a column and nothing
writes it — the live asset is the `uploads` row, as `internal/event/assets.go`
already records.

This feature closes that gap, and amends the one governance rule that stands in
its way.

### The governance conflict, stated plainly

Spec 016 **FR-035** requires the brand mark on the email, receipt and e-ticket to
come from "a single platform-wide configuration… identical on every order
regardless of which event was bought", and **FR-036** says the feature "MUST NOT
introduce per-event branding".

Putting an event's logo on those three surfaces contradicts both. That is a
deliberate product change, not an oversight being corrected, and it is recorded
here as an amendment rather than worked around. See **Governance Amendments**
below for the exact edits.

## Clarifications

### Session 2026-09-22

- **Q: Emails and PDFs — replace the platform mark, add beside it, or leave alone?**
  A: **Replace.** The event's logo becomes the mark on the email body and both
  PDFs, falling back to the embedded JIVE asset when the event has none.
  Spec 016 FR-035/FR-036 are amended accordingly.

- **Q: Which web surfaces?**
  A: **Event-scoped pages only.** Inside `/events/[slug]/…` the header wears that
  event's logo; the leaderboard board keeps the one it has and the mission page
  gains a header. The event list (`/events`) keeps the JIVE mark, because it is
  not about one event. (The answer originally also named a ticket-lookup page;
  that route no longer exists — see FR-005.)

- **Q: What does a web surface show when the event has no logo?**
  A: **The tinted icon square plus the event's name**, on every event-scoped
  surface alike. This replaces the leaderboard's current name-only fallback.

- **Q: Uploads are capped at 5 MB. What stops a large logo producing an
  undeliverable email?**
  A: **Downscale server-side.** Measured 2026-09-22: a ticket email today is
  ~50–65 KB raw across inline logo (14.2 KB), pin (517 B), `receipt.pdf`
  (2.6 KB) and `tickets.pdf` (18.0 KB at one ticket, 32.4 KB at ten). A 5 MB
  logo embeds **twice** — once inline, once inside `tickets.pdf` — for ~10.1 MB
  raw and ~13.8 MB base64-encoded, which clears Gmail's 25 MB but exceeds the
  10 MB default common on corporate relays. The buyer then receives no tickets
  at all, and the bounce names a size limit rather than a logo.

- **Q: Derive the smaller image at upload and store it, or at send time?**
  A: **At send time, cached.** Object keys are already unique per upload
  (`uuid.NewString()` in `ObjectKey`), so an in-process cache keyed by object key
  needs no invalidation. Storing derived variants would move
  `ReplaceBrandAsset`'s supersede-then-delete, the `uploads_one_live_brand_asset`
  index and the orphan sweeper from handling one row to handling a set, for no
  gain: the PDF band renders the logo **14.0 mm** tall (`bandHeight 21.0` less
  `2 × logoBandInset 3.5`) — ≈165 px at 300 DPI — and the email shows it at 108
  CSS px, so **one derived image serves both**. (An earlier draft said ~20 mm
  and ≈236 px; measured from the constants, it is 14 mm. The conclusion is
  unchanged and the derived bound has ample headroom over both.)

- **Q: The email band is dark (`#151a26`). What about logos with transparency?**
  A: **Keep alpha as-is, band unchanged.** Accepted risk — see Assumptions.

- **Q: Downscaling covers the documents. What covers the web, which serves the
  original directly?**
  A: **Nothing resizes it. The stored object is served as-is, with a long
  `Cache-Control`, and the upload control advises on file size.** Routing event
  logos through the framework's image optimizer was specified first and
  withdrawn on 2026-09-23 after research found four blocking costs, all
  verified in this repo:

  1. **The optimizer refuses loopback addresses.** Next 16.3.3
     `image-optimizer.js:921-942` resolves the upstream hostname and answers
     `400 "url" parameter is not allowed` for a private IP unless
     `images.dangerouslyAllowLocalIP` is true. The local store is
     `http://localhost:9100`, so every event logo would fail in local
     development and across the whole acceptance run. The flag is global, so
     enabling it for the rig weakens SSRF protection in the shipped config.
  2. **`images.remotePatterns` is build-time only**, and `frontend/Dockerfile`
     states the opposite doctrine outright: *"Deliberately no `NEXT_PUBLIC_*`
     build args. Inlining configuration here would weld the image to one
     environment and make 'promote the UAT image to prod' impossible."*
  3. **It does not degrade as required.** In a production build the loader does
     not throw; the optimizer answers 400 and the visitor sees a broken image.
  4. **The optimizer fetches server-side**, so the browser-facing store address
     is not necessarily reachable from the application server — under compose
     `http://localhost:9100` inside the frontend container addresses the
     frontend itself.

  Resizing the stored bytes instead was also rejected: `admin-event.spec.ts`
  asserts a logo is stored *"byte for byte what was chosen"*, because a logo is
  usually a transparent PNG and re-encoding would put a white rectangle behind
  an organiser's mark.

- **Q: The guest header sits in a layout that has no event. Move it down, or
  resolve the event from where it is?**
  A: **Resolve it where it is.** `useCurrentEventSlug` already reads the child
  segment's params from a parent layout — Next provides `PathParamsContext` once
  at the router root — and `HelpLink` and `SocialRow` already use it to resolve
  the current event from inside the guest chrome. Moving the header would strand
  four loading/error/not-found boundaries, require a second header host for the
  event list, double the `role="banner"` landmark unless the parent's is removed,
  and break five acceptance assertions. The cost of resolving in place is that
  the mark swaps after hydration — see Assumptions.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A guest sees whose event they are buying into (Priority: P1)

A guest opens an event's detail page and moves through selection, checkout,
payment and confirmation. The header carries that event's own logo on every one
of those screens, not the platform's.

**Why this priority**: This is the visible core of the request and the surface a
buyer spends the most time on.

**Independent Test**: Upload a logo for an event, open `/events/<slug>`, and
confirm the header image resolves to the uploaded object rather than
`/brand/jive-logo-white.png`. Walk to `/tickets` and `/orders/<n>/checkout` and
confirm it persists.

**Acceptance Scenarios**:

1. **Given** an event with an uploaded logo, **When** a guest opens any screen
   under `/events/<slug>/`, **Then** the header shows that logo.
2. **Given** the same event, **When** a guest opens `/events` or the ticket
   lookup, **Then** the header shows the JIVE mark — those pages name no event.
3. **Given** an organiser replaces the logo, **When** a guest reloads the detail
   page, **Then** the new logo appears without any cache invalidation step.

---

### User Story 2 - The buyer's documents carry the event's mark (Priority: P1)

A buyer completes a purchase and receives the ticket email. The email's header
band and the e-ticket PDF both carry the event's logo.

**Why this priority**: The documents outlive the session and get forwarded; they
are the most durable representation of the event the buyer holds.

**Independent Test**: Upload a logo, complete a purchase, read the message off
Mailpit, and confirm the inline image part's bytes are the event's object rather
than the embedded asset.

**Acceptance Scenarios**:

1. **Given** an event with a logo, **When** its ticket email is sent, **Then** the
   inline image part carries that logo and the `cid:` reference resolves to it.
2. **Given** the same order, **When** `tickets.pdf` is rendered, **Then** the
   brand mark on each page is the event's logo.
3. **Given** a logo whose aspect ratio differs from the JIVE mark's, **When** the
   email renders, **Then** the image is not distorted.
4. **Given** an admin downloads the documents from the console, **When** the PDF
   renders, **Then** it carries the same mark the buyer was emailed.

---

### User Story 3 - The leaderboard names its event properly (Priority: P2)

A visitor opens an event's leaderboard. The header shows the event's logo. On an
event without one, it shows an icon and the event's name rather than bare text.

**Why this priority**: Already partly built — the board resolves `logo_url`
today. What changes is the fallback and the mission page.

**Independent Test**: Open a board for an event with a logo and one without, and
compare the two headers.

**Acceptance Scenarios**:

1. **Given** an event with a logo, **When** a visitor opens the board, **Then**
   the header shows it.
2. **Given** an event with none, **When** a visitor opens the board, **Then** the
   header shows the icon mark beside the event's name.
3. **Given** either event, **When** the visitor opens the mission page, **Then**
   it carries the same header the board does.

---

### User Story 4 - An unbranded event still works completely (Priority: P1)

An event that has never uploaded a logo — or one whose object store is
unreachable — behaves normally everywhere. No page fails, no email is withheld.

**Why this priority**: PRD.md is explicit that a guest-facing page may
*reference* a brand asset but must not *fail* without it, and the purchase
journey completes with the store down. A branding feature that can break a sale
is a worse product than no branding.

**Independent Test**: With the object store disabled, walk the full purchase
journey and confirm it completes and the email arrives.

**Acceptance Scenarios**:

1. **Given** an event with no logo, **When** any event-scoped page renders,
   **Then** it shows the icon mark and the event name.
2. **Given** the object store is disabled, **When** a guest opens an event page,
   **Then** the page renders normally.
3. **Given** the object store is unreachable, **When** a ticket email is sent,
   **Then** it is sent, carrying the embedded platform mark — the Manjo mark
   *(amended by spec 033; it was the JIVE mark)*.
4. **Given** a stored logo whose bytes cannot be decoded, **When** a document
   renders, **Then** it carries the embedded platform mark — the Manjo mark
   *(amended by spec 033)* — and the failure is logged.

---

### Edge Cases

- **A logo with an unusual aspect ratio.** The email's `<img>` currently pins
  `width="108" height="61"` — the JIVE mark's exact ratio — and Outlook's Word
  engine honours width/height attributes specifically. Anything else distorts.
  FR-012 addresses this.
- **A JPEG logo.** `drawBrandMark` hardcodes `ImageType: "PNG"`. An earlier draft
  said the existing fallback catches this and the mark "silently disappears".
  **It does not** — the error is never cleared and the whole delivery fails.
  FR-011 stops the wrong type being declared; FR-016a fixes the unguarded
  failure underneath it. Both are needed: FR-011 alone would leave the trap armed
  for the next caller.
- **A decompression bomb.** A 20000×20000 PNG can pass a 5 MB file-size check and
  allocate gigabytes on decode. FR-014 addresses this.
- **A logo with a transparent background authored for a white page.** It renders
  near-invisible on the dark email band. Accepted — see Assumptions.
- **An event whose logo is replaced mid-flight.** The web reads are uncached and
  the document cache is keyed by object key, which changes on replace, so both
  pick up the new asset without an invalidation step.
- **A pre-031 order resent after this ships.** It renders with the event's
  current logo, not the one in force when it was bought. Accepted: the documents
  have always re-rendered from live data.

## Requirements *(mandatory)*

### Functional Requirements

#### The public payload

- **FR-001** *(amended by spec 032)*: `EventDetail` MUST carry the event's logo
  address as a nullable field, resolved from the event's live `uploads` row
  through a signed link. Null means the event has no logo and is not an error.
- **FR-002**: That resolution MUST NOT fail the detail read. A store that cannot
  answer yields a null logo and a complete event.
- **FR-003**: The detail read MUST remain outside the cacheable set, so an
  organiser's upload is visible on the next request with no invalidation.

#### Web surfaces

- **FR-004**: Every screen addressed under `/events/<slug>/` MUST present the
  event's logo in its header.
- **FR-005**: `/events` — the event listing — MUST continue to present the
  platform mark. It names no single event. So must every guest surface that
  resolves no event: the group's loading, error and not-found boundaries, and
  the root not-found.

  *(An earlier draft also named "the ticket lookup". That surface does not
  exist — spec 027 FR-140 deleted the public ticket page, because a visitor
  cannot validate their own ticket and the gate keeper does it on their behalf.
  `/events/<slug>/tickets` is the ticket SELECTION page inside the journey and
  is covered by FR-004.)*
- **FR-006**: The leaderboard board and the mission page MUST present the event's
  logo, and the mission page MUST gain the header it currently lacks.
- **FR-007** *(amended by spec 033)*: ~~When an event has no logo, every surface
  named in FR-004 and FR-006 MUST present a generic icon mark beside the event's
  name.~~ When an event has no logo, every surface named in FR-004 and FR-006
  MUST present the platform's **Manjo mark, alone** (spec 033 FR-006). The
  requirement that the event's name accompany the fallback is **withdrawn**. No
  event-scoped surface may present a blank space, a generic glyph, or the event's
  name in the mark's place.
- **FR-008**: The resolve rule in FR-004, FR-006 and FR-007 MUST be implemented
  once, in a single shared component, so the three surfaces cannot drift.
- **FR-008a**: The event that an event-scoped surface belongs to MUST be
  resolved from within the existing guest chrome, not by relocating that chrome.
  No route layout may be moved, added or removed to deliver this feature, and
  the guest surface MUST continue to present exactly one `role="banner"`
  landmark.
- **FR-008b**: Brand objects MUST carry a long-lived `Cache-Control`. Object
  keys are unique per upload, so a replaced logo is a new address and a long
  cache lifetime can never serve a stale one. The presigned POST policy cannot
  express this header, so it is set server-side after the object lands.
- **FR-008c**: The stored logo MUST be served to the browser unmodified, at its
  stored address. Nothing resizes, re-encodes or proxies it. The upload control
  MUST advise on file size, so an organiser uploading something very large is
  told at the moment they can act on it.
- **FR-008d**: Stored bytes are never rewritten. An organiser's logo is stored
  exactly as chosen, and only the derivative embedded in a document (FR-013) is
  downscaled.

#### Documents

- **FR-009**: The email body and the e-ticket PDF MUST present the event's logo
  where they present the brand mark today, falling back to the embedded platform
  asset when the event has none. *(Amended by spec 033: that asset is the green
  Manjo mark, which replaced the JIVE mark.)*

  The **receipt PDF is deliberately excluded**. An earlier draft named it, on the
  assumption that all three surfaces draw a mark. They do not: `drawBrandMark` is
  called from one place, the e-ticket page, and the receipt prints only text —
  legal entity, support address, attribution. Spec 016's own quickstart already
  records that absence as an outstanding violation of its FR-023a. Closing that
  gap means designing a band the receipt's design never had, which is a wider
  change than "make the mark the event's" and belongs to whoever revisits spec
  016 (Principle VI).
- **FR-010**: The logo MUST reach the email as an inline part referenced by
  content ID and the PDFs as embedded bytes. Neither may reference a remote
  address — mainstream clients block remote images by default, and a remote
  fetch from a transactional receipt is shaped like a tracking pixel. This
  restates spec 016 FR-023a and research R-010, which remain in force.
- **FR-011**: A logo's stored format MUST be preserved and declared to both the
  PDF renderer and the MIME part. PNG stays PNG; JPEG stays JPEG. Forcing PNG
  would inflate a photographic source; forcing JPEG would flatten transparency.
- **FR-012**: The email's logo markup MUST NOT pin a fixed height that assumes
  the platform asset's aspect ratio. Width is capped and height follows the
  asset's own ratio.
- **FR-013**: A logo whose pixel dimensions exceed the documents' display size
  MUST be downscaled before embedding. One derived image serves both the email
  and the PDFs. A logo already within bounds MUST NOT be re-encoded.
- **FR-014**: Pixel dimensions MUST be read from the image header and bounded
  before any full decode. A logo exceeding the bound falls back to the platform
  asset and is logged.
- **FR-015**: Derived bytes MUST be cached in-process, keyed by object key. Keys
  are unique per upload, so a replaced logo produces a new key and needs no
  invalidation.
- **FR-016**: No failure in FR-009 through FR-015 may fail a delivery, a document
  download or a render. Every failure path falls back to the embedded platform
  asset and logs. A decorative asset never costs a buyer their tickets.
  *(Amended by spec 033: the embedded asset is the Manjo mark, and a mark the
  e-ticket renderer refuses steps down to the next image before it ever falls to
  text — spec 033 FR-014.)*
- **FR-016a**: The e-ticket renderer MUST clear its latched error when image
  **registration** fails, not only when placement fails.

  This is a pre-existing defect that this feature would **activate**, and it is
  the exact failure FR-016 forbids. In `drawBrandMark`, `pdf.SetError(nil)` sits
  inside a block guarded by `pdf.Ok()`, so it runs only on the
  registration-succeeded-placement-failed path its comment describes. When
  registration itself fails the guard is false, the error is never cleared, and
  it survives to `Output()` — so `RenderTicketsPDF` fails, `buildDocuments`
  fails, and `SendTicketEmail` returns an error. **The buyer receives no tickets
  at all.**

  It is unreachable today because the embedded asset is always a valid PNG. The
  first event logo stored as a JPEG makes it reachable, which is why it is fixed
  here rather than filed. Per Principle VIII it MUST arrive with a test confirmed
  to fail against the unfixed code.

#### Boundaries

- **FR-017**: The notification domain MUST NOT import the event or points
  domains. It declares the port it needs and `cmd/api` satisfies it, as
  `eventBrandAssetsAdapter` already does — Principle II, enforced by
  `cmd/api/architecture_test.go`.
- **FR-018** *(amended by spec 032)*: ~~Brand assets MUST remain on the
  public-read prefix. The browser fetches them without a credential, which is what
  that prefix exists for. The document path reads the same objects server-side.~~
  **Withdrawn** in favour of spec 032 FR-001. Server-side reads are unchanged.

### Key Entities

No new stored data. No migration. The feature reads the `uploads` row that
`ReplaceBrandAsset` already maintains and the objects it already stores.

| Entity | Change |
|---|---|
| `EventDetail` (wire) | `+ logo_url` (nullable) |
| `OrderDelivery.Event` | `+ ID`, so the logo can be resolved for an order |
| `Branding` | `+` logo bytes and format, taking precedence over the configured path and the embedded asset |
| `events.logo_object_key` | Still unwritten. Out of scope; the `uploads` row remains the source of truth. |

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organiser who uploads a logo sees it on the event detail page,
  every screen of the purchase journey, the leaderboard, the mission page, the
  ticket email and both PDFs, with no further action.
- **SC-002** *(amended by spec 033)*: An event with no logo renders every one of
  those surfaces with ~~the icon mark and the event's name~~ the Manjo mark alone,
  and its documents with the platform asset (the Manjo mark).
- **SC-003**: A ticket email carrying a logo of any accepted upload size stays
  under 1 MB raw.
- **SC-004**: A logo whose aspect ratio differs from 108:61 renders undistorted
  in the email.
- **SC-005**: With the object store disabled, the full purchase journey completes
  and the ticket email is delivered.
- **SC-006**: No surface named in FR-004 or FR-006 **settles** on the platform
  mark for an event that has a logo.

  "Settles" rather than "renders", and only for the **purchase journey**. That
  chrome resolves its event client-side (FR-008a), so the server renders the
  platform mark and the event's logo replaces it once the read resolves; an
  assertion written against the first paint would pin the transition rather than
  the outcome.

  The **leaderboard surfaces have no such transition and MUST NOT acquire one**:
  the board receives its event as server-rendered props, and the mission page
  already reads the full event detail server-side. Both resolve the mark with no
  client fetch, and neither sits inside the guest chrome — the leaderboard is a
  route group of its own precisely because it draws none of it.
- **SC-007** *(amended by spec 032)*: A visitor who has already loaded an event's
  logo once does not download it again within one 6-day reuse window (FR-008b;
  spec 032 FR-010).

## Governance Amendments

Per AGENTS.md, these land in the same change as the implementation.

1. **specs/016-receipt-ticket-email/spec.md** — FR-035 amended: the site address,
   customer-service address and platform attribution remain platform-wide
   configuration; the **brand mark** becomes the event's own, with the configured
   platform asset as its fallback. FR-036 amended: per-event branding of the mark
   is now permitted; the prohibition on new **stored data** stands, and this
   feature adds none.
2. **PRD.md** — the object-storage scope paragraph gains the email and document
   surfaces as brand-asset consumers, alongside the guest pages it already names.
3. **ARCHITECTURE.md** — records the notification domain's new port and the
   `cmd/api` adapter that satisfies it.

No frontend build input is introduced, and no route layout moves. Both were in
an earlier draft and were removed on 2026-09-23; see the Clarifications.

The constitution is **not** amended: no principle changes. Principle II governs
the new boundary and is satisfied by the port; Principle VII is untouched
because nothing new is cached in Redis.

## Acceptance Coverage

Constitution Principle VIII makes this a gate, not a tier. Scenarios land in
`frontend/__test__/specs/` in the same change:

- `guest-purchase.spec.ts` — the journey header wears the event's logo (FR-004),
  and an unbranded event shows the icon mark (FR-007).
- `visitor-leaderboard.spec.ts` — the board's fallback becomes icon-plus-name
  (FR-007), replacing the name-only assertion.
- `story-mission.spec.ts` — the mission page carries the header (FR-006).
- A new scenario: upload a logo through the real admin surface, complete a
  purchase, read the message off Mailpit and assert the inline part's bytes are
  the uploaded object (FR-009, FR-010).

Mailpit and the object store must both be up for that last one — the runner does
not own them. A new spec file also needs its own `CLIENT_SUBNETS` entry in
`frontend/__test__/support/env.ts`.

**What breaks in the existing suites**, established by research rather than
guessed:

- `components/visitor/points/leaderboard-header.test.tsx` asserts
  `queryByRole("img")` is null and the event's NAME is shown for an event with
  no logo. That is exactly the fallback FR-007 replaces, so it is rewritten to
  assert the icon mark — the one unit assertion that must change.
- **No acceptance assertion breaks.** `dead-ends.spec.ts` asserts the JIVE mark
  is visible on an unknown-event 404, and `event-social.spec.ts` resolves the
  Help link through `getByRole("banner")`. Both survive because FR-008a moves no
  chrome and keeps one banner landmark. Under the rejected relocation they would
  have broken — five assertions across two files.

  **Correction (2026-09-24).** One did break. `dead-ends.spec.ts`'s order dead end
  sits under a REAL event, so FR-004 puts the event's mark in its header. For a
  logo-less event that is the icon and the event's name (FR-007). The scenario
  still asserted the JIVE mark, which is only the server-rendered state before the
  brand read lands. It passed while that read was slower than the assertions above
  it, and failed in a full run once the read got quicker. Probes confirmed it: the
  JIVE mark is gone every time once the read lands, and visible only while the
  read is held back. The scenario now asserts the settled header, the event's name
  with no platform mark. The unknown-event scenario was right all along: its brand
  read 404s, so the platform mark IS its settled state.
- `admin-event.spec.ts`'s "a logo is stored byte for byte what was chosen" must
  keep passing. FR-008d exists to say so, and FR-008b's header is metadata, not
  content — the byte comparison must not start reading headers.

## Assumptions

- **Transparency is preserved and the email band stays dark (`#151a26`).** A logo
  authored with a transparent background for a white page will render
  near-invisible there. Accepted deliberately in the 2026-09-22 clarification:
  compositing onto white would make a white-on-transparent logo vanish instead,
  and detecting which convention a logo follows is a heuristic that can guess
  wrong on a mixed-tone mark. The consequence is an organiser-facing one and
  belongs in the upload control's help text: *upload a logo that reads on a dark
  background.*
- ~~**The fallback icon is a ticket glyph** in the tinted rounded square
  `SidebarShell` already uses. Cosmetic and cheap to change.~~ **Superseded by
  spec 033:** the fallback is the platform's green Manjo mark, alone, and the
  sidebar wears it too through the same `EventMark`.
- **The mark swaps after hydration, and that is accepted.** Because the event is
  resolved client-side from within the existing chrome (FR-008a), a guest sees
  the platform mark first and the event's logo a moment later. This is the same
  shape `HelpLink` already ships — its test records that "the fallback is also
  the initial value" — but a visual swap is more noticeable than an href swap.
  Accepted deliberately on 2026-09-23: the alternative was relocating route
  chrome, which strands four boundaries, needs a second header host, doubles the
  banner landmark and breaks five acceptance assertions, and which still shows no
  header at all during a cold shared-link arrival because the cold-load shell
  sits above the layout that has the event.
- **The 5 MB upload ceiling stays, and a 5 MB logo is served to the browser at
  5 MB.** Tightening it was considered three times and rejected each time, in
  favour of accepting any upload the organiser offers. The documents get a
  downscaled derivative (FR-013); the web gets the stored object with a long
  cache lifetime (FR-008b, FR-008c) and an advisory in the upload control. A
  pathological upload therefore costs the arrival page once per visitor. This is
  a real, accepted cost — the mitigation that would remove it is a resize the
  project has rejected on the web path (see the 2026-09-23 clarification) and a
  rewrite of stored bytes it has rejected outright.
- **Operator workspaces (tenant, gate keeper, game master) are out of scope.**
  They wear the event's colour and a role icon today. Swapping the icon for a
  logo was offered and not taken.
- **`events.logo_object_key` stays unwritten.** Denormalising it would make the
  URL derivable without the `uploads` read, at the cost of two places that can
  disagree about what an event's logo is.
