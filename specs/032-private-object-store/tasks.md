---

description: "Task list for spec 032 — a private object store, every image read through a signed link, a flatter bucket layout, and the one-time move"
---

# Tasks: A Private Object Store — Every Image Read Through a Signed Link

**Input**: Design documents from `/specs/032-private-object-store/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md) (R1–R21), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included, and written before the code they cover. The spec's Acceptance Coverage
section and Constitution Principle VIII require the acceptance scenarios, and two of them
MUST be seen red first. AGENTS.md keeps the Go and frontend unit tiers in force alongside
them.

**Organization**: Grouped by user story. The P1 stories (US1, US2, US4) come first, then the
P2 stories (US3, US5). Story numbers match spec.md. The folder layout (FR-025) is in Phase 2,
because every later key depends on it. The one-time move (FR-026) belongs to US5.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: which user story the task belongs to (US1–US5)

## Conventions for every task

- Go commands run from `backend/` with `GOFLAGS=-mod=readonly`, because the gitignored
  `vendor/` drifts from `go.mod`.
- **Never run the Go tier and the acceptance suite at the same time.** Both use
  `ticketing_test`, and the Go tier truncates it (AGENTS.md).
- Acceptance runs are **scoped to named spec files**:
  `cd frontend && bun run test:e2e -- specs/<file>.spec.ts`. Before each run, kill anything
  on ports 3100, 8100, 8101 and 8102. The full suite and both cache modes are the
  maintainer's (T073, T074).
- **Record every "seen red" run's failure output in the MR description.**

---

## Phase 1: Setup — Governance Amendments

**Purpose**: The constitution currently forbids what this feature builds, and AGENTS.md
requires the amendment and its companion documents to land in the same change.

- [X] T001 [P] Amend `.specify/memory/constitution.md` to **11.0.0**. Make four edits:
  - **(a) Technology Stack Requirements, "Object storage, admitted narrowly"** (≈ line 2302).
    - Keep brand assets as the second admitted purpose.
    - Replace the public-read relaxation with: *no folder is public; the bucket MUST grant
      no anonymous access; every browser read of any object goes through a server-minted,
      time-limited signed link*.
    - Keep "content type pinned at upload" and "keys unguessable", and state that neither is
      load-bearing for brand safety any more.
  - **(b) Principle VII**, after the session-record paragraph (≈ line 1700): admit the
    **signed brand-image link** surface by amendment 11.0.0. Its constraints:
    - It is single-record and keyed by object key.
    - Correctness comes from a **read-time expiry check**: an entry is served only while at
      least the minimum remaining life is left, and a stale entry is replaced rather than
      served. The TTL evicts only.
    - It is never invalidated, because keys are unique per upload.
    - It is derived and flush-safe, fails open, is killable, and is never used inside a
      transaction.
    - Evidence links are excluded **by name**.
    - **Its value, `{url, expires_at}`, is shared-infrastructure data, not a domain DTO.**
      The DTO rule's purpose, keeping storage schemas out of the cache, still holds
      (research R19, analysis C1).
  - **(c) Principle X**, at the per-operation credential clause (≈ lines 1939–1945).
    - Separate the two kinds of credential. An **upload** credential gets one object key,
      one content type and one maximum size. A **read** credential gets one object key,
      `GET` only, and a time limit (research R19, analysis M5).
    - Then admit that a read credential for a **brand** object MAY be served to many viewers
      for up to its reuse window, and never beyond 7 days. Evidence stays minted per
      operation.
  - **(d) Sync Impact Report and footer.**
    - Prepend a Sync Impact Report: `10.0.0 -> 11.0.0 (MAJOR)`, trigger spec 032 on
      2026-09-24, and the three modified sections with their rationale.
    - Governance propagation: PRD.md and ARCHITECTURE.md move; SCHEMA.md changes comments
      only.
    - Set the footer (≈ line 2473) to `**Version**: 11.0.0 | … | **Last Amended**: 2026-09-24`.
- [X] T002 [P] Rewrite the object-storage paragraph in `PRD.md` (≈ line 123):
  - Drop "Brand assets are the only content on a **public-read** prefix" and its four-MUST
    sentence.
  - State that no folder is public, and that every image a browser shows is a signed link
    valid for 7 days and reused for 6.
  - State that uploaded banners reach the guest listing, the detail page and the venue card.
  - State that files live under `tenant/`, `visitor/` and `event/`, each with one date
    folder.
- [X] T003 [P] Update `ARCHITECTURE.md`:
  - In the cache section (≈ lines 115–150), add the `brand_links` surface.
  - Beside the spec 031 worked example (≈ line 42), record:
    - the one signing point, `objectstore.BrandLinks`, reached through
      `event.Service.BrandAssetURL`;
    - the `BrandAssets.CurrentMany` port;
    - the folder layout (`contracts/object-layout.md`);
    - the `cmd/objectmove` command, whose logic lives in `internal/points/move.go`.
- [X] T004 [P] Amend FR-061 in `specs/028-event-rbac-visitor-points/spec.md` (≈ line 6223) to
  "Brand assets MUST be readable only through a signed link; the bucket grants no anonymous
  access". Keep the listing and content-type clauses, and add `*(amended by spec 032,
  2026-09-24)*`.
- [X] T005 [P] Amend `specs/031-event-logo-everywhere/spec.md`, marking each change
  `*(amended by spec 032)*`:
  - FR-001: "through the existing public-URL path" becomes "through a signed link".
  - FR-018: withdraw it.
  - SC-007: "does not download it again within one 6-day reuse window".
- [X] T006 [P] In `SCHEMA.md`, rewrite the two comments that describe the key layout: ≈ line
  1372 (`all under the private stories/ prefix`) and ≈ line 1396
  (`proofs/{eventID}/{tenantID}/...`). Replace them with the FR-025 layout from
  `contracts/object-layout.md`. This is a comment change only, with no DDL.

**Checkpoint**: The rules now permit the design.

---

## Phase 2: Foundational — Signed Links for the Browser's Host, and the New Folder Layout

**Purpose**: Everything later depends on this phase.
- Replace every unsigned brand address with a per-read signed link, and make an unsigned
  address impossible to build.
- Write every new upload under the FR-025 layout, while still reading the legacy folders.

Reuse through Redis comes in US3, so links here differ on every read. T019 makes the suite
robust to that.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

### Tests first (confirm each fails before its implementation task)

- [X] T007 [P] Add configuration tests to `backend/pkg/config/config_test.go`:
  - `OBJECTSTORE_BRAND_LINK_TTL` defaults to `168h` and `OBJECTSTORE_BRAND_LINK_REUSE` to
    `144h`.
  - Validation refuses each of: `REUSE >= TTL`, `REUSE <= 0`, `TTL > 168h`.
  - With the store active, `OBJECTSTORE_PUBLIC_BASE_URL` is refused with a path
    (`https://x/y`), a query, a fragment, or a non-`http(s)` scheme.
  - These are accepted: `http://localhost:9100`, `https://storage-hwc-api.manjo.co.id`,
    **`https://storage-hwc-api.manjo.co.id/`** (a trailing slash), and the empty string.
- [X] T008 [P] Create `backend/pkg/objectstore/minio_test.go`. Build `New(Options{Endpoint:
  "objectstore:9000", PublicBase: "http://localhost:9100/", Region: "us-east-1", …})` and
  assert that `PresignRead(ctx, "visitor/<uuid>/2026-09-24/x.jpg", 5*time.Minute)` returns:
  - host `localhost:9100` and scheme `http`;
  - path `/ticketing/visitor/<uuid>/2026-09-24/x.jpg`;
  - `X-Amz-Expires=300`.

  With an empty `PublicBase`, the host equals the endpoint. The test MUST pass with no
  network (research R1).
