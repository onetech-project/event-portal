# Feature Specification: Event Social Media Links

**Feature Branch**: `024-event-social-media`

**Created**: 2026-08-24

**Status**: Draft

**Input**: User description: "i want to implement social media connect to an event, table change will be like this — 1. master_social_media (id, name, icon, created_by, updated_by, created_at, updated_at), cache the data, the default seeder will have whatsapp, instagram, twitter/x, youtube, tiktok, facebook, linkedin, github, the icon can be get from icon picker value, it can use custom icon https://icon-picker.alan-courtois.fr/ — 2. event_social_media (id, event_id, url, created_at, updated_at, created_by, updated_by). keep current layout, on the non event page (home/list of event), remove the footer social media, but whatsapp on header should have fallback on the current one"

## Context

Today the guest-facing footer carries a **hardcoded** social row — one Instagram link and one
YouTube link belonging to the site operator — and the header's "Help" link points at a
**hardcoded** WhatsApp number. Both appear on every guest page, event or not, and neither can be
changed without a code change and a redeploy.

Meanwhile the product is event-scoped (spec 007): an event has its own identity, its own terms,
its own content blocks. It does not yet have its own social presence, so a visitor on an event's
page is offered the operator's channels rather than the organiser's, and there is no way for an
organiser to reach their own audience from the page selling their tickets.

This feature makes social presence **per-event data**, chosen from a **shared list of platforms**
rather than re-typed per event. Two consequences follow from that split and are stated here because
they are the whole point of the design:

- The platform list (name + icon) is the same for every event, so it is authored once. An event
  supplies only the URL.
- Because a platform is a shared reference rather than free text, every event's Instagram link
  renders with the same mark, and changing a platform's icon updates every event at once.

Three constraints on the surrounding surfaces come directly from the request and are treated as
requirements, not preferences: the current layout is kept (this is a data change, not a redesign),
the social row disappears entirely from non-event pages, and the header's Help link keeps working
exactly as it does today wherever an event has not supplied a WhatsApp channel.

## Clarifications

### Session 2026-08-24

- **Q: How are brand marks sourced for the platform icons, given the project's icon catalog
  contains none?**
  → **A: extend the picker with a brand-specific catalog offered alongside the current one.**
  Verified rather than assumed: the catalog the admin picker offers and the backend validator
  accepts holds 2,007 keys and contains **no** entry for whatsapp, instagram, twitter, youtube,
  tiktok, facebook, linkedin or github — every one of the seeded brand platforms. A brand set is
  already installed as a frontend dependency and is what the current footer draws its two marks
  from, so this needs no new dependency; what it needs is for one picker to search both catalogs
  and for a stored value to say unambiguously which catalog draws it (FR-007, FR-008).

  This choice has a verified consequence recorded here so it is not discovered late: the catalog
  file the backend embeds is **generated** from the icon package and pinned by a frontend test that
  asserts the checked-in file *exactly equals* the installed package's key list. A second source
  breaks that assertion by construction, so the generator and its drift test are part of this
  feature's scope, not incidental to it (FR-009).

- **Q: Is the platform master list administrator-curated, or seeded only?**
  → **A: seeded now; administrator CRUD is a deliberate follow-up.** The list ships with its rows
  and no management surface, exactly as the project's `genders` master does. This REMOVES the
  admin-curation user story from this feature and, with it, the claim that a new platform needs no
  deployment — under this answer it needs a migration and a deploy until the follow-up lands. Both
  are stated plainly rather than quietly retained (Out of Scope; SC-007).

  This also **selects which of Principle VII's two invalidation rules applies**. A surface with no
  write path has no commit to trigger on, so the service-start rule governs it (FR-012). The moment
  the follow-up adds CRUD, the first constraint of that rule activates and commit-triggered
  invalidation becomes mandatory. That obligation is recorded in Out of Scope so whoever builds the
  follow-up finds it rather than discovering the staleness.

