import Link from "next/link";
import { SearchX } from "lucide-react";

import { StatusPage } from "@/components/layout/status-page";
import { buttonVariants } from "@/components/ui/button";

/**
 * The 404 for an address that matches no route at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DELIBERATELY BARE, AND THAT IS A CHANGE (2026-09-03).
 *
 * It used to import `SiteHeader` and `SiteFooter` so a mistyped URL still
 * looked like this site. That was right while it was the only 404 anyone could
 * reach — and wrong once every workspace grew its own, because this page is now
 * the last resort for addresses belonging to NO area: `/foo`, a stale link, a
 * scanner probing paths. Dressing those in the guest site's chrome asserts they
 * are part of the guest journey, and it is the reason an operator who mistyped
 * a workspace address was shown a public header offering the event listing.
 *
 * The chrome now lives where it belongs: `app/(visitor)/layout.tsx` supplies it
 * to every visitor page including `(visitor)/not-found.tsx`, and each staff
 * workspace supplies its own. Nothing had to move — this file simply stopped
 * claiming a chrome it does not own.
 *
 * What survives is the way OUT. A page with nothing to click is the framework's
 * built-in 404 by another route.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function NotFound() {
  return (
    <StatusPage
      icon={<SearchX />}
      eyebrow="404"
      title="This page doesn't exist"
      description="The link may be out of date, or the address mistyped. Everything currently on sale is on the events page."
    >
      {/* A link, not a button: it navigates. The shared Button stamps
          role="button" on whatever it renders, which would announce a
          destination as a control to anyone using a screen reader. */}
      <Link href="/events" className={buttonVariants({ size: "lg" })}>
        Browse events
      </Link>
    </StatusPage>
  );
}
