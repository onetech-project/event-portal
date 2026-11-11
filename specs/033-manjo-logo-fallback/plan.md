# Implementation Plan: The Manjo Mark as Every Logo's Fallback

**Branch**: `fix/logo-manjo` (spec directory `033-manjo-logo-fallback`) | **Date**: 2026-11-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/033-manjo-logo-fallback/spec.md`, plus the
planning instruction "use the green one instead of the white one", which is recorded in
the spec's Clarifications.

## Summary

Five different fallbacks become one: **the green Manjo mark** (`manjo.png`, 408×132).
It replaces:

- the JIVE platform mark;
- the ticket glyph plus event name;
- the sidebar's store glyph;
- the e-ticket's text wordmark, where an image could still be drawn;
- the browser's broken image.

The white variant is dropped. The green measures 4.6–5.2:1 against every dark ground
in scope, so one asset serves every surface and nothing switches with the theme.

Technically the work is four pieces:

1. **One asset, pinned.** `manjo.png` replaces `jive-logo-white.png`, both in
   `frontend/public/brand/` and in the backend's `go:embed`. Both tiers assert the same
   SHA-256, because the per-tree build contexts make a single shared file impossible
   (R3).
2. **One web rule.** `EventMark` becomes a small client leaf with a one-way ladder:
   event logo, then Manjo, then the text "Manjo". It detects failures that happen
   both before and after hydration (R4). `SidebarShell` and `HeaderEventMark` are
   rebuilt on it (R5). The guest header gains a width cap below `sm` so the wider mark
   fits at 360 px (R6).
3. **The e-ticket steps down instead of dropping to text.** `drawBrandMark` walks
   three candidates (event, override, Manjo), and each gets its own gofpdf image
   name (R7).
4. **The email names its mark.** The `alt` comes from the rung that resolved: the
   event's name, the site name, or "Manjo". The platform part becomes
   `cid:manjo.png` (R8).

There is no migration, no API change, no new dependency, no new route and no new
cached surface.

## Technical Context

**Language/Version**: Go 1.26.5 (`backend/go.mod`) · TypeScript 5 on Next.js 16.3.3 and
React 19.2.4. **Bun only. Node is not a prerequisite.**

**Primary Dependencies**: `github.com/jung-kurt/gofpdf v1.16.2` (PDF), go-mail (inline
parts), Echo v4 (untouched). Frontend: no new package. The constitution's closed
frontend dependency list is respected.

**Storage**: none touched. No migration, so `SCHEMA.md` is unchanged. The object store
is read exactly as spec 031 reads it. The Manjo mark is a shipped static file, not a
stored object.

**Testing**: three tiers:

- `backend/scripts/test.sh` (Go);
- `bun run test:unit` (Vitest);
- the Playwright acceptance suite, scoped to this feature's six specs (see
  [quickstart.md](./quickstart.md)).

**Target Platform**: Linux containers via Docker Compose, with per-tree build contexts
(`./backend`, `./frontend`). The frontend is served as a production build.

**Project Type**: web application, a Go modular monolith API plus a Next.js App Router
frontend.

**Performance Goals**: no measurable change.

- The Manjo PNG is 15.4 KB, against JIVE's 14.2 KB.
- The ladder costs one extra image request only when a logo fails.
- The email stays far below spec 031 SC-003's 1 MB.

**Constraints**:

- No bar grows (spec 016 FR-023b, and FR-012 here).
- No horizontal overflow at 360 px (SC-004).
- The ladder must terminate (FR-009).
- No failure may fail a delivery (FR-016).
- Exactly one `role="banner"` on guest surfaces (spec 031 FR-008a, untouched).
- Route rendering modes are unchanged (`build:check`).

**Scale/Scope**:

- About 5 backend files and their tests.
- About 6 frontend components and their tests, plus `frontend/AGENTS.md` (census).
- 3 binary assets added or removed.
- 6 acceptance specs.
- 2 governance specs amended.

All unknowns are resolved in [research.md](./research.md) (R1–R11). None remain.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design: verdicts unchanged.*

| Principle | Verdict | Basis |
|---|---|---|
| **I. Modular Monolith** | **PASS** | No new package. Everything lands inside `internal/notification/`, which `cmd/api/architecture_test.go` already admits. |
| **II. Domain Isolation** | **PASS** | No new port and no new import. The `EventLogos` port from spec 031 is reused unchanged. |
| **III. DTO Isolation** | **N/A** | No wire shape changes. `logo_url` stays exactly as spec 031 shipped it. |
| **IV. Transactional Integrity** | **N/A** | No transaction is touched. |
| **V. Payment Gateway Abstraction** | **N/A** | No payment path. |
| **VI. Guest-First MVP Scope** | **PASS** | Four widenings were declined and recorded in the spec's Out of Scope: renaming "JIVE" text, the favicon, operator workspaces, and a receipt band. |
| **VII. Cache as Disposable Read Accelerator** | **PASS** | Nothing new enters Redis. The asset is a static file, and spec 031's in-process logo memo is unchanged. Both cache modes behave identically. |
| **VIII. End-to-End Acceptance** | **PASS** | See the block below. |
| **IX. Request Throttling** | **PASS** | No threshold change, and no new spec file, so no new `CLIENT_SUBNETS` entry. |
| **X. Frontend Rendering and Data Boundary** | **PASS** | The browser fetches only `/brand/manjo.png` (this application's own origin) and the signed links the API already mints. No store address is built client-side, and no render or response that carries a link is cached. Route entry points stay server-rendered: `EventMark` is a leaf, and `build:check` must show the route modes unchanged. |
| **XI. Points Ledger** | **N/A** | — |
| **XII. Visitor Identity** | **N/A** | — |
| **XIII. The Session Is the Authority** | **N/A** | — |

**End-to-end acceptance (Principle VIII). Always applicable; never omit this block:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** Yes:
  - the guest purchase journey (`guest-purchase.spec.ts`);
  - dead ends (`dead-ends.spec.ts`);
  - operator 404s (`staff-rbac.spec.ts`);
  - the leaderboard (`visitor-leaderboard.spec.ts`);
  - the mission (`story-mission.spec.ts`);
  - the admin console (`admin-event.spec.ts`).

  Every assertion that changes is listed in research R11, found by search.
- [x] **If it introduces a new user-visible flow, which new acceptance scenarios cover
  it?** It adds no new flow. It does add new scenarios for new behaviour inside
  existing flows:
  - the Admin rail and the Super Admin rail wear the Manjo mark;
  - a logo whose request is aborted falls back on the leaderboard board and on the
    guest header;
  - the delivered email's fallback part is byte-identical to the shipped asset.
- [x] **If it is a bugfix in a covered flow, which scenario reproduces the bug?** Two
  defects ship today:
  - **FR-008**, a broken image when a logo fails to load. It is reproduced in the
    acceptance suite by aborting the logo request on the leaderboard board, which
    is the surface where the failure happens *before* hydration (R4).
  - **FR-014**, the e-ticket writing text when the Manjo mark was available. It is
    reproduced at the Go tier with a 16-bit PNG (R7).

  Both are confirmed red against the unfixed code before the fix lands
  ([quickstart.md §1](./quickstart.md#1-seen-red-first)).
- [x] **Does anything change behaviour under `E2E_CACHE_ENABLED=false`?** No. No
  cached read is touched.

## Project Structure

### Documentation (this feature)

```text
specs/033-manjo-logo-fallback/
├── spec.md              # Feature specification (amended 2026-11-11: green only)
├── plan.md              # This file
├── research.md          # Phase 0: R1–R11
├── data-model.md        # Phase 1: asset, web ladder, document ladder
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── brand-mark-ui.md # EventMark: props, ladder, surfaces
│   └── document-mark.md # Email inline part + alt, e-ticket candidates
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2: /speckit-tasks, NOT created here
```

### Source Code (repository root)

```text
assets/brand-source/
├── manjo.png                         # master (kept)
└── manjo_white.png                   # DELETE (R1)

