import Link from "next/link";
import { TicketX } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/ui/status-page";

/**
 * The 404 for a visitor segment that resolved to nothing — an event slug the API
 * does not know, or an event whose ticket types have gone.
 *
 * Sits at the route-group level deliberately. The boundary that catches
 * `notFound()` replaces everything below it, so placing it here discards the
 * event chrome as well as the page: an event that does not exist has no banner,
 * no countdown and no booking rail to frame, and rendering them around a "not
 * found" message would claim the event is real and merely empty.
 *
 * The header and footer above and below survive, because they belong to the
 * site rather than to the event.
 *
 * It is no longer the only visitor boundary: an order that does not exist has
 * its own, deeper one, which renders INSIDE the event chrome because the event
 * is real and only the order is not (frontend-architecture-refactor FR-026c). This one keeps the
 * cases where the event itself is the thing that is missing.
 */
export default function VisitorNotFound() {
  return (
    <StatusPage
      icon={<TicketX />}
      eyebrow="404"
      title="We couldn't find that event"
      description="It may have been taken down, or the link may be wrong. Everything currently on sale is on the events page."
    >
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
  );
}
