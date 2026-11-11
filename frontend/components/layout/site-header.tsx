import { Suspense } from "react";

import { HeaderEventMark } from "@/components/layout/header-event-mark";
import { HelpLink } from "@/components/layout/help-link";
import { SiteNav } from "@/components/layout/site-nav";

/**
 * The guest-facing header: brand mark and navigation left, Help link right, on
 * the dark brand bar.
 *
 * The mark is the EVENT's inside an event's pages, and the platform's Manjo
 * mark everywhere else (spec 031 FR-004, FR-005; spec 033). It is resolved by a client leaf
 * rather than by moving this header somewhere that has an event — see the note
 * on `HeaderEventMark` below.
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
            THE MARK IS THE EVENT'S, INSIDE AN EVENT (spec 031 FR-004).

            This was a hardcoded `<img>` of the platform mark until 031. It is
            now a client leaf that resolves the current event and falls back to
            the platform's Manjo mark everywhere no event is named — the listing
            and every dead end (FR-005) — and, since spec 033, for an event that
            has no logo too (FR-006).

            Boundaried for the same reason `SiteNav` is, not for taste: the leaf
            reads the route's params, which is request data. The fallback is
            `null` rather than a skeleton because the leaf's OWN first render is
            already the platform mark, so a placeholder here would only add a
            third state to a swap that has two.

            THE HEADER DID NOT MOVE, and that is the design. Relocating it into
            the journey layout — the obvious way to get a server-rendered event
            — was priced and rejected (spec 031, research R10): it strands four
            loading/error/not-found boundaries, needs a second header host for
            the listing, doubles the `role="banner"` landmark that
            `event-social.spec.ts` resolves the Help link through, and STILL
            shows no header during a cold shared-link arrival, because that
            shell sits above the layout holding the event.

            NOT a link, as of 2026-09-03. See the note on the component above
            for what that costs.
          */}
          <Suspense fallback={null}>
            <HeaderEventMark />
          </Suspense>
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
