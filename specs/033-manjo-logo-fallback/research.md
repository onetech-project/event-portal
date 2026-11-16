# Research: The Manjo Mark as Every Logo's Fallback

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Date**: 2026-11-11

Each decision below resolves an unknown from the plan's Technical Context. Numbers
were measured in this repository on 2026-11-11 and were not estimated, unless a
decision says otherwise.

---

## R1 — One green mark on every ground

**Decision.** Every surface uses `manjo.png` (green, 408×132, RGBA). `manjo_white.png`
is deleted from `assets/brand-source/` and from `frontend/public/brand/`, and no
surface chooses a variant. The user directed this on 2026-11-11 ("use the green one
instead of the white one"), and the spec records it under Clarifications.

**Rationale.** The green measures `#259743`, the dominant opaque pixel at 12,999
of them. WCAG contrast against each ground in scope:

| Ground | Where | Contrast |
|---|---|---|
| `#0a0e17` (`--ink`) | guest header, leaderboard | 5.13:1 |
| `#0b0d14` | staff console, dark theme | 5.16:1 |
| `#151a26` | email band, e-ticket band, dark sidebar | 4.63:1 |
| `#fafafa` | staff sidebar, light theme | 3.60:1 |
| `#ffffff` | — | 3.76:1 |

Logotypes are exempt from WCAG 1.4.3. Even so, every figure clears 1.4.11's 3:1, and
every dark ground clears 4.5:1. With one variant there is nothing to choose
per surface, so a theme switch cannot cause a mismatch and the two document copies
cannot diverge from the web copy.

**Alternatives considered.**

- *White on dark grounds and green on light ones* (the spec's first draft). This
  was rejected by the user. It would also have needed a white asset regenerated
  from the green master, because the supplied one is 135×44 (see R2).
- *Recolouring the green master into a white variant at 408×132.* This was
  superseded by the same direction from the user.

---

## R2 — The green file meets FR-003 everywhere

**Decision.** Ship `manjo.png` at its supplied 408×132 without resizing it.

**Rationale.** It must be at least twice the largest display size on each
surface:

| Surface | Display box | 2× needs | 408×132 gives |
|---|---|---|---|
| Guest header (`h-13.75`) | 170×55 px | 340×110 | ✓ |
| Leaderboard / mission (`h-12 sm:h-15.5`, `max-w-40`) | ≤160×52 px | 320×104 | ✓ |
| Staff sidebar (`h-10`) | 124×40 px | 248×80 | ✓ |
| Email header (`width="108"`) | 108×35 px | 216×70 | ✓ (3.8×) |
| E-ticket band (14.0 mm tall) | 43.3×14.0 mm | 110 px tall at 200 DPI | 132 px is about 240 DPI ✓ |

`manjo_white.png` at 135×44 would have failed every row.

**Alternatives considered.** *Upscaling to a "print" size.* This was rejected:
upscaling adds no detail, and the downscaler from spec 031 FR-013 never upscales on
principle.

---

## R3 — One source, three copies, pinned by hash

**Decision.** `assets/brand-source/manjo.png` is the master. Two byte-identical
copies ship:

- `frontend/public/brand/manjo.png`, which the browser reads at `/brand/manjo.png`;
- `backend/internal/notification/assets/brand/manjo.png`, which `go:embed` reads.

Both tiers assert the same SHA-256:

```text
b324df49b15769869b47ada1fb9946590afdda0e91415826e12f86f6e164b4a6
```

That is the Go test against the embedded bytes, and a Vitest test against the file
in `public/`. Replacing the artwork therefore means changing the literal in both
tests, which is a visible and reviewable diff (FR-004). It is the enforcement spec
016 FR-023c's "no second asset to drift" never had.

**Rationale.** The build contexts are per tree: `docker-compose.yml` builds
`context: ./backend` and `context: ./frontend`. So:

- `go:embed` cannot reach above its module directory, and it refuses symlinks.
- Next serves static files only from its own `public/`.

A single shared file is therefore impossible. A test that read the sibling tree's
copy would pass in a full checkout and fail inside either image's build context.

**Alternatives considered.**

- *A symlink.* `go:embed` rejects it, and Docker contexts do not follow it out of
  the tree.
- *A build step that copies the master.* That adds a step to two Dockerfiles and
  to local development for one 15 KB file, and it moves the failure from review
  time to build time.
- *A cross-tree comparison test.* It breaks in per-tree contexts, as above.

---

## R4 — Detecting a logo that fails to load in the browser (FR-008)

**Decision.** `EventMark` becomes a client leaf holding one piece of state: which
rung of the ladder it is on (`event`, then `platform`, then `text`). It steps down
one rung when either of these happens:

1. the `<img>` fires `error`; or
2. on mount, the image already reports `complete && naturalWidth === 0`. That means
   it failed **before hydration**.

The ladder only ever steps down, so it cannot loop (FR-009).

**Rationale.** React DOM attaches an image's `error` and `load` listeners when it
sets up the element (`listenToNonDelegatedEvent('error', domElement)` in
`ReactDOMComponent.js`, checked through Context7 against `/react/react`). An image
that fails during server-rendered HTML parsing fails before hydration attaches
that listener, and nothing documents a replay of it. The leaderboard board puts the
event's signed logo link straight into its server-rendered HTML, so an expired link
fails in exactly that window. Without check (2), FR-008 would pass the unit test
and fail on the surface where it is most likely to be hit.

**Alternatives considered.**

- *`<picture>` with a fallback `<img>`.* `<picture>` selects by media and type,
  not by load failure.
- *A CSS background fallback.* It has no accessible name, and it still shows the
  broken image on top.
- *A server-side reachability check before rendering.* That adds a store round trip
  to every render. It also tests the wrong network: the failures that matter here
  (an expired link on a page left open, a store the browser cannot reach) happen
  in the browser.

---

## R5 — One shared rule, including the staff sidebar (FR-010)

**Decision.**

- `EventMark` (in `components/layout/`) is the only place the ladder exists.
- `SidebarShell` replaces its inline `<img>` / `Store` branch with `EventMark`. It
  keeps its own `alt` for an event logo (the workspace name).
- `HeaderEventMark` renders `EventMark` in both states: with no data, and with data
  whose `logo_url` is null.
- The `showName` and `icon` props are removed, because nothing passes the name or a
  glyph any more (FR-006, FR-011).

**Rationale.** Spec 031 FR-008 made the rule single for three surfaces but left the
sidebar on its own copy. That is exactly how the sidebar ended up showing a `Store`
glyph while the others showed a ticket. `components/layout/` is already the one
directory both `components/admin/**` and `components/visitor/**` may import from.

**SC-007 falls out of this.** The guest header's server render (no data yet) and
the settled render for an event with no logo now produce **the same element**: the
same `src`, `alt` and classes. There is nothing to swap. A unit test asserts that
the two renders produce identical markup.

**Census.** `event-mark.tsx` gains `"use client"`. Its entry in `frontend/AGENTS.md`
is added and `bun run census --write` is rerun. The capability that earns the
directive is state (the ladder rung), an event handler (the image's `error`), and an
effect plus a ref (the pre-hydration check).

---

## R6 — The guest header at 360 px (SC-004)

**Decision.** On the guest header, the mark is capped at `max-w-28` (112 px) below
the `sm` breakpoint and uncapped above it. Its height stays at `h-13.75`, and
`object-contain` scales the artwork down inside the box. The bar's height never
moves (FR-012).

**Rationale.** This is measured from the markup, not estimated. The bar is
`px-6`, so a 360 px viewport leaves 312 px. On the listing page, where `SiteNav`
shows its one "Events" tab, the row needs:

| Item | Width |
|---|---|
| Mark, Manjo at 55 px tall | 170 px |
| `gap-6` between mark and nav | 24 px |
| "Events" tab (`px-3` + label) | ~76 px |
| `gap-6` between left and right groups | 24 px |
| Help link (24 px icon + `gap-2` + "Help") | ~70 px |
| **Total** | **~364 px — overflows by ~52 px** |

With the cap, the mark takes 112 px and the row totals ~306 px, which fits. The row
fits uncapped from about 412 px upward, and `sm` is 640, so the cap has margin.

Inside a purchase journey the nav is hidden, and the uncapped row is about 264 px.

The cap also fixes a latent defect left over from spec 031. An organiser's logo
wider than about 3:1 would overflow this row today, at any width below about
412 px.

**The leaderboard needs no change.** Its existing `max-w-40` already bounds any
mark, Manjo included, to 160 px.

**Alternatives considered.** *Reducing the mark's height below `sm`.* It works for
Manjo, but it leaves a wide event logo unbounded. A width cap bounds both.

---

## R7 — The e-ticket's ladder (FR-014)

**Decision.** `drawBrandMark` walks an ordered list of candidates instead of
trying one image:

1. the event's logo (`Branding.Logo`), if present;
2. the operator override (`Branding.LogoPath`), if it is set and readable;
3. the embedded Manjo mark.

Each candidate is registered under **its own** gofpdf image name:
`brand-logo-event`, `brand-logo-override` and `brand-logo-platform`. The first one
that both registers and places wins.

A failed rung clears only the error that rung latched, which is spec 031 FR-016a's
`wasOK` bound applied per rung. Then the next rung is tried. The site-name text is
written only after every image has failed.

**Rationale.** Today `logoImage` picks exactly one image, and if gofpdf refuses it
the function falls straight to text. The embedded mark is always valid, so a refused
event logo should land on it rather than on text. Distinct names matter because
gofpdf caches an image by name for the life of the document, and a ticket document
draws the band once per page.

**Seen red first.** A Go test encodes an `image.NRGBA64`. Go's encoder writes that
as 16-bit, gofpdf refuses 16-bit, and the image is small enough that spec 031
FR-013 embeds it verbatim. The test hands those bytes to the renderer as
`Branding.Logo`.

It does **not** assert "an image is present". The QR code is always an image, and
the footer always prints `SiteName`, so neither of those tells a drawn mark from the
text fallback. Instead it counts `/Subtype /Image` in the plain-stream render and
compares that count with a render of the same order **with no logo at all**, where
the embedded mark is drawn.

- Today the two counts differ: the refused logo falls to text, the no-logo render
  draws the embedded mark.
- After the fix they are equal: both draw Manjo.

The same differential replaces the two existing tests that assert "JIVE" is present.

**Alternatives considered.**

- *Validating the event logo with gofpdf before sending.* That needs a throwaway
  document per send. The ladder gets the same result as a side effect of
  rendering.
- *Removing the text rung.* It stays as the guarantee behind the guarantee. It is
  reachable only if the embedded asset itself is corrupt, which the R3 hash test
  rules out.

---

## R8 — The email's text alternative (FR-015)

**Decision.** `logoPart` also returns **which rung it resolved**: `event`,
`override` or `platform`. `emailHeader` takes the `alt` from that:

| Rung | `alt` |
|---|---|
| `event` | the event's name |
| `override` | `Branding.SiteName` (the operator's own mark is the operator's to name) |
| `platform` | `"Manjo"` |

The platform part's filename, which is also its Content-ID, becomes `manjo.png`.

**Rationale.** Today the `alt` is always `SiteName`, which defaults to "JIVE". After
this feature that text would describe a Manjo image as "JIVE", or an organiser's
logo as "JIVE".

**Alternatives considered.** *Changing the `BRAND_SITE_NAME` default to "Manjo".*
Rejected as out of scope (spec, Out of Scope). It renames the platform on the
e-ticket footer and in the PDF author field too.

---

## R9 — The e-ticket band has room (SC-005)

**Decision.** No layout change.

**Rationale.** `renderTicketPage` draws the band (0–21 mm) and then the mark,
right-aligned to `pageWidth - marginRight`, which is 193 mm. Nothing else is drawn
inside the band: the next element is "Ticket N of M" at `headingY = bandHeight + 8`.
At 14.0 mm tall, Manjo is 43.3 mm wide, so it occupies x = 149.7–193 mm. A Go
assertion through the existing `BrandMarkBox` export holds the drawn width within
`contentWide` (176 mm).

---

## R10 — Governance documents

**Decision.**

- **Amend** `specs/031-event-logo-everywhere/spec.md`:
  - FR-007 (the Manjo mark alone);
  - the fallback asset named in FR-009, FR-016, User Story 4 scenarios 3 and 4,
    and SC-002;
  - the "ticket glyph" assumption.
- **Amend** `specs/016-receipt-ticket-email/spec.md`: the platform asset is now the
  Manjo mark, and FR-023c's single-asset rule now has a test behind it (R3).
- **Leave unchanged** `PRD.md`, `ARCHITECTURE.md`, `SCHEMA.md` and the constitution.

**Rationale.** These were checked with grep. `PRD.md` line 123 says "the platform
mark" without naming it. `ARCHITECTURE.md` describes the `EventLogos` port, and this
feature does not change it. There is no schema change.

---

## R11 — What the suites already pin

These assertions were found by search, and each one changes in this feature:

| File | Assertion today | Becomes |
|---|---|---|
| `guest-purchase.spec.ts:2303` | header platform mark `src` = `/brand/jive-logo-white.png` | `/brand/manjo.png` |
| `guest-purchase.spec.ts:2312` | no logo, so icon mark + name | Manjo mark alone, name absent from header |
| `guest-purchase.spec.ts:2470` | inline part `jive-logo-white.png` | `manjo.png`, bytes = shipped asset |
| `dead-ends.spec.ts:66` | root not-found: no `img` named "JIVE" (no site chrome) | no `img` named "Manjo"; still an absence |
| `dead-ends.spec.ts:140` | unknown event: `img` "JIVE" visible | `img` "Manjo" visible |
| `dead-ends.spec.ts:229` | real unbranded event's dead end: no "JIVE" | "Manjo" **visible** (inverts, see below) |
| `staff-rbac.spec.ts:487,506` | no `img` named "JIVE" on operator 404 | no `img` named "Manjo" |
| `visitor-leaderboard.spec.ts:1079` | icon mark + name | Manjo mark alone |
| `story-mission.spec.ts:620` | icon mark + name | Manjo mark alone |
| `header-event-mark.test.tsx:73,98-124` | JIVE `src`/name; icon + name | Manjo in both states, identical markup |
| `event-mark.test.tsx:26` | icon + name | Manjo; ladder; pre-hydration failure |
| `leaderboard-header.test.tsx:33` | icon + name | Manjo |
| `service_test.go:398`, `smtp_test.go:110-133` | `cid:jive-logo-white.png` | `cid:manjo.png` |
| `eticket_test.go:279` | band mark `w < 30mm` (JIVE ≈ 24.6 mm) | Manjo is 43.3 mm: assert `h` = 14.0 mm, `w` ≈ 43.3 mm, and `w` ≤ `contentWide` |
| `pdf_test.go:289`, `eticket_test.go:147` | assert "JIVE" is present, as if the text wordmark were the fallback | **Non-discriminating.** The footer always prints `SiteName`, so "JIVE" is present either way. Replace with an image-object count compared against a render with no logo (R7) |
| `admin-shell.test.tsx:159` | no `img` in the rail for an unbranded event | `img` named "Manjo" |

`dead-ends.spec.ts:229` asserts that the "JIVE" image is *absent* from the
settled header of a real but unbranded event, because that header used to show the
icon and the name. After this feature the settled header of an unbranded event
*shows* the Manjo mark. That assertion therefore inverts: from count 0 to visible.
It does not simply rename.
