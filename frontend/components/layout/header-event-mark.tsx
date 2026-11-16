"use client";

import { EventMark } from "@/components/layout/event-mark";
import { useCurrentEventSlug } from "@/hooks/event/useCurrentEventSlug";
import { useEventBrand } from "@/hooks/event/useEventBrand";

/**
 * The guest header's mark: the current event's logo, or the platform's Manjo
 * mark (spec 031 FR-004, FR-005, FR-008a; spec 033 FR-005, FR-006).
 *
 * ## How a header above `events/[slug]` knows which event it is in
 *
 * `useCurrentEventSlug` reads the CHILD segment's params. Next provides
 * `PathParamsContext` once, at the router root, with the params of the
 * currently-selected route tree, so a client leaf rendered by an ancestor
 * layout sees them. `HelpLink` and `SocialRow` already depend on this; the mark
 * is the third leaf to, and the reason no route chrome had to move.
 *
 * It is also correct BY CONSTRUCTION for FR-004 versus FR-005: `/events` — the
 * listing — shares the `/events` prefix with every event-scoped page but names
 * no event, and `useParams` returns `{}` there where a `startsWith` test would
 * not.
 *
 * ## The fallback ladder is total, has no loading branch, and is ONE element
 *
 * ```
 * slug === ""                     → the Manjo mark  (listing, dead ends, 404)
 * query idle / pending / failed   → the Manjo mark
 * logo_url null or ""             → the Manjo mark  (spec 033 FR-006)
 * logo_url set                    → the event's logo (FR-004)
 * ```
 *
 * Every branch renders `EventMark`, so the first three rows are not merely the
 * same picture but the SAME ELEMENT — same src, alt and classes. That is what
 * makes spec 033 SC-007 hold by construction: an unbranded event's header is
 * identical before and after its brand read lands, so there is nothing to swap.
 * (Spec 031's version hardcoded a platform `<img>` here and rendered `EventMark`
 * only once data arrived, which is why an unbranded event used to flash from
 * the platform mark to a glyph and its name.)
 *
 * NOTE the deliberate absence of a loading branch, for the same reason
 * `HelpLink` has none: `useEventBrand("")` is `enabled: false`, and a disabled
 * query in TanStack Query v5 sits at `status: "pending"` forever — so anything
 * keyed on `isPending` would hide the mark permanently on the listing and every
 * dead end. Everything resolves from DATA presence alone.
 *
 * ## The accepted cost
 *
 * For a BRANDED event, the server render and the first client render show the
 * Manjo mark and the event's logo replaces it when the query lands. SC-006 of
 * spec 031 is written about the SETTLED state because of this, and the
 * alternative — relocating the header into the journey layout — was priced and
 * rejected (031 research R10): it strands four boundaries, doubles the banner
 * landmark, and still shows no header at all during a cold shared-link arrival.
 */
export function HeaderEventMark() {
  const slug = useCurrentEventSlug();
  const { data } = useEventBrand(slug);

  return (
    /*
      `text-white`, not a theme token: this bar is `bg-ink` in BOTH themes, so
      anything `EventMark` draws as text has to be light on either.

      The mark is capped by HEIGHT, width following the asset's own ratio, so
      the bar can never grow to accommodate it (spec 016 FR-023b). BELOW `sm` its
      WIDTH is capped too (spec 033 research R6): the Manjo mark is ~3.1:1, so at
      55px tall it is 170px wide, and on the listing — mark, the Events tab and
      Help on one `px-6` row — that needs ~364px of a 360px viewport's 312.
      Capped at 112px the row is ~306px. Above `sm` the row has room, so the cap
      lifts. It bounds an organiser's wide logo the same way.
    */
    <span className="text-white">
      <EventMark
        name={data?.name ?? "Manjo"}
        logoUrl={data?.logo_url ?? null}
        className="h-13.75 max-w-28 sm:max-w-none"
      />
    </span>
  );
}
