# Contract: HTTP surfaces

**Feature**: `031-event-logo-everywhere` | **Date**: 2026-09-23

Two changes. One field on an existing public response; one new
application-server route. **No new API endpoint, no new authenticated surface,
and no change to any existing request shape.**

---

## 1. `GET /api/v1/event/:slug` — one field added

The guest event detail. Unauthenticated, unchanged in every other respect.

### Response — added field

```jsonc
{
  "id": "…", "name": "JIVE Festival 2026", "slug": "jive-2026",
  // … existing fields unchanged …

  "logo_url": "http://localhost:9100/ticketing/brand/9f2c…-a1.png"
}
```

| Field | Type | Meaning |
|---|---|---|
| `logo_url` | `string \| null` | Public address of the event's live brand logo. `null` when the event has none, when the object store is disabled, or when the store could not answer. |

### Rules

- **`null` is an answer, not an error** (FR-002). All three "no logo" causes
  collapse to one value so a consumer has one branch.
- **The detail read MUST NOT fail because the logo could not be resolved.** An
  event whose logo lookup errors returns a complete event with `logo_url: null`.
  This mirrors what the leaderboard's own adapter already does.
- **Not cached** (FR-003). This is a single-record detail read, which Principle
  VII keeps outside the enumerated cacheable surfaces. An organiser's upload is
  therefore visible on the next request, and behaviour is identical with
  `E2E_CACHE_ENABLED=false`.
- **The address is public-read, not presigned.** Brand assets are the only
  content on the public-read prefix, precisely so a visitor's browser can fetch
  them with no credential. `PublicURL` refuses any key that is not on that
  prefix, so a proof key arriving here by any route yields no link.

### Not changed

`GET /api/v1/events` (the list) does **not** gain this field. FR-005 keeps the
listing on the platform mark, and that response is the cached list projection —
adding a field would pull it into Principle VII's surfaces for no benefit.

---

## 2. `GET /api/events/:slug/brand` — new application-server route

A **Next.js route handler**, not an API endpoint. It exists because the guest
chrome resolves its event in the browser (FR-008a) and Principle X forbids the
browser addressing the ticketing API directly.

It is modelled exactly on the existing `app/api/events/[slug]/social/route.ts`,
which already fetches the whole `EventDetail` server-side and returns one slice.

### Request

```http
GET /api/events/jive-2026/brand
```

No authentication. No body. No query parameters.

### Response `200`

```json
{ "name": "JIVE Festival 2026", "logo_url": "http://localhost:9100/…/brand/9f2c.png" }
```

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | The event's name — FR-007's fallback needs it, so it travels with the logo rather than in a second read. |
| `logo_url` | `string \| null` | As above. |

### Failure

| Condition | Status | Body |
|---|---|---|
| Event not found / unpublished | `404` | `{ "code": …, "message": … }` |
| API unreachable | `502` | as above |
| Anything else | `500` | `{ "code": "internal", "message": "Something went wrong." }` |

**Every failure renders as the FR-007 fallback**, never as a broken header. The
consumer treats a non-200 exactly as it treats `logo_url: null`.

### Headers

```http
Cache-Control: no-store
```

Matching the social route: the chrome must not outlive an organiser's edit.
The *logo object* is cached hard (FR-008b); the *answer about which logo* is not.

---

## 3. Object-store response headers — FR-008b

Brand objects gain a long-lived `Cache-Control` on the stored object.

```http
Cache-Control: public, max-age=31536000, immutable
```

`immutable` is honest here rather than optimistic: object keys end in a fresh
UUID, so a replaced logo is a **different address**. A long lifetime can never
serve a stale logo, because the stale key is no longer referenced by anything.

### How it is set

**Server-side, after the object lands** — in `VerifyLandedUploads`, on objects of
the brand types only. The presigned POST policy cannot express this header: the
vendored `minio-go/v7` `PostPolicy` has no `SetCacheControl`, upstream `master`
has the same setter list, `SetCondition` is restricted to three `X-Amz-*` keys,
and the policy's internals are unexported. `CacheControl` is supported only on
server-side writes.

### What it must not disturb

`admin-event.spec.ts` asserts a stored logo is *"byte for byte what was
chosen"*, because a logo is usually a transparent PNG and re-encoding would put
a white rectangle behind an organiser's mark. **`Cache-Control` is metadata, not
content** — the bytes are unchanged, and FR-008d says so explicitly. That
assertion must keep comparing bytes and must not start reading headers.

### Timing

The sweep is asynchronous (`UPLOAD_SCAN_INTERVAL`, default `1m`), so a
freshly-uploaded logo may be served without the header for up to a minute. A
cache hint arriving late is not a correctness problem, and nothing in the
feature depends on the header being present.