- **Q: What does the seeded list contain?**
  → **A: the eight named platforms plus a ninth catch-all, "Other", carrying the `link` icon.**
  Verified: `link` is a valid key in the *existing* catalog, so the catch-all row renders correctly
  regardless of how the brand catalog question above is implemented. Its interaction with the
  one-link-per-platform rule is a real constraint and is decided in Assumptions rather than left
  to an implementer.

### Session 2026-08-26

- **Q: Which control should the admin platform dropdown use, and what should it display?**
  → **A: the project's shared `Select` (shadcn over Base UI), showing the platform NAME, not the
  stored value.** This REPLACES the native `<select>` the first implementation used. Base UI's
  `Select.Value` renders the raw value by default, so a platform select bound to the platform id
  would show `2` where the admin expects `Instagram` — a defect the native element does not have,
  which is exactly why the substitution has to be made deliberately rather than by swapping the
  tag. The repository already solves this: the gender select in `holder-fields.tsx` passes a render
  function to `SelectValue` that maps the submitted id back to its human label, for the same
  reason (gender is id-on-the-wire since spec 017). FR-016a states it.

- **Q: Should the platform dropdown show each platform's icon alongside its name?**
  → **A: yes — icon and name, in both the options and the trigger.** The admin list of saved links
  already renders each mark, so a text-only chooser was the one place an admin picked a platform
  without seeing what it would draw. The icon is decorative and stays `aria-hidden`, so the
  option's and trigger's accessible name remains the platform name alone — a screen-reader user
  hears no change. FR-016a states it.

- **Q: On an event page, should WhatsApp appear in the footer as well as the header?**
  → **A: no — the header only.** WhatsApp is already the header's Help destination on an event
  page, so drawing it again in the footer puts the same channel on screen twice and demotes the
  Help link into one of several equal choices rather than the support route. The header wins
  because it is where a guest looks when they need help.

  This is a DISPLAY rule, not a storage rule, and the distinction is load-bearing: the WhatsApp
  link is still stored, still returned on the event detail read, and still what resolves the Help
  href. Only the footer omits it. An event whose ONLY channel is WhatsApp therefore renders no
  footer row at all, which is the ordinary "nothing to show" case rather than a special one.
  FR-021a states it.

- **Q: Should the platform master list get administrator CRUD now?**
  → **A: yes — this REVERSES the earlier decision to defer it.** The master list gains create,
  rename, re-icon, retire and restore, on its own admin screen. Three consequences follow and are
  requirements rather than side effects:

  1. **Commit-triggered invalidation becomes mandatory.** Principle VII's service-start rule
     applies only while a surface has no writer; its first constraint is that the surface must be
     invalidated on commit the moment one exists. The startup refresh stays as a backstop, not as
     the mechanism. FR-012a states it.
  2. **The deferred picker work activates.** FR-007's brand catalog now has the consumer it was
     missing — something that actually picks a platform icon. It is offered on the platform icon
     field ONLY; content-block icons stay lucide-only, because the server still refuses brand
     values there and a picker offering them everywhere would break FR-009.
  3. **SC-007 is restored.** Adding a platform no longer needs a migration or a deployment.

  There is deliberately **no delete**: FR-005 retires a platform so saved links keep resolving, and
  the foreign key is `ON DELETE RESTRICT` so a delete would fail anyway once any event used it.

- **Q: Which icon should the seeded "Other" platform carry?**
  → **A: `lucide:link-2`, replacing `lucide:link`.** Both are valid keys in the existing catalog;
  this is a presentation preference, and it changes the seed only.

- **Q: Is the cached platform list actually read on a guest page, as its admission claims?**
  → **A: it was NOT, and that is corrected here.** The first implementation resolved each link's
  platform name and icon with a SQL `JOIN`, so the cached list was read only by the admin dropdown
  and by write validation — while constitution v6.2.0 admitted the surface on the grounds that it
  is "read on every guest page that renders a footer". The guest read now resolves from the cached
  list in application code and the join is gone, which makes the admission's own rationale true and
  removes a join from the event detail read. FR-011a states it.

  The list cached is therefore EVERY platform, retired included — a link saved against a withdrawn
  platform must still render its mark (FR-005) — with the active-only projection filtered above the
  cache. One cached key, not two.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An organiser publishes an event's own social channels (Priority: P1)

