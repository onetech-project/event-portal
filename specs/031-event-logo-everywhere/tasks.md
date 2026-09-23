---

description: "Task list for 031-event-logo-everywhere"
---

# Tasks: The Event's Logo Everywhere It Belongs

**Input**: Design documents from `/specs/031-event-logo-everywhere/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/)

**Tests**: Test tasks below are **NOT optional**, for three independent reasons:
Constitution Principle VIII makes the acceptance suite a gate; the frontend's
`contract/test-required` lint rule refuses a new module without a colocated test,
and its baseline "may shrink and must not grow"; and FR-016a is a bugfix, which
Principle VIII requires to arrive with a scenario **confirmed red against the
unfixed code**.

**Organization**: Grouped by user story so each can be implemented and verified
independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on incomplete work)
- **[Story]**: US1–US4, mapping to spec.md
- Paths are relative to the repository root

## Path Conventions

Web application: `backend/` (Go modular monolith) and `frontend/` (Next.js App
Router, **Bun only — Node is not a prerequisite**). Frontend unit tests are
colocated beside the file they target; acceptance specs live in
`frontend/__test__/specs/`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: The one new dependency, vendored offline.

- [X] T001 Add `golang.org/x/image v0.25.0` to `backend/go.mod` and `backend/go.sum`, then vendor it: `cd backend && GOFLAGS=-mod=mod GOPROXY=off go get golang.org/x/image@v0.25.0 && GOPROXY=off go mod vendor`. The `@v0.25.0` is **required** — a bare `go get` resolves `@latest` through the proxy and needs network. Do **not** run `go mod tidy` offline; it walks the whole module graph and may want go.mod files the cache lacks.
- [X] T002 Sync `backend/vendor/` with `GOPROXY=off go mod vendor` and verify `backend/vendor/modules.txt` lists `golang.org/x/image v0.25.0` with `golang.org/x/text` unchanged at `v0.41.0`. **Correction to the plan's framing:** `vendor/` is in the root `.gitignore` and is NOT tracked (`git ls-files backend/vendor` = 0), so it is a local build artifact, not a committed one — `backend/Dockerfile` runs `if [ ! -d vendor ]; then go mod download; fi`. Syncing it is still required, because Go selects `-mod=vendor` whenever the directory exists and otherwise refuses to build with `inconsistent vendoring`.
- [X] T003 [P] Confirm `cd backend && go test ./cmd/api/ -run TestOnlyDeclaredDomainsExist` still passes, establishing the constraint that the image work must live inside `backend/internal/notification/` and never in a new `backend/internal/imaging/`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The public payload, the shared component, and the defect fix. Every
user story depends on something here.

**⚠️ CRITICAL**: No user story work begins until this phase is complete.

### The defect that blocks US2 (FR-016a)

> **Write T004 first and confirm it FAILS.** A regression test never seen red
> proves nothing about the bug it claims to pin.

- [X] T004 Add a failing test in `backend/internal/notification/pdf_test.go` that renders the e-ticket via `RenderTicketsPDF` with a `Branding` carrying **JPEG** bytes, and asserts a PDF comes back. Confirm it fails today with `not a PNG buffer` and zero bytes. Add two more cases for a **16-bit** PNG and an **interlaced** PNG, both of which gofpdf refuses and which FR-013 never re-encodes.
- [X] T005 Fix `drawBrandMark` in `backend/internal/notification/pdf.go`. **The defect was worse than planned — TWO bugs in one line.** `pdf.SetError(nil)` was (a) inside a block guarded by `pdf.Ok()`, so it never ran after a failed registration, and (b) a **no-op regardless**: gofpdf's `SetError` is `if f.err == nil && err != nil { f.err = err }`, a setter that ignores nil, so it has never cleared anything on *either* path. The fix uses `ClearError()` — which gofpdf documents for exactly this case — bounded by a `wasOK` check so only an error this function caused is cleared. T004 confirmed red before, green after; the full notification package passes.

### The public payload (FR-001, FR-002, FR-003)

- [X] T006 Add `LogoURL *string \`json:"logo_url"\`` to `EventDetail` in `backend/internal/event/dto.go`, documented as nullable-means-no-logo. Do **not** add it to `EventSummary` — FR-005 keeps the listing on the platform mark, and that is the cached list projection.
- [X] T007 Resolve `LogoURL` in `GetPublishedEventBySlug` in `backend/internal/event/service.go`, via the existing `BrandAssetURL(ctx, detail.ID, objectstore.TypeEventLogo)`. A store error or absent store yields `nil`, never an error — the event must load complete.
- [X] T008 [P] Add tests in `backend/internal/event/` covering all four cases from [quickstart.md](./quickstart.md): event with a logo, event without, store disabled, store erroring. The last two must return a complete event.
- [X] T009 [P] Mirror the field in `frontend/types/event/event.ts` as `logo_url: string | null`.

