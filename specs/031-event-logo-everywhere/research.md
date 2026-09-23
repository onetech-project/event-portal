# Phase 0 Research: The Event's Logo Everywhere It Belongs

**Feature**: `031-event-logo-everywhere` | **Date**: 2026-09-23

The spec carried no `NEEDS CLARIFICATION` — seven questions were settled in the
2026-09-22 and 2026-09-23 clarification sessions. What follows resolves the
*implementation* unknowns those answers left open, and records three findings
that changed the spec itself.

Every claim below was verified against this repository. Where something could
not be verified, it says so.

---

## R1 — Downscaling the logo (FR-013)

**Decision.** `golang.org/x/image/draw`, via
`draw.CatmullRom.Scale(dst, dstRect, src, srcRect, draw.Src, nil)`. Pinned at
`v0.25.0`.

**Rationale.** The Go standard library cannot resample: `image/draw` composites
but does not scale. `x/image@v0.25.0` is already in the local module cache, so
vendoring works offline. It brings **two packages, four files, ~302 KB** —
`x/image/draw` and `x/image/math/f64` — a 0.97% increase to `backend/vendor`.
`draw/gen.go` carries `//go:build ignore` and is not vendored. `x/image` requires
`golang.org/x/text v0.23.0`, but the repo already pins `v0.41.0`, and module-graph
pruning means the older go.mod is never needed.

The backend's dependency list is not a closed enumeration the way the frontend's
is — the constitution's Technology Stack bullet names the frontend's runtime
dependencies as binding and says no such thing about Go — so this addition needs
no amendment.

**Alternatives considered.**
- *`draw.ApproxBiLinear` / `draw.BiLinear`.* Cheaper, lower quality. Rejected:
  this runs at most once per logo per process behind the FR-015 cache, so quality
  is free.
- *A hand-rolled box filter on stdlib only.* Avoids the dependency by
  reimplementing a solved problem badly for a brand mark.
- *`nfnt/resize`, `disintegration/imaging`.* Unmaintained or much larger, and
  neither is in the module cache, so neither installs offline.

---

## R2 — Bounding the decode (FR-014)

**Decision.** Gate on `image.DecodeConfig` before `image.Decode`. Reject when
`int64(w)*int64(h) > 16_000_000` or either dimension is `<= 0`. Register
`image/png` and `image/jpeg` only — deliberately **not** `image/gif`.

**Rationale.** `DecodeConfig` reads the header alone. Measured on a 3000×2000
PNG: `DecodeConfig` allocates ~5.5 KB, a full `Decode` allocates ~24 MB. PNG
answers from the 25-byte IHDR; JPEG answers once the stream reaches SOF0.

The bomb is real and `MaxProofBytes` does not bound it: Go's PNG decoder
allocates `width*height*4` before reading IDAT, and zlib's maximum ratio is
~1032:1, so a 5 MB PNG of uniform pixels implies ~1.29 Gpx and **~5.2 GB**
decoded. The file-size ceiling bounds the file, never the pixels.

16 MP caps the decoded buffer at 64 MB — defensible as a single allocation in an
API process, above a 12 MP phone photo, and ~8× the longest side of the derived
image, so an organiser who photographs their signage still gets branding.

Leaving GIF unregistered makes `DecodeConfig` return `image.ErrFormat` for one,
which lands in the FR-016 fallback by construction rather than by an added check.
`objectstore.AllowedContentTypes` admits only JPEG and PNG, so this agrees with
the upload policy.

**Use `DecodeConfig`'s returned format name as the authority**, not the
`uploads.content_type` column. That column holds the value the *client* chose at
mint time; `pkg/objectstore/sniff.go` says so explicitly, and the upload-verify
sweep exists because of it.

**Alternatives considered.** A byte-size check alone (exists already, proves
nothing about pixels). `SniffContentType` alone (gives format, not dimensions —
useful as a cheap first gate, useless as a bomb guard). An `io.LimitReader`
around the decode (the allocation is driven by IHDR, not by input length).

---

## R3 — Preserving the stored format (FR-011)

**Decision.** Scale into `*image.NRGBA`. Encode PNG with
`png.Encoder{CompressionLevel: png.BestCompression}`, JPEG with
`&jpeg.Options{Quality: 85}`. Declare `"PNG"` or `"JPG"` to gofpdf.

**Rationale.** gofpdf accepts `"JPG"`, `"JPEG"`, `"PNG"` and `"GIF"`
case-insensitively and normalises `jpeg` → `jpg`; anything else sets
`unsupported image type`.

`*image.NRGBA` rather than `*image.RGBA` because 8-bit **premultiplied** storage
is lossy in low-alpha pixels:

