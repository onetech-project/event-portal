# Feature Specification: A Private Object Store — Every Image Read Through a Signed Link

**Feature Branch**: `032-private-object-store`

**Created**: 2026-09-24

**Status**: Draft

**Input**: User description: "Make the object store fully private. Event banners and logos (brand/ prefix) are read through unsigned public links, which forces a public-read bucket policy. Serve every image read from the bucket through a short-lived presigned GET, the same way payment and story proofs are read, and remove the public-read policy so no prefix is public. Uploads stay as they are (presigned POST). store the image url on redis for better caching" — preceded by: "currently the get img on all page from bucket is not a presign url, so we must edit the bucket to be public … i want the get to use the private as well … so not just brand url, all of the bucket image that we get".

## Context

### What the store holds, and how each kind is read today

| Prefix | Holds | Who reads it | How it is read today |
|---|---|---|---|
| `proofs/` | tenant payment proofs | staff of the owning event | signed link, 5 minutes, minted per read, never cached |
| `stories/` | visitor story screenshots | staff of the owning event | signed link, 5 minutes, minted per read, never cached |
| `brand/` | an event's banner and logo | anyone viewing the event; staff in the console | **unsigned public address** |

Today's brand address looks like this, and works for anyone who has it:

```
https://storage-hwc-api.manjo.co.id/uat-jive/brand/89c9a2d9-…/2026/09/24/7e1ff2eb-….jpg
```

It works because the bucket carries an anonymous-read grant on `brand/*`. The local
rig sets it in `objectstore-init` (`docker-compose.yml`); on UAT it was set by hand.

Every unsigned address the product hands out comes from **one place**:
`BrandAssetURL` → `PublicURL` (`backend/internal/event/assets.go`). Its consumers are:

- the guest purchase-journey header, through `logo_url` on the event detail payload;
- the leaderboard board and the mission page;
- the Admin rail, and the admin and Super Admin brand reads behind the upload controls.

Two things do **not** use an address and are out of this feature's path:

- **The documents.** The ticket email and the e-ticket PDF read the logo's bytes
  server-side with the application's own store credentials and embed them (spec 031
  FR-010). No link is involved.
- **Uploads.** Every upload already uses a signed POST credential (spec 028 FR-060).

So "every image read from the bucket through a signed link" means one change in
substance: **brand images join proofs and stories in being signed**, and the
anonymous grant is then removed so nothing in the bucket is public.

A second change was added on 2026-09-24 (see Clarifications): the bucket's folder
layout. The top-level folders become `tenant/`, `visitor/` and `event/`, and the three
date levels become one, so a file sits 2–3 folders below its top-level folder instead of
4–5 (FR-025). Existing files move to the new layout once (FR-026). Uploads keep their
signed POST credential; only the key they name changes.

### Why remove the grant

The public prefix is safe only as long as a bucket policy stays exactly right:
read-only, `brand/*` alone, no listing. That policy lives outside the code and
outside every test tier, and on UAT it is maintained by hand. Spec 028 FR-061 states
the stakes itself: a grant widened to the whole bucket, or one that allows listing,
"would expose every payment proof". A bucket with **no** anonymous grant has nothing
to misconfigure. Every read becomes a server-minted, time-limited credential, which
is what the constitution already requires for evidence.

### What reusing a link in the cache actually buys

Signing a link costs **no network**: the store's region is pinned, so a signature is
a local calculation (`backend/pkg/objectstore/minio.go`, `New`). A cache therefore
saves almost nothing on signing.

What it buys is a **stable address**. A signed link embeds the moment it was signed,
so two signings of the same object produce two different addresses, and a browser
caches by address. Without reuse, every page view downloads every image again. Spec
031's long cache lifetime on brand objects (FR-008b) and its SC-007 ("does not
download it again while it is unchanged") would stop working, and spec 031 accepts
logos up to 5 MB. (That lifetime is in fact never set on a brand object today, research
R21; FR-008 and FR-026 make every brand object carry it.) Handing out the **same** link
for a window restores the browser cache: one download per viewer per window.

### The governance conflicts, stated plainly

This feature contradicts five binding texts. Each is amended deliberately rather
than worked around — see **Governance Amendments**.

1. **Constitution, Technology Stack, "Object storage, admitted narrowly"** admits
   brand assets on a public-read prefix (amendment 6.11.0). This feature withdraws
   that admission.
2. **Constitution, Principle VII** caches a closed list of surfaces, bars
   single-record reads, and requires that "TTL expiry MUST NOT be the mechanism by
   which the system becomes correct". A cached signed link is a single-object entry
   whose correctness ends **by time alone**, when its signature expires. It needs its
   own admission and its own constraints.
3. **Spec 028 FR-061**: "Brand assets MUST be readable without a credential."
4. **Spec 031 FR-018**: "Brand assets MUST remain on the public-read prefix." Also
   FR-001 ("through the existing public-URL path") and SC-007.
5. **PRD.md**, the object-storage scope paragraph.

### A gap found while researching this feature

