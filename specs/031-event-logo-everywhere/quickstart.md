# Quickstart: validating the event logo everywhere

**Feature**: `031-event-logo-everywhere` | **Date**: 2026-09-23

How to prove this feature works. Scenarios only — shapes live in
[contracts/](./contracts/), decisions in [research.md](./research.md).

---

## Prerequisites

The runner owns none of these. Start them first.

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit objectstore objectstore-init
docker compose run --rm migrate up
```

**Mailpit and the object store are both mandatory here**, not optional: the
delivery scenario reads the real message off Mailpit, and every scenario needs a
logo actually stored. `objectstore-init` grants anonymous `s3:GetObject` on the
brand prefix only — without it a logo uploads and then 403s.

**Migrate the test database separately.** `docker compose run --rm migrate up`
does not touch `ticketing_test`, and both test tiers use it.

**The Go suite and the acceptance suite share one database and MUST NOT run at
the same time.** Both point at `ticketing_test` on 5433, and every
database-backed Go package truncates it on setup. Starting one mid-run of the
other deletes the seeded admin and produces a wall of `401` failures across
unrelated specs that looks nothing like a database problem.

**Kill stale servers on all four e2e ports first** — `3100`, `8100`, `8101`,
`8102`. `reuseExistingServer` is on outside CI, so anything already listening is
adopted silently, with no piped output.

---

## Vendoring the one new dependency

`golang.org/x/image@v0.25.0` is in the local module cache, so this works
offline. The `@v0.25.0` is **required** — a bare `go get` resolves `@latest`
through the proxy and needs network.

```bash
cd backend
GOFLAGS=-mod=mod GOPROXY=off go get golang.org/x/image@v0.25.0
GOPROXY=off go mod vendor
GOPROXY=off go build ./...
```

**Expected:** `vendor/modules.txt` gains `golang.org/x/image/draw` and
`golang.org/x/image/math/f64` and nothing else; `vendor/` grows by ~302 KB;
`golang.org/x/text` does **not** change version. Do **not** run `go mod tidy`
offline — it walks the whole module graph and may want go.mod files the cache
lacks.

---

## Tier 1 — Go

```bash
cd backend && ./scripts/test.sh ./internal/notification/... ./internal/event/...
```

### The red-first one (FR-016a)

**Write this before the fix and watch it fail.** A regression test never seen red
proves nothing.

| Given | When | Then (unfixed) | Then (fixed) |
|---|---|---|---|
| `Branding` carrying **JPEG** bytes | render the e-ticket PDF | **error, zero bytes** — `not a PNG buffer` | a PDF, with the mark drawn |
| `Branding` carrying a **16-bit** PNG | same | error, zero bytes | a PDF, falling back to the wordmark |
| `Branding` carrying an **interlaced** PNG | same | error, zero bytes | a PDF, falling back to the wordmark |

The last two matter because a logo already within 512 × 256 is **not** re-encoded
(FR-013), so it reaches gofpdf exactly as stored. FR-011 does not save them; only
FR-016a does.

### Derivation (FR-011, FR-013, FR-014)

| Input | Expected |
|---|---|
| PNG 2000 × 1200 | scaled to fit 512 × 256, still **PNG**, alpha intact |
| JPEG 2000 × 1200 | scaled, still **JPEG** |
| PNG 300 × 150 | returned **verbatim** — no re-encode |
| header claiming 20000 × 20000 | refused before decode; platform mark; logged |
| a ZIP with a `.png` name | refused as `ErrFormat`; platform mark |
| store returns an error | platform mark; **negative result memoised** |

**Assert the bomb guard does not decode.** Refusal must come from the header
read, not from an allocation — that is the whole point of FR-014.

**Assert the memo is keyed by object key** and that a *second* send performs no
second fetch.

### Threading (FR-009, R7)

- One send resolves the branding **once**: the email body and the PDF carry the
  same mark.
- A JPEG logo yields `event-logo.jpg`, `image/jpeg`, and a matching `cid:`.
  **The extension is load-bearing** — go-mail derives the part's Content-Type
  from the filename, and a name without one becomes `application/octet-stream`,
  which Outlook declines to render.
- Every `cid:` in the HTML resolves to an `Inline` entry, and every `Inline`
  entry is referenced.
- **The receipt is unchanged.** It draws no mark today and FR-009 excludes it.

### Public payload (FR-001, FR-002)

| Given | Then |
|---|---|
| event with a logo | `logo_url` is the public address |
| event without | `logo_url` is `null`, event complete |
| store disabled | `logo_url` is `null`, event complete |
| store errors | `logo_url` is `null`, **event still complete** |

---

## Tier 2 — frontend units

```bash
cd frontend && bun run test:unit
```

- `EventMark` renders the image when given a URL; renders icon **and** name when
  given `null` or `""`.
- `HeaderEventMark` shows the platform mark for `slug === ""`, for a pending
  query, and for a failed one.
- **`leaderboard-header.test.tsx` changes.** It currently asserts
  `queryByRole("img")` is null and the event's *name* is shown for an event with
  no logo — precisely the fallback FR-007 replaces. It is the one existing unit
  assertion that must change.

---

## Tier 3 — acceptance

**Run only this feature's specs.** The full run is the maintainer's, and a scoped
pass is evidence about this feature and nothing else — it does not mean the gate
passed.

```bash
cd frontend
bun run test:e2e -- specs/guest-purchase.spec.ts
bun run test:e2e -- specs/visitor-leaderboard.spec.ts
bun run test:e2e -- specs/story-mission.spec.ts
bun run test:e2e -- specs/admin-event.spec.ts
```

A new spec file needs its own `CLIENT_SUBNETS` entry in
`__test__/support/env.ts`, or it shares another spec's allowance.

Check the run log names the build and, if `rate-limit.spec.ts` is in scope, that
`[api-throttle]` lines actually appear — an adopted stale server on `8102`
produces no output and dies mid-run.

### Scenarios

**Journey wears the logo (FR-004).** Upload a logo through the real admin
surface, open `/events/<slug>`, walk to `/tickets` and checkout. The header
settles on that logo throughout.

> Assert the **settled** state, not the first paint. The mark resolves
> client-side (FR-008a), so the platform mark is what the server renders.
> Playwright's auto-retrying `toHaveAttribute` does this naturally; a
> synchronous read after `goto` would pin the transition instead of the outcome.

**Unbranded event (FR-007).** An event with no logo shows the icon mark and its
name — on the journey, the board and the mission page.

**Listing keeps the platform mark (FR-005).** `/events` shows the JIVE mark even
while an event with a logo is listed on it.

**One banner (FR-008a).** `getByRole("banner")` resolves to exactly one element
on every guest route. `event-social.spec.ts` already depends on this in ten
places; a second landmark is a strict-mode violation, not a soft failure.

**Delivery carries the logo (FR-009, FR-010).** Upload a logo, complete a
purchase, read the message off Mailpit: the inline part's bytes are derived from
that object, and the body's `cid:` resolves to it. `support/mail.ts` already has
`Inline[]`, `downloadAttachment()` and `cidReferences()`; `support/images.ts` has
`PNG_64` and `JPEG_64`. **No new harness.**

**Bytes are not rewritten (FR-008d).** `admin-event.spec.ts`'s existing
byte-for-byte logo assertion must keep passing. `Cache-Control` is metadata, not
content — that comparison must not start reading headers.

**Store down (SC-005, FR-016).** With the object store unavailable, the purchase
journey completes end to end and the ticket email is delivered, carrying the
platform mark. This is the constitution's soft-dependency rule and PRD.md's
"a guest page may reference a brand asset but must not fail without it".

---

## Both cache modes

```bash
cd frontend && E2E_CACHE_ENABLED=false bun run test:e2e -- specs/guest-purchase.spec.ts
```

**Expected: no behavioural difference.** Nothing new enters Redis, and the read
carrying `logo_url` is a single-record detail read that Principle VII keeps
outside the cacheable set in both modes. If this run differs from the cached one,
something was cached that should not have been.

---

## Manual check

Worth one pair of eyes before release, because none of the above sees it:

1. **A logo with a wide aspect ratio, in Outlook.** FR-012 removes the hardcoded
   `height="61"`; Outlook's Word engine honours width/height attributes
   specifically, so this is where distortion would show.
2. **A logo with a transparent background.** The email band is `#151a26` and
   alpha is preserved deliberately — a logo authored for a white page will look
   wrong there. That is an accepted risk, and the upload control's advisory text
   is what mitigates it. Confirm the advisory reads clearly.
