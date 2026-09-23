# Implementation Plan: The Event's Logo Everywhere It Belongs

**Branch**: `031-event-logo-everywhere` | **Date**: 2026-09-23 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/031-event-logo-everywhere/spec.md`

## Summary

An event's uploaded logo already exists — organisers upload it, `ReplaceBrandAsset`
makes it live, and three staff surfaces plus the visitor leaderboard board wear it.
Everywhere else still shows the platform's JIVE mark. This feature carries it to the
guest purchase journey, the leaderboard mission page, the ticket email and the
e-ticket PDF, and gives every event-scoped surface one shared fallback when an event
has no logo.

Technically it is three independent pieces plus one defect fix:

1. **The public payload** gains a nullable `logo_url`, resolved through the same
   `BrandAssetURL` the leaderboard adapter already uses, on a read that is
   deliberately outside the cacheable set.
2. **The guest chrome** resolves its current event *in place*, through the existing
   `useCurrentEventSlug` + BFF-route pattern, and renders a new shared `EventMark`.
   No route layout moves.
3. **The documents** gain a per-order `Branding` carrying downscaled logo bytes,
   fetched through a new two-step port satisfied in `cmd/api`, bounded against
   decompression bombs and memoised per object key.
4. **FR-016a** fixes an unguarded gofpdf error path that this feature would
   otherwise activate, costing a buyer their tickets.

No migration, no new stored data, no new cached surface.

## Technical Context

**Language/Version**: Go 1.26.5 (`backend/go.mod`; toolchain go1.27.1) · TypeScript 5 on
Next.js 16.3.3, React 19.2.4, **Bun only — Node is not a prerequisite**

**Primary Dependencies**: Echo v4, `sqlc`, `pgx/v5`, `minio-go/v7 v7.3.0`, `gofpdf`,
`go-mail`. **One addition**: `golang.org/x/image v0.25.0` (`draw`, `math/f64` — two
packages, ~302 KB vendored, present in the local module cache so it vendors offline).
`golang.org/x/sync/singleflight` is already vendored and reused rather than added.

**Storage**: PostgreSQL (unchanged — no migration, no schema change, so `SCHEMA.md` is
untouched); MinIO object store, brand assets on the public-read prefix; Redis
(untouched).

**Testing**: three tiers — `backend/scripts/test.sh` (Go unit + database-backed),
`bun run test:unit` (frontend), and the Playwright acceptance suite in
`frontend/__test__/`.

**Target Platform**: Linux containers via Docker Compose; frontend built with
`output: "standalone"` and served as a production build.

**Project Type**: Web application — Go modular-monolith API plus a Next.js App Router
frontend.

**Performance Goals**: One extra indexed read on the public event detail path. One
object-store fetch and one decode per event logo **per process lifetime** (FR-015
memoises by object key, which is unique per upload, so there is nothing to
invalidate). A ticket email stays under 1 MB raw (SC-003) — measured, the derived
logo is *smaller* than the mark shipping today.

**Constraints**: Decoded pixel buffer bounded at 16 MP / 64 MB (FR-014). No failure
in the logo path may fail a delivery, a download or a render (FR-016). Guest pages may
reference a brand asset but must not fail without it — the purchase journey completes
with the store down (PRD.md, constitution Object-storage bullet). Exactly one
`role="banner"` landmark on the guest surface (FR-008a).

**Scale/Scope**: ~14 backend files, ~10 frontend files, 4 acceptance specs, 2
governance documents. No new route, no new domain, no new table.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — verdicts unchanged.*

| Principle | Verdict | Basis |
|---|---|---|
| **I. Modular Monolith** | **PASS** | No new domain. `cmd/api/architecture_test.go` forbids anything new directly under `internal/` outside the seven declared domains, so the downscaler lives **inside `internal/notification/`**, never in an `internal/imaging`. |
| **II. Domain Isolation** | **PASS** | `notification` declares `EventLogos` and `cmd/api` satisfies it from `pointsRepo` + `proofStore`. No cross-domain import; the architecture test enforces it. |
| **III. DTO Isolation** | **PASS** | `logo_url` is added to the hand-written `event.EventDetail`, never to a generated struct. |
| **IV. Transactional Integrity** | **PASS** | No transaction is touched. The `Cache-Control` write (R9) happens in the upload-verify sweep, outside any transaction — no store round trip inside one. |
| **V. Payment Gateway Abstraction** | **N/A** | No payment path. |
| **VI. Guest-First MVP Scope** | **PASS** | Two widenings were explicitly declined: adding a brand band to the receipt (which has none today) and branding the operator workspaces. Both recorded in the spec. |
| **VII. Cache as Disposable Read Accelerator** | **PASS** | **Nothing new enters Redis.** `logo_url` lands on `EventDetail` — a single-record read this principle explicitly keeps *outside* the cacheable set — and **not** on `EventSummary`, which is the cached list projection. The only cached surfaces are `EventsPublicKey`/`EventsAdminKey`, both list reads. The FR-015 memo is in-process, follows `pkg/httpx/cooldown.go`, and holds no datum that does not exist in the store. Both cache modes are unaffected. |
| **VIII. End-to-End Acceptance** | **PASS** | See the row block below. |
| **IX. Request Throttling** | **PASS** | No threshold changes. A new spec file needs its own `CLIENT_SUBNETS` entry in `frontend/__test__/support/env.ts`. |
| **X. Frontend Rendering and Data Boundary** | **PASS** | The browser addresses only this application's own endpoints — the new logo read goes through a BFF route handler, exactly as `app/api/events/[slug]/social/route.ts` already does. Route entry points stay server-rendered; the mark is chrome, not an entry point. A logo is not in the prerendered-shell prohibition (live inventory, price, order status, ticket state). |
| **XI. Points as Append-Only Ledger** | **N/A** | No ledger write. |
| **XII. Visitor Identity** | **N/A** | No visitor identity path. |
| **XIII. The Session Is the Authority** | **N/A** | No session path. |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by the acceptance suite?** Yes. The
      guest purchase journey (`guest-purchase.spec.ts`), the visitor leaderboard
      (`visitor-leaderboard.spec.ts`), the story mission (`story-mission.spec.ts`), and
      the brand-upload flow (`admin-event.spec.ts`, whose byte-for-byte logo assertion
      must keep passing — FR-008d exists to say so).
- [x] **If it introduces a new user-visible flow, which new acceptance scenarios cover it?**
      A new scenario uploads a logo through the real admin surface, completes a
      purchase, and reads the message off Mailpit to assert the inline part carries
      that object. `frontend/__test__/support/mail.ts` already exposes `Inline[]`,
      `downloadAttachment()` and `cidReferences()`; `images.ts` ships `PNG_64`/`JPEG_64`
      fixtures. No new harness.
- [x] **If it is a bugfix in a covered flow, which scenario reproduces the bug?**
      FR-016a. It is reproduced at the **Go tier**, where a pure render defect belongs:
      a test that renders the e-ticket with JPEG bytes and asserts a document comes
      back. Confirmed red against the unfixed code before the fix lands. The acceptance
      suite covers the feature around it rather than re-proving it.
- [x] **Does anything change behavior under `E2E_CACHE_ENABLED=false`?** No. Nothing new
      is cached in Redis, and the detail read that carries `logo_url` is uncached in
      both modes.

**One judgement call for the maintainer**, recorded rather than buried: the
constitution's Object-storage bullet says *"no CDN is admitted"*. This plan adds a long
`Cache-Control` to brand objects (FR-008b) but introduces **no CDN, no proxy and no
intermediary** — the header is a hint to the visitor's own browser. The `next/image`
optimizer, which *would* have been an intermediary worth arguing about, was rejected for
independent reasons (research R8).

## Project Structure

### Documentation (this feature)

```text
specs/031-event-logo-everywhere/
├── spec.md              # Feature specification
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
└── tasks.md             # Phase 2 — /speckit-tasks, NOT created here
```

### Source Code (repository root)

```text
backend/
├── go.mod, go.sum                        # + golang.org/x/image v0.25.0
├── vendor/golang.org/x/image/{draw,math/f64}/   # vendored offline from the module cache
├── internal/
│   ├── event/
│   │   ├── dto.go                        # EventDetail + LogoURL
│   │   └── service.go                    # GetPublishedEventBySlug resolves it
│   ├── notification/
│   │   ├── branding.go                   # Branding + logo bytes and format
│   │   ├── assets.go                     # logoPNG -> logoImage, precedence chain
│   │   ├── logo.go            (new)      # port, bomb guard, downscale, memo
│   │   ├── logo_test.go       (new)
│   │   ├── service.go                    # brandFor(); dynamic cid; inline part type
│   │   ├── pdf.go                        # FR-011 image type, FR-012, FR-016a
│   │   └── export_test.go                # CidLogo, BrandMarkBox
│   └── points/
│       └── verify.go                     # Cache-Control on a verified brand object
├── pkg/objectstore/objectstore.go        # ReadPrefix doc amended (see below)
└── cmd/api/
    ├── adapters.go                       # notificationEventLogoAdapter; DeliveryEvent.ID
    └── main.go                           # WithEventLogos, beside WithBrandAssets