Spec 028 **FR-063** says of the banner: "Where an object key is present it wins;
where it is absent the URL is used." The guest pages do not do this.
`event-detail-view.tsx`, `event-grid.tsx` and `venue-guidelines-card.tsx` render
`events.banner_url` (the old text column) only. The public payload resolves the
uploaded **logo** but never the uploaded **banner** (`backend/internal/event/service.go`).
The Super Admin event form's banner preview reads the same text column
(`event-form.tsx`). So an uploaded banner is stored, claimed and then shown nowhere,
not even in the control that uploaded it.
This feature closes that gap (FR-021, clarified 2026-09-24).

## Clarifications

### Session 2026-09-24

- **Q: Should this feature also show an event's uploaded banner on guest pages, through a
  signed link?**
  A: **Yes, everywhere a guest sees a banner today**: the event detail page, the venue
  guidelines card and the event listing. The uploaded banner wins, and `events.banner_url`
  is the fallback. This implements spec 028 FR-063, which was binding but not built.
  It is also the surface where reusing links pays off most, because the listing is the
  most-read page in the product (FR-021, FR-021a).

- **Q: How long is a signed brand link valid, and how long is one link reused?**
  A: **Valid for 7 days, the longest a signed link allows, and reused for 6 days.** Every
  link handed out therefore has at least **1 day** of life left. A visitor downloads each
  image at most once per 6-day window, a page can sit open for a day before a late-loading
  image could fail, and clock skew stops mattering. The cost is that a copied link keeps
  working for up to a week. That is accepted because brand images are public by intent
  (FR-010).

- **Q: How should uploaded files be laid out in the bucket: which top-level folders, in
  what order, and how deep?**
  A: **Three top-level folders named for who the file belongs to (`tenant/`, `visitor/`,
  `event/`), then the owner's id, then ONE date folder, then the file:**
  - `tenant/<event-id>/<tenant-id>/2026-09-24/<file>.jpg` (payment proofs)
  - `visitor/<event-id>/2026-09-24/<file>.jpg` (story screenshots)
  - `event/<event-id>/2026-09-24/<file>.jpg` (banners and logos)

  This replaces `proofs/`, `stories/` and `brand/`, and their `YYYY/MM/DD` date folders,
  for every **new** upload. The event id stays in the tenant path at the user's request,
  so all of one event's proofs sit under one folder. Owner first, date second, so one
  folder holds everything an event or tenant uploaded, split by day. The visitor path
  uses the event id because a visitor has no account id, and their email must never appear
  in a path (FR-025).

- **Q: What happens to files already stored under the old deep folders?**
  A: **Move every one of them to the new layout once, with a command that can safely be
  re-run.** For each file: copy it to its new path, update its database row to point at
  the copy, and only then delete the original. A crash at any step leaves a working file,
  and a re-run carries on where it stopped. The old folders end up empty, and the code
  that still recognises them can be removed in a later change (FR-026).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A guest sees every event image, and the bucket answers no one else (Priority: P1)

A guest opens an event and moves through the purchase journey, or opens its
leaderboard. Every image the event has renders exactly as it does today. The address
behind each image is a signed link that expires, and the same object requested
without a signature is refused.

**Why this priority**: This is the whole point of the feature. The bucket becomes
private without a guest noticing anything.

**Independent Test**: Upload a logo, remove the anonymous grant, then open
`/events/<slug>`. The header logo renders. Take its address, strip the signature,
and request it: the store refuses.

**Acceptance Scenarios**:

1. **Given** an event with a logo and a bucket with no anonymous grant, **When** a
   guest opens any screen under `/events/<slug>/`, **Then** the header shows the
   logo, and its address carries a signature and an expiry.
2. **Given** that same object, **When** anyone requests it without a signature,
   **Then** the store refuses the request.
3. **Given** the same event, **When** a visitor opens the leaderboard board or the
   mission page, **Then** the logo renders through a signed link.
4. **Given** an event with no logo, **When** any event-scoped page renders, **Then**
   it shows the icon mark and the event's name (spec 031 FR-007, unchanged).
5. **Given** an event with an uploaded banner, **When** a guest opens the event
   listing, the event detail page, or a page carrying the venue guidelines card,
   **Then** the uploaded banner shows through a signed link.
6. **Given** an event with no uploaded banner but a `banner_url`, **When** the same
   pages render, **Then** that URL is shown, as today.
7. **Given** an event with neither, **When** the same pages render, **Then** they
   show the placeholder they already render.
8. **Given** an organiser uploads or replaces a banner, **When** a guest next loads
   the listing, **Then** it shows the new banner, because the replacement already
   invalidates every cached list holding that event (spec 028 FR-064).

---

### User Story 2 - Staff console images keep working (Priority: P1)

An Admin or a Super Admin opens the console. The rail logo and the banner and logo
previews in the upload controls render as they do today. After an upload, the new
image shows up.

**Why this priority**: The console is where organisers check their branding. A
private bucket that blanks their previews reads as "my upload failed".

**Independent Test**: Sign in as an event Admin with a logo uploaded. The rail shows
it. Replace it, reload, and the new logo shows.

**Acceptance Scenarios**:

1. **Given** an event with a logo, **When** its Admin opens the workspace, **Then**
   the rail shows the logo through a signed link.