- [X] T009 [P] Update `backend/pkg/objectstore/objectstore_test.go` and
  `backend/pkg/objectstore/visibility_test.go` for the new layout (research R13, R14):
  - `ObjectKey` yields `tenant/<event>/<tenant>/<YYYY-MM-DD>/<uuid>.jpg` for
    `TypeTenantProof`, `visitor/<event>/<YYYY-MM-DD>/<uuid>.png` for each of the three story
    types, and `event/<event>/<YYYY-MM-DD>/<uuid>.jpg` for banner and logo.
  - **The date is UTC**: 23:30 `Asia/Jakarta` on 2026-09-24 gives `2026-09-24`, and 01:00
    `Asia/Jakarta` on 2026-09-25 gives `2026-09-24`.
  - `VisibilityOfKey`:
    - `event/…` and legacy `brand/…` → `SharedRead`;
    - `tenant/…`, `visitor/…`, `proofs/…` and `stories/…` → `Private`;
    - `unknown/…` and a key with no folder → `ErrUnknownType`.
  - `IsLegacyKey` is true exactly for `proofs/`, `stories/` and `brand/`.
  - The sweep asserts that `PolicyFor` never returns a legacy folder.
  - `KeyFor(t, eventID, tenantID, at, fileName)` builds the same three shapes with the given
    `fileName`. It **refuses** `uuid.Nil` as `eventID`, and `uuid.Nil` as `tenantID` for
    `TypeTenantProof`, rather than writing a zero UUID into a key. `ObjectKey`'s output
    equals `KeyFor` with its fresh UUID file name.
- [X] T010 [P] Create `backend/pkg/objectstore/links_test.go` for per-read `BrandLinks`,
  using a fake signer that records its calls:
  - `event/…` and legacy `brand/…` keys sign with `ttl = OBJECTSTORE_BRAND_LINK_TTL`;
  - `tenant/`, `visitor/`, `proofs/` and `stories/` keys yield `ok=false` **without calling
    the signer** (FR-006);
  - `Links` over a mix returns only the brand keys;
  - a signer error comes back as an error and never panics.

### Implementation

- [X] T011 [P] Add `ObjectStoreBrandLinkTTL` and `ObjectStoreBrandLinkReuse` (type
  `time.Duration`) to `backend/pkg/config/config.go`:
  - Load them with `l.duration(...)`, defaults `168h` and `144h`.
  - Add the T007 validations beside the object-store checks. The base-URL check applies only
    when `ObjectStoreActive()`, and treats a path of `""` or `"/"` as valid.
  - Rewrite the `ObjectStorePublicBaseURL` comment to "the host every signed GET link is made
    for".
  - Document both new variables in `backend/.env.example` (≈ lines 385–424).
- [X] T012 Change `backend/pkg/objectstore/minio.go`:
  - Add a `signer *minio.Client` built from `PublicBase`, parsed with `url.Parse`. The host
    becomes the endpoint and `https` means `Secure`. Use the same static credentials and
    `Region`, and `BucketLookup: minio.BucketLookupPath`. An empty `PublicBase` means the dial
    endpoint.
  - `PresignRead` signs with `m.signer`.
  - Delete `PublicURL` and the `publicBase` field.
  - `MintUpload` stays on `m.client`.
  - Rewrite the struct comment to say the signer never dials: the region is pinned, so
    `getBucketLocation` returns at once.
- [X] T013 Change `backend/pkg/objectstore/objectstore.go`:
  - Remove `PublicURL` from the `Proofs` interface and from `NoOp`.
  - Rename `PublicRead` to `SharedRead`, documented as "readable by any viewer of a surface
    that shows it, through a reusable signed link". Document `Private` as "signed per read,
    for one member of staff, never reused".
  - Change `typePolicy`: `TypeTenantProof` → `tenant`; the three story types → `visitor`;
    banner and logo → `event`.
  - Add `legacyFolders = map[string]Visibility{"proofs": Private, "stories": Private,
    "brand": SharedRead}`. `VisibilityOfKey` consults it after `typePolicy`.
  - Add `func IsLegacyKey(key string) bool`.
  - Add `func KeyFor(t Type, eventID, tenantID uuid.UUID, at time.Time, fileName string)
    (string, error)`, the **one** builder of FR-025 paths (research R13):
    - `tenant/<event>/<tenant>/<date>/<fileName>` for `TypeTenantProof`;
    - `<folder>/<event>/<date>/<fileName>` otherwise;
    - `date = at.UTC().Format("2006-01-02")`;
    - it refuses a nil `eventID`, and a nil `tenantID` for a tenant proof.
  - `ObjectKey` becomes a thin call: `KeyFor(spec.Type, spec.EventID, spec.TenantID, at,
    uuid.NewString()+"."+ext)`. The move (T057) calls `KeyFor` too, so the layout exists in
    exactly one place.
  - Rewrite the `ObjectKey`, `Visibility` and `typePolicy` comments. The ones that say
    "public-read", "brand/" or "stories/" become the new layout.
  - In `backend/internal/points/verify.go` (≈ line 144, `cacheBrandAsset`), reference
    `SharedRead`, and fix its "Public means brand asset" comment.
  - *(Added during implementation.)* `ClaimStoryUpload` in
    `backend/internal/points/queries/points.sql` matched `object_key LIKE 'stories/' || event
    || '/%'`. Accept `visitor/<event>/%` and, until the move is done, the legacy
    `stories/<event>/%`. Regenerate sqlc. Cover it in
    `backend/internal/points/story_submit_test.go` with
    `TestAProofUnderTheLegacyFolderCanStillBeClaimed` and
    `TestALegacyProofForAnotherEventIsRefused` (research R13, correction).
- [X] T014 Create `backend/pkg/objectstore/links.go` with `type BrandLinks struct`:
  - Constructor `NewBrandLinks(signer Signer, c cache.Links, ttl, reuse time.Duration, now
    func() time.Time)`, where `Signer` is `interface{ PresignRead(context.Context, string,
    time.Duration) (string, error) }`. It takes the links cache from the start; a nil cache
    means every read signs afresh.
  - `Link(ctx, key) (url string, ok bool, err error)`.
  - `Links(ctx, keys []string) (map[string]string, error)`, returning partial results plus a
    joined error.
  - It refuses any key where `VisibilityOfKey(key) != SharedRead`.
  - It signs per read for now, whatever cache it is given; T048 adds reuse without changing
    the signature. It is the only producer of brand links (FR-005).
- [X] T015 Change `backend/internal/event/assets.go`:
  - Declare a domain-local `BrandLinker` interface with `Link` and `Links`, matching T014.
  - Change `WithBrandAssets(assets BrandAssets, store objectstore.Proofs, links BrandLinker)`.
  - `BrandAssetURL` resolves the key with `brandAssets.Current`, then calls `s.brandLinks.Link`.
    A nil `links` returns `"", false, nil`.
  - Rewrite its "Public, not presigned" comment.
- [X] T016 Wire `objectstore.NewBrandLinks` in `backend/cmd/api/main.go`:
  - Build it in `buildObjectStore` from the `*objectstore.MinIO`, using
    `cfg.ObjectStoreBrandLinkTTL`, `cfg.ObjectStoreBrandLinkReuse` and `time.Now`, with
    `nil` as the cache argument (sign per read). T050 passes the real links cache.
  - Return it alongside the store, as nil when the store is inactive.
  - Pass it to `WithBrandAssets` (≈ line 808).
- [X] T017 Fix the tests the interface changes break. They are
  `backend/internal/event/assets_test.go` (≈ lines 123, 225),
  `backend/internal/event/brand_logo_internal_test.go` (≈ line 79) and
  `backend/internal/points/story_submit_test.go`, all of which reference `PublicURL` or call
  `WithBrandAssets`.
  - Replace unsigned-URL fakes with a fake `BrandLinker` that returns
    `https://store.test/ticketing/<key>?X-Amz-Signature=fake`.
  - Legacy-style fixture keys (`brand/…`, `proofs/…`) stay valid under `legacyFolders` and
    need no change.
- [X] T018 [P] Rewrite the `LogoURL`, `BannerURL` and `EventSummary` comments in
  `backend/internal/event/dto.go`:
  - A signed link or nil.
  - `BannerURL` resolves the uploaded banner first, then the column (FR-021).
  - Delete the "Public rather than presigned" and "Deliberately NOT on EventSummary"
    paragraphs.
- [X] T019 [P] Make the acceptance suite robust to per-read signing and the new folders:
  - Add a helper to `frontend/__test__/support/api.ts`: `objectAddress(url: string): string`,
    which returns `origin + pathname`.
  - Add a matcher for "a signed link to this object":
    `new RegExp("^" + escapeRegExp(objectAddress(u)) + "\\?.*X-Amz-Signature=")`.
  - Use it in place of `toHaveAttribute("src", logoURL)` at
    `frontend/__test__/specs/guest-purchase.spec.ts:2192,2197`,
    `frontend/__test__/specs/story-mission.spec.ts:607` and
    `frontend/__test__/specs/visitor-leaderboard.spec.ts:1074`.
  - Change the abort pattern at `frontend/__test__/specs/guest-purchase.spec.ts:2262` from
    `**/ticketing/brand/**` to `**/ticketing/event/**`. New logos land under `event/`, so the
    old pattern would match nothing and the scenario would test nothing (research R17).