An admin editing an event opens its social media section, picks a platform from the seeded list
(Instagram, TikTok, …), pastes the event's profile URL, and saves. A guest visiting any page of
that event sees that platform's mark in the footer, in the same row and the same visual treatment
the hardcoded marks occupy today, and clicking it opens the organiser's profile in a new tab.

**Why this priority**: This is the feature. Without it nothing else in this document delivers
value — the remaining stories adjust where and how the result is shown, and both presuppose that an
event can carry links at all.

**Independent Test**: Fully testable by adding one link to one event through the admin console,
loading that event's public page as a guest, and confirming the mark appears in the footer, links
to the saved URL, and opens in a new tab. Use a platform other than WhatsApp, which the footer
deliberately omits (FR-021a). Delivers the complete organiser-to-audience connection on its own.

**Acceptance Scenarios**:

1. **Given** an event with no social links, **When** an admin adds one for a platform with a valid
   URL and saves, **Then** the link is persisted and appears in that event's admin list.
2. **Given** an event with saved social links, **When** a guest loads that event's public page,
   **Then** each saved platform's mark **other than WhatsApp** appears in the footer in a stable,
   defined order, each opening its saved URL in a new tab. WhatsApp is shown once, in the header
   (FR-021a).
2a. **Given** an event whose only saved link is WhatsApp, **When** a guest loads that event's page,
   **Then** the footer shows no social row, and the header's Help link points at that event's
   WhatsApp.
3. **Given** an event with saved social links, **When** an admin edits one link's URL and saves,
   **Then** the guest-facing page reflects the new URL on the next load, with no stale value
   served.
4. **Given** an event with saved social links, **When** an admin deletes one, **Then** that mark
   disappears from the event's public pages and the remaining marks keep their order.
5. **Given** an event with **no** social links configured, **When** a guest loads that event's
   page, **Then** no social row and no empty placeholder is shown — the footer renders as though
   the row does not exist.
6. **Given** an admin submits a social link with a malformed or unsupported address, **When** they
   save, **Then** the save is refused with a message naming the problem, and nothing is persisted.
7. **Given** an event that already has a link for a platform, **When** an admin adds a second link
   for that same platform, **Then** the save is refused with a message naming the conflict.

---

### User Story 2 - The Help link reaches the organiser, with a guaranteed fallback (Priority: P2)

A guest on an event page who needs help clicks the header's WhatsApp "Help" link and reaches
**that event's** WhatsApp channel. A guest on an event that has not configured WhatsApp — or on
any non-event page — clicks the same link and reaches the operator's existing number, exactly as
today.

**Why this priority**: High value and directly requested, but the footer links (US1) already
deliver an organiser connection. This one also carries the highest regression risk in the feature:
the Help link is the guest's support route today, so the fallback is not a nicety — a broken Help
link is worse than an unchanged one.

**Independent Test**: Testable by configuring WhatsApp on one event and not on another, then
clicking Help from each event's pages and from the homepage, confirming three destinations: the
event's channel, the operator's number, the operator's number.

**Acceptance Scenarios**:

1. **Given** an event with a WhatsApp social link, **When** a guest on any page of that event
   clicks the header Help link, **Then** it opens that event's WhatsApp destination.
2. **Given** an event with social links but **no** WhatsApp among them, **When** a guest on that
   event's page clicks Help, **Then** it opens the operator's existing WhatsApp destination.
3. **Given** an event with no social links at all, **When** a guest on that event's page clicks
   Help, **Then** it opens the operator's existing WhatsApp destination.
4. **Given** a guest on a non-event page (homepage, event list, ticket lookup), **When** they click
   Help, **Then** it opens the operator's existing WhatsApp destination.
5. **Given** the event's details have not finished loading, **When** the header renders, **Then**
   the Help link is present and points at the operator's destination — it is never absent, never
   inert, and never a dead link.
6. **Given** an event whose WhatsApp link is present but malformed, **When** a guest clicks Help,
   **Then** it opens the operator's destination rather than a link that goes nowhere.