```
src={200 120  40 a=3} -> premul={2 1 0 3} -> back={170  85  0 a=3}
src={ 17 200  90 a=5} -> premul={0 3 1 5} -> back={  0 153 51 a=5}
```

An `*image.RGBA` destination destroys colour wherever alpha is low — which is
precisely the soft edge of a logo. `*image.NRGBA` satisfies `draw.RGBA64Image`,
so it still takes a fast path, and it is what `png.Decode` already returns for an
RGBA PNG.

`png.Encode` chooses its own colour type — `cbTC8` when the image is opaque,
`cbTCA8` otherwise — so an opaque logo sheds its alpha channel automatically. No
setting required.

**Incidental benefit.** gofpdf refuses 16-bit and interlaced PNGs outright. A
re-encode always emits 8-bit non-interlaced, so a downscaled logo is always
digestible. FR-013 forbids re-encoding an in-bounds logo, so a *small* 16-bit or
interlaced PNG still reaches gofpdf raw — which R12 covers.

**Alternatives considered.** Normalising everything to PNG (inflates a
photographic JPEG 5–10×). Normalising to JPEG (flattens transparency onto the
dark band). Compositing alpha onto `#151a26` (rejected in the spec's
Assumptions).

---

## R4 — Target dimensions (FR-013)

**Decision.** Fit inside **512 × 256 px**, aspect preserved, never upscaling:
`s = min(1, 512/w, 256/h)`.

**Rationale — the real rendered sizes, read from the constants.**

| Surface | Rendered at | Source |
|---|---|---|
| e-ticket PDF | **14.0 mm** tall, width free | `bandHeight 21.0 − 2 × logoBandInset 3.5` |
| email | **108 CSS px** wide | `service.go` `emailHeader` |

14 mm is 165 px at 300 DPI and 331 px at 600 DPI. 108 CSS px is 432 px at 4×
device pixel ratio. So 512 × 256 clears both with headroom, and caps the decoded
buffer at 512 KB.

**Measured encoded sizes**, and the resulting PDF cost:

| Source | Encoded | PDF delta |
|---|---|---|
| PNG 512×256 opaque | 2,386 B | 2,737 B |
| PNG 512×256 with alpha | 6,459 B | 6,621 B |
| JPEG 512×256 q85 | 6,906 B | 7,238 B |
| *current* `jive-logo-white.png` 800×455 | 14,570 B | 14,937 B |

The derived logo is **smaller than the mark shipping today**. Embedded twice
(inline part plus `tickets.pdf`) it is ≈13 KB raw, ≈18 KB base64 — about 50×
under SC-003's 1 MB ceiling.

**Alternatives considered.** 324 × 183 (email at exactly 3× DPR) — too tight for
300 DPI print once a wide mark is fitted to a 14 mm height. 1024 × 512 — four
times the pixels for nothing visible at either destination. Two variants, one per
destination — rejected in the spec's 2026-09-22 clarification.

---

## R5 — The derived-bytes cache (FR-015)

**Decision.** A mutex-guarded map with a bounded entry count and idle eviction,
following `pkg/httpx/cooldown.go`. Collapse concurrent misses with
`golang.org/x/sync/singleflight`, **already vendored and already used here**.
No new dependency. Cache negative results too.

**Rationale.** No LRU library is vendored and none is in the module cache, so one
could not be added offline. The repo's established in-process-state pattern is a
mutex-guarded map with time-based eviction — `pkg/httpx/cooldown.go` and
`internal/auth/lockout.go` are the same shape, and the former states the reason:
Redis is out of scope for this kind of state. `pkg/cache` is Redis-backed and
must not be reached for here; the spec is explicit that Principle VII is
untouched because nothing new enters Redis.

Keys are unique per upload, so there is **no invalidation** — only a bound, so a
long-lived process serving many events does not accumulate. Entries are 7–15 KB,
so a few hundred is single-digit MB.

Caching negative results is what makes FR-016 cheap rather than a 5 MB fetch per
email for an event with a broken logo.

**Alternatives considered.** `sync.Map` (used nowhere in this codebase's
non-test code, and the eviction sweep wants a plain lock anyway). A vendored LRU
(a new dependency for ~40 lines of map, and unavailable offline). Redis (Principle
VII scope).

---

## R6 — The notification port (FR-017)

**Decision.** A **two-step** port declared in `internal/notification`, satisfied
by a new adapter in `cmd/api/adapters.go` beside `pointsEventAdapter`, wired in
`main.go` immediately after the existing `eventSvc.WithBrandAssets(...)` call.

