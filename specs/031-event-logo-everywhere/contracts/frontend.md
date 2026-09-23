# Contract: frontend surfaces

**Feature**: `031-event-logo-everywhere` | **Date**: 2026-09-23

One shared component, one client leaf, one hook, one BFF route. **No route
layout moves, and none is added or removed.**

---

## `EventMark` — the one resolve rule (FR-008)

`components/layout/event-mark.tsx`. A **server** component: presentational, no
directive, no fetching.

```ts
{
  name: string;            // alt text when there is a logo; visible label when not
  logoUrl: string | null;  // null or "" ⇒ the FR-007 fallback
  className?: string;      // each surface sizes its own mark
  showName?: boolean;      // default true (FR-007)
  icon?: ReactNode;        // default a ticket glyph
}
```

**Behaviour:**

| `logoUrl` | Renders |
|---|---|
| a non-empty string | `<img src={logoUrl} alt={name}>` |
| `null` or `""` | the tinted square with the glyph, plus `name` beside it when `showName` |

**It stays a plain `<img>`.** `next/image` was specified and withdrawn — research
R8 has the four verified reasons, the sharpest being that Next 16's optimizer
refuses loopback addresses, so every logo would 400 across local development and
the entire acceptance run. The existing `eslint-disable` comments in
`site-header.tsx` and `leaderboard-header.tsx` explain choices this change
revisits and **must be rewritten, not merely moved** —
`leaderboard-header.tsx`'s names the object-store address as the obstacle, which
is still exactly why the plain `<img>` stays.

**Why `components/layout/`:** the directory contract files it as "page chrome —
cross-cutting, not a domain", and `import/no-restricted-paths` forbids
`components/admin/**` and `components/visitor/**` importing each other. It is the
only home all consumers can reach.

**Mechanical obligations:** a colocated `event-mark.test.tsx`
(`contract/test-required`, whose baseline may shrink and must not grow), exactly
one export (`contract/one-component-per-file`), under 500 lines.

### Sizing, per surface

| Surface | `className` | Source |
|---|---|---|
| guest header | `h-13.75 w-auto object-contain` | today's JIVE mark |
| leaderboard board | `h-12 w-auto max-w-40 object-contain sm:h-15.5` | today's board mark |
| mission page | matches the board | it returns to the board |

**The height cap with free width is a requirement, not a style.** Spec 016
FR-023b: a 200px mark in a 130px bar was tried on 2026-08-19 and reversed
because it took too much of the viewport before any content showed. A
width-driven auto height reintroduces exactly that.

---

## How each surface gets its data

**Three surfaces, two mechanisms** — and the difference is deliberate.

| Surface | Mechanism | Transition? |
|---|---|---|
| leaderboard board | server-rendered props (`initial.event`) | **none** |
| leaderboard mission | already reads the full `EventDetail` server-side | **none** |
| guest journey header | client leaf (below) | **yes, accepted** |

The leaderboard route group sits **outside** `(visitor)` and draws none of its
chrome, so both its surfaces resolve the mark with no client fetch. SC-006 says
they **must not** acquire one.

---

## `HeaderEventMark` — the client leaf (FR-008a)

`components/layout/header-event-mark.tsx`, `"use client"`, rendered by
`SiteHeader` inside its own `<Suspense fallback={null}>` — the third such leaf,
beside `SiteNav` and `HelpLink`.

```tsx
const slug = useCurrentEventSlug();          // existing hook
const { data } = useEventBrand(slug);        // new, enabled: slug !== ""
return <EventMark name={data?.name ?? ""} logoUrl={data?.logo_url ?? null} … />;
```

**Why this resolves an event from a layout that has none:** Next provides
`PathParamsContext` once, at the router root, with the params of the currently
selected route tree — so a client leaf rendered by an *ancestor* layout reads the
*child* segment's params. `useCurrentEventSlug` documents this and records it as
verified against the installed Next 16. `HelpLink` and `SocialRow` already depend
on it.

**Why `useParams` and not a pathname prefix:** `/events` — the listing — shares
the prefix but names no event. `useParams` returns `{}` there and gets FR-004 vs
FR-005 right by construction.