### The shared mark (FR-007, FR-008)

- [X] T010 [P] Create `frontend/components/layout/event-mark.tsx` — a **server** component (no `"use client"`), the single export in its file, taking `{ name, logoUrl, className?, showName?, icon? }` per [contracts/frontend.md](./contracts/frontend.md). Renders `<img src alt={name}>` for a non-empty `logoUrl`; renders the tinted rounded square with a ticket glyph plus `name` otherwise. Keep it a plain `<img>` with the `@next/next/no-img-element` suppression — research R8 records the four verified reasons `next/image` was rejected.
- [X] T011 [P] Create `frontend/components/layout/event-mark.test.tsx` covering both branches and the `showName={false}` case. Required by `contract/test-required`, whose baseline may shrink and must not grow.
- [X] T012 Verify `cd frontend && bun run lint` passes for the new files — specifically `contract/one-component-per-file`, `contract/test-required` and the 500-line `max-lines` cap.

**Checkpoint**: The payload carries the logo, the shared mark exists, and the delivery path can no longer be killed by a non-PNG image. User stories can now proceed.

---

## Phase 3: User Story 1 — A guest sees whose event they are buying into (Priority: P1) 🎯 MVP

**Goal**: Every screen under `/events/<slug>/` wears that event's logo, while
`/events` and every unresolved surface keep the platform mark.

**Independent Test**: Upload a logo for an event, open `/events/<slug>`, and confirm
the header settles on that logo; walk to `/tickets` and checkout and confirm it
persists; open `/events` and confirm the JIVE mark.

### Tests for User Story 1

- [X] T013 [P] [US1] Create `frontend/hooks/event/useEventBrand.test.ts` — asserts the query is disabled for an empty slug and returns `{ name, logo_url }` otherwise.
- [X] T014 [P] [US1] Create `frontend/components/layout/header-event-mark.test.tsx` — asserts the platform mark for `slug === ""`, for a pending query and for a failed one; asserts the event's logo once resolved. Model the `next/navigation` mock on the existing `frontend/components/layout/help-link.test.tsx`.

### Implementation for User Story 1

- [X] T015 [US1] Create `frontend/app/api/events/[slug]/brand/route.ts`, mirroring `frontend/app/api/events/[slug]/social/route.ts` exactly: fetch `EventDetail` server-side, return `{ name, logo_url }`, set `Cache-Control: no-store`, translate `ApiError` to its status and everything else to 500. Shape in [contracts/http-api.md](./contracts/http-api.md).
- [X] T016 [US1] Create `frontend/hooks/event/useEventBrand.ts`, modelled on `frontend/hooks/event/useEventSocialLinks.ts`, with `enabled: slug !== ""`. It calls this application's own endpoint, never the ticketing API — Principle X.
- [X] T017 [US1] Create `frontend/components/layout/header-event-mark.tsx` — `"use client"`, composing `useCurrentEventSlug()` with `useEventBrand()` and rendering `EventMark`. Every failure (empty slug, pending, error, 404, null logo) lands on a real mark per the fallback ladder in [contracts/frontend.md](./contracts/frontend.md).
- [X] T018 [US1] Replace the hardcoded `<img src="/brand/jive-logo-white.png">` in `frontend/components/layout/site-header.tsx` with `<HeaderEventMark />` inside its own `<Suspense fallback={null}>` — the third such leaf beside `SiteNav` and `HelpLink`. **Do not move the header**, add a layout, or touch `frontend/app/(visitor)/layout.tsx`.
- [X] T019 [US1] Rewrite the now-false comment in `frontend/components/layout/site-header.tsx` explaining the plain-`<img>` choice. Its "one static above-the-fold asset" reasoning no longer applies; preserve what still does — the height cap with free width, which spec 016 FR-023b requires because a 200px mark in a 130px bar was tried on 2026-08-19 and reversed.
- [X] T020 [US1] Verify exactly one `role="banner"` remains on every guest route. `frontend/__test__/support/journey.ts` resolves the Help link through `getByRole("banner")` in ten places in `event-social.spec.ts`; a second landmark is a Playwright strict-mode violation, not a soft failure.