```go
type EventLogos interface {
    LogoRef(ctx context.Context, eventID uuid.UUID) (key string, ok bool, err error)
    LogoBytes(ctx context.Context, key string) ([]byte, error)
}
```

**Rationale.** Two steps rather than one because of FR-015: a single
bytes-returning call would pull up to 5 MB from the store on **every** email,
including cache hits. `LogoRef` is one indexed read; `LogoBytes` runs only on a
miss.

The adapter needs `pointsRepo` and `proofStore`, and nothing else.
`points.Repository.BrandAssetFor` already returns `ObjectKey` **and**
`ContentType` — the pair FR-011 needs. The existing `eventBrandAssetsAdapter.Current`
calls it but discards the content type, so this is a sibling adapter rather than
a reuse. `event.Service.BrandAssetURL` is *not* usable: it returns a URL, and
FR-010 forbids the documents referencing a remote address.

Declaring the port without `pkg/objectstore` types keeps the domain free of
storage concepts. `pkg/objectstore` is not a domain, so importing it would pass
the architecture test — but not importing it is cleaner and is what FR-017 asks.

**`cmd/api/architecture_test.go` enforces six things**, and one of them bounds
this design: nothing new may appear directly under `internal/` outside the seven
declared domains plus `testsupport`. **A new `internal/imaging` package would
fail.** The downscaler lives inside `internal/notification/` or under `pkg/`.

**Reading full bytes.** `objectstore.Proofs` exposes only
`ReadPrefix(ctx, key, n)`, whose doc says "nothing may widen it into a general
download". `ReadPrefix(ctx, key, MaxProofBytes+1)` works functionally with no
interface change, but reads against that comment. A new narrowly-documented
method is cleaner and touches `NoOp` plus **three test fakes**
(`internal/points/verify_test.go`, `internal/points/story_submit_test.go`,
`internal/event/assets_test.go`). Either way `NoOp.ReadPrefix` returns
`ErrDisabled`, which is exactly the FR-016/SC-005 fallback. **Decided in the
plan, not here.**

**Alternatives considered.** Extending `eventBrandAssetsAdapter` with a second
method — legal, but conflates the `event.BrandAssets` role with a second
consumer. Calling `event.Service` from `notification` — violates the architecture
test and FR-010.

---

## R7 — Threading a per-order `Branding` (FR-009)

**Decision.** Add logo bytes and format to `Branding`, add one `Service` method
returning a per-order copy, change **four call sites**. Every pure render
function keeps its signature.

**Rationale.** `Branding` is already passed **by value** into every renderer, so
a per-order copy needs no signature change — which is what `branding.go` means
when it says the values are injected "so the render functions stay pure and
testable".

| Call site | Becomes |
|---|---|
| `buildDocuments(order, tickets, s.brand)` | `…, brand)` |
| `buildEmailBody(order, tickets, s.brand)` | `…, brand)` |
| `buildTickets(order, tickets, s.brand)` | `…, s.brandFor(ctx, order))` |
| `buildReceipt(order, s.brand)` | `…, s.brandFor(ctx, order))` |

In `SendTicketEmail`, `brandFor` is called **once** before both, so the email
body and the PDF cannot disagree about the mark — the same reason those two were
centralised originally.

**The content ID is load-bearing and must become dynamic.** `cidLogo` is a
constant used three ways: the `cid:` in the body, the inline part's `Filename`,
and — through go-mail — the Content-ID itself. `smtp.go` warns that the filename
**must keep its extension**, because go-mail derives the part's Content-Type from
it via `mime.TypeByExtension`, and a name without one becomes
`application/octet-stream`, which Outlook declines to render. A JPEG logo
therefore needs `event-logo.jpg` and `ContentType: "image/jpeg"`. A
`logoCID(brand)` helper keeps `emailHeader`'s signature and is the smaller diff.

`service.go` also hardcodes `ContentType: "image/png"` on the inline part. That
is a second place the dynamic type must reach.

**Tests that must move in the same change:** `export_test.go`'s `CidLogo`
constant and its `BrandMarkBox` helper (which hardcodes `ImageType: "PNG"`),
`service_test.go`'s assertions on `cid:jive-logo-white.png` and on the inline
part's `image/png`, and `smtp_test.go`'s `Content-ID: <jive-logo-white.png>`.

**Alternatives considered.** A second parameter threaded beside `Branding` —
doubles every signature and creates a second thing a caller can forget.
Resolving inside the renderers — puts a network call in a pure function.
Storing the resolved logo on `Service` — wrong lifetime; it is per-order.

---

## R8 — Why the web does not resize (FR-008c)

**Decision.** Serve the stored object unmodified. No image optimizer, no proxy,
no resize.

