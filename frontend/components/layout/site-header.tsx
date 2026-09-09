import { Suspense } from "react";

import { HelpLink } from "@/components/layout/help-link";
import { SiteNav } from "@/components/layout/site-nav";

/**
 * The guest-facing JIVE header: logo and navigation left, Help link right, on
 * the dark brand bar.
 *
 * Admin screens do not use this — they have their own chrome in
 * app/admin/layout.tsx.
 *
 * ## The logo does not link anywhere (2026-09-03)
 *
 * It wrapped a `Link` to `/events` and was removed. The consequence is worth
 * stating because it is not visible from this file: `SiteNav` hides itself
 * inside a purchase journey (`/events/<slug>/…`, site-nav.tsx), so on every
 * screen of a booking the header now offers no way back to the listing at all —
 * only the Help link. Outside a journey the "Events" tab still covers it.
 */
export function SiteHeader() {
  return (
    <header className="bg-ink">
      <div className="mx-auto flex h-24.25 max-w-330 items-center justify-between gap-6 px-6">
        <div className="flex items-center gap-6">
          {/*
            Capped by HEIGHT, with width following the asset's own ratio, so the
            bar can never grow to accommodate a mark (spec 016 FR-023b). A 200px
            mark in a 130px bar was tried on 2026-08-19 and reversed — it took
            too much of the viewport before any content showed.

            The width/height attributes carry the current ratio so the right box
            is reserved before the image loads.

            Still a plain <img>: next/image for one static above-the-fold asset
            trades a lint suppression for a loader and a layout shift, and
            nothing here needs either.

            NOT a link, as of 2026-09-03. See the note on the component above
            for what that costs.
          */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/jive-logo-white.png"
            alt="JIVE"
            width={97}
            height={55}
            className="h-13.75 w-auto object-contain"
          />
          {/*
            Boundaried because it reads the pathname, not for taste (FR-024g).
            `usePathname` is request data under partial prerendering, so without
            this the nav would drag the whole route — logo and all — out of the
            static shell. The fallback is `null` because the nav already renders
            nothing inside a purchase journey, so "not yet" and "not here" look
            identical; and because it streams in the same response as the shell,
            not a later round trip.
          */}
          <Suspense fallback={null}>
            <SiteNav />
          </Suspense>
        </div>

        {/* Spec 024: the destination is now the current event's WhatsApp where it
            has one, and the operator's number everywhere else. The markup moved
            into a client leaf unchanged, so this file stays a server component —
            the same split SiteNav already uses. */}
        <Suspense fallback={null}>
          <HelpLink />
        </Suspense>
      </div>
    </header>
  );
}
