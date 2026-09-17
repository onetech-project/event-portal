# API Contract: Event Social Media Links

**Feature**: [spec.md](../spec.md) | **Date**: 2026-08-24

Base path `/api/v1`. Update `api/openapi.yml` in the same change.

**No new public endpoint is added.** The guest read rides on the existing `GET /event/{slug}`, which
`EventFrame` already calls on every event-scoped page. That is a deliberate design decision, not an
omission — see [research.md](../research.md) D2.

---

## 1. `GET /event/{slug}` — EXTENDED (public, unauthenticated)

`EventDetail` gains one field beside the three existing content-block slices
(`internal/event/dto.go:72-74`).

```jsonc
{
  "id": "…", "name": "…", "slug": "…",
  "activities": [], "guest_stars": [], "guidelines": [],
  "has_terms": true,

  // NEW — always an array, never null, matching the existing block slices.
  "social_links": [
    { "platform_id": 2, "platform_name": "Instagram", "icon": "brand:instagram",
      "url": "https://instagram.com/some-event" },
    { "platform_id": 1, "platform_name": "WhatsApp",  "icon": "brand:whatsapp",
      "url": "https://wa.me/628123456789" }
  ]
}
```

Ordered by `master_social_media.id ASC`. Built with `make([]T, 0, len(rows))` so it serializes as
`[]` and never `null` — the existing block slices do the same.

**Exposes nothing beyond what is displayed** (FR-027): no audit fields, no `is_active`, no platform
the event does not use. The platform's `name` and `icon` are resolved **server-side** from the
cached master, so the frontend never fetches the master list on a guest surface.

**Not cached.** `GetPublishedEventBySlug` (`internal/event/service.go:76-127`) does plain repository
reads. A committed link change is therefore visible on the next read with no invalidation code —
FR-019, for free.

---

## 2. `GET /admin/social-media` — NEW (admin, JWT)

The platform list, for the authoring dropdown. Served from the cached master.

```jsonc
// 200
{ "data": [ { "id": 1, "name": "WhatsApp", "icon": "brand:whatsapp" }, … ] }
```

Active platforms only. Read-only: **no POST/PUT/DELETE on this resource in this feature** (FR-006).
The deferred CRUD is recorded in the spec's Out of Scope.

---

## 3. `/admin/events/{id}/social-media` — NEW (admin, JWT)

Mounted with `RegisterAdminSocialRoutes(adminAPI)` beside the content routes at
`cmd/api/main.go:508`. Follows `content.go`'s conventions exactly — see
[research.md](../research.md) D7.

| Method | Path | Success | Body |
|---|---|---|---|
| `GET` | `/admin/events/{id}/social-media` | `200` | `{ "data": [ … ] }` |
| `POST` | `/admin/events/{id}/social-media` | `201` | the created link |
| `PUT` | `/admin/events/{id}/social-media/{linkId}` | `200` | **`data: null`** |
| `DELETE` | `/admin/events/{id}/social-media/{linkId}` | `200` | **`data: null`** |

**`200` with a null data field on PUT/DELETE, not `204`.** Two conventions coexist in this domain —
`content.go:572,583` uses `httpx.Respond(c, http.StatusOK, nil)` while `admin_handler.go:109,184`
uses `204`. Social links follow `content.go`'s, because the frontend content hooks and the e2e
assertions are built against it.

### Request body (POST and PUT)

```jsonc
{ "platform_id": 2, "url": "https://instagram.com/some-event" }
```

### Errors

| Case | HTTP | Code | Requirement |
|---|---|---|---|
| Malformed / unsupported URL | 400 | `CodeInvalidSocialURL` | FR-015 |
| Unknown `platform_id`, or a retired one | 400 | `CodeUnknownSocialPlatform` | FR-005 |
| Platform already linked on this event | 409 | `CodeSocialPlatformLinked` | FR-014 |
| A second account claiming the leaderboard place *(added 2026-09-17, spec 026 FR-019b — it borrowed `CodeSocialPlatformLinked` before)* | 409 | `CodeLeaderboardAccountTaken` (`409023`) | spec 029 FR-080 |
| Unknown event (Create/List only) | 404 | `CodeEventNotFound` | — |
| Unknown link, or one belonging to another event | 404 | `CodeNotFound` | — |

**Every new code MUST be added to the `apperr.Numeric` switch** (`apperr.go:103-164`), not only to
the const block. That switch is explicit, and an unregistered code silently falls through to
`status * 1000` — `CodeSlugNotUnique` was in the const block but missing from the switch and rendered
`400000`. *(2026-09-17: registered at `400010`, and `pkg/apperr/registry_test.go` now refuses any
declared code with no case — spec 026 FR-019a.)* A conflict returned with an unregistered code renders `409000`, not the sub-code
this contract promises.

### Two invariants that are security-relevant, not stylistic

1. **Every query is scoped `WHERE id = $1 AND event_id = $2`**, and the `:execrows` row count is the
   *only* 404 signal. Dropping the `event_id` predicate silently creates an IDOR — a link id
   belonging to another event would become editable instead of 404.
2. **`requireEvent` is called on Create and List but deliberately NOT on Update or Delete.** This
   mirrors `content.go:262,233` vs `:273,287`. Adding it is not merely redundant: it changes a
   cross-event 404 from `CodeNotFound` to `CodeEventNotFound`, which clients and tests branch on.

### Conflict mapping

The `UNIQUE (event_id, platform_id)` constraint surfaces as pgconn `23505`. The repository maps it
to a domain sentinel with the `isUniqueViolation` idiom (`admin_repository.go:446-449`); the service
maps that sentinel to the apperr. `content.go` has no such mapping today because content blocks
carry no unique constraint, so this is genuinely new code rather than a copy.

---

## 4. URL validation (FR-015)

Structural only — **the system never fetches the URL**:

- parses as an absolute URL,
- scheme is `http` or `https`,
- has a host.

A host/platform mismatch (a YouTube URL under Instagram) is **accepted** by the API — the platform
selects the mark, it does not police the destination. The admin form warns client-side so an obvious
paste error is caught at authoring time.

---

## 5. Icon validation

`iconkeys.Valid` (`iconkeys.go:29`) is extended to accept the catalog-qualified form while still
accepting stored bare keys as lucide. `content.go:27`'s `validateIcon` keeps rejecting unknown keys
with `CodeUnknownIcon` (400004).

Note `iconkeys.Count()` is asserted by `content_test.go`'s embedded-catalog test — extending the
catalog moves that number, and that test must move with it.