**Rationale.** Routing logos through `next/image` was specified first and
withdrawn after four blocking costs were verified against this repo:

1. **The optimizer refuses loopback addresses.** Next 16.3.3's
   `fetchExternalImage` resolves the upstream hostname and throws
   `400 "url" parameter is not allowed` for a private IP unless
   `images.dangerouslyAllowLocalIP` is true. The local store is
   `http://localhost:9100`. Every event logo would fail in local development and
   across the entire acceptance run. The flag is global, so enabling it for the
   rig weakens SSRF protection in the shipped config.
2. **`remotePatterns` is build-time only**, for two independent reasons — the
   client loader reads a DefinePlugin substitution, and the server optimizer
   reads `.next/required-server-files.json`. `frontend/Dockerfile` states the
   opposing doctrine outright: *"Deliberately no `NEXT_PUBLIC_*` build args.
   Inlining configuration here would weld the image to one environment and make
   'promote the UAT image to prod' impossible."*
3. **It does not degrade as FR-008c originally required.** The host check is
   wrapped in `if (process.env.NODE_ENV !== 'production')`, so a production build
   does not throw — the optimizer answers 400 and the visitor sees a broken
   image.
4. **The optimizer fetches server-side.** The browser-facing store address is not
   necessarily reachable from the application server; under compose,
   `http://localhost:9100` inside the frontend container addresses the frontend.

Adopting `next/image` would also be the codebase's **first** use of it: there are
currently zero imports and thirteen plain `<img>` elements, each with an
`eslint-disable` and a comment explaining the choice.

**Resizing the stored bytes was rejected separately.** `admin-event.spec.ts`
asserts a logo is stored "byte for byte what was chosen", because a logo is
usually a transparent PNG and re-encoding would put a white rectangle behind an
organiser's mark.

**Alternatives considered.** A same-origin route handler proxying and resizing —
runtime-configured and avoids every cost above, but puts logo bytes through two
extra hops and adds an endpoint, for a problem that only a pathological upload
creates. Capping uploads at 512 KB — considered three times and rejected each
time.

---

## R9 — Cache-Control on brand objects (FR-008b)

**Decision.** Set it **server-side after the object lands**, in the existing
upload-verify sweep.

**Rationale.** The presigned POST policy cannot carry it. The vendored
`minio-go/v7 v7.3.0` `PostPolicy` has eighteen setters and **no**
`SetCacheControl`; upstream `master` has the same list, so upgrading does not
help. `SetCondition` is hard-restricted to three `X-Amz-*` keys, and
`PostPolicy.conditions` and `.formData` are unexported, so nothing can be
injected from outside the package.

`CacheControl` **is** supported on server-side writes —
`PutObjectOptions.CacheControl` and `CopyDestOptions.CacheControl`.

`Service.VerifyLandedUploads` already reads each landed object's first bytes to
check its declared type against its actual bytes, and already marks it verified
or rejects it. Attaching the header there costs one more store call on a path
that already exists, and the sweep is where the object is known to be present and
valid.

**Accepted cost:** the sweep is asynchronous, driven by `UPLOAD_SCAN_INTERVAL`
(default 1m), so a logo may be served without the header for up to a minute.
That is a cache hint, not correctness.

**Unverified alternative, deliberately not taken.** Adding `Cache-Control` to the
returned `fields` map would be a one-line change. AWS S3 rejects form fields not
covered by a policy condition; MinIO's validation is reportedly more lenient, but
that could not be confirmed from this repo or the vendored SDK, and the failure
mode is every brand upload returning 403 `Invalid according to Policy`. Not worth
the risk for one line.

---

## R10 — Resolving the event inside the guest chrome (FR-008a)

**Decision.** Resolve the current event from a client leaf inside `SiteHeader`,
using the existing `useCurrentEventSlug` + BFF-route pattern. **No route layout
moves.**

**Rationale.** `SiteHeader` lives in `app/(visitor)/layout.tsx`, which has no
event; the event is fetched one level down. But `useCurrentEventSlug` already
reads the *child* segment's params from a parent layout — Next provides
`PathParamsContext` once at the router root, verified in that hook's own comment
against the installed Next 16 — and `HelpLink` and `SocialRow` already use it to
resolve the current event from inside this exact chrome.
`app/api/events/[slug]/social/route.ts` is the matching BFF route, and it already
fetches the whole `EventDetail` server-side and returns one slice of it.

The hook is also *correct by construction* for FR-004 vs FR-005: `/events` shares
the prefix but names no event, and `useParams` returns `{}` there where a
`startsWith("/events")` test would not.

**Moving the header was priced and rejected.** It would:

