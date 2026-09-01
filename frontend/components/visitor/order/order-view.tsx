"use client";

import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useEffect } from "react";

import { EndOfJourneyDialog } from "@/components/visitor/order/end-of-journey-dialog";
import { OrderForms } from "@/components/visitor/order/visitor-form";
import { StatusAlert } from "@/components/ui/feedback";
import { useCheckoutStatus } from "@/hooks/payment/useCheckoutStatus";
import { useOrderDetail } from "@/hooks/order/useOrderDetail";
import { orderStepRedirect } from "@/lib/order/order-step";
import { isFinalOrderStatus } from "@/lib/order/order-status";

/**
 * The ticket holder forms — the Registration stage of the rail.
 *
 * Spec 011 FR-020: this address used to serve the QRIS screen too, switching on
 * `payment_started`. One address for two stages meant the rail could name only
 * one of them, so it named Payment on both and told guests they had finished
 * Registration while they were still filling it in. The QR screen now lives at
 * `./checkout` and this is the forms alone.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The order arrives already fetched — through the query cache the server
 * dehydrated into the page (frontend-architecture-refactor FR-005r), not as a prop.
 *
 * There is no loading state here, and that is the point: the server component
 * that renders this has the order before the first byte goes out, so the forms
 * are in the initial paint rather than behind a spinner. The query is what lets
 * the screen keep up AFTER it loads — an order can settle or expire while the
 * forms sit open, and neither involves a navigation the server could answer.
 *
 * One source, not two. Handing the same order down as a prop as well would be
 * two things that can disagree, and the prop is the one the cache makes
 * redundant.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function OrderView({
  eventSlug,
  orderNumber,
}: Readonly<{
  eventSlug: string;
  orderNumber: string;
}>) {
  const router = useRouter();
  const { data: order, isError } = useOrderDetail(orderNumber);

  // Live status over SSE. It matters on this screen too: an order can settle or
  // expire while the forms sit open.
  useCheckoutStatus(orderNumber, !isFinalOrderStatus(order?.status));

  // Undefined only if the hydrated entry was evicted and the refetch has not
  // landed; the wrong-event refusal below must not fire on a missing order.
  const ownedByThisEvent =
    order === undefined || order.event.slug === eventSlug;
  const endedStatus =
    order?.status === "EXPIRED" || order?.status === "CANCELLED"
      ? order.status
      : null;

  /**
   * The same forward the server already made, for the transitions it could not
   * see (FR-010d) — decided by the shared rule rather than a second copy of it.
   *
   * Not duplication of the server's work: the server decides what to render for
   * THIS request, and this covers the order changing underneath a page that is
   * already open — settled in another tab, or expired while the guest typed.
   * `replace` because the three screens forward to each other by state, and a
   * history entry would leave the back button bouncing between them.
   */
  const forward =
    order === undefined
      ? null
      : orderStepRedirect(order, eventSlug, orderNumber, "forms");

  useEffect(() => {
    if (forward !== null) router.replace(forward);
  }, [forward, router]);

  // An order reached through the wrong event is refused outright rather than
  // redirected to the one that owns it: forwarding would quietly turn a wrong
  // URL into a working one, which is exactly the isolation this route exists to
  // provide (spec 007 FR-013). It outranks the state forwards above.
  //
  // Raised, not rendered (FR-026c): the segment's `not-found.tsx` is the site's
  // one screen for a dead end, and a panel here would be a second one. The
  // server already refuses this case before rendering — this covers an order
  // that changes hands under an open page, which the server cannot see.
  if (!ownedByThisEvent) {
    notFound();
  }

  // A read that started failing after the page loaded — the initial one cannot
  // fail here, because the server component would have handled it.
  if (isError && !order) {
    return (
      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-10">
        <StatusAlert>
          We could not refresh this order right now. Please try again in a
          moment.
        </StatusAlert>
        <p className="mt-4 text-sm">
          <Link href={`/events/${eventSlug}`} className="underline">
            Back to the event
          </Link>
        </p>
      </main>
    );
  }

  // The forms seed themselves from whatever the order already holds (spec 011
  // FR-030). Nothing extra is needed here: the order is fetched on the server
  // and handed in, so OrderForms only ever mounts with data in hand — which is
  // what makes seeding once, and never re-syncing, correct.
  //
  // NOT "a revisit always shows empty forms". Checkout commits every holder
  // before it reaches the gateway and a gateway failure compensates nothing, so
  // an order can sit PENDING with its forms stored and no payment started.
  // Nothing to render yet only if the hydrated entry was evicted and the
  // refetch is still in flight. On a normal load the cache is already primed.
  if (!order) return null;

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
      <OrderForms order={order} />
      {endedStatus && (
        <EndOfJourneyDialog status={endedStatus} eventSlug={eventSlug} />
      )}
    </main>
  );
}