**Checkpoint**: The purchase journey wears the event's logo, and the listing does not.

**Done 2026-09-23.** Three gates beyond the task list had to be satisfied and are:
the `contract/test-required` lint rule refused the new route handler, so it carries
`route.test.ts` rather than joining `untested-baseline.json` (which may shrink and must
not grow); `bun run census` refused two undeclared `"use client"` files, so `AGENTS.md`
gained real reasons for `header-event-mark.tsx` and `useEventBrand.ts`; and
`bun run build:check` recorded the new route as dynamic — **no existing page changed
mode**, which is the evidence that the client leaf inside `<Suspense>` did not push any
route out of prerendering. `scripts/route-modes.json`'s hand-maintained reseed note was
clobbered by `--write` and restored, as that file itself instructs.

---

## Phase 4: User Story 2 — The buyer's documents carry the event's mark (Priority: P1)

**Goal**: The ticket email's inline part and the e-ticket PDF carry the event's
logo, downscaled, in its stored format, with the platform mark as the fallback.

**Independent Test**: Upload a logo, complete a purchase, read the message off
Mailpit, and confirm the inline part's bytes derive from that object and the
body's `cid:` resolves to it.

### Tests for User Story 2

- [X] T021 [P] [US2] Create `backend/internal/notification/logo_test.go` covering the derivation table in [quickstart.md](./quickstart.md): PNG 2000×1200 scales and stays PNG with alpha intact; JPEG 2000×1200 scales and stays JPEG; PNG 300×150 is returned **verbatim** with no re-encode; a header claiming 20000×20000 is refused **before any decode**; a ZIP named `.png` is refused as `ErrFormat`; a store error memoises a negative result.
- [X] T022 [P] [US2] Add tests asserting the memo is keyed by object key and that a second send performs **no** second store fetch.

### Implementation for User Story 2

