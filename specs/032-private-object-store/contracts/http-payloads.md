# Contract: HTTP Payloads That Carry an Image Address

Every response the API gives that names a stored image. Field **names and types are
unchanged**, so no client breaks. What changes is what the value is.

"Signed link" means a URL meeting [signed-links.md](signed-links.md). Every consumer MUST
treat an image address as **opaque**: render it, never parse it, never store it, never build
one.

---

## Guest

### `GET /api/v1/event` — the listing (cached, `events_public`)

```jsonc
[
  {
    "id": "…", "name": "…", "slug": "…", "venue": "…", "address": "…",
    "start_date": "…", "end_date": "…",
    "banner_url": "https://store.example/ticketing/brand/…/….jpg?X-Amz-…" // or a plain URL, or null
  }
]
```

`banner_url` resolution, per card (FR-021):

| Uploaded banner | Link produced | `events.banner_url` | Value |
|---|---|---|---|
| yes | yes | any | **signed link** |
| yes | no (store off, signing failed) | set | the column |
| yes | no | null | `null` |
| no | — | set | the column |
| no | — | null | `null` → the page renders its placeholder |

- **Cost**: zero database reads on a listing cache hit, one per miss (FR-021a). One `MGET`
  plus a signature for each link not yet cached.
- **Never an error**: a signing or cache failure degrades that card to the column (FR-011).

### `GET /api/v1/event/{slug}` — detail (uncached)

- `banner_url` follows the same table as the listing.
- `logo_url` is a signed link, or `null` for no logo, a disabled store or a failure (spec
  031 FR-002, unchanged).

### Next.js `GET /api/events/{slug}/brand` — guest header

- It passes through `{ name, logo_url }` from the detail response, with
  `Cache-Control: no-store` (unchanged, and required by FR-017).

### Leaderboard board and mission page

- `event.logo_url` is a signed link, or `""` when the event has none (unchanged sentinel).

---

## Staff

### `GET /admin/brand/{kind}` and `GET /super-admin/events/{id}/brand/{kind}`

```json
{ "url": "https://…?X-Amz-…" }
```

- `url` is a signed link, or `null`.
- **New consumer**: the Super Admin event form reads `kind = banner` as a **display-only**
  preview (FR-021b). It MUST NOT be written into the form's `bannerUrl` value.

### Admin event views (`EventAdminView`)

- `banner_url` is **unchanged: the raw column.** The Super Admin form round-trips it on save.
  Putting a signed link here would write an address that dies within 7 days into
  `events.banner_url`.

### Proof and story reads (spec 028 FR-094, spec 029)

- **Unchanged** apart from the host (FR-009): a signed link valid for **5 minutes**, minted
  per read for the requesting staff member, never cached, never reused (FR-016).

---

## What no response ever carries

- An unsigned address to any stored object.
- An object key.
- A link to a proof or story object on a guest surface. `BrandLinks` refuses non-brand keys
  (FR-006).