- strand four boundaries — the group's `loading`, `error` and `not-found`, plus
  the journey's cold-load shell — each of which would render with no header;
- require a second header host for the event list;
- **double the `role="banner"` landmark** unless the parent's is removed, which
  makes `getByRole("banner")` a Playwright strict-mode violation and breaks ~10
  assertions in `event-social.spec.ts`;
- break `dead-ends.spec.ts`'s two "a dead end still says whose site it is"
  assertions and `event-social.spec.ts`'s unknown-event Help link;
- and **still** show no header during a cold shared-link arrival, because
  `(journey)/loading.tsx` sits *above* the layout that has the event — that file's
  own comment documents exactly this.

So the relocation does not even buy what it appears to: it trades a logo swap for
a whole-header appearance on the arrival path the spec cares most about.

**Accepted cost.** The mark swaps after hydration. `help-link.test.tsx` records
that the project already accepted this shape — "the fallback is also the initial
value" — though a visual swap is more noticeable than an href swap. SC-006 was
amended to speak about the settled state.

**Not applicable to the leaderboard.** That route group sits outside `(visitor)`
and draws none of this chrome. The board receives its event as server-rendered
props and the mission page already reads the full event detail server-side, so
both resolve the mark with no client fetch and no transition.

---

## R11 — Where the shared mark lives (FR-008)

**Decision.** `frontend/components/layout/event-mark.tsx`, a presentational
**server** component.

**Rationale.** The frontend directory contract files `components/layout/` as
"page chrome — cross-cutting, not a domain", and the lint config forbids
`components/admin/**` and `components/visitor/**` importing each other, naming
`components/ui`, `components/icons` or `components/layout` as the homes for
anything genuinely shared. `SidebarShell` — which already renders an event logo
with an icon-square fallback — lives in `components/layout/`, so a mark filed
under `components/visitor/` could never be reused there.

Keeping it presentational, with the data arriving as props, is the same split
`SiteFooter`/`SocialRow` and `SiteHeader`/`HelpLink` already use: a server
component for the markup, a client leaf for the request-time read.

**Mechanical obligations**, all enforced: a colocated `event-mark.test.tsx`
(`contract/test-required` — and its baseline "may shrink and must not grow", so a
new module cannot join it), exactly one export
(`contract/one-component-per-file`), a new hook under `hooks/<domain>/` named for
what it exports (`contract/hook-placement`), and a file under 500 lines.

The existing `<img>` comments in `site-header.tsx` and `leaderboard-header.tsx`
explain choices this change revisits. They must be **rewritten, not merely
suppressed** — `leaderboard-header.tsx`'s in particular names the object-store
address as the obstacle, which is still the reason the plain `<img>` stays.

---

## R12 — A live defect this feature would activate (FR-016a)

**Finding.** `drawBrandMark` clears gofpdf's latched error **only** when image
registration succeeded and placement failed:

```go
if info == nil { info = pdf.RegisterImageOptionsReader(...) }
if pdf.Ok() && info != nil && info.Height() > 0 {
    ...
    pdf.SetError(nil)      // ← unreachable when registration itself failed
}
// falls through to the wordmark with the error still latched
```

When registration fails, `pdf.Ok()` is false, the guard skips the whole block,
and the error survives to `Output()`. Reproduced: `RenderTicketsPDF` returns
`not a PNG buffer` and zero bytes, `buildDocuments` fails, `SendTicketEmail`
returns an error — **the buyer receives no tickets at all.**

The comment is honest about its own scope; it simply never covered the other
case. It is unreachable today because the embedded asset is always a valid PNG.
**This feature makes it reachable** the first time an organiser's logo is stored
as a JPEG — and also for a 16-bit or interlaced PNG small enough that FR-013
skips the re-encode, both of which gofpdf refuses.

**Decision.** Fix it under FR-016a, with a Go test confirmed to fail against the
unfixed code. The Go tier reproduces it directly and cheaply, which is the right
tier for a pure render defect; the acceptance suite covers the feature around it.

---

## Open items carried into the plan

1. **Whether to add a bounded-read method to `objectstore.Proofs`** or call
   `ReadPrefix` with a large `n` against its own doc comment (R6). Three test
   fakes plus `NoOp` implement that interface.
2. **The fallback glyph.** The spec assumes a ticket glyph in the tinted square
   `SidebarShell` uses; `SidebarShell` itself uses `Store` and deliberately shows
   the icon *alone*, because showing the name in two places produced an ambiguous
   query its own test caught. `EventMark` needs a prop to suppress the name if it
   is ever reused there — and FR-007 wants icon **and** name on the surfaces this
   feature covers.