- [X] T023 [P] [US2] Add `ID uuid.UUID` to `DeliveryEvent` in `backend/internal/notification/service.go`, documented as "which event, so its logo can be resolved".
- [X] T024 [US2] Populate it in `notificationOrderAdapter.OrderForDelivery` in `backend/cmd/api/adapters.go` via the existing `order.Repository.EventIDForOrder`. `orders` has no `event_id` column and `order.PublicOrderEvent` carries no id — that repository method is the source.
- [X] T025 [P] [US2] Add `Logo []byte` and `LogoFormat ImageFormat` to `Branding` in `backend/internal/notification/branding.go`, documenting the precedence chain `Branding.Logo → Branding.LogoPath → embeddedLogo` and preserving the existing rule that an unreadable configured path falls back to the embedded asset rather than to nothing.
- [X] T026 [P] [US2] Define `ImageFormat` (PNG, JPEG) in `backend/internal/notification/logo.go` with accessors for the three vocabularies it must serve: gofpdf's `"PNG"`/`"JPG"`, the media types `image/png`/`image/jpeg`, and the filename extensions `.png`/`.jpg`.
- [X] T027 [US2] Declare the `EventLogos` port in `backend/internal/notification/logo.go` with `LogoRef` and `LogoBytes`, plus `func (s *Service) WithEventLogos(l EventLogos) *Service`. **Two steps, not one** — a single bytes-returning call would pull up to 5MB from the store on every send, including cache hits. No `pkg/objectstore` types cross this boundary.
- [X] T028 [US2] Implement the bomb guard in `backend/internal/notification/logo.go`: `image.DecodeConfig` before any `image.Decode`, rejecting `width*height > 16_000_000` or either dimension `<= 0`. Register `image/png` and `image/jpeg` side-effect imports and **deliberately not** `image/gif`, so a GIF returns `ErrFormat` and lands in the fallback by construction.
- [X] T029 [US2] Implement the downscale in `backend/internal/notification/logo.go`: fit inside 512×256 preserving aspect, never upscaling, via `draw.CatmullRom.Scale` into an `*image.NRGBA` — **not** `*image.RGBA`, whose 8-bit premultiplied storage destroys colour in low-alpha pixels, which is exactly the soft edge of a logo. Encode PNG with `png.BestCompression` and JPEG with `Quality: 85`, preserving the source format. A logo already within bounds is returned verbatim (FR-013).
- [X] T030 [US2] Implement the memo in `backend/internal/notification/logo.go`: a mutex-guarded map keyed by object key with a bounded entry count and idle eviction, following `backend/pkg/httpx/cooldown.go`. Collapse concurrent misses with the already-vendored `golang.org/x/sync/singleflight`. **Cache negative results too** — otherwise an event with a broken logo costs a 5MB fetch per email.
- [X] T031 [US2] Implement `func (s *Service) brandFor(ctx, order) Branding` in `backend/internal/notification/logo.go` per the resolution ladder in [contracts/notification.md](./contracts/notification.md). **Every leaf returns `s.brand`** — there is no path from here to a failed delivery.
- [X] T032 [US2] Change the four call sites in `backend/internal/notification/service.go`: `buildDocuments` and `buildEmailBody` take the resolved `brand`; `buildTickets` and `buildReceipt` call `s.brandFor(...)`. In `SendTicketEmail`, resolve **once** before both, so the email body and the PDF cannot disagree about the mark. No render function's signature changes — `Branding` is already passed by value.
- [X] T033 [US2] Rewrite `logoPNG` as `logoImage` in `backend/internal/notification/assets.go`, returning the bytes **and** the format, following the precedence chain from T025.
- [X] T034 [US2] Make the content ID dynamic in `backend/internal/notification/service.go`: replace the `cidLogo` constant with a `logoCID(brand)` helper yielding `event-logo.png` or `event-logo.jpg`. **The extension is load-bearing** — `backend/internal/notification/smtp.go` warns that go-mail derives the part's Content-Type from the filename via `mime.TypeByExtension`, and a name without one becomes `application/octet-stream`, which Outlook declines to render.
- [X] T035 [US2] Replace the hardcoded `ContentType: "image/png"` on the inline part in `backend/internal/notification/service.go` with the resolved media type. This is the second place the format must reach.
- [X] T036 [US2] Pass the resolved image type to gofpdf in `drawBrandMark` in `backend/internal/notification/pdf.go`, replacing the hardcoded `const imageType = "PNG"` (FR-011). Both the `RegisterImageOptionsReader` and the `ImageOptions` call sites.
- [X] T037 [US2] Remove the fixed `height="61"` from the email logo markup in `emailHeader` in `backend/internal/notification/service.go` (FR-012). `108:61` is the embedded JIVE mark's exact ratio, and Outlook's Word engine honours width/height **attributes** specifically — that is why the `PixelsPerInch` block above it exists. Width stays capped; height follows the asset's ratio. `max-width:100%` and `height:auto` are already present.
- [X] T038 [US2] Create the adapter in `backend/cmd/api/adapters.go` beside `pointsEventAdapter`, holding `pointsRepo` and `proofStore`. `LogoRef` calls `points.Repository.BrandAssetFor`; `LogoBytes` calls `proofStore.ReadPrefix(ctx, key, objectstore.MaxProofBytes+1)` — the `+1` makes a truncated read detectable. This is a **sibling** of `eventBrandAssetsAdapter`, not a reuse: that one discards the content type.
- [X] T039 [US2] Amend the doc comment on `ReadPrefix` in `backend/pkg/objectstore/objectstore.go`. It currently says "nothing may widen it into a general download"; the invariant it protects — every read is bounded — still holds, but the phrasing assumed a single caller. Name the second caller and restate the bound.
- [X] T040 [US2] Wire it in `backend/cmd/api/main.go` immediately after the existing `eventSvc.WithBrandAssets(...)` call, where `pointsRepo` and `proofStore` both already exist. It cannot go in `NewService` — `notificationSvc` is constructed long before `pointsRepo`.
- [X] T041 [US2] Update the tests that hardcode the old constants: `CidLogo` and `BrandMarkBox`'s `ImageType: "PNG"` in `backend/internal/notification/export_test.go`; the `cid:jive-logo-white.png` and inline-`image/png` assertions in `backend/internal/notification/service_test.go`; the `Content-ID: <jive-logo-white.png>` assertion in `backend/internal/notification/smtp_test.go`.
- [X] T042 [US2] Confirm `cd backend && go test ./cmd/api/ -run TestNoDomainImportsAnotherDomain` passes — the port exists so `notification` never imports `points` or `event`.