2. **Given** an organiser replaces the logo, **When** they reload, **Then** the
   preview and the rail show the new image at once, with no wait for a reuse window
   to pass.
3. **Given** a logo was uploaded, **When** its bytes are read back through the link
   the console was given, **Then** they are byte for byte what was chosen.
   (`admin-event.spec.ts` asserts this today and must keep passing.)
4. **Given** a Super Admin uploads a banner, **When** they reopen the event form,
   **Then** the banner preview shows the uploaded image, not `banner_url` (FR-021b).

---

### User Story 3 - A returning visitor does not download an unchanged image again (Priority: P2)

A visitor loads the same event page several times, or moves between screens of the
journey. While the image is unchanged and the link is still being reused, the
browser serves it from its own cache instead of downloading it again.

**Why this priority**: Without this the feature quietly costs every visitor a full
image download per page view. That is a regression against spec 031 SC-007, and it
is why the user asked for the cache.

**Independent Test**: With caching on, read the event detail twice within one reuse
window and compare the logo addresses: they are identical.

**Acceptance Scenarios**:

1. **Given** caching is on, **When** the same event is read twice within one reuse
   window, **Then** both reads carry the identical image address.
2. **Given** caching is switched off, **When** the same pages are opened, **Then**
   every image still renders. Only reuse is lost.
3. **Given** the cache is unreachable, **When** the same pages are opened, **Then**
   every image still renders and no page fails.

---

### User Story 4 - An outage costs an image, never a page or a sale (Priority: P1)

Spec 031 US4 still holds. Signing needs no network, so a store outage shows up only
as an image the browser cannot load, never as a failed page, a failed read or a
withheld email.

**Why this priority**: PRD.md and spec 028 FR-062: a guest page may reference a brand
asset but must not fail without it, and the purchase journey completes with the
store down.

**Independent Test**: With the object store disabled, walk the full purchase journey
and confirm it completes and the email arrives.

**Acceptance Scenarios**:

1. **Given** the object store is disabled, **When** a guest opens an event page,
   **Then** it renders with the icon mark and the event name.
2. **Given** the store is unreachable from the browser, **When** a guest opens an
   event page, **Then** the page renders and only the image fails to load.
3. **Given** a signature cannot be produced for any reason, **When** a surface is
   read, **Then** it answers with no image rather than an error, and the failure is
   logged.

---

### User Story 5 - The operator can revoke the grant safely (Priority: P2)

The operator deploys the new code, then revokes the anonymous grant on UAT and later
on production. Nothing needs to happen at the same instant, and images never break
in between.

**Why this priority**: The grant lives in a bucket policy the repository cannot
change on UAT or production. If the code depended on the grant being gone, or on it
still being there, the rollout would need a coordinated cut-over.

**Independent Test**: Run the new code against a bucket that still has the grant:
everything renders. Revoke the grant: everything still renders, and unsigned reads
are refused.

**Acceptance Scenarios**:

1. **Given** the new code and a bucket that still has the anonymous grant, **When**
   any image surface is opened, **Then** it renders.
2. **Given** the grant is revoked, **When** any image surface is opened, **Then** it
   renders, and unsigned requests are refused.
3. **Given** a local store volume initialised before this change, **When** the rig's
   store initialisation runs again, **Then** no anonymous grant remains.
4. **Given** files stored under `proofs/`, `stories/` and `brand/`, **When** the operator
   runs the move, **Then** each one sits at its FR-025 path with identical bytes, its row
   points there, every image and proof still opens, and the old folders hold no file of a
   CLAIMED row (SC-010). An unclaimed row is deliberately left until it is claimed.
5. **Given** a move interrupted part-way, **When** it is run again, **Then** it finishes
   the remaining files and leaves the ones already moved untouched. A further run then
   reports that nothing was moved. No file is lost or duplicated in the database.

---

### Edge Cases

- **A page left open past its link's expiry.** An image already on screen stays on
  screen. An image first requested after the link expires fails to load, for example
  a lazily loaded image scrolled to much later, or a restored tab. Reloading gets a
  fresh link. With a minimum remaining life of 1 day (FR-010), this needs a page left
  open for more than a day.
- **A page open during the move.** A page rendered before a file moved still holds a
  link to the original. Once the original is deleted, that image fails until the page is
  reloaded, and the reload reads the row's new key. For a proof, this window is its
  5-minute link at most. Accepted, the same as a replaced asset below.
- **A copy triggers an upload notification.** Copying into `tenant/` or `visitor/` is a
  creation, so the store notifies the API, possibly after the row already names the copy.
  `scan_state = 0` alone would not keep that notification away from a moved row: a claimed
  legacy proof that was never verified (for example, uploaded while notifications were
  off) still carries it. The copy's notification would then put that proof through
  verification for the first time, after the move deleted the original, and a rejection
  would delete the only copy (SC-011). So the move's rekey also sets `landed_at` where it
  is unset, and the enqueue (`MarkUploadLanded` in
  `backend/internal/points/queries/points.sql`) touches a row only while `scan_state = 0`
  **and** `landed_at` is unset. Normal uploads are unaffected, because the enqueue sets
  `landed_at` and `scan_state` in one statement. A copy notification therefore never
  enqueues a moved row, whether it was verified, pending or never verified.