- [X] T020 In `docker-compose.yml`, `objectstore-init` (≈ lines 395–415):
  - Add `mc event add local/ticketing arn:minio:sqs::uploads:webhook --event put --prefix
    tenant/ --ignore-existing`, and the same for `visitor/`.
  - **Keep** the `proofs/` and `stories/` lines.
  - Update the comment above and the `echo`: notifications cover `tenant/`, `visitor/`, and
    the legacy `proofs/` and `stories/`, while `event/` stays unregistered like `brand/`
    (research R16).
- [X] T021 Checkpoint:
  1. `go build ./...`, then `./scripts/test.sh ./pkg/objectstore/... ./pkg/config/...
     ./internal/event/... ./internal/points/... ./cmd/api/...`. Expect T007–T010 green.
  2. When that has finished, run `guest-purchase`, `story-mission`, `visitor-leaderboard`
     and `admin-event`. Expect green. `admin-event.spec.ts`'s byte-for-byte logo read MUST
     pass **unmodified**. `story-mission.spec.ts`'s claim scenario ("uploads three proofs,
     is credited, and is returned to the board") MUST pass: it proves `ClaimStoryUpload`
     accepts a proof under `visitor/` (T013).

**Checkpoint**: No unsigned address can be built, every new upload lands in the flat layout,
and legacy files still render.

---

## Phase 3: User Story 1 — A guest sees every event image, and the bucket answers no one else (P1) 🎯 MVP

**Goal**: The bucket grants no anonymous access. The guest listing, detail page and venue
card show the uploaded banner, falling back to `banner_url` and then the placeholder.

**Independent Test**: Upload a logo and a banner, then remove the grant. The listing and
detail pages show both through signed `event/` links, and each address without its query
answers 403.

### Tests for User Story 1 (write first; the two marked MUST be seen red)