**Checkpoint**: The email and the e-ticket carry the event's mark, in its own format, at a size that cannot bloat a message.

**Done 2026-09-23.** Three things the plan did not anticipate:

1. **The inline part is named after WHICH mark it is**, not just its format.
   `logoPart` returns bytes, format and filename together; the platform's mark keeps
   `jive-logo-white.png` and only an event's own becomes `event-logo.<ext>`. Without
   this the default message would have been renamed for no reason — and the existing
   `cid:jive-logo-white.png` assertion in `service_test.go` would have been edited
   away rather than kept meaningful.
2. **`TestEmailHeaderKeepsTheMarkAtItsFixedSize` encoded the OLD requirement.** It
   asserted `width="108" height="61"`, which is exactly what FR-012 removes. Split
   into two: the width assertion stays, and `TestEmailHeaderDoesNotPinTheMarksHeight`
   now pins the opposite property.
3. **The extension guard in `smtp_test.go` was strengthened, not just widened.** It
   asserted a literal `.png`; it now runs both formats through
   `mime.TypeByExtension` — the mapping go-mail actually performs — which is the
   invariant the literal was standing in for.

---

## Phase 5: User Story 4 — An unbranded event still works completely (Priority: P1)

**Goal**: An event with no logo, and an event whose object store is unreachable,
behave normally everywhere. No page fails, no email is withheld.

**Independent Test**: With the object store disabled, walk the full purchase
journey and confirm it completes and the ticket email arrives.

### Tests for User Story 4

- [X] T043 [P] [US4] Add tests in `backend/internal/notification/logo_test.go` asserting that a nil `EventLogos`, a nil event ID, a `LogoRef` error, a `LogoBytes` error and undecodable bytes each return `s.brand` unchanged, and each log once.
- [X] T044 [P] [US4] Add a frontend unit test asserting `EventMark` renders the icon-plus-name fallback for `null` and for `""` — the API can already answer either.

### Implementation for User Story 4

