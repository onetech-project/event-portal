# Contract: `EventMark`, the web brand mark

**Requirements**: FR-005 to FR-012 · **Model**: [data-model.md](../data-model.md#web-mark-ladder-eventmark)

`frontend/components/layout/event-mark.tsx` is the **only** component that decides
which mark a web surface shows. No surface renders a brand `<img>` of its own
(FR-010).

## Interface

```ts
type EventMarkProps = Readonly<{
  /** Accessible name of the event's own logo. Unused on the fallback rungs. */
  name: string;
  /** The event's signed logo link. null or "" means the event has none. */
  logoUrl: string | null;
  /** Sizing for the surface: height capped, width following the ratio. */
  className?: string;
}>;
```

It is a client component, and it is census-listed.

## Behaviour

| Given | Then |
|---|---|
| `logoUrl` is null or `""` | Manjo image, `alt="Manjo"` |
| `logoUrl` set, image loads | the event's image, `alt={name}` |
| `logoUrl` set, image errors after hydration | Manjo image |
| `logoUrl` set, image already failed before hydration (`complete && naturalWidth === 0` on mount) | Manjo image |
| Manjo image errors | the text `Manjo`; no further attempt |
| `logoUrl` changes | ladder restarts at its first rung |

Never:

- a broken-image icon;
- an empty slot;
- a glyph;
- the event's name rendered beside or instead of the Manjo mark;
- a request to anything other than `logoUrl` and `/brand/manjo.png`.

## Surfaces

| Surface | File | Passes | `className` |
|---|---|---|---|
| Guest header | `components/layout/header-event-mark.tsx` | `name` = event name or `"Manjo"`; `logoUrl` = `data?.logo_url ?? null` | `h-13.75 max-w-28 sm:max-w-none` (R6) |
| Leaderboard board | `components/visitor/points/leaderboard-header.tsx` | event name, `event.logo_url` | `h-12 max-w-40 sm:h-15.5` (unchanged) |
| Mission page | `app/(leaderboard)/events/[slug]/leaderboard/mission/page.tsx` | event name, `event.logo_url` | `h-12 max-w-40 sm:h-15.5` (unchanged) |
| Staff sidebar | `components/layout/sidebar-shell.tsx` | `name` = workspace; `logoUrl` (null for Super Admin) | `h-10` |

**SC-007.** The guest header with no data, and with data whose `logo_url` is null,
MUST produce identical markup.

## Unchanged

The operator workspace headers render no `EventMark`. No surface links its mark
anywhere, since the guest mark stopped being a link on 2026-09-03.
