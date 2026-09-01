import Link from "next/link";
import { SearchX } from "lucide-react";

import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/ui/status-page";

/**
 * The 404 for an address that matches no route at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Until now there was none, so a mistyped URL got the framework's built-in
 * page: black Helvetica on white, no header, no footer, no way back. It reads
 * as a server with nothing on it rather than as this site saying "not here".
 *
 * This one renders in the root layout, which carries no chrome of its own — so
 * unlike the route-group 404s beside it, it brings the header and footer with
 * it. Without them a guest lands somewhere that shares no visual ground with
 * the site they were just on, which is exactly the impression a 404 must avoid.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function NotFound() {
  return (
    <>
      <SiteHeader />

      <StatusPage
        icon={<SearchX />}
        eyebrow="404"
        title="This page doesn't exist"
        description="The link may be out of date, or the address mistyped. Everything currently on sale is on the events page."
      >
        {/* Links, not buttons: these navigate. The shared Button stamps
            role="button" on whatever it renders, which would announce a
            destination as a control to anyone using a screen reader. */}
        <Link href="/events" className={buttonVariants({ size: "lg" })}>
          Browse events
        </Link>
        <Link
          href="/tickets"
          className={buttonVariants({ size: "lg", variant: "outline" })}
        >
          Validate a ticket
        </Link>
      </StatusPage>

      <SiteFooter />
    </>
  );
}
