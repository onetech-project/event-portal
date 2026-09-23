# Contract: the notification domain's logo port

**Feature**: `031-event-logo-everywhere` | **Date**: 2026-09-23

How an event's logo reaches the ticket email and the e-ticket PDF without the
`notification` domain importing another domain.

---

## The port

Declared in `internal/notification`, satisfied in `cmd/api`. Principle II
forbids `notification` importing `points` or `event`;
`cmd/api/architecture_test.go` enforces it.

```go
// EventLogos is the contract this domain declares for an event's brand mark.
//
// TWO STEPS, NOT ONE, and that is the whole design. A single bytes-returning
// call would pull up to 5MB from the object store on EVERY send, including the
// overwhelming majority that hit the in-process memo. LogoRef is one indexed
// read; LogoBytes runs only on a miss.
type EventLogos interface {
    // LogoRef identifies the event's live logo object. ok=false means the event
    // has none, which is ordinary and never an error.
    LogoRef(ctx context.Context, eventID uuid.UUID) (key string, ok bool, err error)

    // LogoBytes returns that object's contents, bounded.
    LogoBytes(ctx context.Context, key string) ([]byte, error)
}

func (s *Service) WithEventLogos(l EventLogos) *Service
```

**No `objectstore` types cross this boundary.** The domain deals in an opaque
`key` and bytes, so it gains no storage vocabulary. `pkg/objectstore` is not a
domain and importing it would pass the architecture test — not importing it is
what FR-017 actually asks for.

**Optional, like every other `With…`.** Unwired, the service reports no logo and
every document carries the embedded platform mark. That is the object store's
soft-dependency rule: a missing feature, never a broken delivery.

### Satisfied by

A new adapter beside `pointsEventAdapter`, holding `pointsRepo` and
`proofStore` and nothing else.

- `LogoRef` → `points.Repository.BrandAssetFor(ctx, TypeEventLogo, eventID)`,
  returning `ObjectKey`. The existing `eventBrandAssetsAdapter.Current` calls the
  same method but discards the content type, so this is a **sibling**, not a
  reuse.
- `LogoBytes` → `proofStore.ReadPrefix(ctx, key, MaxProofBytes+1)`. The `+1` makes
  a truncated read detectable rather than silently short.

`event.Service.BrandAssetURL` is **not** usable here: it returns a URL, and
FR-010 forbids the documents referencing a remote address.

Wired in `main.go` immediately after `eventSvc.WithBrandAssets(...)`, where
`pointsRepo` and `proofStore` both already exist. It cannot go in
`NewService` — `notificationSvc` is constructed long before `pointsRepo`.

---

## Resolution, end to end

```
brandFor(ctx, order)
  │
  ├─ order.Event.ID is nil ──────────────────────────► s.brand   (platform mark)
  ├─ s.logos == nil ─────────────────────────────────► s.brand
  │
  ├─ LogoRef(eventID)
  │    ├─ err ──────────────── log ──────────────────► s.brand
  │    └─ !ok (no logo) ─────────────────────────────► s.brand
  │
  └─ memo[key]                       ◄── keyed by OBJECT KEY, unique per upload
       ├─ hit (success) ─────────────────────────────► s.brand + Logo
       ├─ hit (negative) ────────────────────────────► s.brand
       └─ miss, under singleflight:
            LogoBytes(key)
              ├─ err ────────── log, memo negative ──► s.brand
              └─ ok
                 DecodeConfig
                   ├─ ErrFormat / w,h ≤ 0 ──────────► memo negative, s.brand
                   ├─ w*h > 16MP ──── log ──────────► memo negative, s.brand
                   └─ in bounds
                      ├─ fits 512×256 ── use verbatim, NO re-encode  (FR-013)
                      └─ larger ──── Decode → CatmullRom.Scale → encode
                                     same format in, same format out  (FR-011)
                         └─ any error ── log ───────► memo negative, s.brand
```

**Every leaf is `s.brand`.** There is no path from this resolution to a failed
delivery — which is FR-016, and which FR-016a is required to make true.

`brandFor` is called **once** per send, before both the email body and the PDF,
so the two cannot disagree about the mark.

---

## `Branding`, and the precedence chain

```go
Logo       []byte       // THIS ORDER's event logo, already derived
LogoFormat ImageFormat  // decided by decoding, never by the stored content type
```

```
Branding.Logo  →  Branding.LogoPath (operator file override)  →  embeddedLogo
```

The existing rule survives intact: a configured path that cannot be read falls
back to the embedded asset rather than to nothing, because a typo in an
environment variable must not strip the mark from every document.

`Branding` is passed **by value** into every renderer, so a per-order copy
changes **four call sites** and **no signatures**. The render functions stay
pure, which is what `branding.go` says they are for.

---

## The content ID must become dynamic

`cidLogo` is a constant doing three jobs: the `cid:` in the body, the inline
part's `Filename`, and — through go-mail — the Content-ID itself.

**The extension is load-bearing.** `smtp.go` already warns: go-mail derives the
part's Content-Type from the filename via `mime.TypeByExtension`, and a name
without one becomes `application/octet-stream`, which Outlook declines to
render.

| Format | Filename / CID | Inline part `ContentType` | gofpdf `ImageType` |
|---|---|---|---|
| PNG | `event-logo.png` | `image/png` | `"PNG"` |
| JPEG | `event-logo.jpg` | `image/jpeg` | `"JPG"` |

A `logoCID(brand)` helper keeps `emailHeader`'s signature and is the smaller
diff. `service.go` also hardcodes `ContentType: "image/png"` on the inline part
— a second place the format must reach.

**Invariant to preserve:** every `cid:` in the HTML resolves to an `Inline`
entry, and every `Inline` entry is referenced. Spec 016 already tests this.

---

## The email's fixed height must go (FR-012)

```html
<img src="cid:…" width="108" height="61" …>
```

`108:61` is the embedded JIVE mark's exact ratio. Outlook's Word engine honours
width/height **attributes** specifically — that is why the `PixelsPerInch`
block above it exists — so any logo of a different shape renders distorted.

Width stays capped; height follows the asset's own ratio. `max-width:100%` and
`height:auto` are already present and already carry the responsive case.

---

## FR-016a — the unguarded error path

```go
if info == nil { info = pdf.RegisterImageOptionsReader(...) }
if pdf.Ok() && info != nil && info.Height() > 0 {
    ...
    pdf.SetError(nil)   // ← only reachable when REGISTRATION succeeded
}
// falls through to the wordmark with the error still latched
```

When registration itself fails, `pdf.Ok()` is false, the guard skips the block,
`SetError(nil)` never runs, and the latched error survives to `Output()`.
`RenderTicketsPDF` returns an error and zero bytes, `buildDocuments` fails, and
`SendTicketEmail` returns an error — **the buyer receives no tickets at all.**

Reachable from three inputs, all of which this feature newly admits:

- a JPEG logo declared as `"PNG"` (which FR-011 also fixes, at the other end);
- a **16-bit** PNG — gofpdf: `16-bit depth not supported in PNG file`;
- an **interlaced** PNG — gofpdf: `interlacing not supported in PNG buffer`.

The last two survive FR-011 entirely, because a logo already within 512 × 256 is
**not** re-encoded (FR-013) and so reaches gofpdf exactly as stored. FR-011 alone
would leave the trap armed.

**Required shape:** clear the latched error on the registration-failure path too,
then fall through to the wordmark. Per Principle VIII this arrives with a Go test
**confirmed red against the unfixed code** — a pure render defect belongs in the
Go tier, where it reproduces in milliseconds.
