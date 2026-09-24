# Implementation Plan: A Private Object Store — Every Image Read Through a Signed Link

**Branch**: `032-private-object-store` (git: `fix/presign`) | **Date**: 2026-09-24 (re-planned the same day) | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/032-private-object-store/spec.md`

## Summary

Every image a browser reads from the object store becomes a signed link, and the bucket's
anonymous-read grant is removed so no folder is public. The bucket is also flattened: files
move to `tenant/`, `visitor/` and `event/`, each with one date folder.

**Signing and reuse**
- Only brand images (banner and logo) are unsigned today, so they are what changes. Proof
  and story reads are already signed.
- Brand links are signed by a second minio-go client aimed at the browser-facing store
  address. Signing is local HMAC with no network (research R1).
- Links are reused through Redis for 6 of their 7 days, keyed by object key, so a browser
  keeps hitting its own cache (R3).
- Correctness is checked on every read. On a miss, a stale entry that is still in Redis is
  **overwritten, never served** (the H1 fix).
- Brand files finally receive their long `Cache-Control`. It is set when an admin saves
  them, because today it is never set at all (R21).

**Uploaded banners**
- They reach guest pages (spec 028 FR-063). The cached listing carries banner *keys*, and
  the links are attached after the cache read (R5).
- The Super Admin form previews the uploaded banner (R6).

**Folder layout** (FR-025)
- New uploads go to `tenant/<event>/<tenant>/<date>/`, `visitor/<event>/<date>/` and
  `event/<event>/<date>/`, using the UTC date (R13).
- Legacy folders stay readable until the move is done (R14).
- Story claims accept `visitor/<event>/` and, until the move is done, the legacy
  `stories/<event>/` (`ClaimStoryUpload`; done during implementation, R13).

**The move** (FR-026)
- A new operator command, `objectmove`. It is dry-run by default and re-runnable. For each
  file it copies, rekeys the row, then deletes the original. A brand row's rekey is
  followed by invalidating that event's listing cache. Brand originals are deleted only at
  the end of the pass, after one final invalidation, and one whose invalidation failed is
  kept (R15).
- It lists every legacy row and classifies each in Go. Unclaimed, rejected, scan-pending
  and unresolved-owner rows are skipped and counted; a later run moves a pending row once
  its verdict is in.
- It exits 2 while a re-run would make progress and 3 when the rows left need a person
  (a missing original, an unresolved owner) (R15).
- Its logic is `points.Mover` (built from the repository and a logger), and it builds paths
  with the same `objectstore.KeyFor` that new uploads use.
- Removing originals that no row references is **opt-in** (`-orphans`), because a bucket may
  be shared.
- `-apply` is refused without a read cache unless `-cache-off-ok` is given.
- Upload notifications gain `tenant/` and `visitor/` (R16). The rekey sets `landed_at`, and
  `MarkUploadLanded` only marks a row that has not landed, so the copy's notification never
  sends a moved row through verification for the first time (R15).

**Governance**: the constitution goes to 11.0.0 (MAJOR).
- It withdraws the public-read prefix.
- It amends Principle VII to admit the `brand_links` surface. The amendment says explicitly
  that the value is shared-infrastructure data, not a domain DTO (C1).
- It amends Principle X to admit a reusable signed read link for brand objects, and to
  separate the bounds on an upload credential from those on a read credential (M5).

## Technical Context

**Language/Version**: Go 1.26.5 (backend); TypeScript on Bun, Next.js 16.3.3, React 19.2.4 (frontend)

**Primary Dependencies**:
- `minio-go/v7` v7.3.0: `PresignedGetObject`, `CopyObject`, `StatObject`, `ListObjects`,
  with the region pinned.
- `go-redis/v9` v9.22.0, behind `pkg/cache`.
- `pgx/v5` with `sqlc`, and Echo.
- Playwright ^1.62.1.

**Storage**:
- PostgreSQL: `uploads` has its `object_key` rewritten once by the move. There is no schema
  migration.
- Redis read-cache connection: the new `brand_links` surface.
- An S3-compatible object store: MinIO locally, `storage-hwc-api.manjo.co.id` on UAT.

**Testing**:
- `backend/scripts/test.sh`: Go unit and database-backed tests. It runs no object store, so
  the move is tested with an in-memory store.
- `bun run test:unit` for the frontend.
- The Playwright acceptance suite (Principle VIII), running only this feature's specs.
- A quickstart §7 rehearsal of the move against the rig's real MinIO.

**Target Platform**:
- Linux containers: the API, Next.js, and the new `objectmove` binary in the API image.
- Browsers fetch images directly from the store.

**Project Type**: web application (Go API and Next.js frontend) plus one operator command

**Performance Goals**:
- **Listing**: zero added database reads on a cache hit, plus one `MGET`. On a miss, one
  added indexed query.
- **Detail**: one added indexed read and one `MGET`.
- **Signing**: microseconds, no I/O.
- **Save**: one extra server-side copy onto itself (the header), after the commit.
- **Move**: about four store round trips per file, sequential. UAT volume is small; nothing
  here needs parallelism.

**Constraints**:
- No store or cache call inside a transaction (Principles IV, VII).
- A signature covers `Host`.
- A link lives at most 7 days.
- The object key never reaches the wire.
- `events.banner_url` never receives a signed link.
- The move never deletes an original before its row points at the copy.
- The move never rekeys a row whose scan is pending or rejected.
- The move never derives an owner from a key (spec 028 FR-094).

**Scale/Scope**:
- Tens to hundreds of events, and two brand objects per event.
- The existing file count on UAT is not known from here. The dry run reports it before
  anything is written.

No NEEDS CLARIFICATION remain.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution **10.0.0**. This feature **requires amendments**, listed under Complexity
Tracking and in the spec's Governance Amendments. The gate passes because each deviation is
justified here and lands as an amendment in the same change.

| Principle | Verdict | Notes |
|---|---|---|
| I. Modular Monolith | ✅ | Signing, reuse and store operations live in `pkg/objectstore` (shared infrastructure). Brand resolution stays in `event`. The move's logic lives in `points`, which owns `uploads`. `cmd/objectmove` only wires them. |
| II. Domain Isolation | ✅ | The listing reaches `uploads` through the `BrandAssets.CurrentMany` port. The move joins `uploads`, `tenant_transactions` and `story_submissions`, all tables of the **points** domain. The move clears the event lists through `pkg/cache` scopes, never by importing `event`. `architecture_test.go` is unchanged. |
| III. DTO Isolation | ✅ | Wire field names are unchanged. The object key is never serialised to a response. |
| IV. Transactional Integrity | ✅ | Signing makes no network call. The move's rekey is a single auto-committed statement with no store call inside it. The header on save is set after `Replace` commits. |
| V. Payment Gateway Abstraction | n/a | |
| VI. Guest-First Scope Discipline | ✅ | No new infrastructure. `objectmove` is a binary in the existing image, like `seedadmin`, not a service. |
| **VII. Cache as Disposable Accelerator** | ⚠️ **amend** | New surface `brand_links`: single-record, correctness checked at read, TTL only evicts. **The amendment states that its value is shared-infrastructure data, not a domain DTO (C1).** The move invalidates `Events()` and `Event(id)` for every brand row it rekeys, the "every committed write that changes cached data" rule, and `Events()` once more before it deletes the brand originals and after phase B removes any `brand/` file. |
| VIII. Acceptance Coverage | ✅ | See the checklist below. The move is an operator command, and its written justification and coverage are in the spec's Acceptance Coverage. |
| IX. Throttling | ✅ | No new endpoint. The new spec file gets its own `CLIENT_SUBNETS` entry (36). |
| **X. Frontend Rendering & Data Boundary** | ⚠️ **amend** | Admits a brand read link reused across viewers. **It also separates the bounds: an upload credential gets one key, one content type and one size; a read credential gets one key, `GET` only, and a time limit (M5).** |
| XI. Points ledger | ✅ | The move rewrites `uploads` rows only. The ledger, transactions and submissions are read, never written. |
| XII, XIII | n/a | |
| **Tech Stack, "Object storage, admitted narrowly"** | ⚠️ **amend** | Withdraw the public-read prefix. MAJOR, because the current brand prefix becomes non-compliant. |
| Repo rule: `SCHEMA.md` with any migration | ✅ | There is no schema migration; the move rewrites data, not DDL. Two layout *comments* in `SCHEMA.md` are updated. |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Touches covered flows?** Yes. The guest header, the listing and detail, the
      leaderboard and mission, the admin console, and the cached `events_public` surface.
      These specs must change or be re-confirmed:
      - `guest-purchase.spec.ts`: the abort pattern `**/ticketing/brand/**` MUST become
        `**/ticketing/event/**` (R17). Otherwise the scenario tests nothing.
      - `admin-event.spec.ts`: the byte-for-byte logo read MUST pass **unmodified**.
      - `visitor-leaderboard.spec.ts` and `story-mission.spec.ts`: the logo renders.
        `story-mission.spec.ts`'s claim scenario also passes with a proof under `visitor/`.
      - Three exact-URL assertions MUST change (`guest-purchase.spec.ts:2192,2197`,
        `story-mission.spec.ts:607`, `visitor-leaderboard.spec.ts:1074`). They compare the
        rendered `src` to the URL returned by the upload's `PUT`. With the cache off every
        read signs afresh, so they would fail on the maintainer's cache-off run. They are
        rewritten to compare the **object address** (origin plus path) and to assert that
        the `src` is signed.
- [x] **New user-visible flow?** Yes: uploaded banners on guest pages, and the Super Admin
      preview. They are covered by `specs/object-store-privacy.spec.ts`, whose scenarios
      include:
      - an unsigned read refused;
      - a signed, 7-day link that loads **from `event/`**;
      - link reuse;
      - banner resolution order;
      - the form preview;
      - an outage.

      The move is an operator command, justified in the spec and covered by a Go test plus
      the quickstart §7 rehearsal.
- [x] **Bugfix in a covered flow?** Yes, FR-063. "The uploaded banner shows on the listing"
      and "an unsigned request is refused" MUST be seen red first.
- [x] **Behaviour under `E2E_CACHE_ENABLED=false`?** Yes. The reuse scenario skips itself,
      and every other scenario MUST pass in both modes. The both-modes whole-suite run is
      the maintainer's.

**Post-design re-check (after Phase 1)**: unchanged. The re-plan adds:
- one binary in the existing image;
- five points-domain queries, and two changed guards (`ClaimStoryUpload`,
  `MarkUploadLanded`);
- three store operations;
- two notification rules;
- one frontend guard test.

None of these crosses a domain, adds a route, or does I/O inside a transaction.

✅ **Gate passes, conditional on the amendments, including the C1 and M5 clauses, landing in
the same change.**

## Project Structure

### Documentation (this feature)

```text
specs/032-private-object-store/
├── plan.md              # this file
├── research.md          # R1–R12, plus the re-plan's R13–R21
├── data-model.md
├── quickstart.md        # run guide, move rehearsal, UAT rollout
├── contracts/
│   ├── http-payloads.md
│   ├── signed-links.md
│   ├── object-layout.md    # NEW: key grammar, legacy folders, notifications
│   └── objectmove-cli.md   # NEW: the move command's interface
├── checklists/requirements.md
└── tasks.md             # T001–T075
```

### Source Code (repository root)

```text
backend/
├── pkg/objectstore/
│   ├── minio.go            # signer client (browser host, path-style, trailing "/" ok); PresignRead → signer;
│   │                       # − PublicURL; + Exists, Copy(src,dst,cacheControl), ListOlderThan
│   ├── objectstore.go      # − PublicURL; PublicRead → SharedRead; typePolicy → tenant/visitor/event;
│   │                       # + KeyFor (the one FR-025 builder; ObjectKey calls it), UTC date; + legacyFolders, IsLegacyKey
│   ├── links.go            # NEW  BrandLinks (brand-only; reuse; read check; overwrite-stale write rule)
│   └── *_test.go           # minio_test (NEW), links_test (NEW), objectstore_test, visibility_test
├── pkg/cache/
│   ├── links.go            # NEW  Links: GetMany (MGET), PutIfAbsent (SET NX + GET), Put (SET PX), NoOp
│   └── surfaces.go         # + FamilyBrandLinks
├── pkg/config/config.go    # + BRAND_LINK_TTL / _REUSE; base-URL shape validation
├── cmd/api/
│   ├── main.go             # signer + links cache → BrandLinks → event service
│   └── adapters.go         # eventBrandAssetsAdapter + CurrentMany
├── cmd/objectmove/         # NEW  main.go (flags, lock, wiring, report, exit codes) + main_test.go
├── internal/points/
│   ├── queries/points.sql  # + GetBrandAssetsForRefs, ListLegacyUploads, RekeyUpload, UploadKeyExists,
│   │                       # CountLegacyUploads; MarkUploadLanded + `landed_at IS NULL`;
│   │                       # ClaimStoryUpload accepts visitor/ and stories/ (done) (→ sqlc)
│   ├── brand_assets.go     # + BrandAssetsFor (batch)
│   ├── move.go             # NEW  Mover (NewMover(repo, log)), MoveLegacyUploads (phase A; opt-in phase B), MoveReport, ObjectMover port
│   ├── move_test.go        # NEW  database-backed, in-memory store
│   └── verify.go           # PublicRead → SharedRead
├── internal/event/
│   ├── assets.go           # BrandAssets + CurrentMany; BrandAssetURL → BrandLinks; SaveBrandAsset sets Cache-Control
│   ├── service.go          # listing catalogEntry + one Links call; detail banner resolution
│   └── dto.go
├── Dockerfile              # build + copy /app/objectmove beside seedadmin
└── .env.example

frontend/
├── app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx  # + banner preview fetch → EventDetailsTab
├── components/super-admin/event/event-details-tab.tsx             # + bannerPreviewUrl, forwarded to EventForm
├── components/super-admin/event/event-form.tsx                    # + bannerPreviewUrl (display only)
├── lib/server/api.no-link-caching.test.ts                         # NEW  FR-017 guard: cache directives banned
│                                                                  # in app/, lib/, components/ (research R18)
└── __test__/
    ├── specs/object-store-privacy.spec.ts   # NEW
    ├── specs/guest-purchase.spec.ts         # abort pattern → event/; object-address assertions
    ├── specs/story-mission.spec.ts          # object-address assertion; proof link 300 s
    ├── specs/visitor-leaderboard.spec.ts    # object-address assertion
    └── support/{api.ts,env.ts}              # attachBrandAsset, bannerUrl option (string | null),
                                             # guideline helper (admin API), CLIENT_SUBNETS 36

docker-compose.yml          # objectstore-init: `mc anonymous set none`; + notifications tenant/ visitor/; comments

.specify/memory/constitution.md   # 11.0.0: Tech Stack; VII (+ C1 clause); X (+ M5 clause); Sync Impact Report
PRD.md · ARCHITECTURE.md          # object storage, brand_links, folder layout, the move
SCHEMA.md                         # comments at ≈1372 and ≈1396 only
specs/028-…/spec.md · specs/031-…/spec.md   # FR-061; FR-001, FR-018, SC-007
```

**Structure Decision**: The existing web-application layout, plus a second command beside
`cmd/seedadmin`. The move's logic sits in the domain that owns its data. The command is
wiring only.

## Complexity Tracking

| Deviation | Why needed | Simpler alternative rejected because |
|---|---|---|
| **Principle VII**: admit `brand_links`, a single-record surface whose entries go stale by time, and whose value is not a domain DTO | Without a stable link, every view re-downloads every image (up to 5 MB a logo), which undoes spec 031 SC-007. The user asked for Redis. | **Sign per read**: breaks browser caching. **Deterministic time-bucketed signing**: needs a second SigV4 implementation (R2). **Reuse inside the event domain** to get a "domain DTO": storage mechanics in a domain, duplicated by the next consumer (R19). |
| **Principle X**: a brand read link served to many viewers for up to its reuse window; upload and read bounds separated | It follows directly from the row above. The separation also makes existing proof links unambiguously compliant. | **Per-operation minting**: the same cost as signing per read. |
| **Tech Stack**: withdraw the public-read prefix | This is the feature. | — |
| **A data move over payment evidence** (not a constitution deviation, but a risk) | The user asked for existing files to move, not just new uploads (clarification 2026-09-24). | **Leave old files in place**: old deep folders stay forever, and the code keeps two layouts indefinitely. **Parse owners from keys**: contradicts spec 028 FR-094. The chosen design never deletes before the row points at the copy, is dry-run by default, and is re-runnable. It never removes an unreferenced file unless `-orphans` is given, because a shared bucket would make "unreferenced here" mean "needed elsewhere". It refuses `-apply` without a cache, and keeps a brand original whose invalidation failed, so a cached listing does not name a deleted banner; the residual race with a listing load in flight is bounded by `CACHE_TTL` (R15). |
