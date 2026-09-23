# Phase 1 Data Model: The Event's Logo Everywhere It Belongs

**Feature**: `031-event-logo-everywhere` | **Date**: 2026-09-23

## No schema change

**No migration. No new table, column, index or constraint. `SCHEMA.md` is not
touched**, and the rule that a schema change and its migration land in the same
commit is not engaged because there is neither.

Everything this feature needs is already stored. The model below describes the
shapes it *reads*, and the in-memory and wire shapes it *adds*.

## What is already stored, and who owns it

| Table | Owner | What this feature reads |
|---|---|---|
| `uploads` | `points` | The live brand-asset row: `object_key`, `content_type`, `type_id`, `ref_id`. At most one live row per `(type_id, ref_id)` for the brand types — guaranteed by the partial unique index `uploads_one_live_brand_asset`, not re-checked in code. |
| `events` | `event` | `id`, `slug`, and the rest of the public detail. |

`events.logo_object_key` exists and stays **unwritten**. The live asset is the
`uploads` row; denormalising the key would create a second place that can
disagree about what an event's logo is. This was considered and recorded in the
spec's Assumptions.

Object keys are **unique per upload** — `ObjectKey` ends in a fresh
`uuid.NewString()` — which is the property the whole caching design rests on: a
replaced logo is a new address, so nothing keyed by object key ever needs
invalidating.

## Wire shapes

### `event.EventDetail` — one field added

```go
// LogoURL is the public address of the event's brand logo, or nil when it has
// none. Nil is an ANSWER, not an error: an event without a logo is ordinary.
LogoURL *string `json:"logo_url"`
```

- **Nullable, deliberately.** An event with no logo, a store that is disabled,
  and a store that cannot answer all produce `null`. The consumer has one case to
  handle, not three.
- **Not added to `EventSummary`.** FR-005 keeps the event listing on the platform
  mark, and `EventSummary` is the *cached list* projection — adding a field there
  would pull this feature into Principle VII's enumerated surfaces for no benefit.
- **Resolution cannot fail the read** (FR-002). `BrandAssetURL` already returns
  `("", false, nil)` when the store or the uploads port is absent.

**Cache impact: none.** `GetPublishedEventBySlug` is a single-record detail read,
which Principle VII explicitly keeps outside the cacheable set — the service's own
comment says so about the social links riding on the same read. So an organiser's
upload is visible on the very next guest request with no invalidation anywhere,
and behaviour is identical under `E2E_CACHE_ENABLED=false`.

### Frontend type mirror

```ts
// types/event/event.ts
logo_url: string | null;
```

And a narrowing fix on the way through: `LeaderboardHeader` currently declares
`event: { name: string; logo_url: string }` — a non-nullable string used as a
truthiness flag, which the API can already answer as `""`. It widens to match.

## In-memory shapes

### `notification.DeliveryEvent` — one field added

```go
ID uuid.UUID   // which event, so its logo can be resolved
```

`orders` has **no `event_id` column**; the event is reached through the order's
attendee slots. `order.Repository.EventIDForOrder` already implements exactly
that lookup, and `notificationOrderAdapter` already holds the order repository —
so this is one extra call inside `OrderForDelivery` and one field assignment.
`order.PublicOrderEvent` carries no id; it is not the source.

### `notification.Branding` — two fields added

```go
// Logo is the EVENT's mark, already downscaled and ready to embed. Empty means
// this order's event has none, or resolving it failed — both fall back through
// LogoPath to the embedded platform asset.
Logo []byte
// LogoFormat is what Logo actually is, decided by decoding it rather than by
// trusting the stored content type.
LogoFormat ImageFormat
```

**Precedence, one chain, no branches at the call sites:**

```
Branding.Logo  →  Branding.LogoPath (operator override)  →  embeddedLogo
```

This preserves the existing rule that a configured path which cannot be read
falls back to the embedded asset rather than to nothing.

`Branding` is passed **by value** into every renderer, so a per-order copy needs
no signature change anywhere — which is what keeps the render functions pure.

### `notification.ImageFormat` — new

A closed two-value type, `PNG` and `JPEG`, carrying what each destination needs:

