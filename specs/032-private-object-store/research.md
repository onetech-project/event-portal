# Research: A Private Object Store

Phase 0 of [plan.md](plan.md). Each entry below is a decision the plan builds on. Where
this document states a fact about the codebase, it was verified by reading the named file
on 2026-09-24. Nothing here is recalled from memory.

---

## R1. Signing a link for the address the browser uses

**Decision**: Build a second minio-go client, used **only** to sign GET links. Its
endpoint is the browser-facing store address (`OBJECTSTORE_PUBLIC_BASE_URL`, which falls
back to the dial endpoint as it does today). It uses the same keys and region, and
`BucketLookupPath`. Every GET link — brand, proof and story — is signed by it. Upload POST
credentials stay on the dial client.

**Rationale**:
- A SigV4 query signature covers the `Host` header, so a link cannot be re-hosted after
  signing. It has to be signed for the browser's host in the first place.
- Today `PresignRead` signs with `m.client`, which dials `OBJECTSTORE_ENDPOINT`
  (`backend/pkg/objectstore/minio.go`). Under the default compose stack that endpoint is
  `objectstore:9000`, which no browser can resolve (`docker-compose.yml`, the api
  service's comments). Brand images work there today only because they are unsigned and
  use `publicBase` instead.
- The signing client never dials:
  - `presignURL` → `newRequest` → `getBucketLocation`, which returns at once when
    `c.region != ""` (`minio-go/v7@v7.3.0/bucket-cache.go:49`). Signing is HMAC and
    nothing else, so it cannot fail because the store is down, and it is safe anywhere.
  - A signer pointed at a host the API itself cannot reach is therefore fine.
- Path-style lookup is set explicitly, so the signed URL has the same
  `base/bucket/key` shape `PublicURL` builds today. With the default `BucketLookupAuto`,
  minio-go might choose virtual-host style for some domains.
- When `OBJECTSTORE_PUBLIC_BASE_URL` is empty, the signer's host equals the dial host, so
  proof and story links come out identical to today's. That is why moving them to the
  signer changes nothing in any deployment where they already work.

**Constraint introduced**: the base URL must be `http(s)://host[:port]`, with a path of
either nothing or a single trailing `/`, and no query or fragment. minio-go's endpoint takes
no path, and a path-prefixed reverse proxy would be signed wrongly without anyone noticing.

The trailing `/` is **accepted and trimmed**, as `New` already trims it today
(`strings.TrimSuffix(opts.PublicBase, "/")`). Refusing it would take down a deployment
whose value was valid yesterday, and UAT's value is not known from here.

Config validation refuses startup on any other shape, and only when the store is active.
That matches the codebase's existing rule for malformed settings of soft dependencies
(`CACHE_TTL must be positive` refuses startup even though the cache is optional). A
malformed value is a deploy-time mistake, not a runtime outage. quickstart §8a step 1 reads
UAT's actual value **before** deploying, so this can never surprise a rollout.
*(Revised at the 2026-09-24 re-plan: analysis finding M4.)*

**Alternatives considered**:
- *Rewrite the host of a link signed for the dial endpoint.* This breaks the signature.
- *Keep one client and require the dial endpoint to be browser-reachable.* This breaks
  brand images under the default compose stack, which works today.
- *Move upload credentials to the signer too.* A POST policy signature does not cover the
  host, so it could, but spec 032 puts uploads out of scope. Noted for whoever next touches
  uploads.

---

## R2. Why the links go through Redis rather than being made deterministic

**Decision**: Reuse links through the cache, as the spec requires (FR-012 to FR-014).

**Rationale**: The user asked for it, and the spec was accepted with it. The research
below records the one alternative that would have avoided the cache, so the choice is an
informed one.

**Alternative considered: time-bucketed deterministic signing.** Every instance signs with
a signing time rounded down to the start of the current 6-day window. The same object then
gets the byte-identical link on every instance, with no cache at all. That would make
reuse independent of the cache's kill switch and remove the Principle VII amendment.

It is **rejected**, for two reasons:
- minio-go reads the wall clock inside the signer. `PreSignV4` does `t := time.Now().UTC()`
  (`minio-go/v7@v7.3.0/pkg/signer/request-signature-v4.go:217`), and no public API accepts
  a signing time. Doing this would need either a second SigV4 implementation in this
  repository or a new SDK dependency such as `aws-sdk-go-v2`'s signer, whose `PresignHTTP`
  does accept one. Hand-written signing code is exactly the kind of thing that passes every
  test against one store and fails against another.
- It departs from what was asked for.

If the cache-off mode's loss of reuse ever matters, this is the way back.

---

## R3. What the cache holds, and how it stays correct

**Decision**: A new cache interface, `cache.Links`, separate from `cache.Lists` in the way
`cache.Ranking` already is. It uses the **read-cache** connection (`REDIS_URL`, database
0 in dev and 2 on the rig), never the ranking database.

| Operation | Redis | Notes |
|---|---|---|
| `GetMany(ctx, keys)` | one `MGET` | the listing reads every card's link in one round trip (FR-021a) |
| `PutIfAbsent(ctx, key, link, ttl)` | `SET NX PX`, then `GET` if NX lost | concurrent misses on different instances converge on ONE link |
| `Put(ctx, key, link, ttl)` | `SET PX` | replaces an entry that is present but below the minimum life |

- **Entry**: key `link:<objectKey>`; value JSON `{"url": "...", "expires_at": "RFC3339"}`.
- **The write rule, per key, on a miss** (revised at the 2026-09-24 re-plan: analysis
  finding H1):
  1. Sign a fresh link.
  2. `PutIfAbsent`. If it wins, serve the fresh link.
  3. If it loses, it returns the entry that beat it. Serve **that** entry only if it
     passes the same read-time check (`expires_at − now ≥ minimum remaining life`).
  4. Otherwise, `Put` the fresh link over it and serve the fresh one.

  **Why step 3's check is needed.** An entry a reader judged too old is usually still in
  Redis, because its eviction was computed from the *writer's* clock. So `SET NX` fails
  against it whenever the reader's clock runs even slightly ahead of the writer's.
  Without the check, the reader would serve exactly the link it had just rejected, with
  less than a day left. That breaks SC-006, and it happens every time clocks differ, not
  only in rare races. The first design had this bug.
- **Correctness is checked at read time, not left to the TTL.** An entry is served only if
  `expires_at − now ≥ minimum remaining life` (1 day). Otherwise it is treated as a miss,
  and a fresh link is signed and put. The Redis TTL is set to
  `expires_at − minimum remaining life − now`, which is 6 days, and it serves only to evict
  entries nobody reads again. This keeps the letter of Principle VII's rule that "a TTL is a
  backstop". What the amendment still has to admit is that the surface is a single-record
  entry, and that its staleness comes from time rather than from a write.
- **No invalidation, ever.** Keys are unique per upload (`ObjectKey` appends a UUID). A
  replaced asset is a new key, and the old entry is never asked for again. The lookup of
  which key is an event's current asset stays in PostgreSQL (spec 031 FR-003).
- **Fail open**: any Redis error is a miss, so the link is signed fresh and the read
  succeeds. Kill switch: `NoOp` links cache when `CacheActive()` is false, which means
  signing per read.
- **Refused inside a transaction**, like `Through` (`db.InTransaction`). No brand read runs
  inside one, but the rule is enforced rather than assumed.
- **`Trusted()` does not apply.** It goes false after a failed *invalidation*, and this
  surface is never invalidated.
- **Metrics**: `FamilyBrandLinks` is added to the closed family registry
  (`pkg/cache/surfaces.go`) with a comment naming the amendment, so hit, miss and bypass
  appear on the existing counters.

**Alternatives considered**:
- *Key by event.* Every brand write would then need to invalidate, which is a new
  invalidation path for no benefit.
- *Store the link inside the cached event list.* The list's lifetime, which is
  event-invalidated with a 10-minute backstop, would then govern a link's expiry. FR-015
  forbids it.
- *Plain `SET` with last writer wins.* Two instances missing at once would hand out two
  different links for a moment, and viewers of each would download the image once more.
  `SET NX` costs one extra `GET` on a lost race only.
- *An atomic Lua script (check expiry and set, in one step).* This is correct too, but it
  adds a script to maintain and test for a race whose worst case is one extra image
  download. The three-step rule above is correct without it.
- *Singleflight in-process.* It helps within one instance only, and `SET NX` already
  covers the case across instances.

---

## R4. Where signing and reuse live

**Decision**: A new `objectstore.BrandLinks` type in `pkg/objectstore/links.go`. It
composes the signer (R1), a `cache.Links` (R3), the lifetime and the reuse window, and a
clock. It is the **one** place a brand link is produced (FR-005):

- `Link(ctx, objectKey) (url string, ok bool, err error)` is used for a single asset. `ok`
  is false, with no error, for a key that is not a brand asset.
- `Links(ctx, objectKeys) (map[string]string, error)` is used for a listing page. It
  returns partial results plus a joined error: a key that could not be signed is absent
  from the map, and the caller shows no image for it and logs (FR-011).
- It **refuses any key whose prefix is not a brand prefix** (FR-006), using the existing
  `VisibilityOfKey`, which reads the key's prefix exactly as `PublicURL` does today.
- `NewBrandLinks(signer, links cache.Links, ttl, reuse, now)` takes the cache from the
  start. A nil cache signs per read, which is how `cmd/api` first wires it (T016 passes
  nil); reuse (T048) arrives without changing the signature.

The event domain receives it through its existing `WithBrandAssets` wiring, and
`BrandAssetURL` swaps `PublicURL` for `BrandLinks.Link`. Nothing else in the product
signs a brand link.

**`PublicURL` is deleted** from the `Proofs` interface, from `MinIO` and from `NoOp`.
Once nothing may build an unsigned address, the compiler is what proves nothing does.

**The `Visibility` enum**: `PublicRead` is renamed `SharedRead`, documented as *"readable
by any viewer of a surface that shows it, through a reusable signed link"*. `Private`
keeps its meaning, documented as *"signed per read, for one member of staff, never
reused"*. The type-to-policy map stays the only place a type's treatment is decided, and
the `visibility_test.go` sweep keeps pinning it.

**Rationale**: Reuse, signing and the brand-only check are storage infrastructure, and
`pkg/objectstore` is shared infrastructure under Principle I. Putting them there keeps the
event domain ignorant of how a link is made. The cache still arrives by injection, as
Principle VII requires.

---

## R5. Uploaded banners on the listing without a read per card

**Decision**:
- A new sqlc query in the points domain, which owns `uploads`:

  ```sql
  -- name: GetBrandAssetsForRefs :many
  SELECT ref_id, object_key FROM uploads
  WHERE type_id = $1 AND ref_id = ANY($2::uuid[]);
  ```

  It is served by the existing `idx_uploads_type_ref (type_id, ref_id)`. `uploads_one_live_brand_asset`
  guarantees at most one row per `(type, ref)`.
- It is exposed through a new method on the event domain's existing `BrandAssets` port,
  `CurrentMany(ctx, kind, eventIDs) (map[uuid.UUID]string, error)`, and satisfied by
  `eventBrandAssetsAdapter` in `cmd/api/adapters.go` (Principle II).
- It is called **inside the cached loader** of `ListPublishedEvents`. The banner key
  therefore rides in the cached entry, and a cache hit costs no database read at all.

**The cached entry's shape**: `cache.Through` JSON-encodes whatever type it is given. A
field tagged `json:"-"` would therefore drop the key from the cache too, not just from the
wire. The cached type becomes an internal struct that **embeds** `EventSummary` and adds
`BannerKey string \`json:"banner_key,omitempty"\``. Embedding flattens on encode, which
gives compatibility in both directions during a rolling deploy:
- An old entry (a plain `EventSummary` array) decodes into the new type with an empty
  `BannerKey`, so that card shows `banner_url`, as today, until the next invalidation or
  the 10-minute `CACHE_TTL` backstop.
- A new entry read by an old instance decodes into `[]EventSummary` and the unknown field is
  ignored.

A non-embedded wrapper (`{"summary": {...}, "banner_key": ...}`) would decode an old entry
**successfully into zero values** and serve a listing of blank events. `Through` treats only
a decode *error* as a miss. This is recorded because it is the trap the obvious design walks
into.

**Invalidation is already in place**: `SaveBrandAsset` calls
`cache.InvalidateAfterCommit(ctx, s.cache, cache.Events(), cache.Event(eventID))`
(`backend/internal/event/assets.go`) on every brand write, from both the Admin and the Super
Admin route. So the banner key inside the cached list is kept correct by a write, as
Principle VII requires, and FR-015 permits it.

**A pre-existing gap, deliberately not widened or fixed here**: a brand upload that fails
verification has its object removed and its row kept, with `ref_id` still set
(`backend/internal/points/verify.go`, "A rejection REMOVES the object and keeps the row").
`BrandAssetFor` does not filter on `scan_state`, so today such a logo resolves to an address
that 404s. The new batch query matches `BrandAssetFor`'s behaviour exactly rather than
quietly diverging from it. That way the listing and the detail page cannot disagree about
the same event. Filtering `scan_state <> 3` in both is a separate fix.

**After the cache read**, `ListPublishedEvents` collects the non-empty banner keys, makes one
`BrandLinks.Links` call (one `MGET`, plus signatures for any misses), and maps each entry to
the wire `EventSummary`. `BannerURL` becomes the signed link when a key exists and the link
was produced, and `banner_url` otherwise (FR-021).

**Alternatives considered**:
- *Join `uploads` in the event list query.* This crosses a domain's tables. Principle II
  forbids cross-domain joins for writes only, but ARCHITECTURE.md and every precedent here
  route reads through ports, and `cmd/api/architecture_test.go` enforces the imports.
- *Batch lookup after the cache read, on every request.* This puts a database read on every
  cache hit of the highest-volume read in the product.
- *Denormalise into `events.banner_object_key`.* That column exists and nothing writes it.
  Spec 031 declined the same idea for the logo: two places that can disagree.

---

## R6. The event detail page and the Super Admin preview

- **Detail**: `GetPublishedEventBySlug` already resolves the logo per read, uncached. It
  gains the banner by the same route: `BrandAssetURL(ctx, id, TypeEventBanner)`, then the
  `banner_url` column as fallback. That is one more indexed read per detail request, on a
  path that is deliberately uncached. The venue guidelines card reads the same `EventDetail`,
  so it needs no change of its own.
- **Leaderboard**: `pointsEventAdapter` keeps resolving the logo only. The board draws no
  banner.
- **Super Admin form (FR-021b)**: `app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx`
  already fetches `/super-admin/events/{id}/brand/logo`. It also fetches `.../brand/banner`,
  which exists and is exercised by `admin-event.spec.ts`. The page renders
  `EventDetailsTab` (`components/super-admin/event/event-details-tab.tsx`), and that
  component renders `EventForm`. So the page passes the result to `EventDetailsTab`, which
  forwards it to `EventForm` as a display-only `bannerPreviewUrl`. `ImageDropzone` renders
  `bannerPreviewUrl ?? event.banner_url`.
  - **The form's `bannerUrl` VALUE is not touched.** It round-trips the text column on save,
    and a signed link must never be written into `events.banner_url`. If it were, the column
    would hold an address that dies in 7 days.
- **Admin DTOs are unchanged.** `EventAdminView.banner_url` stays the raw column for the
  same reason.

---

## R7. How the guest pages render, and what the frontend must change

Verified: `event-grid.tsx`, `event-detail-view.tsx`, `venue-guidelines-card.tsx` and
`event-mark.tsx` all render a plain `<img src=...>`. None goes through `next/image`, so no
image optimizer, `remotePatterns` or build-time configuration is involved. Spec 031's
research already explains why that must stay so.

**Decision**: The guest pages need **no code change**. `banner_url` on the guest
`EventSummary` and `EventDetail` changes meaning from "the text column" to "the banner to
show", and the components already render exactly that. The only frontend change is R6's
Super Admin preview.

---

## R8. Settings

| Variable | Default | Meaning |
|---|---|---|
| `OBJECTSTORE_PUBLIC_BASE_URL` | empty (→ dial endpoint) | **Name kept**, meaning changed: the host every signed GET link is made for. |
| `OBJECTSTORE_BRAND_LINK_TTL` | `168h` | how long a brand link is valid |
| `OBJECTSTORE_BRAND_LINK_REUSE` | `144h` | how long one link is handed out again |

- **Startup is refused** when `0 < REUSE < TTL ≤ 168h` does not hold (FR-010). 168h is
  minio-go's `isValidExpiry` ceiling, and the SigV4 one.
- **The variable is kept rather than renamed.** UAT and production already set it. A rename
  would turn a deploy into a config migration for no behavioural gain, and the fallback to
  the dial endpoint is still correct for a single-host store.
- **No per-surface lifetimes.** Proof and story links keep their compiled-in 5 minutes
  (`proofReadTTL`, `storyProofReadTTL`), which spec 028 set deliberately.

---

## R9. The browser cache once links are signed

`BrandCacheControl = "public, max-age=31536000, immutable"` (spec 031 FR-008b) is set on
each brand object when an admin saves it, and by the move for existing files (R21); today
it is never set. The store returns an object's stored `Cache-Control` on every GET, signed or not, and a browser keys
its cache on the full URL, query string included. So:

- Within one reuse window every view uses the same URL and hits the browser's cache (SC-003).
- When the window rolls over, the URL changes and the browser downloads the image once more.
- Bytes cached under an expired URL are never asked for again, because the page no longer
  names that URL.

Nothing needs overriding with `response-cache-control`. `public` is correct: brand images
are public by intent, so a shared cache holding one is not a leak.

---

## R10. The local rig's bucket policy

**Decision**: In `objectstore-init`, delete the `set-json` block and replace it with:

```sh
mc anonymous set none local/ticketing
```

`set none` removes the bucket's anonymous grant, so a volume initialised before this change
ends up in the same state as a fresh one (FR-002). The init prints the resulting state
(`mc anonymous get local/ticketing`), so the rig's log shows it. `docker compose up -d …
objectstore-init` recreates the container because its command changed, so the maintainer's
usual start command applies the fix without an extra step.

**To verify during implementation, not assumed**: that `set none` also clears a policy that
was installed with `set-json`. If it does not, the fallback is `mc anonymous set-json` with
an empty-statement policy. `quickstart.md` step 2 checks the result either way.

---

## R11. UAT and production: will signed GETs work behind `storage-hwc-api.manjo.co.id`?

**Known**:
- Unsigned path-style GETs work there today (the address in the spec's Context).
- Signed POST uploads work there. But a POST policy signature does **not** cover the host,
  so that proves less than it seems.

**Unknown**:
- Whether whatever serves `storage-hwc-api.manjo.co.id` passes the `Host` header through
  unchanged. A SigV4 **query** signature covers `Host`. A proxy that rewrites it would
  reject every signed GET with `SignatureDoesNotMatch`.

**Decision**: Treat this as a rollout gate rather than an assumption.
- FR-022 lets the new code run while the grant still exists. With a signature present, the
  store validates it even on a publicly readable object, so a wrongly signed link fails
  **before** the grant is revoked, while nothing depends on it yet.
- `quickstart.md`'s rollout runs that check first. It also asks for a proof link to be
  opened in UAT, which is a signed GET that exists today, as a pre-deploy signal.

---

## R12. Rejected designs, recorded so they are not re-proposed

| Design | Why not |
|---|---|
| Stream images through the API or Next.js | Relays up to 5 MB per view through the app, which Principle X's rationale rejects for uploads for the same reason; adds nothing a signed link lacks |
| Next.js image optimizer | Rejected by spec 031 on four verified grounds (loopback refusal, build-time `remotePatterns`, 400 on failure, server-side fetch) |
| A CDN in front of the bucket | Not admitted by the constitution |
| Keep `brand/` public, sign only "sensitive" images | Contradicts the request; the grant is what is being removed |
| Cache links inside the cached event list | A list's lifetime would govern a link's expiry (FR-015) |

---

# Re-plan, 2026-09-24: folder layout and the one-time move

The clarifications that added FR-025 and FR-026, plus the `/speckit-analyze` findings
(C1, H1, M1–M5), are resolved below. H1 is fixed in R3 above and M4 in R1 above.

## R13. The new key layout (FR-025)

**Decision**: `typePolicy` in `backend/pkg/objectstore/objectstore.go` is the only map from
upload type to folder, and it now names `tenant`, `visitor` and `event`:

| Type | Folder | Treatment |
|---|---|---|
| `TypeTenantProof` (1) | `tenant` | `Private` |
| `TypeEventBanner` (2), `TypeEventLogo` (3) | `event` | `SharedRead` |
| `TypeStoryFollowEvent` (4), `TypeStoryFollowPlatform` (5), `TypeStoryProof` (6) | `visitor` | `Private` |

`KeyFor` (below) decides the shape by type alone:
- `tenant/<event>/<tenant>/<date>/<file>` for `TypeTenantProof` (a nil tenant is refused).
- `<folder>/<event>/<date>/<file>` for every other type.
- The date is `at.UTC().Format("2006-01-02")`. Today's code formats `at` in whatever zone it
  carries, which is the server's local zone. UTC pins it (spec Assumptions).
- **One builder.** Both paths go through `KeyFor(t Type, eventID, tenantID uuid.UUID, at
  time.Time, fileName string) (string, error)`. `ObjectKey` calls it with a fresh
  `uuid.NewString() + "." + ext`, and the move calls it with the old key's file name (R15).
  The layout is therefore written down exactly once, and the two cannot drift (analysis L3,
  second pass). `KeyFor` refuses a nil event id, and a nil tenant id for a tenant proof,
  rather than writing a zero UUID into a key.

**Verified, and CORRECTED during implementation**: no production *Go or TypeScript* code
outside `typePolicy` hard-codes a folder name. The first search looked only at those files.
**One SQL query does**: `ClaimStoryUpload` (`backend/internal/points/queries/points.sql`)
checks that a story proof belongs to the event with `object_key LIKE 'stories/' || event_id
|| '/%'`. With the new layout that refused every claim, which two database-backed story tests
caught at the Phase 2 checkpoint. The query now accepts `visitor/<event>/…` and, until the
move is done, the legacy `stories/<event>/…`, because a credential minted by the previous
release during a deploy is claimed moments later. That clause goes with the rest of the
legacy-folder code. A repo-wide search of `.sql`, `.go`, `.ts`/`.tsx` and `migrations/` found
no other folder literal. Test
fixtures do use old-style keys (`internal/event/assets_test.go`,
`internal/notification/logo_internal_test.go`, `internal/points/brand_assets_test.go`,
`internal/points/object_events_test.go`, and frontend `lib/points/upload-*.test.ts`).
Those stay valid under R14 and need no change. Only tests that assert the **shape** of a
freshly minted key (`pkg/objectstore/objectstore_test.go`) move to the new layout.

## R14. Recognising both layouts until the move is done

**Decision**:
- `VisibilityOfKey` consults `typePolicy` first, then a separate read-only map:
  `legacyFolders = {"proofs": Private, "stories": Private, "brand": SharedRead}`.
- `PolicyFor`, the write side, only ever returns the new folders, so nothing new is written
  under an old one.
- A helper `IsLegacyKey(key) bool` serves the move.

A key under a folder in neither map still returns `ErrUnknownType`, so a typo can never
silently read as private. The sweep in `visibility_test.go` covers both maps. Removing
`legacyFolders`, with the rest of the legacy-folder code, is a later change. It is made once
a run in every environment exits `0` with `skipped_unclaimed = 0`: `remaining` then counts
only rejected rows, whose files are already gone (R15; spec FR-026, last bullet).

## R15. The move command (FR-026)

**Placement**:
- The binary is `backend/cmd/objectmove`, built into the backend image beside `seedadmin`
  (`backend/Dockerfile` lines 41 and 53, the same two-line pattern).
- The logic lives in the **points domain**, on a small type of its own:
  `points.NewMover(repo *Repository, log *logger.Logger) *Mover`, with
  `(*Mover).MoveLegacyUploads`. That domain owns `uploads`, `tenant_transactions` and
  `story_submissions`, so resolving every owner is a join **within one domain** (Principle
  II), and no port is needed.
- **It is deliberately not a `points.Service` method.** `NewService(pool, repo, tickets,
  ranking, log)` would make the command build a tickets dependency and a ranking cache the
  move never uses (analysis M3, second pass).
- The command only wires the repository, the store, the logger and a cache-invalidation
  callback, through `MoveOptions{Apply, Batch, Orphans, OrphanAge, Now, OnBrandMoved}`:
  - `OnBrandMoved` is `func(ctx context.Context, eventIDs ...uuid.UUID) error`. The command
    implements it as `listCache.Invalidate(ctx, cache.Events(), cache.Event(id)...)`, so a
    call with no ids clears `cache.Events()` alone.
  - The command sets `OrphanAge: time.Hour, Now: time.Now`. `MoveLegacyUploads` refuses
    `Orphans` with `OrphanAge <= 0`, so phase B's cutoff can never be "now", and it
    defaults a nil `Now` to `time.Now`.

**Queries** (in `backend/internal/points/queries/points.sql`):

```sql
-- name: ListLegacyUploads :many
-- Keyset-paged by id. EVERY legacy row, unfiltered: the Mover classifies each one in Go,
-- so unclaimed, rejected and pending rows are counted rather than silently absent.
-- Owner resolved from the DATABASE, never from the key (spec 028 FR-094). The owner
-- columns come back raw and nullable. No CASE: sqlc cannot type one (the note near
-- line 51 of this file).
SELECT u.id, u.object_key, u.type_id, u.created_at, u.ref_id, u.scan_state,
       tt.event_id  AS tx_event_id,
       tt.tenant_id AS tx_tenant_id,
       ss.event_id  AS story_event_id
FROM uploads u
LEFT JOIN tenant_transactions tt ON u.type_id = 1 AND tt.id = u.ref_id
LEFT JOIN story_submissions  ss ON u.type_id IN (4, 5, 6) AND ss.id = u.ref_id
WHERE split_part(u.object_key, '/', 1) IN ('proofs', 'stories', 'brand')
  AND u.id > $1
ORDER BY u.id
LIMIT $2;

-- name: RekeyUpload :execrows
-- Guarded on the OLD key, so two runs, or a row changed in between, cannot both win, and
-- on a settled verdict, so a pending (1) or rejected (3) row never moves. It sets
-- landed_at, so the copy's own store notification cannot enqueue the row (below).
UPDATE uploads SET object_key = $3, landed_at = COALESCE(landed_at, now())
WHERE id = $1 AND object_key = $2 AND scan_state NOT IN (1, 3);

-- name: UploadKeyExists :one
SELECT EXISTS (SELECT 1 FROM uploads WHERE object_key = $1);

-- name: CountLegacyUploads :one
-- `remaining`, computed once at the end of a run. Informational: it includes unclaimed
-- and rejected rows, which no run moves while they stay that way.
SELECT count(*) FROM uploads
WHERE split_part(object_key, '/', 1) IN ('proofs', 'stories', 'brand');
```

The existing `MarkUploadLanded` (the enqueue) gains one predicate:

```sql
UPDATE uploads SET landed_at = $2, file_size_bytes = $3, scan_state = 1
WHERE object_key = $1 AND scan_state = 0 AND landed_at IS NULL;
```

The literal type ids are schema contracts (`master_upload_type`, `objectstore.Type`).

**A copy's store notification never enqueues a moved row.** Copying into `tenant/` or
`visitor/` is a creation, so the store notifies the API about the new key. Without the
`landed_at` guard, that notification could find a claimed legacy proof that was never
verified (`scan_state = 0`, for example because notifications were off when it was
uploaded) and put it through verification for the first time, after the move had already
deleted its original. Verification could then REJECT it and delete the only copy (SC-011).
Because `RekeyUpload` sets `landed_at` and `MarkUploadLanded` requires it NULL, the
notification matches nothing. Normal uploads are unaffected: `MarkUploadLanded` changes
`landed_at` and `scan_state` in one statement, so a row still at `scan_state = 0` has never
landed.

**Classification, per row, before anything is touched** (in Go, in this order):
1. `ref_id` NULL: *unclaimed* (`skipped_unclaimed`). A later run moves the row once it is
   claimed, or the orphan sweeper removes it.
2. `scan_state = 3`: *rejected* (`skipped_rejected`). Verification rejected the file and it
   is already gone.
3. `scan_state = 1`: *pending* (`skipped_pending`). Its verdict is not in yet. A rejection
   racing the move would mark the row by id, and the rejected bytes would survive at the new
   key with nothing left to clean them up. A later run moves it once the verdict is in.
4. The owner does not resolve: *unresolved* (`skipped_unresolved`). The owner is `ref_id`
   for types 2 and 3, `tx_event_id` and `tx_tenant_id` for type 1, and `story_event_id` for
   types 4, 5 and 6, picked by `type_id` in Go (the `resolveLimit` precedent). A NULL
   wherever one is needed counts as unresolved. That would mean a missing transaction or
   submission, which `ON DELETE RESTRICT` should prevent. A zero UUID is never written into
   a key.

**Phase A, per remaining row, in this order**:
1. Build the new key with `objectstore.KeyFor(type, event_id, tenant_id, created_at,
   fileName)`, the **same** function `ObjectKey` uses for new uploads (R13). `fileName` is the
   **last path segment of the old key**: the UUID file name, kept as FR-026 requires. Reading
   the file name is not authorization; the owner segments come from the database.
2. `Exists(old)`. If the original is missing:
   - and `Exists(new)` is true, a copy already sits at the new key (for example, the
     database was restored from a backup taken before the move). Rekey only, with no copy,
     and report *relinked* (`relinked`). Step 5 applies to a brand row; there is no
     original to delete.
   - otherwise report *missing* (`skipped_missing`) and leave the row alone.
3. `Copy(old → new)`, a server-side copy. For a **brand** file the copy also sets
   `Cache-Control: public, max-age=31536000, immutable` (R21). For evidence, metadata is
   copied unchanged. Repeating the copy is harmless: the bytes are identical.
4. `RekeyUpload(id, old, new)`, a single auto-committed statement, never inside a
   transaction that also calls the store. If it affects 0 rows, something else moved or
   changed the row, or its verdict: report *changed* (`skipped_changed`) and **do not
   delete** the original. The copy just made is removed (`Remove(new)`) when
   `UploadKeyExists(new)` is false, so no stray copy is left in a new-layout folder that
   phase B never lists.
5. For a **brand** row, `OnBrandMoved(ctx, event_id)` straight after the rekey, which
   invalidates `cache.Events()` and `cache.Event(event_id)`. If it returns an error, the
   original is *kept* (`kept`), not deleted.
6. Delete the original:
   - an **evidence** original is removed straight away, per row;
   - a **brand** original waits for the end of phase A. One final `OnBrandMoved(ctx)`, with
     no ids, invalidates `cache.Events()` alone, and only then are the brand originals
     removed. If that final call fails, they are all kept.

   A `Remove` that fails also leaves the original *kept*. A kept original is referenced by
   no row and harmless, and only `-orphans`, or a person, removes it.

**Why brand originals wait, and what invalidation cannot cover**:
- The cached listing holds each event's banner key (R5). Invalidating right after a brand
  row's rekey makes the next listing load read the new key.
- **Distrust is per process.** A failed invalidation makes `Trusted()` false only in the
  process whose call failed, which here is `objectmove`, not the API. Every API instance
  would keep serving a cached listing that names the old key for up to `CACHE_TTL`. So a
  failed invalidation keeps the original, and that listing still names a file that exists.
  An earlier version of this entry claimed the listing falls back to the database; that
  holds only inside the API.
- A listing load already in flight when a row is rekeyed can read the old key and write it
  after the bump: `Set` re-reads the generation, so the stale entry lands under the new one.
  Deleting brand originals only after the final `Invalidate(cache.Events())` orphans every
  entry re-cached that way during the run.
- **The residual race is accepted.** A listing load that spans the final invalidation itself
  can still cache an old key. It needs a load in flight at that exact moment, and it is
  bounded by `CACHE_TTL`.

**Phase B, originals left by a crash between steps 4 and 6, or reported kept. OPT-IN
(`-orphans`, default off)**:

"Referenced by no `uploads` row" means no row **in this database**. A bucket may be shared:
another environment, or another database on the same rig (the local rig shares one bucket
between the dev and test databases). A file this database does not know about may be one
that another database still needs, and it may be payment evidence. So phase B never runs
unless it is asked for, and a dry run with `-orphans` only lists what it would delete
(analysis H1, second pass). quickstart §8a asks the operator to confirm the bucket belongs to
this environment alone before using it.

- List the objects under `proofs/`, `stories/` and `brand/`.
- Take each one that is **older than `OrphanAge` (one hour) and referenced by no `uploads`
  row** (`UploadKeyExists`), **except an original kept earlier in this same run**. A brand
  original is kept because its cache invalidation failed, so an API instance's cached
  listing may still name it; removing it in the same run would break that image. A later
  run, once `CACHE_TTL` has passed, may take it (cross-check judgement 1, round two).
- With `-apply`, remove them, then call `OnBrandMoved(ctx)` once if any `brand/` key was
  removed. Without `-apply`, only list them (`OrphanCandidates`). Either way they are
  counted in `orphans`.
- The row check alone is sufficient. Every credential writes its intent row at mint time,
  **before** the upload, so an old-code upload still in flight is always referenced. The age
  guard is belt and braces.
- **Within one database**, an object that no row references is garbage by construction.
  The orphan sweeper deletes the rows it removes, and a replacement deletes the superseded
  row first. That reasoning holds only for a bucket this database owns alone, which is why
  phase B is opt-in.
- **So in a shared bucket the legacy folders need not end up empty.** Files this database
  does not reference (on the local rig, a test run's) stay, and so do originals reported
  *kept*. Each of them MUST appear in a `-orphans` dry-run list, which is what tells them
  apart from a lost file (SC-010).

**Report** (`MoveReport`):
- **Counts**, in the summary line's order: `moved`, `relinked`, `skipped_unclaimed`,
  `skipped_rejected`, `skipped_pending`, `skipped_missing`, `skipped_changed`,
  `skipped_unresolved`, `failed`, `kept`, `orphans` (removed, or listed on a dry run;
  always 0 without `-orphans`) and `remaining` (`CountLegacyUploads` after the run,
  informational).
  - `failed`: a store or database call failed before the rekey committed; the row and its
    original are untouched, and a re-run retries it.
  - `kept`: the row moved, but its original was left in place because the delete or the
    cache invalidation failed. It does not block exit `0`.
- **Lists**: `Problems []RowProblem{ID, Key, Reason}`, one per failed, kept, missing,
  unresolved or changed row, and `OrphanCandidates []string`.
- **Output**: the command prints `objectmove: FAILED|KEPT|MISSING|UNRESOLVED|CHANGED <key>:
  <reason>` lines from `Problems`, then one `objectmove: ORPHAN <key>` line per candidate,
  then the summary.

**Safety**:
- **Dry run by default.** `-apply` is required to write anything, because this touches
  payment evidence.
- `pg_try_advisory_lock` for the whole run, so a second concurrent run exits `1` with
  `another move is running`.
- **No silent loss of cache invalidation.** With no read cache configured, `-apply` is
  refused unless `-cache-off-ok` is given. Without a cache the command cannot clear the event
  lists, and an API that *does* cache would keep naming deleted banner files for up to
  `CACHE_TTL` (analysis M1, second pass).
- Exit codes, as in the contract:
  - `0`: nothing a re-run could move and nothing needing a person. `failed`,
    `skipped_changed`, `skipped_pending`, `skipped_missing` and `skipped_unresolved` are all
    0; unclaimed, rejected and kept rows may remain.
  - `1`: a fatal error (configuration, the database, the store disabled, the lock held, or
    a refused cache-off `-apply`).
  - `2`: a re-run would make progress (`failed`, `skipped_changed` or `skipped_pending`
    above 0).
  - `3`: finished, but rows need a person (`skipped_missing` or `skipped_unresolved` above
    0), and nothing is re-runnable.
  - When both `2` and `3` apply, the code is `2`. The operator loop is: re-run while the
    exit code is `2`; exit `3` lists the rows that need a person.

**Store operations added to `objectstore.MinIO`**: all on the dial client (server-side, not
browser links).
- `Exists(ctx, key) (bool, error)`: `StatObject`, where `NoSuchKey` means `false`.
- `Copy(ctx, src, dst string, cacheControl string) error`: `CopyObject`. With
  `cacheControl` empty, metadata is copied from the source (the S3 `COPY` directive, which
  is minio-go's default when `ReplaceMetadata` is false). With it set, `ReplaceMetadata` is
  used, and the source's `ContentType` is restated, as `SetCacheControl` already does.
- `ListOlderThan(ctx, prefix string, cutoff time.Time) ([]string, error)`: recursive
  `ListObjects`, filtered on `LastModified`.

**Alternatives considered**:
- *Run the move at API startup.* The API must start without the store, and a long move
  would delay every deploy. Rejected.
- *An admin HTTP endpoint.* This would be a new authenticated route, a seeded permission
  row (a staff route without one is refused to everyone, and a grant is never
  retroactive), and a long-running request. A one-off operator task does not justify any of
  that. Rejected.
- *Parse the event and tenant out of the old key.* It would be simpler, but it contradicts
  spec 028 FR-094's rule that a key is not a record. Rejected.
- *One transaction per batch.* It would hold row locks across store round trips. Rejected
  (the spirit of Principle IV).

## R16. Upload notifications for the new folders

**Decision**:
- `objectstore-init` adds `mc event add … --prefix tenant/` and `… --prefix visitor/`,
  **keeping** `proofs/` and `stories/` until the old-layout code is removed. A credential
  minted by the old code during a deploy still lands under an old folder.
- `--ignore-existing` keeps re-runs safe. `event/` stays unregistered, like `brand/`.
- On UAT and production, the operator adds the two rules **before** deploying the new code.
  That is harmless beforehand, because nothing lands there until the code does (quickstart
  §8a step 3).

## R17. Tests the layout change affects

- `frontend/__test__/specs/guest-purchase.spec.ts:2262` aborts `**/ticketing/brand/**`. It
  becomes `**/ticketing/event/**`, and the new object-store scenario (g) uses the same
  pattern. Implementation MUST confirm the pattern still matches a URL that carries a query
  string, by watching the image request actually get aborted, not just the page passing.
- `pkg/objectstore/objectstore_test.go`: the key-shape assertions move to the new layout.
  A new case pins the UTC date: 23:30 in Jakarta, UTC+7, is still that date in UTC, and
  01:00 in Jakarta is the previous day in UTC.
- Old-style fixtures elsewhere keep working (R13), because they exercise a legacy key.

## R18. Guarding FR-017 (analysis M2)

**Verified 2026-09-24**:
- No `"use cache"` directive, `cacheLife`, `cacheTag`, exported `revalidate`,
  `next: { revalidate }`, `force-cache` or `unstable_cache` anywhere in
  `frontend/{app,lib,components}`.
- No `cacheComponents` or `staleTimes` in `next.config`.

So every response carrying a link is rendered per request, and the one route handler that
returns a link directly sets `no-store`.

**Decision**: add a frontend unit test in the spirit of `cmd/api/architecture_test.go`. That
turns the current compliance by absence into a rule a future change cannot break silently.
- It walks `frontend/app`, `frontend/lib` and `frontend/components`, and skips
  `*.test.ts` and `*.test.tsx`, the guard itself included, because it has to name the
  markers it bans.
- It bans the markers **outright** in every non-test file, whatever fields the file
  names. None exists today as a directive.
- It matches directive syntax, not substrings:
  - a line that is only a `"use cache"` or `'use cache'` directive;
  - `export const revalidate`, and a `revalidate:` option (`next: { revalidate }`);
  - `cacheLife(`, `cacheTag(`, `unstable_cache(`;
  - `force-cache`.

  So the comment in `components/layout/site-footer.tsx` that mentions `"use cache"` does
  not trip it.

The first design, which flagged only files under `frontend/{app,lib}` that also reference
`logo_url` or `banner_url`, would have flagged itself and missed what it protects. Every
renderer of those fields lives in `frontend/components`, and the event page
(`app/(visitor)/events/(journey)/[slug]/page.tsx`) names neither field, so an
`export const revalidate` added there would go unnoticed.

## R19. The amendment's missing clauses (analysis C1, M5)

- **C1, Principle VII, "Cached values MUST be the domain's own DTOs."** The `brand_links`
  value is `cache.SignedLink`. Shared infrastructure owns it, `pkg/objectstore` writes it,
  and no domain is involved. The rule's purpose is to keep sqlc structs, and with them the
  storage schema, out of a second contract, and that purpose holds.
  - **Decision**: the VII amendment says so explicitly for this surface.
  - *Rejected*: moving reuse into the event domain to make the value a "domain DTO". That
    puts storage mechanics in a domain and would be duplicated by the next consumer.
- **M5, Principle X, "one object key, one content type and one maximum size."** Content
  type and size limit what an **upload** may write. A **read** credential has nothing to
  limit there, so read literally, every existing proof link already fails the clause.
  - **Decision**: the X amendment separates the two. An upload credential gets one key,
    one content type and one maximum size. A read credential gets one key, `GET` only, and
    a time limit.

## R20. Where SC-003 can be verified (analysis M3)

With R21 in place, the header is set when a brand file is saved, not by verification, so
the rig serves it too. SC-003 therefore becomes checkable locally: a signed brand `GET`
answers `Cache-Control: public, max-age=31536000, immutable` (quickstart §6).

## R21. Brand files never receive their cache header today

**Found during the re-plan, verified**:
- `SetCacheControl` has exactly one caller, `cacheBrandAsset` in
  `backend/internal/points/verify.go:153`, which runs only after a file is **verified**.
- A file is queued for verification only by a store notification:
  `RecordUploadLanded`, called only from `object_events.go:105`.
- The rig registers notifications for `proofs/` and `stories/` alone, and says so on
  purpose (`docker-compose.yml`, the comment above `mc event add`).

So no brand file is ever verified, and none ever gets the long `Cache-Control` that spec 031
FR-008b requires. That holds on the rig certainly, and on UAT unless its notifications
differ. This feature depends on that header: FR-008, and SC-003's "downloads each image
once".

**Decision**:
- `event.Service.SaveBrandAsset`, after `Replace` commits, calls
  `SetCacheControl(newKey, BrandCacheControl)` through the store it already holds.
  - Saving happens only after the browser's upload succeeded
    (`frontend/lib/event/upload-brand-asset.ts`: "A FAILED PUSH MUST NOT BE CLAIMED"),
    so the file exists.
  - A failure is logged and never fails the save, because the header is an optimisation.
  - It is not a store call inside a transaction: `Replace` has committed.
- The move's `Copy` sets the header on every brand file it moves (R15, step 3), which
  repairs every existing brand file in one pass.
- `cacheBrandAsset` stays as it is. It is idempotent and still correct if a deployment
  does register brand notifications.

**Alternative rejected**: registering `event/` for notifications. That would run
verification on files an admin path already vouches for, and it reverses a decision the
rig's configuration explains in writing.