frontend/
├── components/layout/
│   ├── event-mark.tsx         (new)      # the one resolve rule (FR-008)
│   ├── event-mark.test.tsx    (new)      # contract/test-required
│   ├── header-event-mark.tsx  (new)      # client leaf: useCurrentEventSlug + query
│   ├── header-event-mark.test.tsx (new)
│   └── site-header.tsx                   # renders the leaf in its own Suspense
├── hooks/event/
│   ├── useEventBrand.ts       (new)      # contract/hook-placement
│   └── useEventBrand.test.ts  (new)
├── app/api/events/[slug]/brand/route.ts (new)  # BFF, mirrors .../social/route.ts
├── components/visitor/points/leaderboard-header.tsx  # -> EventMark
├── app/(leaderboard)/events/[slug]/leaderboard/mission/page.tsx  # gains the header
├── types/event/event.ts                  # logo_url
└── __test__/specs/                       # 4 specs + CLIENT_SUBNETS entry
```

**Structure Decision.** The existing web-application layout is kept exactly.
`components/layout/` is where the frontend directory contract files page chrome —
"cross-cutting, not a domain" — and it is the only directory both the admin-facing
`SidebarShell` and the visitor-facing surfaces may import from, because
`import/no-restricted-paths` forbids `components/admin/**` and `components/visitor/**`
importing each other. On the backend, the architecture test forbids a new package
directly under `internal/`, so the image work lives in `internal/notification/logo.go`.

**Two resolutions of research open items:**

1. **Reading the logo's bytes uses the existing `ReadPrefix`**, called with an explicit
   `MaxProofBytes+1` bound so a truncated read is detectable, rather than adding a
   method to `objectstore.Proofs`. That interface is implemented by `MinIO`, `NoOp` and
   **three test fakes**; widening it for behaviour `ReadPrefix` already provides is
   churn. `ReadPrefix`'s doc comment currently says "nothing may widen it into a
   general download" — that sentence is amended in the same change to name the second
   caller and restate the invariant it actually protects, which is that every read is
   bounded. The invariant holds; only its phrasing was single-caller.
2. **The fallback glyph is a ticket in the tinted square.** `EventMark` takes the glyph
   and a `showName` flag as props, defaulting to icon **and** name per FR-007.
   `SidebarShell` keeps its `Store` glyph and its deliberate name-suppression — its own
   test caught the ambiguous query that showing the name twice produced — and is **not**
   retrofitted here, since operator workspaces are out of scope.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| New vendored dependency `golang.org/x/image` | The Go standard library cannot resample: `image/draw` composites but does not scale, and FR-013 requires a downscale. | A hand-rolled box filter reimplements a solved problem badly for a brand mark. Two packages and ~302 KB is a 0.97% vendor increase, and the backend's dependency list is not a closed enumeration — the constitution binds the *frontend's*. |
| A per-order `Branding` where it was platform-wide | The whole point of the feature, and the amendment to spec 016 FR-035/FR-036 that the spec records. | Leaving documents platform-branded was offered and declined. |
| `FR-016a` fixes a defect outside this feature's stated scope | This feature **activates** it. A JPEG logo turns a silent fallback into a failed delivery, so shipping the feature without the fix ships the outage. | Filing it separately means the release that makes it reachable is the release that does not fix it. |
| An in-process memo of derived bytes | Without it, every email re-fetches up to 5 MB from the store and re-decodes it. | Redis is Principle VII scope and would make this a cached surface requiring an amendment; the in-process map follows `pkg/httpx/cooldown.go` and holds nothing authoritative. |