- **An upload in flight during the deploy.** A credential minted by the old code names
  an old-layout key. That file lands and is claimed under the old key, and the next run
  of the move carries it across. Claiming accepts both layouts until the move is done: a
  story proof is claimed under `visitor/<event-id>/…` or the legacy
  `stories/<event-id>/…` (`ClaimStoryUpload`, changed during implementation, research
  R13), so a visitor's submission is never refused for the folder its credential named.
- **An asset replaced during a reuse window.** Which object is an event's current
  asset is looked up fresh on every read (spec 031 FR-003). The new object has a new
  key, so it gets a new link on the next read. A page rendered before the replacement
  still holds the old link, which fails once the superseded object is deleted (spec
  028 FR-064). Accepted: this is the same as today's behaviour for a replaced asset.
- **A proof or story key reaching the brand-image path.** Refused. No link is
  produced. This keeps the guarantee `PublicURL` gives today.
- **Evidence served from the cache.** Forbidden (FR-016). A cached proof link could
  reach a viewer it was not minted for, and would outlive the 5-minute exposure
  window spec 028 FR-094 sets.
- **The application and the browser reach the store at different addresses.** Under
  the default compose stack the API reaches the store at `objectstore:9000` and the
  browser at `localhost:9100`. A signature covers the host it was made for, so a link
  cannot be re-hosted after signing. FR-009 requires the link to be made for the
  browser's address in the first place.
- **Clock skew between the application host and the store.** A link signed by a clock
  that runs ahead or behind has a shifted validity window. A 1-day minimum remaining
  life absorbs any realistic skew.
- **A copied link.** It works for up to 7 days, then stops. Brand images are public by
  intent, so this is not a disclosure (Clarifications, 2026-09-24).
- **A listing page of many events.** Each card with an uploaded banner needs a signed
  link. Resolving them MUST NOT cost one database read per card (FR-021a). The listing
  is the most-read page in the product.
- **`events.banner_url` values that point at the store's own public address**, pasted
  before the upload control existed. They stop working once the grant is revoked. No
  such values are expected (the field was removed because organisers had no way to
  host an image). The rollout's pre-flight check lists any that exist (FR-024).
- **The signing scheme's ceiling.** A signed link cannot be valid for more than 7
  days. FR-010 sits exactly at that ceiling, so no longer lifetime can be configured.
- **Upload verification is registered by folder.** The store notifies the API about new
  files per top-level folder: the rig registers `proofs/` and `stories/`
  (`docker-compose.yml`, `mc event add … --prefix`). A new upload under `tenant/` or
  `visitor/` with no matching registration is **never verified**. It stays unscanned
  forever, which looks exactly like "nothing was uploaded". The rig and UAT MUST register
  `tenant/` and `visitor/` before the first new-layout upload. `event/` stays
  unregistered, as `brand/` is today: brand assets are uploaded by an admin through a
  path that already knows what it sent (`docker-compose.yml`, comment above
  `mc event add`).

## Requirements *(mandatory)*

### Functional Requirements

#### No anonymous reads

- **FR-001**: The object store MUST grant no anonymous access to any object, in any
  folder. Every read of a stored object by a browser MUST go through a server-minted,
  time-limited signed link. This supersedes spec 028 FR-061.
- **FR-002**: The local rig's store initialisation MUST NOT grant anonymous read, and
  MUST actively remove any anonymous grant that a previously initialised store still
  carries, so an existing developer volume ends up in the same state as a fresh one.
- **FR-003**: Upload credentials are unchanged: the signed POST, with its pinned key,
  content type and size range (spec 028 FR-060).
- **FR-004**: Server-side reads MUST continue to use the application's own store
  credentials and MUST NOT go through a signed link. These are the ticket email and
  e-ticket logo, upload verification, and anything else that reads bytes inside the
  application.

#### Signed brand-image links

- **FR-005**: Every surface that today hands a browser an unsigned brand address MUST
  hand it a signed link instead. Those surfaces are the guest event detail's logo, the
  leaderboard board and mission page, the Admin rail, and the admin and Super Admin
  brand reads behind the upload controls. The guest banner surfaces added by FR-021
  join the same list. Signing MUST happen at one resolution point, not at each
  surface, so the surfaces cannot drift.
- **FR-006**: The brand-image path MUST refuse to sign any object that is not a brand
  asset. A proof or story key that reaches it by any route yields no link.
- **FR-007**: Signing adds no authorization of its own and removes none. A guest gets
  a link only through a surface a guest may already read, which means a published
  event, since the detail read answers "not found" otherwise. Staff get one only under
  the staff session that surface already requires.
- **FR-008**: Each brand object MUST carry the long-lived cache lifetime spec 031
  FR-008b requires. None does today (research R21): it is set when an admin saves a
  brand asset, and by the move (FR-026) for existing files. A browser caches by address,
  so within one reuse window the same link hits the browser's cache.