---

### User Story 3 - Non-event pages stop advertising channels that are not theirs (Priority: P3)

A guest on the homepage, the event list, or the ticket-lookup page sees a footer with no social
row at all. The hardcoded operator marks that appear there today are removed.

**Why this priority**: Explicitly requested and trivially verifiable, but it removes rather than
adds capability, so it delivers less than US1 and US2. It is kept separate because it can ship,
be reviewed, and be reverted independently of them.

**Independent Test**: Testable by loading each non-event guest page and confirming no social marks
render in the footer, while the rest of the footer (copyright line, spacing, background) is
visually unchanged.

**Acceptance Scenarios**:

1. **Given** a guest on the homepage or event list, **When** the footer renders, **Then** no social
   marks are shown.
2. **Given** a guest on the ticket-lookup page, **When** the footer renders, **Then** no social
   marks are shown.
3. **Given** any non-event page, **When** the footer renders, **Then** the copyright line and the
   footer's existing height, alignment and background are unchanged from today.
4. **Given** a guest on a non-event page, **When** they navigate to an event page and back,
   **Then** the social row appears and disappears with the page, leaving no residue in either
   direction.

---

### Edge Cases

- **An event configures the same platform twice.** Two Instagram rows would render two identical
  marks side by side, indistinguishable to a guest. One link per platform per event is enforced
  (FR-014); the second save is refused rather than silently overwriting the first. **This applies
  to the "Other" catch-all as well** — see Assumptions, where the trade-off is recorded.
- **An event's only channel is WhatsApp.** Every link it has is excluded from the footer by
  FR-021a, so the footer renders no row at all while the header's Help link points at that
  event's WhatsApp. This is the ordinary empty case, not a special one — but it is written down
  because "the event has links yet the footer is empty" reads like a bug to anyone who has not
  seen FR-021a.
- **A platform's icon identifier is not renderable** — the key is unknown, or names a catalog the
  renderer cannot resolve. The link must still render with a neutral fallback mark and remain
  clickable; a missing glyph must never produce a broken image, an empty clickable area, or a page
  error.
- **The same key exists in both icon catalogs.** With two sources, a bare key is ambiguous and
  could draw the wrong mark. A stored icon value must therefore identify its catalog as well as its
  key (FR-007).
- **Icon values already stored by earlier features** (event activities and guidelines, spec 009)
  are bare keys from the original catalog. Whatever disambiguation FR-007 introduces MUST keep
  every one of them resolving to the mark it draws today, with no data migration required to
  preserve current rendering.
- **A saved URL points somewhere unrelated to its platform** (a YouTube URL saved under the
  Instagram platform). This is accepted — the platform selects the mark and the ordering, it does
  not police the destination — but the admin form warns when host and platform disagree so an
  obvious paste error is caught at authoring time rather than by a guest.
- **The WhatsApp platform row is renamed or its icon changed by a later migration.** The header's
  event-specific Help destination depends on identifying "which platform is WhatsApp". Whatever
  identifies it MUST NOT be a display name, or a rename breaks the Help link on every event.
- **An event's WhatsApp URL is malformed.** The header falls back to the operator's destination
  rather than emitting a link that goes nowhere.
- **Two guests load the same event while an admin edits its links.** Neither is served a
  half-applied state: a guest sees either the pre-edit set or the post-edit set, never a mix.
- **The platform list is unavailable from its accelerated read path.** Every page that shows social
  links must still render correctly, at worst more slowly. No guest-facing page may fail because a
  read accelerator is unavailable.
- **The service starts while the accelerating layer is unreachable**, so the start-time refresh
  cannot run. The service MUST still start and serve; the expiry backstop bounds the staleness.
- **A deployment adds or changes a seeded platform.** Every reader must be serving the new list
  once the deployment is complete — no reader may keep serving the pre-deployment copy, and none
  may become correct only by waiting for an expiry.
- **An event page is rendered before the event resolves, or for an event that does not exist.**
  The footer shows no social row and the header shows the fallback Help destination; nothing
  errors.
