"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { BookingSteps } from "@/components/visitor/order/booking-steps";
import { SalesCountdown } from "@/components/visitor/ticket/sales-countdown";
import { bookingStageFromPathname } from "@/lib/order/booking-stage";
import type { EventDetail } from "@/types/event/event";

/**
 * The chrome every screen in an event's purchase journey sits inside.
 *
 * It lives in the layout, not in each page, for one structural reason: the App
 * Router keeps a layout mounted while only the leaf changes, so the countdown's
 * interval is never torn down as the guest moves selection → checkout → payment
 * → confirmation. Rendering it per page would restart the timer on every hop,
 * which is the reset spec SC-001 forbids.
 *
 * The event arrives already fetched, by the layout (frontend-architecture-refactor FR-005a). This
 * component stays client-side for the two things that genuinely need it: the
 * countdown's interval, and reading the pathname to place the rail.
 *
 * It never sees a missing event. The layout raises a 404 for one, so the dead
 * end is the route group's not-found screen — one such screen for the whole
 * site, and the correct status besides. The inline "Event not found" alert this
 * component used to render for `event === null` is gone with that branch: it was
 * a second not-found screen answering 200.
 */
export function EventFrame({
  event,
  children,
}: Readonly<{ event: EventDetail; children: ReactNode }>) {
  const pathname = usePathname();
  const stage = bookingStageFromPathname(pathname);

  // The detail page is a landing page, not a step of the journey (Figma 4-5,
  // clarification 2026-08-05): the rail appears from the selection page onward.
  const isDetailPage = /^\/events\/[^/]+\/?$/.test(pathname);

  // Free registration (spec 022 FR-010a) is not a purchase journey at all.
  //
  // It lives under this layout only because it shares the `/events/[slug]`
  // segment, and the App Router gives a nested route no way to opt out of a
  // parent layout — so the exclusion has to happen here. Left inherited, an
  // invited guest would be shown a progress rail whose steps include **Payment**
  // on a surface FR-015 forbids from presenting any payment step, and a countdown
  // for a sale they are not part of.
  //
  // Matched on the URL like the stage itself, so a page cannot contradict its own
  // address. The event chrome around it is deliberately kept: the registrant is
  // still looking at one event, and should see whose event it is.
  const isRegistration = /^\/events\/[^/]+\/register(\/|$)/.test(pathname);

  return (
    <div className="flex flex-1 flex-col">
      {/* No countdown until the start date is genuinely known: a zeroed skeleton
          reads as an event starting this second (spec FR-008). The rail has no
          such dependency — it comes from the URL — so it renders immediately and
          the guest keeps their sense of progress while the event loads. */}
      {event && !isRegistration ? (
        <SalesCountdown startDate={event.start_date} />
      ) : null}
      {isDetailPage || isRegistration ? null : <BookingSteps current={stage} />}
      {children}
    </div>
  );
}