- **FR-009**: A signed link MUST be made for the address at which the viewer's
  browser reaches the store. That need not be the address the application uses. This
  applies to brand links and to proof and story links alike.
- **FR-010**: A signed brand link MUST be valid for **7 days**, the longest a signed
  link allows, and MUST be reused for at most **6 days**. The difference is the link's
  **minimum remaining life, 1 day**: no response may hand out a link with less time
  left than that. Both values SHOULD be configuration with these defaults, and the
  application MUST refuse to start if the reuse window is not shorter than the
  lifetime, or if the lifetime exceeds 7 days.
- **FR-011**: A failure to sign MUST yield no link and a log line. It MUST NOT fail
  the read that carries it.

#### Reusing a link

- **FR-012**: While a brand link has at least its minimum remaining life left, every
  read for the same object MUST return that identical link.
- **FR-013**: Reuse MUST be keyed by the stored **object**, not by the event. Object
  keys are unique per upload, so a replaced asset is a new object with a new link on
  the very next read, and no invalidation step exists or is needed. The lookup of
  which object is an event's current asset stays uncached (spec 031 FR-003).
- **FR-014**: A reused link MUST be held in the cache under Principle VII's rules,
  amended as follows (see Governance Amendments). All of these are MUSTs:
  - It is **derived** and can be signed again at any time from the object key. A
    flush costs one fresh signature and one re-download per viewer, nothing else.
  - It is served only while it still has at least the minimum remaining life, **checked
    on every read**. An entry below that is treated as absent and replaced. The cache
    entry's own expiry only evicts entries nobody reads again. It is not what keeps a
    served link valid.
  - It **fails open**: with the cache unreachable, a link is signed fresh and the read
    succeeds.
  - It is **killable**: with caching switched off, a link is signed per read, every
    surface still renders, and reuse is the only thing lost.
- **FR-015**: A signed link MUST NOT be stored inside any other cached payload, such
  as a cached event list. It is attached to the response after that payload is read,
  so a list's own cache lifetime never governs when a link expires. **Which object** is
  a listed event's banner MAY travel inside the cached listing: replacing a brand asset
  already invalidates every cached list holding that event (spec 028 FR-064), so that
  answer is kept correct by a write, as Principle VII requires. It MUST NOT be exposed
  on the wire.
- **FR-016**: Proof and story links MUST NOT be reused or cached. They stay exactly as
  they are: 5 minutes, signed per read, for the staff member who asked (spec 028
  FR-094).
- **FR-017**: No layer the product controls (the API, the Next.js server and its caches,
  and the browser via `Cache-Control`) may hold a response that carries a brand link for
  longer than the link's minimum remaining life. The
  guest header's brand route already answers `no-store`; every response that carries
  a link MUST hold to the same rule.

#### Degradation (unchanged, restated so nothing here weakens it)

- **FR-018**: With the object store disabled, every surface renders its placeholder,
  or the icon mark and the event's name, and the purchase journey completes end to
  end (spec 028 FR-062, spec 031 FR-002 and SC-005).
- **FR-019**: With the cache unreachable or switched off, every surface renders. No
  endpoint returns an error because of the cache (Principle VII, "Fail open").
- **FR-020**: The documents are unaffected. The ticket email and the e-ticket PDF
  carry the event's logo exactly as spec 031 specifies, including its fallback to the
  embedded platform mark.

#### Scope of "every image"

- **FR-021**: Every guest surface that shows a banner today MUST show the event's
  **uploaded** banner through a signed link when one exists, and fall back to
  `events.banner_url` when it does not. When neither exists, it shows the placeholder
  it already renders. Those surfaces are the event listing's cards, the event detail
  page and the venue guidelines card. This implements spec 028 FR-063 as written.
- **FR-021a**: Resolving banners for the event listing MUST NOT cost one database read
  per card. The listing is the highest-volume read in the product, and Principle VII
  caches it for that reason.
- **FR-021b**: The Super Admin event form's banner preview MUST show the uploaded
  banner through a signed link, falling back to `banner_url`, by the same rule as
  FR-021. Today it shows `events.banner_url` alone. So an organiser who uploads a
  banner sees the old one, or none, in the very control they uploaded through, and
  would read that as a failed upload. The Super Admin banner read that answers this
  already exists and is exercised by `admin-event.spec.ts`. No page calls it yet.

#### Rollout

- **FR-022**: The new code MUST work whether or not the bucket still carries the
  anonymous grant. The code ships first and the grant is revoked afterwards, and at no
  point between the two does an image break.
- **FR-023**: Stored bytes are never rewritten, and there is no schema change. New
  uploads are stored under the layout in FR-025. Existing files move to it once, by
  FR-026, with their bytes unchanged.
- **FR-024**: The rollout procedure MUST include these steps:
  - revoking the grant on UAT and on production;
  - before that, a check that lists any event whose `banner_url` points at the store's
    own address, because those images stop loading once the grant is gone;
  - registering upload notifications for `tenant/` and `visitor/` before the first
    new-layout upload;
  - running the move in FR-026 once the new code is live, and re-running it while it
    exits `2` (a re-run would make progress). An exit `3` lists the rows that need a
    person: a missing original, or an owner that cannot be found.