- **A social URL is very long, or a platform name is very long.** The footer row and the admin
  list must not overflow their containers or force horizontal scrolling on a phone.
- **An event carries many links** — more than the row was drawn for. The footer must wrap or
  otherwise stay within the existing layout rather than pushing the copyright line out of place.

## Requirements *(mandatory)*

### Functional Requirements

**Platform master list**

- **FR-001**: The system MUST maintain a shared list of social platforms, each carrying a display
  name and an icon reference, together with a record of who created and last updated it and when.
- **FR-002**: The system MUST ship this list pre-populated with WhatsApp, Instagram, Twitter/X,
  YouTube, TikTok, Facebook, LinkedIn, GitHub, and a ninth catch-all entry named **Other** carrying
  a generic link icon, so the feature is usable on first deployment with no manual setup.
- **FR-003**: Each platform MUST carry a stable identity that is independent of its display name,
  so a later rename never breaks the links, ordering, or behaviours that reference it — including
  the header's WhatsApp resolution (FR-020).
- **FR-004**: Platform display names MUST be unique.
- **FR-005**: The platform list MUST carry a retired/active state in its data shape, so a platform
  can later be withdrawn from selection without deleting a row that saved links point at. Nothing
  in this feature writes that state; it exists so the deferred management surface does not require
  a schema change to become useful.
- **FR-006**: Administrators MUST be able to create a platform, change its name and icon, retire
  it, and restore it, from a dedicated management surface. Deletion MUST NOT be offered: FR-005
  retires instead, so links already saved against a platform keep resolving.
- **FR-006a**: The management surface MUST show retired platforms alongside active ones, so a
  retirement can be undone. The authoring dropdown MUST show only active platforms.

**Icons**

- **FR-007**: A platform's icon MUST be chosen visually through the project's existing icon picker,
  which MUST offer both the current general-purpose catalog and a brand-mark catalog covering the
  seeded platforms. A stored icon value MUST unambiguously identify both which catalog draws it and
  which mark within that catalog, so no value can resolve to the wrong mark. Values stored by
  earlier features MUST keep resolving to the mark they draw today, without a data migration.
- **FR-008**: The picker MUST search both catalogs from one search box, and MUST make clear which
  catalog a result comes from where that is not obvious. Selecting from either MUST behave
  identically.
- **FR-009**: Every icon value the picker can offer MUST be accepted when saved, and every value it
  cannot offer MUST be refused. The mechanism that keeps the offered set and the accepted set
  identical MUST cover both catalogs, and MUST fail loudly when they drift apart.

  This holds **per surface**, which is why the brand catalog is offered only where it is accepted:
  platform icons take either catalog, content-block icons take lucide only. A picker that offered
  brands on a content block would let an administrator choose a value the server then refuses.
- **FR-010**: An icon value that cannot be resolved MUST render as a neutral fallback mark that
  remains clickable, on every surface that draws icons. It MUST NOT produce a broken image, an
  empty target, or a page error.

**Serving the platform list**

- **FR-011**: Reading the platform list MUST NOT require a fresh read of the system of record on
  each request. Accelerating it MUST NOT change what any caller computes, and the list MUST remain
  fully correct if the accelerating layer is emptied or unavailable — at the cost of latency only.
- **FR-011a**: The guest-facing read MUST resolve each link's platform name and icon from the
  accelerated list rather than by joining to the platform table, so the acceleration is genuinely
  exercised on every event page. The list held MUST include retired platforms, because a link saved
  against a withdrawn platform must still render (FR-005); the active-only view is derived from it
  rather than held separately.
- **FR-012**: Every committed change to the platform list MUST invalidate it, so the next read
  anywhere returns the changed list. A change that rolls back MUST NOT invalidate. The
  service-start refresh MUST remain as a backstop for the case where a change arrives by
  deployment, MUST be scoped to this list alone, and a refresh that cannot run MUST NOT prevent the
  service from starting.
- **FR-012a**: A refused write MUST NOT invalidate. Discarding a correct cached list because a
  create was rejected costs a rebuild and buys nothing.
