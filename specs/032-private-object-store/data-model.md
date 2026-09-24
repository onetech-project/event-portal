# Data Model: A Private Object Store

This feature needs **no schema migration**, so there is no DDL change in `SCHEMA.md`. Only
two comments there, which describe the key layout, are rewritten.

It stores nothing new in PostgreSQL. It changes the data in one way: the one-time move
(FR-026) rewrites `uploads.object_key` for existing rows, and sets `landed_at` where it is
still NULL. Everything else is:
- a derived cache entry;
- five new queries, and a changed guard on two existing ones;
- two settings;
- a new key layout;
- a changed meaning for one wire field.

## Stored in PostgreSQL — schema unchanged

| Table / index | Role in this feature |
|---|---|
| `uploads` | Source of truth for every stored file. `object_key` is rewritten once per legacy row by the move, which also sets `landed_at` when it is still NULL. `type_id`, `ref_id`, `created_at` and `scan_state` are read to decide what to move and where. |
| `uploads_one_live_brand_asset` | At most one live row per `(type_id, ref_id)` for the brand types. |
| `idx_uploads_type_ref (type_id, ref_id)` | Serves the single brand lookup and the new batch lookup. |
| `tenant_transactions` (`event_id`, `tenant_id`) | Owner of a tenant proof (`ref_id`), read by the move. |
| `story_submissions` (`event_id`) | Owner of a story proof (`ref_id`), read by the move. |
| `events.banner_url` | Unchanged column. It is the **fallback** behind an uploaded banner on guest surfaces (FR-021), and still what the Super Admin form saves. |

## Object keys (FR-025)

```text
tenant/<event-id>/<tenant-id>/<YYYY-MM-DD>/<uuid>.<ext>     type 1        Private
visitor/<event-id>/<YYYY-MM-DD>/<uuid>.<ext>                types 4, 5, 6 Private
event/<event-id>/<YYYY-MM-DD>/<uuid>.<ext>                  types 2, 3    SharedRead
```

- The date is the **UTC** date: the mint time for a new upload, `created_at` for a moved
  file.
- `<ext>` comes from the pinned content type: `jpg` or `png`.
- The top-level folder alone decides treatment (`VisibilityOfKey`). Nothing else in a key is
  ever read, except the move reading the file name (research R15) and `ClaimStoryUpload`
  matching the event segment (below).
- **Legacy folders, read-only until the move is done** (research R14):

  | Folder | Treatment |
  |---|---|
  | `proofs/` | `Private` |
  | `stories/` | `Private` |
  | `brand/` | `SharedRead` |

  No new key is ever written under them.

### Queries (points domain, which owns `uploads`)

```sql
-- name: GetBrandAssetsForRefs :many
-- An event page's worth of live brand assets of one kind, for the guest listing
-- (spec 032 FR-021a). One read per cache MISS of the listing; zero per hit.
SELECT ref_id, object_key
FROM uploads
WHERE type_id = $1 AND ref_id = ANY($2::uuid[]);

-- name: ListLegacyUploads :many
-- EVERY legacy row, keyset-paged by id, with no filter on ref_id or scan_state: the Mover
-- classifies each row in Go, so unclaimed, rejected and pending rows are counted, not
-- hidden. The owner columns are separate and nullable. No CASE: sqlc cannot type one
-- (points.sql, near line 51).
SELECT u.id, u.object_key, u.type_id, u.created_at, u.ref_id, u.scan_state,
       tt.event_id AS tx_event_id, tt.tenant_id AS tx_tenant_id,
       ss.event_id AS story_event_id
FROM uploads u
LEFT JOIN tenant_transactions tt ON u.type_id = 1 AND tt.id = u.ref_id
LEFT JOIN story_submissions  ss ON u.type_id IN (4, 5, 6) AND ss.id = u.ref_id
WHERE split_part(u.object_key, '/', 1) IN ('proofs', 'stories', 'brand')
  AND u.id > $1
ORDER BY u.id
LIMIT $2;

-- name: RekeyUpload :execrows
-- Guarded on the OLD key, and never a row pending or rejected by verification.
UPDATE uploads SET object_key = $3, landed_at = COALESCE(landed_at, now())
WHERE id = $1 AND object_key = $2 AND scan_state NOT IN (1, 3);

-- name: UploadKeyExists :one              (phase B: is this object referenced?)
SELECT EXISTS (SELECT 1 FROM uploads WHERE object_key = $1);

-- name: CountLegacyUploads :one
-- `remaining` in the move's report, read once at the end of a run.
SELECT count(*) FROM uploads
WHERE split_part(object_key, '/', 1) IN ('proofs', 'stories', 'brand');
```