### Fallback ladder

```
slug === ""  (list, dead ends, root 404)  →  the JIVE mark      (FR-005)
query pending / failed / 404              →  the JIVE mark
logo_url null                             →  icon + event name  (FR-007)
logo_url set                              →  the event's logo   (FR-004)
```

**Every failure lands on a real mark.** A non-200 from the BFF route is treated
exactly as `logo_url: null`, so the header is never broken and never empty.

### Accepted cost

The server render and first client render show the JIVE mark; the event's logo
replaces it when the query resolves. `help-link.test.tsx` records that this
project already accepted the shape — "the fallback is also the initial value" —
though a visual swap is more noticeable than an href swap. SC-006 was amended to
speak about the **settled** state, and the alternative (relocating the chrome)
was priced and rejected in research R10.

### Invariant

**Exactly one `role="banner"`.** `SiteHeader` stays where it is and stays the
only header; `event-social.spec.ts` resolves the Help link through
`getByRole("banner")`, and a second landmark makes that a Playwright strict-mode
violation.

---

## `useEventBrand` — the hook

`hooks/event/useEventBrand.ts`, modelled on `useEventSocialLinks`.
`contract/hook-placement` requires a file under `hooks/` named for what it
exports; `contract/test-required` requires a colocated test, and the existing
`hooks/event/*` baseline entries **may not be joined by a new file**.

```ts
useEventBrand(slug: string)   // enabled: slug !== ""
  → { name: string; logo_url: string | null }
```

Calls `/api/events/{slug}/brand` — **this application's own endpoint**, never the
ticketing API. Principle X: the browser does not address the API, and
`contract/no-server-imports-in-client` stops a client file importing
`lib/server/**` by accident.

---

## `GET /api/events/[slug]/brand` — the BFF route

`app/api/events/[slug]/brand/route.ts`, mirroring
`app/api/events/[slug]/social/route.ts` exactly: fetch `EventDetail` server-side,
return one slice, `Cache-Control: no-store`, translate `ApiError` to its status
and everything else to 500. Shape is in [http-api.md](./http-api.md).

---

## Surfaces changed

| File | Change |
|---|---|
| `components/layout/site-header.tsx` | renders `HeaderEventMark` in a `Suspense` in place of the hardcoded `<img>`; the stale "one static asset" comment rewritten |
| `components/layout/event-mark.tsx` | **new** |
| `components/layout/header-event-mark.tsx` | **new** |
| `hooks/event/useEventBrand.ts` | **new** |
| `app/api/events/[slug]/brand/route.ts` | **new** |
| `components/visitor/points/leaderboard-header.tsx` | delegates to `EventMark`; `logo_url` widens from `string` to `string \| null`; comment rewritten |
| `app/(leaderboard)/…/mission/page.tsx` | gains the header, from the `EventDetail` it already reads |
| `types/event/event.ts` | `logo_url: string \| null` |

**Not changed:** `app/(visitor)/layout.tsx`, every `loading`/`error`/`not-found`
boundary, `site-footer.tsx`, `site-nav.tsx`, `next.config.ts`, `Dockerfile`,
`docker-compose.yml`, `playwright.config.ts`. That list is the point of FR-008a.

---

## Tests that change

| Test | Why |
|---|---|
| `leaderboard-header.test.tsx` | asserts `queryByRole("img")` is null and the NAME is shown for an event with no logo — exactly the fallback FR-007 replaces. **The one unit assertion that must change.** |
| `event-mark.test.tsx`, `header-event-mark.test.tsx`, `useEventBrand.test.ts` | new, required by `contract/test-required` |

**No acceptance assertion breaks.** `dead-ends.spec.ts` asserts the JIVE mark is
visible on an unknown-event 404, and `event-social.spec.ts` resolves the Help
link through `getByRole("banner")` in ten places. Both survive because no chrome
moves and there is still one banner. Under the rejected relocation, five
assertions across two files would have broken.

`admin-event.spec.ts`'s byte-for-byte logo assertion must keep passing:
`Cache-Control` is metadata, not content (FR-008d), so that comparison must not
start reading headers.