- **FR-013**: A time-based expiry MAY exist only as a backstop bounding the damage of a refresh
  that did not happen. It MUST NOT be the mechanism by which the list becomes correct.

**Per-event social links**

- **FR-014**: An event MUST be able to carry zero or more social links, each pairing one platform
  from the master list with one destination URL, together with a record of who created and last
  updated it and when. An event MUST NOT carry more than one link for the same platform; a second
  MUST be refused with a message naming the conflict.
- **FR-015**: A link's URL MUST be validated on save. A malformed or unsupported address MUST be
  refused with a message naming the problem, and MUST NOT be persisted.
- **FR-016**: An administrator MUST be able to add, edit, and delete an event's social links from
  the event's admin screens, and to see the event's current links there.
- **FR-016a**: The platform chooser in the admin authoring form MUST use the project's shared
  `Select` component rather than a native `<select>`, so it matches every other admin dropdown in
  look, keyboard behaviour and assistive-technology semantics. Its trigger MUST display the
  selected platform's **display name**; it MUST NOT display the stored platform identifier. This
  is stated as a requirement rather than left to implementation because the underlying library
  renders the raw value by default, so the correct behaviour is the one that takes extra work and
  the defect is what happens by omission.

  The chooser MUST also show each platform's icon beside its name, in both the list of options and
  on the trigger once selected, so an admin sees the mark they are choosing rather than discovering
  it after saving. The icon is decorative: it MUST NOT alter the accessible name of the option or
  the trigger, which stays the platform name alone.
- **FR-017**: Deleting an event MUST NOT be blocked by its social links, and MUST NOT leave links
  behind that reference a deleted event.
- **FR-018**: Managing an event's social links MUST be restricted to authenticated administrators.
- **FR-019**: A committed change to an event's social links MUST be visible to the next guest read
  of that event; a change that rolls back MUST NOT be.

**Guest-facing presentation**

- **FR-020**: On any page scoped to an event, the header's Help link MUST resolve to that event's
  WhatsApp link when one is configured and well-formed, and MUST otherwise resolve to the
  operator's existing WhatsApp destination — which stays the destination on every non-event page,
  and while an event's details are still loading. The Help link MUST always be present and always
  be clickable.
- **FR-021**: On any page scoped to an event, the footer MUST show that event's social links —
  each as its platform's mark, opening its URL in a new tab, in a stable and defined order.
- **FR-021a**: The footer MUST NOT show the event's WhatsApp channel. On an event page WhatsApp is
  already the header's Help destination (FR-020), and showing it in both places puts one channel on
  screen twice and demotes Help from the support route to one option among several. This is a
  display rule only: the link is still stored, still returned by the event read, and still what
  resolves the Help destination.
- **FR-022**: On an event with no social links — or with none the footer may show, which includes
  an event whose only channel is WhatsApp — the footer MUST show no social row and no empty
  placeholder.
- **FR-023**: On non-event guest pages (homepage, event list, ticket lookup), the footer MUST show
  no social row at all. The current hardcoded operator marks are removed from these pages.
- **FR-024**: The existing layout MUST be preserved. The footer's structure, spacing, alignment,
  height and background, and the header's composition, MUST be visually unchanged apart from which
  marks appear and where the Help link points.
- **FR-025**: Each social mark MUST carry an accessible label naming its platform, MUST be operable
  by keyboard, and MUST meet the contrast the existing marks meet on the dark footer.
- **FR-026**: A guest-facing page MUST render correctly when the platform list cannot be served
  from its accelerated path, at worst more slowly.
- **FR-027**: Guest-facing social data MUST be readable without authentication, and MUST expose
  nothing beyond what is displayed — no audit fields, and no platform an event does not use.

**Coverage**

- **FR-028**: Because this changes what a guest sees on event pages, on non-event pages, and in the
  header on every guest page, the end-to-end acceptance suite MUST be extended in the same change
  to cover the event-page social row, its absence on non-event pages, and all three Help-link
  destinations (event WhatsApp, event without WhatsApp, non-event page).

### Key Entities