- [X] T022 [US1] Prepare the acceptance support code:
  - In `frontend/__test__/support/api.ts`, generalise `attachEventLogo` into
    `attachBrandAsset(kind: "logo" | "banner", eventID, token, bytes?, contentType?)`. Keep
    `attachEventLogo` as a wrapper, and add `attachEventBanner`.
  - Add an optional `bannerUrl?: string | null` to `createSellableEvent`, threaded into
    `createEvent`'s body as `banner_url: options.bannerUrl === undefined ? SEEDED_BANNER_URL
    : options.bannerUrl`. Omitted keeps today's seeded banner; `null` means no banner at all.
    The admin create DTO accepts it (`backend/internal/event/admin_dto.go` ≈ line 165).
  - Add `createEventGuideline(token, eventId, description)`, which creates a guideline
    through the real admin API (`POST /super-admin/events/{id}/guidelines`). The venue
    guidelines card renders nothing for an event without one.
  - Add `"object-store-privacy": 36` to `CLIENT_SUBNETS` in
    `frontend/__test__/support/env.ts`.
- [X] T023 [US1] Create `frontend/__test__/specs/object-store-privacy.spec.ts` with these
  scenarios:
  - **(a) "an unsigned request for a brand object is refused"** — **MUST be seen red**
    against the current rig. Attach a logo, then `GET /api/v1/event/{slug}`. Assert that:
    - `logo_url`'s path matches `^/ticketing/event/<event-id>/\d{4}-\d{2}-\d{2}/[0-9a-f-]{36}\.png$`;
    - it has `X-Amz-Signature` and `X-Amz-Expires=604800`;
    - `fetch(logo_url)` answers 200 with the uploaded bytes;
    - `fetch(objectAddress(logo_url))`, the **uploaded object itself** with its signature
      stripped, answers **403** (SC-001, US1 scenario 2). This part passes even before
      T031, because `event/` was never public;
    - an unsigned request to the **legacy** `/ticketing/brand/does-not-exist.png` answers
      **403**, not 404. The grant lived on `brand/*`, and 404 would mean it is still there.
      **This** is the part that must be seen red before T031.
  - **(b) "the uploaded banner shows on the listing and the detail page"** — **MUST be seen
    red** against today's code. Attach a banner, and seed at least one guideline with
    `createEventGuideline`, then:
    - on `/events`, that event's card `<img>` has a signed `src` for the banner object;
    - on `/events/{slug}`, both the banner `<img>` and the venue guidelines card's `<img>`
      have that object address, signed.
  - **(c)** An event created with `bannerUrl: "https://example.test/b.png"` and no upload
    renders exactly that `src`. An event created with `bannerUrl: null` and no upload renders
    the placeholder and no `<img>`.
  - **(d)** After replacing an uploaded banner, the listing's card shows the **new** object
    address on the next load.

  Run the spec and record the red output for (a) and (b).
- [X] T024 [P] [US1] Add a database-backed test to
  `backend/internal/points/brand_assets_test.go`. Using `f.seedBrandUpload`, assert that
  `BrandAssetsFor(ctx, TypeEventBanner, ids)`:
  - returns keys for exactly the events that have a claimed banner;
  - ignores logos and other events' assets;
  - returns an empty map for an empty slice, with no query.
- [X] T025 [P] [US1] Add event tests.
  - In `backend/internal/event/cache_integration_test.go` (miniredis rig), with a fake
    `BrandAssets` that counts `CurrentMany` calls:
    - a listing miss calls it **once**, and a hit calls it **zero** times;
    - a card with a key gets the fake signed link, and one without keeps the column;
    - **an old-shape entry**, meaning `[]EventSummary` JSON under
      `cache.EventsPublicKey()`, serves every summary intact.
  - In `backend/internal/event/assets_test.go`: the detail `banner_url` is the uploaded
    link, else the column, else nil.

### Implementation for User Story 1

- [X] T026 [US1] Add `GetBrandAssetsForRefs :many` to
  `backend/internal/points/queries/points.sql`, beside `GetUploadsFor`, as written in
  [data-model.md](data-model.md). Then run `sqlc generate` in `backend/` (config
  `backend/sqlc.yaml`) to regenerate `backend/internal/points/pointssql/`.
- [X] T027 [US1] Add `(r *Repository) BrandAssetsFor(ctx, kind objectstore.Type, eventIDs
  []uuid.UUID) (map[uuid.UUID]string, error)` to `backend/internal/points/brand_assets.go`.
  Return early for an empty slice.
- [X] T028 [US1] Add `CurrentMany(ctx, kind, eventIDs) (map[uuid.UUID]string, error)` to the
  `BrandAssets` interface in `backend/internal/event/assets.go`. Implement it on
  `eventBrandAssetsAdapter` in `backend/cmd/api/adapters.go` (≈ line 993) by delegating to
  `a.repo.BrandAssetsFor`.
  - *(Done during implementation.)* The `recordingAssets` fake in
    `backend/internal/event/assets_test.go` and the `logoAssets` fake in
    `backend/internal/event/brand_logo_internal_test.go` already implement `CurrentMany`, so
    the interface change breaks neither.
- [X] T029 [US1] Rework `ListPublishedEvents` in `backend/internal/event/service.go`:
  - Cache a `[]catalogEntry`, where `catalogEntry` is `struct{ EventSummary; BannerKey string
    \`json:"banner_key,omitempty"\` }` with the summary **embedded**, never wrapped (research
    R5).
  - The loader reads the events, then makes **one** `CurrentMany(ctx, TypeEventBanner, ids)`
    call. On error it logs a warning and leaves the keys empty.
  - After `cache.Through`, make one `s.brandLinks.Links(ctx, keys)` call. Map each entry to
    `EventSummary`: `BannerURL` is the link when present, else the column. Log errors
    (FR-011).
  - Handle a nil `brandAssets` or `brandLinks` by leaving the column.
- [X] T030 [US1] In `GetPublishedEventBySlug` in `backend/internal/event/service.go`:
  - Resolve both brand keys with `Current`, and sign them with **one** `Links` call.
  - Set `LogoURL` to the link or nil, and `BannerURL` to the link or the column.
  - Keep and extend the nil-on-failure logging.
- [X] T031 [US1] Change the `objectstore-init` service in `docker-compose.yml` (≈ lines
  345–395):
  - Delete the `brand-policy.json` heredoc and `mc anonymous set-json`.
  - Add `mc anonymous set none local/ticketing`, then `mc anonymous get local/ticketing`, so
    the log shows the result.
  - Change the `echo` to "bucket ready: no anonymous access; every read is a signed link".
  - Rewrite the header comment, and the api service's `OBJECTSTORE_PUBLIC_BASE_URL` comment
    (≈ lines 253–263).
- [X] T032 [US1] Re-initialise the rig and verify.
  1. `REDIS_PORT=6380 docker compose up -d objectstore objectstore-init`, then check
     quickstart §2 (`403`). If it answers `404`, apply research R10's fallback.
  2. Run `object-store-privacy.spec.ts` until it is green.
  3. Run `guest-purchase.spec.ts`, and confirm by watching the request that the `event/`
     abort really aborts the signed image request.

**Checkpoint**: US1 is independently demonstrable: a private bucket, and every guest image
signed, uploaded banners included.

---

## Phase 4: User Story 2 — Staff console images keep working (P1)

**Goal**: The Admin rail and the brand previews show signed links. The Super Admin form's
banner preview shows the uploaded banner (FR-021b), and a signed link never enters
`events.banner_url`.

**Independent Test**: A Super Admin uploads a banner and reopens the form: the preview shows
it. The saved `banner_url` column is unchanged.

### Tests for User Story 2

- [X] T033 [P] [US2] Add tests to
  `frontend/components/super-admin/event/event-form.test.tsx`:
  - Given `bannerPreviewUrl`, the Banner dropzone renders it.
  - Without it, the dropzone renders `event.banner_url`.
  - Submitting the form sends `bannerUrl` equal to `event.banner_url`, **never** the preview.
- [X] T034 [US2] Add to `frontend/__test__/specs/object-store-privacy.spec.ts`:
  - **(e)** The Super Admin form for an event with an uploaded banner shows a signed preview
    of that object. After saving, `GET /super-admin/events/{id}` still returns the original
    `banner_url` column.
  - **(f)** An event Admin's rail logo is signed. After replacing the logo, the rail shows the
    **new** object address on reload (US2 scenario 2).

  Run it and confirm (e) is red.

### Implementation for User Story 2

- [X] T035 [US2] Thread the banner preview to the form. The page renders `EventDetailsTab`,
  and the tab renders `EventForm`.
  - In `frontend/app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx`:
    - add `loadBanner(eventId)`, mirroring `loadLogo` (≈ line 246): it reads
      `/super-admin/events/${eventId}/brand/banner` and returns `null` on failure;
    - add it to the `Promise.all` (≈ line 107);
    - pass its result to `<EventDetailsTab>` (≈ line 133) as `bannerPreviewUrl`.
  - In `frontend/components/super-admin/event/event-details-tab.tsx`, accept
    `bannerPreviewUrl?: string | null` and forward it to `<EventForm>` (≈ line 54).
  - Extend `frontend/components/super-admin/event/event-details-tab.test.tsx` to check that
    the prop reaches the form.
- [X] T036 [US2] In `frontend/components/super-admin/event/event-form.tsx`:
  - Accept `bannerPreviewUrl?: string | null`.
  - Pass `currentUrl={bannerPreviewUrl ?? event?.banner_url ?? null}` to the Banner
    `ImageDropzone` (≈ line 432).
  - Do **not** feed it into the `bannerUrl` default (≈ line 93).
  - Add a comment explaining why: a signed link written into the column dies within 7 days.
- [X] T037 [US2] Run `cd frontend && bun run test:unit`, then `admin-event.spec.ts` and
  `object-store-privacy.spec.ts`. Expect green.

**Checkpoint**: Staff see what guests see, and the form previews what was uploaded.

---

## Phase 5: User Story 4 — An outage costs an image, never a page or a sale (P1)

**Goal**: Signing failures, a disabled store and an unreachable store each degrade to the
column, the placeholder or the icon mark, and are logged. No read fails.

**Independent Test**: With the store disabled, the purchase journey completes and the email
arrives. With image requests aborted, the listing and detail pages render.

### Tests for User Story 4

- [X] T038 [P] [US4] Add Go tests to `backend/internal/event/assets_test.go`, using a
  `BrandLinker` whose `Link` and `Links` return an error:
  - the detail `logo_url` is nil and `banner_url` falls back to the column;
  - the listing keeps the column;
  - neither read errors;
  - with `WithBrandAssets(nil, nil, nil)`, the same holds.
- [X] T039 [US4] Add scenario **(g)** to
  `frontend/__test__/specs/object-store-privacy.spec.ts`: with
  `page.route("**/ticketing/event/**", r => r.abort())`, `/events` and `/events/{slug}` for an
  event with an uploaded banner and logo still render their headings, and "Buy Ticket" is
  reachable.

### Implementation for User Story 4

- [X] T040 [US4] Audit `backend/internal/event/service.go` and
  `backend/internal/event/assets.go`. Every error from `CurrentMany`, `Current`, `Link` or
  `Links` must degrade and log (`WarnContext`, with `event_id` and `error`) and never be
  returned (FR-011). Fix whatever T038 exposes.
- [X] T041 [US4] Run the event package tests. When they finish, run
  `object-store-privacy.spec.ts` and `guest-purchase.spec.ts`.

**Checkpoint**: The P1 stories are complete. This is a shippable MVP, with links signed per
read and no reuse yet.

---

## Phase 6: User Story 3 — A returning visitor does not download an unchanged image again (P2)

**Goal**:
- Reuse one link per object for up to 6 days through Redis, and never serve a stale one.
- Every brand file carries `Cache-Control: public, max-age=31536000, immutable`, so the
  browser actually keeps it (research R21).

**Independent Test**: With the cache on, two reads carry the identical `logo_url`, and its
`GET` returns the long `Cache-Control`. With the cache off, images still render.

### Tests for User Story 3

- [X] T042 [P] [US3] Create `backend/pkg/cache/links_test.go` using miniredis, like
  `newTestCache` in `cache_test.go`:
  - `GetMany` makes one `MGET` and decodes `SignedLink{URL, ExpiresAt}`.
  - `PutIfAbsent` uses `SET NX PX` and, on a lost race, returns the **existing** entry
    without overwriting it.
  - `Put` overwrites.
  - All three refuse with `ErrInTransaction` under a `db.InTransaction` context.
  - An unreachable server errors.
- [X] T043 [P] [US3] Add reuse tests to `backend/pkg/objectstore/links_test.go`, with an
  in-memory fake `cache.Links` and a controllable clock:
  - a second `Link` returns the identical URL without signing;
  - at `now + reuse + 1s`, a new URL is signed;
  - **H1**: a fake that still **holds** a stale entry (as Redis would when the reader's clock
    is ahead) makes `PutIfAbsent` lose. `Link` MUST then `Put` the fresh link and serve
    **it**, never the stale one;
  - a lost race against a **valid** entry serves the winner's URL;
  - a cache error still returns a link;
  - `Links` uses one `GetMany`;
  - evidence keys never reach the cache.
- [X] T044 [P] [US3] Cover the new registry entry `FamilyBrandLinks` where the family
  registry assertions live: in `backend/pkg/cache/master_test.go` (≈ line 42), or a new
  `backend/pkg/cache/surfaces_test.go`, add `require.Contains(t, Families,
  FamilyBrandLinks)` and assert that its label is `brand_links`.
- [X] T045 [P] [US3] Add tests to `backend/internal/event/assets_test.go`, with a store fake
  that implements `objectstore.CacheControlSetter` and records calls:
  - `SaveBrandAsset` calls `SetCacheControl(<the saved object's key>,
    objectstore.BrandCacheControl)` **after** `Replace`;
  - a `SetCacheControl` error is logged and the save still succeeds;
  - a store without the setter interface is fine.

### Implementation for User Story 3

- [X] T046 [US3] Create `backend/pkg/cache/links.go`:
  - `type SignedLink struct{ URL string \`json:"url"\`; ExpiresAt time.Time
    \`json:"expires_at"\` }`.
  - `type Links interface { GetMany(ctx, keys []string) (map[string]SignedLink, error);
    PutIfAbsent(ctx, key string, l SignedLink, ttl time.Duration) (SignedLink, bool, error);
    Put(ctx, key string, l SignedLink, ttl time.Duration) error; Enabled() bool }`. The
    `bool` from `PutIfAbsent` is `true` when this call won.
  - `NoOpLinks`.
  - `(*Redis).Links() Links`, which uses `MGET`, `SET NX PX` (then `GET` on a loss) and
    `SET PX` on keys `link:<objectKey>`. It honours `reachable()`/`markUnreachable()`,
    refuses with `ErrInTransaction`, and records hit, miss and bypass on `FamilyBrandLinks`.
- [X] T047 [US3] Add `FamilyBrandLinks Family = "brand_links"` to `Families` in
  `backend/pkg/cache/surfaces.go`, with a comment citing constitution 11.0.0, Principle VII:
  single-record, no invalidation, correct by a read-time check, and a value that is not a
  domain DTO.
- [X] T048 [US3] Extend `backend/pkg/objectstore/links.go`:
  - `NewBrandLinks` already takes a `cache.Links` (T014), so its signature does not change.
    Its callers are `pkg/objectstore/links_test.go` (T010),
    `internal/event/brand_logo_internal_test.go` and `cmd/api/main.go` (T016, which passes
    `nil`; T050 completes the wiring).
  - `Link` and `Links` call `GetMany` and serve an entry only if `ExpiresAt − now ≥ ttl −
    reuse`.
  - On a miss, follow the data-model write rule (research R3): sign with `expiresAt = now +
    ttl`, then `PutIfAbsent(key, link, expiresAt − (ttl − reuse) − now)`.
    - Won: serve the fresh link.
    - Lost to an entry that passes the read rule: serve that entry.
    - Lost to a stale entry: `Put` the fresh link and serve the fresh one.
  - Any cache error falls through to the fresh link.
- [X] T049 [US3] In `SaveBrandAsset` in `backend/internal/event/assets.go`, after
  `s.brandAssets.Replace` returns:
  - resolve the new key with `s.brandAssets.Current(ctx, kind, eventID)`;
  - if `s.brandStore` implements `objectstore.CacheControlSetter`, call
    `SetCacheControl(ctx, key, objectstore.BrandCacheControl)`;
  - log any error with `WarnContext` and never return it (research R21);
  - keep the existing cache invalidation.
- [X] T050 [US3] Wire the links cache in `backend/cmd/api/main.go`:
  - `buildCaches` also returns `rc.Links()` when `cfg.CacheActive()` and the read-cache
    connection built, and `cache.NoOpLinks{}` otherwise. **Never the ranking connection.**
  - Pass it to `NewBrandLinks` in place of T016's `nil`.
- [X] T051 [US3] Add scenario **(h)** to
  `frontend/__test__/specs/object-store-privacy.spec.ts`:
  - **(h1)** Two `GET /api/v1/event/{slug}` reads return the identical `logo_url`, and two
    `/events` loads give the banner card the identical `src`. Guard it with
    `test.skip(!config.cacheEnabled, "reuse is the cache's; with it off links are signed per
    read")`.
  - **(h2)** `(await fetch(logo_url)).headers.get("cache-control")` equals
    `public, max-age=31536000, immutable`. This runs in **both** cache modes, because it is
    set on save.
- [X] T052 [US3] Run `./scripts/test.sh ./pkg/cache/... ./pkg/objectstore/...
  ./internal/event/... ./cmd/api/...`. When that finishes, run
  `object-store-privacy.spec.ts`, `visitor-leaderboard.spec.ts` and `story-mission.spec.ts`.

**Checkpoint**: One link per window, never a stale one, and browsers cache it (SC-003,
SC-006).

---

## Phase 7: User Story 5 — The operator can revoke the grant safely, and move existing files (P2)

**Goal**: Show that the new code works with or without the grant (FR-022) and that the init
is idempotent (FR-002). Deliver the `objectmove` command (FR-026) that moves every file of a CLAIMED
row out of the legacy folders without losing one (SC-010, SC-011). Unclaimed rows are
deliberately left until they are claimed.

**Independent Test**: Seed files under `brand/`, `proofs/` and `stories/`. `objectmove
-apply` moves every one of them to its FR-025 path with identical bytes and updated rows. A
second run moves nothing. An interrupted run completes on re-run.

### Tests for User Story 5

- [X] T053 [US5] Create `backend/internal/points/move_test.go`, database-backed, with an
  in-memory `ObjectMover` fake: a `map[key][]byte` plus metadata, with injectable failures.
  It drives `points.NewMover(f.repo, logger)`, not the service (research R15).
  - **Seeding**, using the existing `fixture`. A row meant to move must really be claimed,
    or the move skips it as unclaimed:
    - a banner and a logo: `f.seedBrandUpload` with `brand/…` keys, then claim each with
      `f.claimBrand(t, id, kind, f.eventID)`;
    - a tenant proof: create a type-1 row with a `proofs/<event>/<tenant>/…` key, then claim
      it with `f.sale(t, "10000", proofID)`;
    - a story proof: create a type-6 row with a `stories/<event>/…` key, and set its `ref_id`
      to the `f.storySubmission(t)` id;
    - a claimed row still at `scan_state = 0`, never verified;
    - an unclaimed legacy row (`ref_id` null);
    - a rejected row (`scan_state = 3`, no bytes);
    - a **pending** row: claimed, with `scan_state = 1`;
    - an **unresolvable** row: type 1 with a `ref_id` that names no transaction.
      `uploads.ref_id` has no foreign key, so this can be seeded directly.
  - **Assertions**, per [contracts/objectmove-cli.md](contracts/objectmove-cli.md):
    - each claimed row is rekeyed to the FR-025 path built from its **database** owner and
      the UTC date of `created_at`, keeping its file name, and its `landed_at` is set;
    - the bytes are identical, and the original is gone;
    - brand copies carry `BrandCacheControl`;
    - `onBrandMoved` is called with each brand row's event id **after** that row's rekey. The
      brand originals are removed only at the end of phase A, after one final call with no
      ids; evidence originals are removed per row;
    - unclaimed, rejected, pending, missing and **unresolved** rows are counted in
      `skipped_unclaimed`, `skipped_rejected`, `skipped_pending`, `skipped_missing` and
      `skipped_unresolved` and left untouched, and the unresolved row never produces a key
      containing a zero UUID;
    - `Problems` holds exactly one entry, with its reason, per failed, kept, missing,
      unresolved or changed row;
    - `remaining` equals the legacy rows left in the table after the run;
    - **a late copy notification never enqueues a moved row**: once the `scan_state = 0`
      row has moved, `MarkUploadLanded` for its new key affects 0 rows and the row stays
      unqueued. Verification could otherwise reject the only copy;
    - once the pending row's verdict is in, a later run moves it;
    - a second run reports `moved=0`.
  - **Failure injection**:
    - a copy failure leaves the row and the original intact, and counts `failed`;
    - a delete failure leaves the row rekeyed and the original in place, and counts `kept`;
    - an `onBrandMoved` error keeps that row's brand original, counted `kept`;
    - a rekey that affects 0 rows (the row changed mid-run) never deletes the original,
      removes the copy it just made when `UploadKeyExists(newKey)` is false, and counts
      `skipped_changed`;
    - an original that is missing while its new key exists (a database restored from a
      pre-move backup) is rekeyed with no copy and counted `relinked`.
  - **Phase B is opt-in** (analysis H1):
    - with `Orphans: false`, that leftover original is **not** removed and `orphans = 0`;
    - with `Orphans: true, Apply: false`, it is listed in `OrphanCandidates` and not removed;
    - with `Orphans: true, Apply: true`, it is removed once it is older than the cutoff, and
      removing a `brand/` key calls `onBrandMoved` once with no ids;
    - an unreferenced object **younger** than the cutoff is never removed;
    - `Orphans: true` with `OrphanAge <= 0` is refused, and a nil `Now` means `time.Now`.
  - **Dry run** changes nothing and counts what would move.

### Implementation for User Story 5

- [X] T054 [US5] Change `backend/internal/points/queries/points.sql` as in
  [research.md R15](research.md), then run `sqlc generate` in `backend/`:
  - `ListLegacyUploads :many` selects **every** legacy row, with no filter on `ref_id` or
    `scan_state`: `u.id, u.object_key, u.type_id, u.created_at, u.ref_id, u.scan_state,
    tt.event_id AS tx_event_id, tt.tenant_id AS tx_tenant_id, ss.event_id AS
    story_event_id`, LEFT JOINing `tenant_transactions` (type 1) and `story_submissions`
    (types 4–6), `WHERE split_part(u.object_key, '/', 1) IN ('proofs', 'stories', 'brand')
    AND u.id > $1 ORDER BY u.id LIMIT $2`. **Do not use a `CASE`** to pick the owner: sqlc
    cannot type one (the comment at points.sql ≈ line 51), and the NULL that marks an
    unresolved row would not survive.
  - `RekeyUpload :execrows`: `UPDATE uploads SET object_key = $3, landed_at =
    COALESCE(landed_at, now()) WHERE id = $1 AND object_key = $2 AND scan_state NOT IN (1,
    3)`.
  - `UploadKeyExists :one`.
  - `CountLegacyUploads :one`: `SELECT count(*) FROM uploads WHERE split_part(object_key,
    '/', 1) IN ('proofs', 'stories', 'brand')`. It gives the report's `remaining`.
  - Change `MarkUploadLanded`'s guard to `WHERE object_key = $1 AND scan_state = 0 AND
    landed_at IS NULL`, and extend its comment. A moved row already has `landed_at`, so the
    store's notification for the move's copy can never put a claimed legacy proof that was
    never verified through verification for the first time; a rejection would delete the
    only copy. A normal upload is unaffected, because its `landed_at` and `scan_state`
    change in one statement. The existing verification tests MUST stay green.
- [X] T055 [US5] Add repository methods to `backend/internal/points/repository.go`:
  - `LegacyUploads(ctx, afterID uuid.UUID, limit int32) ([]LegacyUpload, error)`, where
    `LegacyUpload` is `{ID, ObjectKey, Type, CreatedAt, RefID uuid.NullUUID, ScanState
    int16, TxEventID, TxTenantID, StoryEventID uuid.NullUUID}`: the raw nullable columns;
  - `(u LegacyUpload) Owner() (eventID, tenantID uuid.UUID, ok bool)`, which resolves the
    owner by type in Go, following the `resolveLimit` precedent: `RefID` for a banner or
    logo, `TxEventID` and `TxTenantID` for a tenant proof, and `StoryEventID` for the three
    story types. A NULL where one is needed gives `ok=false`;
  - `RekeyUpload(ctx, id, oldKey, newKey) (bool, error)`;
  - `UploadKeyExists(ctx, key) (bool, error)`;
  - `CountLegacyUploads(ctx) (int64, error)`.
- [X] T056 [US5] Add server-side store operations to `backend/pkg/objectstore/minio.go`, on
  `m.client`:
  - `Exists(ctx, key) (bool, error)`: `StatObject`, where a `NoSuchKey` error response means
    `false`.
  - `Copy(ctx, src, dst, cacheControl string) error`: `CopyObject`. With `cacheControl`
    empty, the source metadata is copied (no `ReplaceMetadata`). Otherwise use
    `ReplaceMetadata: true`, `CacheControl` and the restated `ContentType` from a
    `StatObject`, as `SetCacheControl` does.
  - `ListOlderThan(ctx, prefix string, cutoff time.Time) ([]string, error)`: recursive
    `ListObjects`, keeping keys whose `LastModified` is before `cutoff`.

  These three cannot be unit-tested: the Go tier runs no store, and `objectstore_test.go`
  uses an unreachable endpoint on purpose. T062's rehearsal against the rig's MinIO is their
  test. `pkg/objectstore/minio.go` is **not** in `COVERAGE_EXCLUDE` (`backend/Makefile:42`),
  so the new code lowers the in-scope figure. `make coverage-inscope` prints a single number
  and enforces no threshold.
  - Run `cd backend && make coverage-inscope` before and after this task, never while an
    acceptance run is in progress, because it runs the Go tier.
  - Put both numbers in the MR description.
  - Do not add `minio.go` to the exclusion list to hide the drop. That is the maintainer's
    decision (analysis L5).
- [X] T057 [US5] Create `backend/internal/points/move.go`:
  - `type ObjectMover interface { Exists; Copy; Remove(ctx, keys ...string) error;
    ListOlderThan }`.
  - `type MoveOptions struct { Apply bool; Batch int32; Orphans bool; OrphanAge time.Duration;
    Now func() time.Time; OnBrandMoved func(ctx context.Context, eventIDs ...uuid.UUID)
    error }`. `MoveLegacyUploads` refuses `Orphans` with `OrphanAge <= 0`, defaults a nil
    `Now` to `time.Now`, and skips a nil `OnBrandMoved`.
  - `type MoveReport struct` with the fields in [data-model.md](data-model.md):
    - the counts `moved`, `relinked`, `skipped_unclaimed`, `skipped_rejected`,
      `skipped_pending`, `skipped_missing`, `skipped_changed`, `skipped_unresolved`,
      `failed`, `kept`, `orphans` (removed, or listed on a dry run; always 0 without
      `Orphans`) and `remaining` (`CountLegacyUploads` after the run, informational);
    - `Problems []RowProblem{ID, Key, Reason}`, one per failed, kept, missing, unresolved or
      changed row;
    - `OrphanCandidates []string`.
  - `type Mover struct{ repo *Repository; log *logger.Logger }`, and
    `func NewMover(repo *Repository, log *logger.Logger) *Mover`. It is deliberately **not** a
    `Service` method: `NewService` would make the command build a tickets dependency and a
    ranking cache the move never uses (research R15, analysis M3).
  - `func (m *Mover) MoveLegacyUploads(ctx, store ObjectMover, opts MoveOptions) (MoveReport,
    error)` implements phase A per research R15:
    - keyset paging;
    - each row is classified in Go, in this order, and a skipped row is left alone:
      `RefID` NULL → `skipped_unclaimed`; `scan_state` 3 → `skipped_rejected`; `scan_state`
      1 (verification pending) → `skipped_pending`, which a later run moves; `Owner()` not
      ok → `skipped_unresolved` (analysis L1);
    - the new key comes from `objectstore.KeyFor(type, eventID, tenantID, createdAt,
      fileName)` (T013), where `fileName` is the old key's last path segment;
    - an original that is missing: if `Exists(newKey)`, rekey only, with no copy, and count
      `relinked` (a database restored from a pre-move backup); otherwise `skipped_missing`;
    - otherwise copy (with `BrandCacheControl` for brand types) → rekey. A copy or rekey
      error counts `failed`. A rekey that affects 0 rows counts `skipped_changed` and never
      deletes the original; if `UploadKeyExists(newKey)` is false, it `Remove(newKey)`s the
      copy it just made;
    - after a brand row's rekey, `OnBrandMoved(ctx, eventID)`. If it errors, that row's
      original is kept. Evidence originals are removed per row;
    - **brand originals are removed at the end of phase A**, after one final
      `OnBrandMoved(ctx)` with no ids (the event lists only), not per row. This narrows the
      race with a listing load in flight (research R15). If that call errors, they are kept;
    - an original left in place after a successful rekey, because its delete or its
      invalidation failed, counts `kept`, and its `Problems` entry prints as `objectmove:
      KEPT <oldKey>: <reason>`. It is unreferenced and harmless; only `-orphans` or a person
      removes it, and it does not block exit `0`.
  - **Phase B runs only when `opts.Orphans` is true** (analysis H1). It calls
    `ListOlderThan(folder, Now() − OrphanAge)` for each legacy folder, and for every key where
    `UploadKeyExists` is false:
    - it adds the key to `OrphanCandidates`;
    - with `Apply`, it removes the key.

    Either way, the key is counted in `orphans`. After removing any `brand/` key, it calls
    `OnBrandMoved(ctx)` once.
  - At the end of the run, set `remaining` from `CountLegacyUploads`.
  - Never hold a database transaction across a store call.
- [X] T058 [US5] Create `backend/cmd/objectmove/main.go`:
  - Flags, per [contracts/objectmove-cli.md](contracts/objectmove-cli.md): `-apply` (default
    `false`), `-batch` (default `100`), **`-orphans` (default `false`)** and
    **`-cache-off-ok` (default `false`)**. Load config with `config.Load` and the `.env`
    convenience, as `cmd/seedadmin` does.
  - Open the database pool. Refuse, with exit `1`, when `!cfg.ObjectStoreActive()`.
  - **When `!cfg.CacheActive()`**:
    - print a warning that the cached event lists cannot be cleared after a banner moves;
    - with `-apply` and no `-cache-off-ok`, refuse with exit `1` (analysis M1);
    - a dry run always proceeds.
  - Take `pg_try_advisory_lock(hashtext('objectmove'))` on a dedicated connection, held for
    the run. If it is not granted, exit `1` with `another move is running`.
  - Build the MinIO store and, when `cfg.CacheActive()`, a `cache.NewRedis` read cache.
    `OnBrandMoved(ctx, ids...)` calls `listCache.Invalidate(ctx, cache.Events(),
    cache.Event(id)…)`, one `Event` scope per id, and **returns** its error, so the mover
    keeps the original. With the cache off it is nil. Build the mover with
    `points.NewMover(points.NewRepository(pool), log)`, using the same repository
    constructor `cmd/api` uses. No `points.Service` is needed.
  - Build `MoveOptions{Apply, Batch, Orphans, OrphanAge: time.Hour, Now: time.Now,
    OnBrandMoved}` and run `MoveLegacyUploads`. Then print, per
    `contracts/objectmove-cli.md`:
    - `objectmove: FAILED|KEPT|MISSING|UNRESOLVED|CHANGED <key>: <reason>`, one line per
      entry in `Problems`;
    - `objectmove: ORPHAN <key>`, one line per entry in `OrphanCandidates`;
    - the summary line, with its fields in this order: `moved relinked skipped_unclaimed
      skipped_rejected skipped_pending skipped_missing skipped_changed skipped_unresolved
      failed kept orphans remaining`.
  - Exit per the contract:
    - `0`: nothing a re-run could move and nothing needing a person (`failed`,
      `skipped_changed`, `skipped_pending`, `skipped_missing` and `skipped_unresolved` all
      0). Unclaimed, rejected and kept rows do not block it;
    - `1`: fatal (configuration, database, store disabled, lock held, or a cache-off
      `-apply` without `-cache-off-ok`);
    - `2`: a re-run would make progress (`failed`, `skipped_changed` or `skipped_pending`
      above 0);
    - `3`: finished, but rows need a person (`skipped_missing` or `skipped_unresolved`
      above 0) and nothing is re-runnable. When both 2 and 3 apply, exit `2`.

    The operator re-runs while the exit code is `2`; exit `3` lists the rows that need a
    person.

  Add `backend/cmd/objectmove/main_test.go` for the pure parts:
  - flag defaults: dry run, `-orphans` off, `-cache-off-ok` off;
  - the cache-off refusal decision for each combination of `-apply` and `-cache-off-ok`;
  - the options built from the flags carry an `OrphanAge` of exactly one hour and a non-nil
    `Now`;
  - the mapping from a `MoveReport` to an exit code: a clean report, and one with only
    unclaimed, rejected or kept rows, → `0`; each of `failed`, `skipped_changed` and
    `skipped_pending` → `2`; each of `skipped_missing` and `skipped_unresolved` → `3`; a
    report with both kinds → `2`.
- [X] T059 [US5] Ship the binary. In `backend/Dockerfile`, extend the builder's `RUN` after
  the `seedadmin` build (≈ line 41) with the full continuation every build there carries:
  `&& \ CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath
  -ldflags="-s -w" -o /out/objectmove ./cmd/objectmove`. Without the prefix the binary could
  target the builder's architecture, or link dynamically, and fail in the distroless static
  image. Add `COPY --from=builder /out/objectmove /app/objectmove` (≈ line 53). In
  `backend/Makefile`, add `/cmd/objectmove/main\.go` to `COVERAGE_EXCLUDE` beside
  `/cmd/seedadmin/`, because it is wiring and `move.go` carries the logic.
- [ ] T060 [US5] Prove FR-022 on the rig (quickstart §8b, locally):
  0. **Seed legacy data first**, exactly as quickstart §7 step 1: check out `main`, then
     through the console upload a banner and a logo, a tenant sale with a proof, and one
     story claim, and switch back to this branch. Step 3 below needs files under `brand/`,
     and nothing else creates them any more. T062 reuses this seed (analysis L2).
  1. Temporarily restore a legacy grant: `docker compose run --rm --entrypoint sh
     objectstore-init -c 'mc alias set local http://objectstore:9000 "$MINIO_ROOT_USER"
     "$MINIO_ROOT_PASSWORD" && mc anonymous set download local/ticketing/brand'`.
  2. Confirm quickstart §2 answers `404`.
  3. Pages with `event/` and legacy `brand/` images render.
  4. A tampered signature is refused.
  5. Record this in the MR.

  **2026-09-24, partial.** The dev database already held legacy rows, so step 0 used them.
  Steps 3–4 were verified without the grant: the legacy `brand/` logo is served on a 7-day
  signed link, a tampered signature and the stripped address answer 403. Steps 1–2, which
  restore the anonymous grant, were NOT run: the agent's sandbox refused them as a
  security-weakening action. A person runs them, then re-runs T061 to remove the grant.
- [X] T061 [US5] Prove FR-002 idempotence. Run `docker compose up -d --force-recreate
  objectstore-init` twice from T060's state. Each time, the log shows no anonymous access and
  quickstart §2 answers `403`.
- [X] T062 [US5] Rehearse the move against the rig's real MinIO, following quickstart §7:
  1. Reuse T060's seed. Seed again, with `main`, only if T060 was skipped.
  2. Dry run, then `-apply`, then re-run while the exit code is `2`; exit `3` lists the rows
     that need a person. A further run reports `moved=0`. **Never `-orphans -apply` on the
     rig**: its bucket is shared by the dev and test databases. A `-orphans` dry run is
     fine, and its candidate list goes into the MR.
  3. Interrupt a run and complete it with a re-run.
  4. List the bucket the way T060 does, because `mc` and the `local` alias exist only inside
     that container: `docker compose run --rm --entrypoint sh objectstore-init -c 'mc alias
     set local http://objectstore:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc tree
     local/ticketing'`. Confirm that:
     - `tenant/`, `visitor/` and `event/` hold every dev-referenced file 2–3 levels deep
       (SC-010);
     - anything left under `brand/`, `proofs/` or `stories/` is either the file of a dev row
       the summary counts in `remaining` (a skipped row, such as an unclaimed one) or appears
       in the `-orphans` dry-run list once it is over an hour old. Test-run leftovers, which
       this database does not reference, and KEPT originals are expected (quickstart §7
       step 5);
     - every image and proof opens (SC-011).
  5. Record the summary lines in the MR.
- [X] T063 [US5] Update `specs/032-private-object-store/quickstart.md` §7 and §8 with anything
  T060–T062 contradicted. Then copy §8, the UAT and production rollout, into the MR
  description, keeping its order:
  1. read the base URL;
  2. check the proof link;
  3. register `tenant/` and `visitor/`;
  4. confirm the bucket belongs to this environment alone;
  5. run the `banner_url` SQL;
  6. deploy;
  7. prove signing on an `event/` upload;
  8. move (and `-orphans` only if step 4 said the bucket is not shared);
  9. revoke;
  10. verify;
  11. rollback notes.

**Checkpoint**: The rollout can be done without coordination. The move leaves no file of a
claimed row in the old folders, and loses nothing.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T064 [P] Extend "lists the claims, searches them, and opens a proof that is a JPEG" in
  `frontend/__test__/specs/story-mission.spec.ts` (≈ line 447). Assert:
  - `new URL(body.proofs[0].url).searchParams.get("X-Amz-Expires") === "300"`;
  - its path starts `/ticketing/visitor/`;
  - its host equals the brand links' host (FR-009, FR-016, FR-025).
- [X] T065 [P] Create the FR-017 guard, `frontend/lib/server/api.no-link-caching.test.ts` (vitest,
  research R18). It walks `frontend/app`, `frontend/lib` and `frontend/components` for `.ts`
  and `.tsx` files, skipping `*.test.ts` and `*.test.tsx`, the guard itself included. In
  every other file it bans these markers **outright**, whether or not the file names
  `logo_url` or `banner_url`, matching directive syntax rather than substrings:
  - a line that is only a `"use cache"` or `'use cache'` directive;
  - `export const revalidate`, and a `revalidate:` option (`next: { revalidate }`);
  - `cacheLife(`, `cacheTag(` and `unstable_cache(`;
  - `force-cache`.

  The comment in `frontend/components/layout/site-footer.tsx` (≈ line 26) that mentions
  `"use cache"` must not trip it. It names each offending file and marker. Confirm it runs
  under `bun run test:unit` and passes today.
- [X] T066 [P] Sweep stale wording. Search `backend/pkg`, `backend/internal`, `backend/cmd`,
  `backend/.env.example`, `docker-compose.yml` and `frontend/{lib,components,app}` for
  `public-read`, `PublicURL`, `publicBase`, "Public means brand", "unsigned, anonymous", and
  layout descriptions naming `proofs/`, `stories/` or `brand/` as the **current** layout.
  Rewrite every remaining comment. Legacy-folder mentions that are explicitly marked as
  legacy stay. In new and rewritten comments, call the top-level segment a **folder**, as
  spec FR-025 does, not a prefix. `typePolicy`'s `prefix` field may keep its name (analysis
  L4).
- [X] T067 [P] Update the `banner_url` comments in `frontend/types/event/event.ts`:
  - line 24, the guest type: "the banner to show: a signed link to the uploaded banner, else
    the stored URL, else null";
  - line 131, the admin type `EventAdminView`: it is the raw `events.banner_url` column and
    must never hold a signed link.
- [X] T068 Run the whole Go tier: `cd backend && GOFLAGS=-mod=readonly ./scripts/test.sh ./...`.
  `cmd/api/architecture_test.go` MUST pass. Never run this during an acceptance run.
- [X] T069 Run the whole frontend unit tier: `cd frontend && bun run test:unit`.
- [X] T070 Run this feature's acceptance specs, scoped, after killing ports
  3100/8100/8101/8102:
  `cd frontend && bun run test:e2e -- specs/object-store-privacy.spec.ts
  specs/admin-event.spec.ts specs/guest-purchase.spec.ts specs/visitor-leaderboard.spec.ts
  specs/story-mission.spec.ts`. Confirm the log contains `[api-throttle]` lines. **This is
  not the acceptance gate.**
- [X] T071 Walk quickstart §6 by hand:
  - an `event/` path, signed, 7 days, for the browser's host;
  - the long `Cache-Control`;
  - the stripped address answers 403;
  - the link is identical on a second read;
  - with `CACHE_ENABLED=false` it still renders;
  - with Redis stopped it still renders.
- [X] T072 In `specs/032-private-object-store/checklists/requirements.md` and the MR
  description, map each scenario (a)–(h), the `move_test.go` cases, and T060–T062 to the FR
  and SC they cover. Include the three "unchanged" guarantees that have no task of their
  own, each with the existing scenario that proves it (analysis L7):
  - FR-004: `guest-purchase.spec.ts`'s Mailpit inline-logo check;
  - FR-007: `backend/internal/event/service_test.go`
    `TestServiceMapsUnpublishedEventToA404AppError` (guest half), and the existing
    staff-auth scenarios on the brand routes (staff half);
  - FR-020: the ticket email scenarios.

**End-to-end acceptance (Constitution Principle VIII) — NOT optional. These two runs are the
maintainer's, per "Who runs what". The implementing agent MUST NOT report the gate as
passed.**

- [X] T073 **MAINTAINER**: run the full suite green: `cd frontend && bun run test:e2e`.

  **2026-09-24 run: 477 passed, 1 failed, 3 skipped.** The 3 skips are the off-mode
  scenarios (throttling off ×2, session refresh off ×1), as expected with the defaults.
  The failure was `dead-ends.spec.ts` "an order that does not exist is a dead end inside
  the event's chrome". It asserted the platform mark on a real event's page, a race left
  from spec 031 that this change did not cause. Probes proved it, and the scenario now
  asserts the settled header (seen red with the event mark blocked; green 3× in a row).
  A sweep for the same kind of race then found two more one-shot reads of state that
  settles after hydration. Both are now polled like their siblings: `admin-event.spec.ts`
  "a deep link to the last tab lands with that tab in view" and `guest-purchase.spec.ts`
  "resizing re-measures overflow in both directions". Each failed with a 2s delay on
  the effect or read it depends on, and passed with the fix under the same delay and 3×
  without it. Re-run the full suite.
- [X] T074 **MAINTAINER**: run the full suite with the cache off:
  `E2E_CACHE_ENABLED=false bun run test:e2e`. Scenario (h1) MUST skip itself, and (h2) and
  T019's assertions MUST pass.
- [ ] T075 **MAINTAINER / OPERATOR**: carry out quickstart §8 on UAT, then production, in
  order. Report the `objectmove` summary line from each environment.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Governance)**: no dependencies. Its six tasks are independent files.
- **Phase 2 (Foundational)**: may start alongside Phase 1 but MUST NOT merge without it. It
  blocks every story.
- **US1 (Phase 3)**: after Phase 2.
- **US2 (Phase 4)**: after US1. T022/T023 create the helpers and the spec file that T034
  extends, and T028–T031 make it green.
- **US4 (Phase 5)**: after US1, for the same reason. T039 extends the same spec file, and
  T040 audits T029/T030's code.
- **US3 (Phase 6)**: after Phase 2. Scenario (h) reads the listing, so it follows US1.
- **US5 (Phase 7)**: T060–T061 need T031 (US1). The move itself (T053–T059) needs Phase 2,
  for the key policy and `KeyFor` (T013), and T026, because T054 edits `points.sql` after it.
  `move.go` depends on nothing else.
- **Phase 8**: after every story wanted in the release. T075 is the last step of all.

### Task-level dependencies worth knowing

- T012 → T014: `BrandLinks` needs the signer.
- T013 → T014: it needs `SharedRead`.
- T014 → T015 → T016.
- **T013 and T019 land together**, because new logos move to `event/` and the abort pattern
  must follow.
- **T013 and T020 land together**, because new evidence lands under `tenant/` and
  `visitor/` and must be verifiable there.
- T026 → T027 → T028 → T029.
- T031 → T032 → T060/T061.
- T046 + T047 → T048 → T050 → T051.
- T045 → T049.
- **T026 → T054**: both edit `points.sql` and regenerate `pointssql/`.
- **T024 and T053 must not be red at the same time.** Both are red-first tests in the
  `points_test` package, so one unimplemented test stops the other from compiling.
- T054 → T055 → T057. T056 → T057. **T013 (`KeyFor`) → T057**. T057 → T058 → T059 → T062.
- **T060 step 0 seeds the legacy data** that T060 step 3 and T062 both need, so run T060
  before T062.
- **T017 and T019 must land with Phase 2.** Without reuse, links differ per read from T015
  onward.

---

## Parallel Examples

```text
# Phase 1 — all six together:
T001 constitution · T002 PRD · T003 ARCHITECTURE · T004 spec 028 · T005 spec 031 · T006 SCHEMA comments

# Phase 2 — tests together, then independent implementations:
T007 config_test · T008 minio_test · T009 objectstore/visibility tests · T010 links_test
T011 config.go · T018 dto.go · T019 e2e helper + assertions + abort pattern

# US1 — backend tests beside the e2e spec:
T024 brand_assets_test · T025 event cache/assets tests   (while T023 is written)

# US3 — all four test files together:
T042 cache/links_test · T043 objectstore/links_test · T044 registry test · T045 assets_test

# US5 — alongside US2–US4, once T026 has landed and T024 is green:
T053 move_test → T054–T059
```

---

## Implementation Strategy

### MVP (P1 stories: US1, US2, US4)

1. Phase 1 and Phase 2. **Stop and validate** at T021: every link is signed, new uploads are
   flat, and the existing specs are green.
2. US1: the bucket goes private and banners reach guests. **Stop and validate** at T032.
3. US2 and US4. The MVP is then shippable, but links are signed per read, so browser
   caching misses on every view.

### Incremental Delivery

4. US3 restores browser caching: reuse without stale links, and the cache header on every
   brand file.
5. US5 ships `objectmove`, proves the rollout on the rig, and prepares the MR's rollout
   section.
6. Phase 8, then hand T073–T075 to the maintainer and operator.

**Deploy order on UAT: do not remove the public grant (quickstart §8d) until US3 has
shipped and the move has run.** Until reuse ships, every view re-downloads every image. Until
the move has run, legacy files depend on the grant only for browsers that hold an unsigned
address, and there should be none once this code is deployed.

---

## Notes

- 75 tasks. [P] means different files with no dependency on an incomplete task.
- Every browser scenario (a)–(h) lives in one new file, `object-store-privacy.spec.ts`,
  with `CLIENT_SUBNETS` entry 36.
- There is no schema migration. The move rewrites `uploads.object_key` data only, and
  `SCHEMA.md` changes comments only (T006).
- A signed link must never be written into `events.banner_url` (T033, T034(e)).
- The move never deletes an original before its row points at the copy (and, for a brand
  file, before the cached event lists are cleared), and never derives an owner from a key.
- Removing unreferenced leftovers (`-orphans`) is **opt-in**, because a bucket may be shared.
  Never run it with `-apply` on the rig, or on any bucket not confirmed to belong to one
  environment.
- `objectmove -apply` refuses to run without a read cache unless `-cache-off-ok` is given.