| Consumer | Needs | PNG | JPEG |
|---|---|---|---|
| gofpdf `ImageOptions.ImageType` | its own vocabulary | `"PNG"` | `"JPG"` |
| MIME inline part `ContentType` | a media type | `image/png` | `image/jpeg` |
| Content-ID / filename | **an extension** | `.png` | `.jpg` |

The extension is load-bearing, not cosmetic: go-mail derives the part's
Content-Type from the filename via `mime.TypeByExtension`, and a name without one
becomes `application/octet-stream`, which Outlook declines to render. `smtp.go`
already warns about this.

**The format is decided by `image.DecodeConfig`, never by `uploads.content_type`.**
That column holds what the *client* claimed at mint time — which is the entire
reason the upload-verify sweep exists.

### `notification.derivedLogo` — new, in-process only

```go
type derivedLogo struct {
    Content []byte        // downscaled, or the original when already in bounds
    Format  ImageFormat
    Err     error         // a NEGATIVE result, cached deliberately
}
```

Keyed by **object key**. Because keys are unique per upload there is no
invalidation — only a bound on entries, following `pkg/httpx/cooldown.go`.

Caching failures matters as much as caching successes: without it, an event whose
logo is undecodable costs a 5 MB fetch on **every** email. That is the difference
between FR-016 being cheap and being an outage in slow motion.

**This is not a Principle VII cache.** It is in-process, holds no datum that does
not exist in the object store, and losing it costs one fetch.

## Validation rules

| Rule | Where | Source |
|---|---|---|
| Content type pinned to JPEG or PNG at upload | `objectstore.AllowedContentTypes` | existing; SVG excluded as a scriptable format |
| File at most 5 MB | POST policy `content-length-range` | existing |
| Declared type must match actual bytes | `VerifyLandedUploads` | existing |
| `width × height ≤ 16 MP`, both `> 0` | new, before any decode | **FR-014** |
| Format read from the decoded header, not the stored column | new | **FR-011**, R2 |
| Downscale to fit 512 × 256, never upscale | new | **FR-013**, R4 |
| Stored bytes never rewritten | — | **FR-008d** |

**16 MP** caps the decoded buffer at 64 MB. `MaxProofBytes` bounds the *file*, not
the *pixels*: zlib's ~1032:1 ceiling means a 5 MB PNG of uniform pixels implies
~1.29 Gpx, about **5.2 GB** decoded. Go's PNG decoder allocates
`width × height × 4` from the IHDR, before reading a single pixel — so a malformed
file allocates too.

## State transitions

**None are added.** The upload lifecycle is unchanged:

```
minted (ref_id NULL)  →  landed  →  verified  →  claimed (ref_id = event)
         │                              │              │
         └── swept as orphan            └── rejected   └── superseded, then
             if never claimed               and removed    object removed after commit
```

FR-008b attaches `Cache-Control` at the **verified** step, on a brand object,
server-side. That is metadata on an existing object — it adds no state and moves
nothing through the machine. It is asynchronous (`UPLOAD_SCAN_INTERVAL`, default
1m), so a logo may be served without the header for up to a minute; a cache hint
arriving late is not a correctness problem.

## Entity relationship, as this feature traverses it

```
events ──1:1(live)──> uploads[type=event_logo] ──> object store (public-read prefix)
   │                         │                              │
   │ GetPublishedEventBySlug │ BrandAssetFor                │ ReadPrefix (bounded)
   ▼                         ▼                              ▼
EventDetail.logo_url     EventLogos.LogoRef            EventLogos.LogoBytes
   │                                  └──────────┬───────────┘
   │ (browser fetches the object directly)                  │
   ▼                                                        ▼
EventMark on every event-scoped web surface        derivedLogo ──> Branding.Logo
                                                                    │
                                                    ┌───────────────┴───────────────┐
                                                    ▼                               ▼
                                            email inline part               e-ticket PDF
```

The two halves read the **same** stored object and never share a derivative: the
browser gets the original at its stored address (FR-008c), and only the documents
get the downscaled copy (FR-013). The receipt PDF appears nowhere on this diagram
— it draws no mark today, and FR-009 excludes it.