- **Social Platform**: A channel that events can link to — a display name, an icon reference, a
  retired/active state, a stable identity independent of the name, and creation/update audit
  fields. Shared across all events; seeded with nine entries; not writable outside seeding in this
  feature.
- **Event Social Link**: One event's presence on one platform — the event it belongs to, the
  platform it is for, the destination URL, and creation/update audit fields. Unique per
  (event, platform). Removed with its event.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator can attach a social channel to an event and see it live on that
  event's public page in under 1 minute, without a code change, a migration, or a deployment.
- **SC-002**: 100% of event pages show every configured link the footer may display — that is,
  every link other than WhatsApp (FR-021a) — and 0% of event pages for events with no displayable
  links show a social row or an empty placeholder.
- **SC-003**: 100% of non-event guest pages show no social marks, and their footers are otherwise
  visually identical to today.
- **SC-004**: The header Help link reaches a working destination on 100% of guest page loads,
  including events without WhatsApp, events whose WhatsApp value is malformed, non-event pages,
  events still loading, and events that do not exist.
- **SC-005**: All nine seeded platforms render their intended mark — the eight brands as their own
  recognisable logos, not generic placeholders, and the catch-all as a generic link mark.
- **SC-006**: Every icon value the picker offers is accepted on save and every value it does not
  offer is refused, across both catalogs, and the check that keeps those two sets identical fails
  when they diverge.
- **SC-007**: An administrator can add a platform, or rename, re-icon, retire or restore one, and
  see the result on every affected page on the next load — with no reader serving a pre-change copy,
  no reader becoming correct only by waiting, and no migration or deployment involved.
- **SC-008**: Serving the platform list requires no per-request read of the system of record under
  normal operation, and every guest-facing page still renders correctly when the accelerating layer
  is emptied or unavailable.
- **SC-008a**: In the admin authoring form, the platform chooser shows the platform's name and its
  icon — never a numeric identifier — both before and after a selection, and is operable by
  keyboard. The icon does not change what assistive technology announces.
- **SC-008b**: On an event page carrying a WhatsApp channel, WhatsApp appears exactly once: as the
  header's Help destination, and not among the footer marks.
- **SC-009**: Guests can reach every social mark by keyboard alone, and each announces its platform
  to assistive technology.
- **SC-010**: The acceptance suite covers the event-page social row, its absence on non-event
  pages, and all three Help-link destinations, and passes in every mode the suite is required to
  pass in.
- **SC-011**: Every icon value stored by earlier features renders exactly the mark it renders
  today, with no data migration performed.
- **SC-012**: No guest-facing page errors, and no admin save silently succeeds without effect, for
  any of the edge cases enumerated above.

## Out of Scope

- **Deleting a platform.** Retirement is the only withdrawal (FR-005). A row that any event links
  to must keep resolving, and the foreign key refuses a delete that would orphan one.

- **The brand catalog on content-block icons.** Activities and guidelines stay lucide-only, exactly
  as spec 009 left them. The brand catalog is offered on the platform icon field alone, because that
  is the only surface whose server-side validator accepts it — see FR-009.

- **Social links in delivered documents.** The receipt and e-ticket, and any other emailed or
  generated document, are unchanged. The request named the header and footer.
- **A configurable site-wide social set** replacing the row removed from non-event pages. Those
  pages show no social row; the operator's WhatsApp remains only as the header's fallback.
- **Multiple catch-all links per event.** See Assumptions.
- **Administrator screens' own chrome.** The header and footer this feature changes are the
  guest-facing ones; admin screens have their own and are untouched.

## Assumptions

Recorded because the request did not state them and a reasonable default was chosen.

- **The per-event table references the platform master.** The request's `event_social_media`
  columns (`id, event_id, url, …`) name no platform. Without one, nothing could decide which mark
  to draw, one event could not carry two channels distinguishably, and the master list would have
  no consumer — so a platform reference is treated as an omission from the sketch and is required
  by FR-014. Deriving the platform from the URL's host was rejected: it fails on shortened links,
  custom domains, and the several hosts a single platform uses.
