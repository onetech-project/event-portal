"use client";

import { EventMark } from "@/components/layout/event-mark";
import { useCurrentEventSlug } from "@/hooks/event/useCurrentEventSlug";
import { useEventBrand } from "@/hooks/event/useEventBrand";

/**
 * The guest header's mark: the current event's logo, or the platform's
 * (spec 031 FR-004, FR-005, FR-008a).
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
 * ## The fallback ladder is total, and has no loading branch
 *
 * ```
 * slug === ""                     → the platform mark  (listing, dead ends, 404)
 * query idle / pending / failed   → the platform mark
 * logo_url null or ""             → icon + event name  (FR-007)
 * logo_url set                    → the event's logo   (FR-004)
 * ```
 *
 * NOTE the deliberate absence of a loading branch, for the same reason
 * `HelpLink` has none: `useEventBrand("")` is `enabled: false`, and a disabled
 * query in TanStack Query v5 sits at `status: "pending"` forever — so anything
 * keyed on `isPending` would hide the mark permanently on the listing and every
 * dead end. Everything resolves from DATA presence alone.
 *
 * ## The accepted cost
 *
 * The server render and the first client render show the platform mark; the
 * event's logo replaces it when the query lands. SC-006 is written about the
 * SETTLED state because of this, and the alternative — relocating the header
 * into the journey layout — was priced and rejected (research R10): it strands
 * four boundaries, doubles the banner landmark, and still shows no header at
 * all during a cold shared-link arrival.
 */
export function HeaderEventMark() {
  const slug = useCurrentEventSlug();
  const { data } = useEventBrand(slug);

  if (!data) {
    return (
      /*
        Capped by HEIGHT, width following the asset's own ratio, so the bar can
        never grow to accommodate a mark (spec 016 FR-023b). A 200px mark in a
        130px bar was tried on 2026-08-19 and reversed — it took too much of the
        viewport before any content showed.

        The width/height attributes carry the current ratio so the right box is
        reserved before the image loads, which also stops the swap to an event's
        logo shifting the row.

        Still a plain <img>, and the reasoning has MOVED rather than lapsed: it
        was "one static above-the-fold asset needs no loader", which stopped
        applying the moment this became a variable organiser upload. The reason
        now is the one in `EventMark` — `next/image` cannot serve these at all
        (research R8).
      */
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/brand/jive-logo-white.png"
        alt="JIVE"
        width={97}
        height={55}
        className="h-13.75 w-auto object-contain"
      />
    );
  }

  return (
    // `text-white`, not a theme token: this bar is `bg-ink` in BOTH themes, so
    // the fallback's event name has to be light on either. `EventMark` leaves
    // the colour to inherit for exactly this reason.
    <span className="text-white">
      <EventMark name={data.name} logoUrl={data.logo_url} className="h-13.75" />
    </span>
  );
}
