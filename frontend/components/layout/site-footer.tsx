import { Suspense } from "react";

import { SocialRow } from "@/components/layout/social-row";

/**
 * The guest-facing Manjo footer on the dark brand bar. Admin screens do not use
 * it — they have their own chrome.
 *
 * Spec 024 removed the hardcoded operator social row that used to live here. It
 * rendered on EVERY guest page, so the homepage and the event list advertised
 * the operator's own Instagram and YouTube alongside events belonging to other
 * organisers. The row is now per-event data (SocialRow), and it renders nothing
 * at all on a page that is not scoped to a single event.
 *
 * This file stays a SERVER component on purpose: `new Date().getFullYear()`
 * below is evaluated once on the server, and converting the file wholesale to a
 * client component would start evaluating it in the browser as well.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `new Date()` here is legal again, and was briefly not.
 *
 * Under partial prerendering, reading the clock in a component being prerendered
 * is an error — the build cannot know what "now" will be when the page is finally
 * served — and this footer is reached by EVERY route, because the root
 * `not-found.tsx` renders it. That single call failed the build for all of them,
 * and was resolved with a `"use cache"` directive.
 *
 * Partial prerendering was then withdrawn (FR-024f, reversed 2026-08-27), so the
 * directive is gone with it and the year is evaluated per render as before.
 *
 * The `<Suspense>` around `SocialRow` below **stays**. It is not a leftover of
 * that experiment: it isolates a request-time read under FR-024g and is correct
 * whether or not anything is being prerendered.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t bg-ink">
      <div className="mx-auto flex min-h-24.25 max-w-7xl flex-wrap items-center justify-between gap-4 px-8 py-8">
        <p className="text-sm font-medium text-white">
          © {new Date().getFullYear()} Manjo. All rights reserved.
        </p>

        {/* `null` is not a placeholder here, it is the component's own empty
            state. SocialRow already returns null on any page not scoped to one
            event and while its query is in flight, so the fallback and the
            resolved render agree on every page that has nothing to show — no
            flash, no reserved box, no shifted copyright line. */}
        <Suspense fallback={null}>
          <SocialRow />
        </Suspense>
      </div>
    </footer>
  );
}