#### Where objects are stored

- **FR-025**: Every new upload MUST be stored under exactly one of these three layouts,
  chosen by what was uploaded:

  | Upload | Key |
  |---|---|
  | Tenant payment proof | `tenant/<event-id>/<tenant-id>/<YYYY-MM-DD>/<uuid>.<ext>` |
  | Visitor story screenshot (all three story types) | `visitor/<event-id>/<YYYY-MM-DD>/<uuid>.<ext>` |
  | Event banner or logo | `event/<event-id>/<YYYY-MM-DD>/<uuid>.<ext>` |

  - The date is **one** folder, not three.
  - The file name stays a fresh random UUID, which keeps keys unguessable.
  - The top-level folder is still what decides how a file is treated: `event/` is a brand
    asset (reusable signed link), while `tenant/` and `visitor/` are evidence (signed per
    read, never reused).
  - No key contains a visitor's email or any other personal data.
- **FR-026**: An operator command MUST move every existing file from the old layout
  (`proofs/…`, `stories/…`, `brand/…`) to its FR-025 path. It MUST obey all of these:
  - **Order, per file**: server-side copy to the new path, then commit the row's new
    `object_key`, then delete the original. The original is **never** deleted before its
    row points at the copy. A failure at any step leaves the original in place and the
    row pointing at a file that exists.
  - **The new path is built from the database, never parsed out of the old key** (spec
    028 FR-094's rule). The event comes from the row's owner: for a brand asset, `ref_id`;
    for a story proof, its submission's event; for a tenant proof, its transaction's event
    and tenant. The date folder is the row's `created_at` date. The file keeps its existing
    UUID file name.
  - **Re-runnable**: rows already on the new layout are skipped. A copy that already
    exists from an interrupted run is overwritten by a repeat copy, which is harmless
    because the bytes are identical. A row whose original is missing but whose copy
    already sits at its new path (for example, after restoring a database backup taken
    before the move) is pointed at that copy without copying, and reported `relinked`.
  - **Skipped, and reported as such**, checked in this order:
    - rows with no owner yet (`ref_id` null; `skipped_unclaimed`). They are either claimed
      and moved by a later run, or removed by the orphan sweeper.
    - rows whose file was already removed by a rejected verification (`skipped_rejected`).
    - rows still waiting for their verification verdict (`skipped_pending`). A later run
      moves them once the verdict is in, so a rejection racing the move can never leave
      rejected bytes at a new key.
    - rows whose owner cannot be found (`skipped_unresolved`). The command never builds a
      key with a missing event or tenant in it.
    - rows whose original file is missing (`skipped_missing`).
    - rows changed during the run (`skipped_changed`; nothing is deleted, and a copy the
      run just made is removed again when no row references it).
  - **Removing leftover originals is a separate, opt-in step.** An original left behind by
    a crash between the row update and the delete is referenced by no row, and so is one
    the move **kept** (reported `kept`) because its delete or its cache invalidation
    failed. Deleting "every file this database does not reference" is safe only in a
    bucket this environment owns alone. In a shared bucket, the same rule would delete
    files another database still needs, including payment evidence. So that clean-up runs
    only when explicitly asked for, and after the operator has confirmed the bucket is not
    shared. Asked for without `-apply`, it only lists what it would delete; not asked for,
    it neither lists nor deletes.
  - **Refuses to write without the cache configured** unless told the API runs without one
    too. Otherwise the cached event listing could keep naming banner files the move has
    deleted, for up to its cache lifetime.
  - **Keeps each file's content type**, and for evidence all of its metadata. On every
    brand asset it moves it **sets** the long-lived `Cache-Control` (spec 031 FR-008b),
    which no brand file carries today (research R21).
  - **Invalidates the cached event lists after moving any brand asset.** The cached
    listing holds each event's banner key (FR-015), and Principle VII requires every
    committed write that changes cached data to invalidate it. A row whose invalidation
    fails keeps its original (`kept`). Brand originals are deleted only at the end of the
    pass, after one final invalidation of the event lists, which narrows the race with a
    listing load already in flight. The race that remains needs a load spanning that final
    invalidation and is bounded by the cache lifetime; it is accepted (research R15).
  - **Runs on demand, not at startup**, because the API must start and serve without the
    store. It reports how many files were moved, relinked, skipped (by reason), failed
    and kept, and names each row that failed, was kept, changed during the run, or needs a
    person. It exits `2` while a re-run would make progress (a failed, changed or pending
    row), `3` when nothing is re-runnable but rows need a person (a missing original or an
    unresolved owner), and `0` when neither holds.
  - Until the move reports nothing left (a run exits `0` with no unclaimed row,
    `skipped_unclaimed=0`) in every environment, the application MUST keep reading and
    signing files under both the old and the new folders.

### Key Entities

No new stored data and no schema migration. The one data change is FR-026's move, which
rewrites `uploads.object_key` for existing rows, and sets `landed_at` on a moved row that
has none (Edge Cases, "A copy triggers an upload notification").

| Entity | Change |
|---|---|
| **Signed image link** (derived, never in the database) | Object key → address with a signature and an expiry. Held in the cache and keyed by object key (FR-013, FR-014). |
| **The store's browser-facing address** (existing setting) | Its meaning changes. It was "the host unsigned brand addresses use". It becomes "the host every signed link is made for" (FR-009). |
| **Link lifetime and reuse window** (new settings) | 7 days and 6 days by default. Startup is refused if the window is not shorter than the lifetime, or if the lifetime exceeds 7 days (FR-010). |
| **Guest event payloads**, listing and detail (wire) | The banner resolves to the uploaded one first, then to `banner_url` (FR-021). Whether that reuses the `banner_url` field or adds a new one is a plan decision. The object key never appears on the wire. |
| **Bucket policy** (outside the database) | The anonymous-read statement on `brand/*` is removed and nothing replaces it (FR-001, FR-002). |
| **Object key** | `proofs/`, `stories/` and `brand/` with `YYYY/MM/DD` become `tenant/`, `visitor/` and `event/` with one `YYYY-MM-DD` folder (FR-025). New uploads start there, and existing files are moved once (FR-026). The key is still stored whole in `uploads.object_key`, and nothing parses it except to read its top-level folder. |
| `uploads` schema, `events.banner_url` | Unchanged (only `uploads.object_key` values are rewritten, by FR-026, which also sets a missing `landed_at` on a moved row). |

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An unsigned request for any stored object is refused, whether it is a
  banner, a logo, a proof or a story. This holds on the local rig, and on UAT once
  the grant is revoked.
- **SC-002**: With the grant revoked, every image surface named in FR-005 shows its
  image for an event that has one.
- **SC-003**: A visitor who loads the same pages repeatedly within one 6-day reuse
  window downloads each image once.
- **SC-004**: With the cache switched off, or unreachable, every image surface still
  renders and no page fails.
- **SC-005**: With the object store disabled, the full purchase journey completes and
  the ticket email is delivered.
- **SC-006**: No brand link is ever handed out with less than 1 day of validity left.
- **SC-007**: An organiser who replaces a logo or banner sees the new image on the
  next page load, with no waiting.
- **SC-008**: No proof or story link is ever served from the cache, and none lives
  longer than 5 minutes.
- **SC-009**: An organiser who uploads a banner sees it in the event form's preview,
  on the event listing, on the event detail page and on the venue guidelines card, with
  no further action.
- **SC-010**: Once the move reports nothing left, browsing the bucket, every file this
  database references sits under `tenant/`, `visitor/` or `event/`, two folders below
  its top-level folder (owner, then date), or three for tenant proofs (event, tenant,
  date). Anything still under `brand/`, `proofs/` or `stories/` MUST appear in the move's
  `-orphans` dry-run list. Two kinds are expected:
  - an original the move left behind: one left by an interrupted run, or one it kept
    because its delete or its cache invalidation failed;
  - in a bucket that is or may be shared, a file this database does not reference.

  Only the opt-in clean-up, or a person, removes them (FR-026).
- **SC-011**: No file is lost by the move: every row that pointed at an existing file
  before the move points at an existing file with identical bytes afterwards.

## Governance Amendments

Per AGENTS.md, these land in the same change as the implementation.

1. **`.specify/memory/constitution.md`**, proposed **11.0.0 (MAJOR)**. It is MAJOR
   because something compliant under 10.0.0 (a public-read prefix for brand assets)
   becomes non-compliant.
   - *Technology Stack, "Object storage, admitted narrowly"*: brand assets remain the
     second admitted purpose, but the public-read prefix is **withdrawn**. Every
     browser read of every object is a server-minted, time-limited signed link. The
     rules pinning content type at upload and making keys unguessable stay; neither
     is load-bearing for brand-asset safety any more.
   - *Principle VII*: admits the **signed brand-image link** as a further cached
     surface, with the constraints in FR-013 to FR-016. It is stated plainly as a
     single-record surface whose correctness ends by time, which is the sentence
     Principle VII otherwise forbids. Evidence links are excluded by name. It also says
     that this surface's value (`{url, expires_at}`) belongs to shared infrastructure and
     is not a domain DTO. The DTO rule's purpose, keeping storage schemas out of the cache,
     still holds. *(Added at the re-plan: analysis C1.)*
   - *Principle X*: admits a browser-to-store read only with a credential "the
     application server mints per operation". A brand link reused across viewers for up
     to its reuse window is not per-operation. The amendment admits it for brand objects
     alone (one object, `GET` only, at most 7 days, content public by intent), and keeps
     per-operation minting for evidence. *(Added at planning, 2026-09-24: research found
     the conflict.)* It also separates the two kinds of credential. An upload credential
     is bounded to one key, one content type and one maximum size; a read credential to one
     key, `GET` only, and a time limit. Read literally, today's clause fails every existing
     proof link. *(Added at the re-plan: analysis M5.)*
   - A Sync Impact Report entry recording both.
2. **PRD.md**, the object-storage paragraph: drops "Brand assets are the only content
   on a public-read prefix" and states that no prefix is public.
3. **ARCHITECTURE.md**: records the one place brand links are signed, and the new
   cached surface.
4. **Spec 028**: FR-061 amended to "readable only through a signed link". FR-063 is
   **not** amended. This feature implements it as written (FR-021).
5. **Spec 031**: FR-001's "through the existing public-URL path" becomes "through a
   signed link". FR-018 is withdrawn in favour of FR-001 here. SC-007 becomes "does
   not download it again within one 6-day reuse window".
6. **`docker-compose.yml` and `backend/.env.example`**: the `objectstore-init` policy
   block and the comments on the store's browser-facing address, which currently
   describe the public prefix as the safety argument. Also the `mc event add` lines,
   which register `proofs/` and `stories/` and gain `tenant/` and `visitor/` (FR-024).
7. **`SCHEMA.md`**, comments only (no migration, so no DDL change): lines ≈1372 and
   ≈1396 describe the key layout as `stories/` and `proofs/{eventID}/{tenantID}/...`, and
   are rewritten to FR-025's layout.

## Acceptance Coverage

Constitution Principle VIII makes this a gate. Scenarios land in
`frontend/__test__/specs/` in the same change:

- **A new spec file** covering FR-001, FR-005 and FR-012: an unsigned request for an
  uploaded logo is refused; the link the payload carries works; two reads within one
  window carry the identical link. It needs its own `CLIENT_SUBNETS` entry in
  `frontend/__test__/support/env.ts`. The FR-016 5-minute proof-link check extends
  `story-mission.spec.ts`'s proof scenario instead (T064).
- **The uploaded banner on guest pages** (FR-021): upload a banner through the real
  admin surface, then confirm the listing card and the detail page render it through a
  signed link. An event with only a `banner_url` renders that URL. An event with
  neither renders the placeholder.
- **Seen red first.** Two scenarios MUST be confirmed to fail against the unfixed code:
  "unsigned request is refused", against the current rig that still has the grant; and
  "the uploaded banner shows on the listing", against today's pages, which ignore it.
- **The reuse scenario is cache-mode dependent.** It MUST skip itself when caching is
  off, and the suite MUST still pass under `E2E_CACHE_ENABLED=false` (a whole-suite
  run, which is the maintainer's).
- `guest-purchase.spec.ts`, "a logo that cannot be fetched does not break the page",
  routes `**/ticketing/brand/**` to abort. **That pattern MUST become
  `**/ticketing/event/**`.** New logos land under `event/` (FR-025), so the old pattern
  would match nothing: the image would load and the scenario would pass while testing
  nothing. Also confirm the new pattern matches a signed address, which carries a query
  string.
- **The move (FR-026) is an operator command, not a user-visible flow**, so it is not
  covered by the browser suite. That is the written justification Principle VIII asks for.
  It is covered in two places instead:
  - **A database-backed Go test** with an in-memory store. The Go tier never runs a real
    store: `objectstore_test.go` uses an unreachable endpoint on purpose, and
    `scripts/test.sh` starts none. The test seeds rows and files on the old layout and runs
    the move. It then asserts: new paths, identical bytes, rows updated, originals gone; a
    second run moves nothing; a run interrupted after the copy, or after the row update,
    completes correctly on re-run; a late notification for a moved row's copy leaves it
    unqueued; and a failed cache invalidation keeps the brand original (SC-011).
  - **A quickstart run against the rig's real MinIO**, which proves the same thing against
    real copy, metadata and delete behaviour.
- `admin-event.spec.ts`, "a logo is stored byte for byte", already fetches through the
  URL the API returns. It MUST keep passing unmodified: that is the proof FR-023 holds.
  FR-004's proof is `guest-purchase.spec.ts`'s inline-logo scenario.

## Assumptions

- **Signing needs no network.** The region is pinned (`minio.go`, `New`), so signing is
  a local calculation. That makes it safe inside any read, and a store outage cannot
  make signing fail.
- **The UAT and production store honours signed GET links.** It is S3-compatible and
  already honours signed POST uploads and signed proof reads, so this is expected
  rather than verified.
- **Brand images are public by intent.** Anyone viewing an event sees them, so a
  copied link working for up to 7 days is not a disclosure. The reason to sign them is
  to remove the standing grant, not to hide them. This is also why their lifetime is
  set so far from the 5 minutes that evidence links get.
- **Revoking the grant on UAT and production is an operator action** outside the
  repository. It is recorded in the rollout procedure (FR-024) and is not performed
  by the code.
- **Clock skew between the application and the store is far below a day**, so the
  1-day minimum remaining life absorbs it.
- **The cache holds at most one link per brand object**: two per event, plus
  superseded ones that age out within 6 days. Its footprint is negligible next to the
  surfaces Principle VII already caches.
- **Upload credentials are addressed to the host the application reaches the store
  at.** Spec 028 already records the limitation this causes under compose, and
  fixing it is out of scope. FR-009 covers read links only.
- **The date folder is the UTC date.** A new upload uses the date it was minted, and a
  moved file uses its row's `created_at`. Near midnight in Jakarta (UTC+7), a file can
  therefore sit in the previous day's folder. That is accepted: the folder only keeps
  directories small, and nothing looks a file up by it.