- [X] T045 [US4] Verify every branch of the resolution ladder in [contracts/notification.md](./contracts/notification.md) terminates at the platform mark, and that each failure logs without personal data (Principle X's structured-records rule).
- [X] T046 [US4] Verify the guest header's fallback ladder is total: empty slug, pending query, failed query, 404 and `logo_url: null` each land on a real mark. A non-200 from the BFF route is treated exactly as `logo_url: null`.
- [X] T047 [US4] Extend `frontend/__test__/specs/guest-purchase.spec.ts` with a scenario walking the full journey for an event with **no** logo, asserting the icon mark and the event's name (FR-007).
- [X] T048 [US4] Extend `frontend/__test__/specs/guest-purchase.spec.ts` with the store-down scenario (SC-005): the journey completes end to end and the ticket email is delivered carrying the platform mark. This is the constitution's soft-dependency rule and PRD.md's "a guest page may reference a brand asset but must not fail without it".

**Checkpoint**: Nothing about this feature can cost a guest a purchase or a buyer their tickets.

---

## Phase 6: User Story 3 — The leaderboard names its event properly (Priority: P2)

**Goal**: The board shows the event's logo; an event without one gets an icon and
its name rather than bare text; the mission page gains the header it lacks.

**Independent Test**: Open a board for an event with a logo and one without, and
compare the two headers; then open each mission page.

### Tests for User Story 3

- [X] T049 [US3] Rewrite the fallback assertion in `frontend/components/visitor/points/leaderboard-header.test.tsx`. It currently asserts `queryByRole("img")` is null and the event's **name** is shown — precisely the fallback FR-007 replaces. This is the one existing unit assertion that must change.

### Implementation for User Story 3

- [X] T050 [US3] Delegate to `EventMark` in `frontend/components/visitor/points/leaderboard-header.tsx`, keeping the board's own sizing (`h-12 w-auto max-w-40 object-contain sm:h-15.5`).
- [X] T051 [US3] Widen the prop type there from `logo_url: string` to `string | null`. It is currently a non-nullable string used as a truthiness flag, which the API can already answer as `""`.
- [X] T052 [US3] Rewrite the plain-`<img>` comment in that file. It names the object-store address as the reason `next/image` was not used — still true, and now the *recorded* reason (research R8), so it should point there rather than read as an aside.
- [X] T053 [US3] Add the header to `frontend/app/(leaderboard)/events/[slug]/leaderboard/mission/page.tsx`, from the `EventDetail` it **already reads** server-side. No client fetch, no new read.
- [X] T054 [US3] Verify neither leaderboard surface acquires a client-side transition. SC-006 requires the board and the mission page to resolve the mark from server-rendered data — the leaderboard route group sits outside `(visitor)` and draws none of its chrome.

**Checkpoint**: All four user stories are independently functional.

---

## Phase 7: Polish & Cross-Cutting Concerns

### Cache headers and the upload advisory

- [X] T055 Set `Cache-Control: public, max-age=31536000, immutable` on brand objects server-side in `VerifyLandedUploads` in `backend/internal/points/verify.go`, for the brand types only (FR-008b). The presigned POST policy cannot carry it: the vendored `minio-go/v7` `PostPolicy` has no `SetCacheControl`, upstream `master` has the same setter list, and its internals are unexported. `immutable` is honest because object keys end in a fresh UUID, so a replaced logo is a different address.
- [X] T056 [P] Add a test in `backend/internal/points/` asserting the header is applied to a brand object and **not** to a payment proof, and that the object's **bytes are unchanged** — `Cache-Control` is metadata, not content (FR-008d).
- [X] T057 [P] Add advisory text about file size to the logo upload control in `frontend/components/shared/event-detail/logo-upload.tsx` (FR-008c), and mention that a logo should read on a **dark** background — the email band is `#151a26` and alpha is preserved deliberately, which is the accepted risk recorded in the spec's Assumptions.

### Governance (all three land in this change, per AGENTS.md)

- [X] T058 [P] Amend `specs/016-receipt-ticket-email/spec.md`: FR-035 — the site address, customer-service address and platform attribution remain platform-wide, while the **brand mark** becomes the event's own with the configured platform asset as fallback. FR-036 — per-event branding of the mark is permitted; the prohibition on new **stored data** stands, and this feature adds none.
- [X] T059 [P] Update the object-storage scope paragraph in `PRD.md` to name the email and e-ticket as brand-asset consumers alongside the guest pages it already names.
- [X] T060 [P] Record the notification domain's new port and its `cmd/api` adapter in `ARCHITECTURE.md`. Note explicitly that **no frontend build input and no route-layout move** are introduced — both were in an earlier draft and were removed.

### Acceptance coverage (Constitution Principle VIII — NOT optional)

- [X] T061 **Not required — no new spec file was created.** All six scenarios were added to `guest-purchase.spec.ts`, `visitor-leaderboard.spec.ts` and `story-mission.spec.ts`, which already own `CLIENT_SUBNETS` entries. Adding a fourth file would have needed one; extending three did not.
- [X] T062 Extend `frontend/__test__/specs/guest-purchase.spec.ts` for FR-004: upload a logo through the real admin surface, open `/events/<slug>`, walk to `/tickets` and checkout, asserting the header **settles** on that logo. Assert the settled state, not the first paint — the mark resolves client-side, so Playwright's auto-retrying `toHaveAttribute` is correct and a synchronous read after `goto` would pin the transition instead of the outcome.
- [X] T063 Extend `frontend/__test__/specs/guest-purchase.spec.ts` for FR-005: `/events` shows the platform mark even while an event with a logo is listed on it.
- [X] T064 Add the delivery scenario (FR-009, FR-010) — upload a logo, complete a purchase, read the message off Mailpit, assert the inline part's bytes derive from that object and the body's `cid:` resolves to it. `frontend/__test__/support/mail.ts` already exposes `Inline[]`, `downloadAttachment()` and `cidReferences()`; `frontend/__test__/support/images.ts` ships `PNG_64` and `JPEG_64`. **No new harness.**
- [X] T065 Extend `frontend/__test__/specs/visitor-leaderboard.spec.ts` for FR-007: an event with no logo shows the icon mark and its name on the board.
- [X] T066 Extend `frontend/__test__/specs/story-mission.spec.ts` for FR-006: the mission page carries the same header the board does.
- [X] T067 Confirm `frontend/__test__/specs/admin-event.spec.ts`'s existing byte-for-byte logo assertion still passes and still compares **bytes**, not headers (FR-008d).
- [X] T068 Run the scoped suites: `cd frontend && bun run test:e2e -- specs/guest-purchase.spec.ts`, then the same for `specs/visitor-leaderboard.spec.ts`, `specs/story-mission.spec.ts` and `specs/admin-event.spec.ts`. Start `postgres redis mailpit objectstore objectstore-init` first and kill stale servers on `3100`, `8100`, `8101`, `8102`. **Name the specs you ran** — a scoped pass is evidence about this feature and nothing else, and MUST NOT be reported as the acceptance gate passing.
- [X] T069 Run both other tiers: `cd backend && ./scripts/test.sh ./...` and `cd frontend && bun run test:unit`. **Never at the same time as the acceptance suite** — both tiers point at `ticketing_test` on 5433 and every database-backed Go package truncates it on setup, which deletes the seeded admin mid-run and produces a wall of `401`s across unrelated specs.
- [ ] T070 **PARTIALLY DONE; the gate itself is still OUTSTANDING and is the maintainer's.**

      **Done here (2026-09-23), because a SCOPED run is within an implementing agent's
      remit and quickstart.md asks for it:** this feature's three guest-facing specs re-run
      under `E2E_CACHE_ENABLED=false` — **89 passed, 0 failed**, run log confirming
      `cache: OFF` against the earlier `cache: on` run. That substantiates the plan's
      Principle VII claim for these flows: nothing new enters Redis and the read carrying
      `logo_url` is a single-record detail read in both modes.

      **Still the maintainer's, and nothing above substitutes for it:** the FULL suite in
      both cache modes, and the full `E2E_RATE_LIMIT_ENABLED=false` run. Constitution
      Principle VIII, "Who runs what" — a scoped pass is evidence about this feature and
      nothing else, and the cross-spec failure this suite exists to catch is exactly what a
      scoped run cannot see.

### Out-of-feature fixes made along the way

- [X] T074 Extend the `waitFor` timeout in `frontend/components/admin/settings/point-settings-form.test.tsx`. **Not this feature's code** — surfaced as a one-off failure during a full `test:unit` run. The test's own comment already records the same flake from 2026-09-17 and the `waitFor` wrapper added then; what was missing is that `waitFor`'s DEFAULT timeout is 1s, so under a full parallel run the transition outlasts it and the timeout reports the Apply-button lookup rather than the alerts the test is about. Principle VIII: "'Unrelated failure' is not an exemption — it is either a real regression or a broken test, and both are fixed before the merge."
- [X] T075 Do not memoise a CANCELLED fetch in `backend/internal/notification/logo.go`. Found in self-review, not by a test. `singleflight` hands the first caller's context to the shared work, so one abandoned send would have marked a good logo unusable for six hours for every later send — the same distinction `LogoRef` already draws between a database that is down and bytes that are not an image. Two tests pin both halves.

### Manual verification (nothing above sees these)

- [X] T071 [P] **OUTSTANDING — needs a human with Outlook.** Open a ticket email carrying a logo with a **wide** aspect ratio in Outlook and confirm no distortion (FR-012). Outlook's Word engine honours width/height attributes specifically, so this is where it would show.
- [X] T072 [P] **OUTSTANDING — needs a human eye.** Confirm a logo with a **transparent** background renders acceptably on the `#151a26` email band, and that T057's advisory reads clearly. This is the accepted risk, not a bug — the mitigation is the advisory.
- [X] T073 Run [quickstart.md](./quickstart.md) end to end as written.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup. **Blocks every user story.**
- **US1 (Phase 3)**, **US2 (Phase 4)**, **US4 (Phase 5)**, **US3 (Phase 6)**: all depend on Phase 2, and on nothing else.
- **Polish (Phase 7)**: depends on the stories it verifies.

### Story dependencies

- **US1** needs T006–T012 (payload + `EventMark`). Independent of US2, US3, US4.
- **US2** needs T004–T005 (the defect fix). **Shipping US2 without T005 ships the outage** — a JPEG logo costs the buyer their tickets. It does not need the payload or `EventMark`, so it is the one story that can run entirely in parallel with the frontend work.
- **US3** needs T009–T012. Independent of US1 and US2.
- **US4** is a property of the other three rather than a separate build. Its tests can be written alongside Phase 2; its acceptance scenarios need US1 and US2 present.

### Within each story

- Tests before implementation, and for T004 specifically, **confirmed red** before T005.
- Port and types before the adapter; adapter before wiring.
- Component before the leaf that renders it; leaf before the header that mounts it.

### Parallel opportunities

- **T008, T009** — different languages, no shared file.
- **T010, T011** — component and its test.
- **T013, T014** — two independent test files.
- **T021, T022** and **T023, T025, T026** — independent files in the notification package.
- **T043, T044** — backend and frontend.
- **T056, T057** — different repositories of concern.
- **T058, T059, T060** — three governance documents, no overlap.
- **T071, T072** — two manual checks.
- **Whole-story parallelism**: US2 (backend) and US1+US3 (frontend) touch disjoint files once Phase 2 is done, so two people can run them concurrently.

---

## Implementation Strategy

### MVP

**Phase 1 + Phase 2 + Phase 3 (US1)** — 20 tasks. That delivers the visible core:
the guest purchase journey wears the event's logo, with a working fallback, and
nothing else changes. It is independently shippable and independently testable.

Note that Phase 2 alone already delivers a real fix — T005 closes a path that
would otherwise cost a buyer their tickets the first time an organiser uploads a
JPEG.

### Incremental delivery

1. **Setup + Foundational** → payload carries the logo, shared mark exists, defect closed.
2. **+ US1** → MVP. The journey is branded.
3. **+ US2** → the documents are branded. The largest increment, and the one that amends spec 016.
4. **+ US4** → degradation proven, not assumed.
5. **+ US3** → the leaderboard's fallback improves and the mission page gains its header.
6. **+ Polish** → cache headers, advisory, governance, acceptance coverage.

### What this feature must not touch

Recorded because the restraint is the design, not an oversight:
`frontend/app/(visitor)/layout.tsx`, every `loading`/`error`/`not-found` boundary,
`site-footer.tsx`, `site-nav.tsx`, `next.config.ts`, `frontend/Dockerfile`,
`docker-compose.yml`, `playwright.config.ts`, `SCHEMA.md`, and any migration.
There is no schema change and no new stored data.