`GetBrandAssetsForRefs` filters exactly as `GetUploadsFor` does (research R5). The other
four are the move's; [research.md R15](research.md) gives their reasoning.

Two existing queries change their guard:

```sql
-- name: ClaimStoryUpload :execrows        (DONE: sqlc regenerated, tests added)
-- …its other guards unchanged, then the event guard:
   AND (object_key LIKE 'visitor/' || @event_id::text || '/%'
        OR object_key LIKE 'stories/' || @event_id::text || '/%');

-- name: MarkUploadLanded :execrows        (the move's copy never enqueues a moved row)
UPDATE uploads
   SET landed_at = $2, file_size_bytes = $3, scan_state = 1
 WHERE object_key = $1 AND scan_state = 0 AND landed_at IS NULL;
```

- `ClaimStoryUpload` accepts a new story proof under `visitor/`, and still accepts the
  legacy `stories/`: a credential minted by the previous release during a deploy lands
  there and is claimed moments later. The legacy clause goes with the rest of the
  legacy-folder code.
- `MarkUploadLanded` gains `AND landed_at IS NULL`, and `RekeyUpload` sets `landed_at`.
  Normal uploads are unaffected, because `landed_at` and `scan_state` change in one
  statement. Why it matters is under [Copy notifications](#copy-notifications) below.

## The move (FR-026)

### Per-row outcome (phase A)

Each row from `ListLegacyUploads` is classified in Go, in this order. The owner is `ref_id`
for types 2 and 3, `tx_event_id` + `tx_tenant_id` for type 1, and `story_event_id` for
types 4, 5 and 6. A NULL where one is needed counts as unresolved.

```text
legacy row ──▶ ref_id null? ──yes──────────────────▶ skipped_unclaimed
                   │ no
                   ├─ scan_state = 3 ──────────────▶ skipped_rejected (file already gone)
                   ├─ scan_state = 1 ──────────────▶ skipped_pending (a later run moves it)
                   ├─ owner not resolved ──────────▶ skipped_unresolved (never a zero UUID)
                   ▼
             original exists? ──no──▶ new key exists? ──no──▶ skipped_missing
                   │ yes                    │ yes
                   ▼                        ▼
             copy → new key           no copy (relink)
             (brand: + Cache-Control)       │
                   ▼                        │
             rekey row (guarded) ◀──────────┘
                   ├─ 0 rows ─────────────────────────▶ skipped_changed: no delete, and a
                   │                                     copy made above is removed if no
                   │                                     row references it
                   ▼ 1 row
             relink? ──yes────────────────────────────▶ relinked (brand: OnBrandMoved too)
                   ▼ no
             brand? → OnBrandMoved(ctx, event_id) ──error──▶ moved; original KEPT
                   ▼
             delete original ──fails──────────────────▶ moved; original KEPT
             (evidence: now; brand: at the end of phase A)
                   ▼
                 moved
```

A copy or a rekey that errors counts as `failed`, and the original is untouched.

- **Brand originals go last.** An evidence original is deleted as soon as its row is
  rekeyed. A brand original is held until every row has been handled. Then one final
  `OnBrandMoved(ctx)`, with no ids, clears `Events()` again, and only then are the held
  originals deleted. If that final call errors, every held original is KEPT.
- **Why.** A listing load already in flight when a row is rekeyed may have read the old
  key, and `Set` re-reads the generation, so it can write that key back after the per-row
  invalidation. The final invalidation orphans such an entry before the file it names is
  deleted. **Residual race, accepted**: a load that spans the final invalidation itself can
  still cache an old key. It is bounded by `CACHE_TTL` and needs a load in flight at that
  exact moment.
- **Distrust is per process.** A failed invalidation makes only the process that saw it
  distrust the cache, and that process is `objectmove`, not the API. Every API instance
  keeps serving its cached listing. So an `OnBrandMoved` error keeps that row's original,
  rather than deleting a file a cached listing may still name.

### Copy notifications

Copying into `tenant/` or `visitor/` fires the store notification registered for those
folders ([below](#outside-every-database)). `MarkUploadLanded` matches only
`scan_state = 0 AND landed_at IS NULL`: before the rekey no row holds the new key, and after
it `landed_at` is set, so the notification never enqueues a moved row. That matters for a
claimed legacy proof that was never verified (for example, notifications were off when it
was uploaded). Without the guard, the move's copy would put it through verification for the
first time, and verification could reject it and delete the only copy.

### Phase B (opt-in: `-orphans`, off by default)

This phase handles legacy originals that no row references any more: one left by a crash
between the rekey and the delete, and a KEPT original (its delete or its cache invalidation
failed). Any object under `proofs/`, `stories/` or `brand/` that is **older than
`OrphanAge`** (the CLI sets 1 hour) and referenced by **no** `uploads` row **in this
database** is deleted. After removing any `brand/` key, it calls `OnBrandMoved(ctx)` once
(`Events()` only). An original KEPT earlier in the same run is never taken: its cached
listing may still name it, so only a later run may remove it.

It is opt-in because a bucket may be shared. The local rig shares one bucket between the dev
and test databases, and on UAT sharing has not been ruled out. There, "no row here" does not
mean "garbage". With `-orphans` and no `-apply`, it only lists candidates (research R15).

A finished run may therefore leave files under `brand/`, `proofs/` or `stories/`: KEPT
originals and, in a bucket that is or may be shared, files this database does not reference.
Both are accepted, and each MUST appear in a `-orphans` dry-run list once it is older than
`OrphanAge` (SC-010).

### Options

```go
type MoveOptions struct {
    Apply        bool
    Batch        int32
    Orphans      bool
    OrphanAge    time.Duration    // phase B cutoff; Orphans with OrphanAge <= 0 is refused
    Now          func() time.Time // nil defaults to time.Now
    OnBrandMoved func(ctx context.Context, eventIDs ...uuid.UUID) error
}
```

- `MoveLegacyUploads` refuses `Orphans` with `OrphanAge <= 0`, and defaults a nil `Now` to
  `time.Now`.
- The CLI sets `OrphanAge: time.Hour` and `Now: time.Now`. Its `OnBrandMoved` is
  `listCache.Invalidate(ctx, cache.Events(), cache.Event(id)...)`: `Events()` plus one
  `Event(id)` per id given, so a call with no ids clears `Events()` alone.

### Report

| Field | Meaning |
|---|---|
| `moved` | rows copied and rekeyed this run (a dry run counts what would move) |
| `relinked` | rows whose original is missing but whose new key already holds the file (for example, a database restored from a pre-move backup): rekeyed only, nothing copied |
| `skipped_unclaimed` | `ref_id` NULL: a later run moves the row once it is claimed, or the sweeper removes it |
| `skipped_rejected` | `scan_state = 3`: verification rejected the file and it is already gone |
| `skipped_pending` | `scan_state = 1`: verification is pending; a later run moves the row once its verdict is in |
| `skipped_missing` | the original is missing, and nothing is at the new key |
| `skipped_changed` | the rekey affected 0 rows, because the row changed during the run. The original is never deleted; a copy just made is removed if no row references it (`UploadKeyExists`). |
| `skipped_unresolved` | the owner does not resolve |
| `failed` | rows whose copy or rekey errored; the original is untouched |
| `kept` | originals left in place after their row was rekeyed (such a row also counts in `moved`), because the delete or the cache invalidation failed. Each is unreferenced and harmless; only `-orphans`, or a person, removes it. |
| `orphans` | phase B keys removed, or listed on a dry run. Always `0` without `-orphans`. |
| `remaining` | `CountLegacyUploads` after the run: every row still under a legacy folder, whatever its state. Informational only; unclaimed and rejected rows keep it above `0`, and it plays no part in the exit code. |
| `Problems` | `[]RowProblem{ID, Key, Reason}`: one per failed, kept, missing, unresolved or changed row |
| `OrphanCandidates` | `[]string`: the phase B keys counted in `orphans` |

The command prints one `objectmove: FAILED|KEPT|MISSING|UNRESOLVED|CHANGED <key>: <reason>`
line per entry in `Problems`, one `objectmove: ORPHAN <key>` line per entry in
`OrphanCandidates`, then the summary. The summary's fields are in this order: `moved
relinked skipped_unclaimed skipped_rejected skipped_pending skipped_missing skipped_changed
skipped_unresolved failed kept orphans remaining`
([contracts/objectmove-cli.md](contracts/objectmove-cli.md)).

| Exit | When |
|---|---|
| `0` | Nothing a re-run could move, and nothing needing a person: `failed`, `skipped_changed`, `skipped_pending`, `skipped_missing` and `skipped_unresolved` are all `0`. `skipped_unclaimed`, `skipped_rejected` and `kept` may be non-zero. |
| `1` | Fatal: configuration, database, store disabled, lock held, or a cache-off `-apply` without `-cache-off-ok`. |
| `2` | A re-run would make progress: `failed`, `skipped_changed` or `skipped_pending` is above `0`. When `3` also applies, the code is `2`. |
| `3` | Finished, but rows need a person (`skipped_missing` or `skipped_unresolved` is above `0`), and nothing is re-runnable. |

The operator re-runs while the exit code is `2`. Exit `3` lists the rows that need a person.

## Derived and cached — new

### Signed brand link (cache surface `brand_links`)

| Field | Type | Rule |
|---|---|---|
| key | `link:<signerIdentity>:<objectKey>` | Unique per upload. A moved file is a new key. The signer identity is a short hash of what a link depends on (browser-facing host and scheme, bucket, region, credentials), so rotating a credential or correcting `OBJECTSTORE_PUBLIC_BASE_URL` retires every link the old configuration signed. |
| `url` | string | A SigV4 query-signed GET link for the browser-facing host (research R1). |
| `expires_at` | RFC 3339 timestamp | signing time + `OBJECTSTORE_BRAND_LINK_TTL` |
| Redis TTL | `expires_at − (TTL − REUSE) − now` | Eviction only. Correctness comes from the read-time check below. |

**Read rule**: an entry is served only if `expires_at − now ≥ TTL − REUSE`, the minimum
remaining life (1 day by default). Otherwise it is a miss.

**Write rule, on a miss** (research R3, corrected for analysis finding H1):
1. Sign a fresh link.
2. `SET NX`. If it wins, serve the fresh link.
3. If it loses, read the winner. Serve it **only if it passes the read rule**.
4. Otherwise `SET` the fresh link over it and serve the fresh one.

A stale entry that is still in Redis can therefore never be served.

**Lifecycle**:

```text
          (miss / below minimum life)
 absent ───────────────────────────────▶ signed & stored ──(served while ≥ min life)──┐
   ▲                                          │                                        │
   └──────────── Redis TTL evicts ◀───────────┴──────── read sees < min life ◀─────────┘
                                                        (treated as absent; re-signed, overwritten)
```

There is no invalidation transition. Replacing or moving an asset creates a new object key,
and the old key's entry is never asked for again.

**Never cached**: proof and story links (FR-016). `BrandLinks` refuses any key whose folder
is not a brand folder (`event/`, or legacy `brand/`), and `PresignRead` has no cache.

**The value is not a domain DTO.** `cache.SignedLink` belongs to shared infrastructure, and
the Principle VII amendment says so explicitly (research R19).

### Cached guest listing entry (existing surface `events_public`, new internal shape)

```go
// internal to package event — never serialised to the wire
type catalogEntry struct {
    EventSummary                     // embedded: flattens on encode (research R5)
    BannerKey string `json:"banner_key,omitempty"`
}
```

- It is filled inside the cached loader by one `CurrentMany(TypeEventBanner, ids)` call.
- It is invalidated by `SaveBrandAsset` (existing), and by the move: `Events()` and
  `Event(id)` after each brand row it rekeys, `Events()` again before the brand originals
  are deleted at the end of phase A, and `Events()` once after phase B removes any `brand/`
  key (research R15, step 5).
- Old entries (a plain `[]EventSummary`) decode with an empty `BannerKey` and show
  `banner_url` until the next invalidation. New entries read by an old instance ignore the
  extra field.

## Ports and store operations

| Where | Change |
|---|---|
| `event.BrandAssets` | `+ CurrentMany(ctx, kind, eventIDs)`, satisfied by `eventBrandAssetsAdapter` over `GetBrandAssetsForRefs`. |
| `event.Service` | `WithBrandAssets(assets, store, links)`. `BrandAssetURL` signs through `BrandLinks`. `SaveBrandAsset` sets `Cache-Control` on the saved object after `Replace` commits (research R21). |
| `points.Mover` (**new**, built by `points.NewMover(repo, log)`) | `MoveLegacyUploads(ctx, store ObjectMover, MoveOptions) (MoveReport, error)`, with an `OnBrandMoved(ctx, eventIDs ...uuid.UUID) error` callback in the options ([above](#options)). Deliberately not a `points.Service` method: the command would otherwise have to build a tickets dependency and a ranking cache it never uses (research R15). |
| `objectstore.Proofs` | `− PublicURL`. `PresignRead` signs for the browser-facing host. |
| `objectstore.MinIO` | `+ Exists`, `+ Copy(src, dst, cacheControl)`, `+ ListOlderThan(prefix, cutoff)`. These are server-side and use the dial client. |
| `objectstore` key policy | `typePolicy` gains the new folders; `+ legacyFolders`; `+ IsLegacyKey`; `+ KeyFor(t, eventID, tenantID, at, fileName)`, the one builder of FR-025 paths that `ObjectKey` and the move both call. `PublicRead` is renamed `SharedRead`. |
| `cache.Links` | **New**: `GetMany`, `PutIfAbsent`, `Put`, `Enabled`. There is a `NoOp` for the kill switch. |

## Wire (see [contracts/http-payloads.md](contracts/http-payloads.md))

| Payload | Field | Before | After |
|---|---|---|---|
| guest `EventSummary` (list) | `banner_url` | the `events.banner_url` column | signed link to the uploaded banner, else the column, else null |
| guest `EventDetail` | `banner_url` | the column | as above |
| guest `EventDetail` | `logo_url` | unsigned public address | signed link, or null |
| board / mission `event.logo_url` | | unsigned public address | signed link, or `""` |
| `GET /admin/brand/{kind}`, `GET /super-admin/events/{id}/brand/{kind}` | `url` | unsigned public address | signed link, or null |
| admin `EventAdminView` | `banner_url` | the column | **unchanged**: the form round-trips it |

The object key never appears on the wire.

## Configuration

| Variable | Default | Validation (startup refused otherwise) |
|---|---|---|
| `OBJECTSTORE_PUBLIC_BASE_URL` | empty → dial endpoint | when set: absolute `http`/`https`, host with optional port, path empty or `/` (trimmed), no query or fragment |
| `OBJECTSTORE_BRAND_LINK_TTL` | `168h` | `> REUSE` and `≤ 168h` |
| `OBJECTSTORE_BRAND_LINK_REUSE` | `144h` | `> 0` and `< TTL` |

## Outside every database

| What | Before | After |
|---|---|---|
| Bucket policy, local rig | anonymous `s3:GetObject` on `ticketing/brand/*` | **none**, actively removed (`mc anonymous set none`) |
| Bucket policy, UAT (`uat-jive`) and production | the same grant, set by hand | revoked by the operator **after** deploy |
| Upload notifications, local rig | `proofs/`, `stories/` | `proofs/`, `stories/`, **`tenant/`, `visitor/`**. The old two are kept until the legacy code is removed; `event/` stays unregistered. |
| Upload notifications, UAT and production | the operator's current rules | plus `tenant/` and `visitor/`, added **before** deploy |