backend/internal/notification/
├── assets/brand/manjo.png   (new)    # copy of master; replaces jive-logo-white.png
├── assets/brand/jive-logo-white.png  # DELETE
├── assets.go                         # embed manjo.png; logoPart returns source; candidates for the PDF
├── assets_test.go           (new)    # SHA-256 pin of the embedded bytes (R3)
├── pdf.go                            # drawBrandMark walks candidates, per-rung names (R7)
├── pdf_test.go                       # 16-bit PNG red test; BrandMarkBox width ≤ contentWide (R9)
├── service.go                        # cidLogo = "manjo.png"; emailHeader alt by source (R8)
├── service_test.go, smtp_test.go     # cid / filename literals
└── export_test.go                    # expose what the new tests need

frontend/
├── public/brand/manjo.png            # kept (already added on this branch)
├── public/brand/manjo_white.png      # DELETE (R1)
├── components/layout/
│   ├── event-mark.tsx                # "use client"; the ladder (R4); showName/icon removed
│   ├── event-mark.test.tsx           # ladder + asset SHA-256 pin (R3)
│   ├── header-event-mark.tsx         # EventMark in both states; max-w-28 sm:max-w-none (R6)
│   ├── header-event-mark.test.tsx    # identical markup with no data and with null logo (SC-007)
│   └── sidebar-shell.tsx             # Store/img branch replaced by EventMark (R5)
├── components/admin/admin-shell.test.tsx, components/super-admin/admin/console-shell.test.tsx
├── components/visitor/points/leaderboard-header.test.tsx
├── components/shared/event-detail/logo-upload.tsx (+ test)   # FR-018 guidance line
├── AGENTS.md                         # census entry for event-mark.tsx
└── __test__/specs/                   # 6 specs (research R11 + new scenarios)

specs/031-event-logo-everywhere/spec.md   # amended (R10)
specs/016-receipt-ticket-email/spec.md    # amended (R10)
```

**Structure Decision.** The existing web-application layout is kept exactly.

- `components/layout/` holds the one mark component. It is the only directory both
  `components/admin/**` and `components/visitor/**` may import from, which is what
  lets the sidebar share the rule.
- On the backend everything stays inside `internal/notification/`. The architecture
  test forbids a new top-level package, and nothing here needs one.
- No route layout moves (spec 031 FR-008a).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. Two choices look like complexity and are not violations, so they are
recorded here for the reviewer:

| Choice | Why | Simpler alternative rejected because |
|---|---|---|
| The same asset copied into two trees and pinned by hash in two tiers | Per-tree Docker contexts. `go:embed` cannot leave its module and Next serves only `public/` (R3). | A symlink is refused by `go:embed` and by the Docker context. A cross-tree test breaks inside either build context. |
| `EventMark` becomes a client component | FR-008 needs the image's `error` event and a pre-hydration check (R4). | A server-only mark cannot observe a load failure, and the server cannot see the browser's network. |