- **The one-link-per-platform rule applies to the "Other" catch-all too, and this is a real
  limitation.** An event with both a Discord and a Telegram would want two "Other" links and can
  save only one. Allowing several was rejected for this feature because the request's schema
  carries no per-link label: two "Other" links render as two identical generic marks with nothing
  to tell them apart, which is precisely what the uniqueness rule exists to prevent. Lifting it
  properly means adding a per-link label, which is scope the request did not ask for. **This is the
  most likely assumption in this document to be wrong — it is flagged for review rather than
  buried.**
- **"Cache the data" means the platform master list, not per-event links.** The master list is a
  handful of rows read on every guest page and changed only by a deployment; an event's links are
  read with the event itself. This is stated because it has a governance consequence — see
  Dependencies.
- **The brand catalog is an existing frontend dependency**, already installed and already the
  source of the two marks the current footer draws. No new third-party dependency is assumed.
- **The event/non-event split is by whether a single event is identified, not by URL prefix.**
  Verified against the guest route tree rather than assumed, because a prefix rule gets it wrong:
  the event **list** shares the `/events` prefix with every event-scoped page but identifies no
  event, so it is a non-event page.
  - **Non-event pages**: the homepage, the event list, and the ticket-lookup pages (both the
    lookup form and a looked-up ticket).
  - **Event pages**: every page scoped to one event — the detail page, the whole purchase journey
    (selection, holder forms, checkout, payment, confirmation), **and the free-registration pages
    and their success page** (spec 022).
- **Free-registration pages count as event pages and show the social row.** Spec 022 deliberately
  strips the countdown and the progress rail there because a registration is not a purchase, so the
  inclusion is stated rather than inherited by accident: an invited guest is still looking at that
  organiser's event, and the organiser's channels are as relevant to them as to a buyer. Nothing
  about the row states or implies a monetary amount, so it does not touch spec 022's rule that no
  payment step may appear on that surface.
- **The operator's current WhatsApp number and its current Help wording are unchanged**, and remain
  the fallback destination. This feature adds an override, it does not replace the default.
- **The order of marks in the footer is the platform list's own order**, so every event presents
  its channels consistently rather than in save order.
- **URL validation is structural, not liveness.** The system checks that an address is well-formed
  and uses an acceptable scheme; it does not fetch the URL to confirm the profile exists.
- **The seeded rows are created under a system identity**, matching how the project's existing
  master lists record `created_by` for seeded data.

## Dependencies & Constraints

- **A constitution amendment is required before this can be planned.** Principle VII enumerates a
  **closed** list of cacheable surfaces and states that adding one requires amending the
  constitution. The social platform master list is not on that list, so FR-011 cannot be satisfied
  as written until it is admitted **by name** — the same route the gender master list took in
  v6.1.0, whose own Sync Impact Report states the admission "does not admit master data as a
  category". Per the Governance section and AGENTS.md, that amendment updates ARCHITECTURE.md,
  PRD.md and SCHEMA.md in the same change.
- **Principle VII's service-start rule is what this feature relies on**, and it applies only while
  the list has no write path. The deferred CRUD follow-up flips this to the ordinary commit rule —
  see Out of Scope.
- **The icon catalog is generated, not authored, and is pinned by a drift test.** The file the
  backend embeds is produced from the installed icon package, and a frontend test asserts the
  checked-in file *exactly equals* that package's key list. Extending the picker to a second
  catalog (FR-007) breaks that assertion by construction, so the generator and the drift test are
  in scope for this feature (FR-009), not incidental to it.
- **Principle VIII makes FR-028 an acceptance gate, not a nice-to-have.** Three guest-visible
  surfaces change; the suite is extended in the same change, and must pass with the accelerator
  both enabled and disabled.
- **SCHEMA.md is updated in the same commit as the migration**, per AGENTS.md.
- **Domains must not import one another** (Principle II, enforced by an architecture test). The
  header's WhatsApp resolution reads event-scoped data on a guest surface and must respect that
  boundary.
- **The existing visual icon picker (spec 009) is the authoring control**, and its contract binds
  the offered set to the accepted set. That contract is extended here, not replaced.
