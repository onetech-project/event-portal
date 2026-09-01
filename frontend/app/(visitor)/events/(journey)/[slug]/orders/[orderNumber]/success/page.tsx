import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { notFound, redirect } from "next/navigation";

import { OrderConfirmation } from "@/components/visitor/order/order-confirmation";
import { PaymentStatusCard } from "@/components/visitor/payment/payment-status-card";
import { PageHeading } from "@/components/ui/feedback";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { isMissing } from "@/lib/api-error";
import { orderStepRedirect } from "@/lib/order/order-step";
import { queryKeys } from "@/lib/query-key";
import { apiFetch } from "@/lib/server/api";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * Where the purchase journey ends.
 *
 * Reached automatically from the order screen the moment an order settles, so it
 * covers every settled outcome — not just a successful payment. An order that
 * expired or was cancelled arrives here too and is told so plainly.
 *
 * A server component (frontend-architecture-refactor FR-023). Nothing on this screen re-reads the
 * order: the journey is over, and the only interactive thing left is the resend
 * button, which is a client island of its own inside the confirmation.
 *
 * The order is still read through the shared key and dehydrated into the page
 * (FR-005r), so this screen and the ones before it agree about what identifies
 * an order — and a guest who arrives here from the payment screen finds the
 * entry already warm rather than paying for it twice.
 */
/** Resolves the order once per request, through the shared client (SC-041). */
async function loadOrder(orderNumber: string): Promise<TicketOrderDetail> {
  return getQueryClient().fetchQuery({
    queryKey: queryKeys.order(orderNumber),
    queryFn: () =>
      apiFetch<TicketOrderDetail>(
        `/ticket/order/${encodeURIComponent(orderNumber)}`,
      ),
    staleTime: STALE_LIVE,
  });
}

export default async function OrderDonePage({
  params,
}: Readonly<{ params: Promise<{ slug: string; orderNumber: string }> }>) {
  const { slug, orderNumber } = await params;
  const queryClient = getQueryClient();

  let order: TicketOrderDetail;
  try {
    // `fetchQuery` because this page branches: a missing order is a dead end, a
    // failed read is not (research R14, FR-026c). The request-scoped client
    // makes this the same read the metadata resolved (SC-041).
    order = await loadOrder(orderNumber);
  } catch (error) {
    // Missing and failed are different outcomes and must not share a screen
    // (FR-026c, FR-026d). A missing order is a dead end, raised here so
    // `not-found.tsx` answers it. Anything else is a failure: it is rethrown,
    // and the segment's `error.tsx` renders it with a retry — a screen this
    // page has no business hand-rolling.
    if (isMissing(error)) notFound();
    throw error;
  }

  // The same guard as the payment screen, for the same reason: a confirmation is
  // as much of a disclosure as the order itself (spec 007 FR-013). It outranks
  // the forward below — an order under the wrong address is a dead end, not a
  // redirect to the event that owns it.
  //
  // Raised rather than rendered (FR-026c). Still not forwarded to the event that
  // owns the order: forwarding would quietly turn a wrong address into a working
  // one, which is the isolation these event-scoped routes exist to provide. What
  // changes is that a dead end now answers 404 like every other dead end, from
  // the one screen the site has for them.
  if (order.event.slug !== slug) {
    notFound();
  }

  // The mirror of the earlier screens' forwards, issued before render (FR-010d)
  // and decided by the same shared rule they use. An order still awaiting
  // payment has finished nothing, so a guest who reaches this address early —
  // by editing the URL, or from a bookmark saved before paying — belongs back
  // at the step they actually stopped at.
  //
  // An order that ENDED without a purchase is forwarded nowhere and is worded
  // below: a confirmation would misreport a journey that failed (FR-010e).
  const forward = orderStepRedirect(order, slug, orderNumber, "done");
  if (forward !== null) redirect(forward);

  if (order.status === "PAID") {
    return (
      <HydrationBoundary state={dehydrate(queryClient)}>
        <OrderConfirmation order={order} event={slug} />
      </HydrationBoundary>
    );
  }

  // Expired and cancelled land here too — the journey ended, just not with a
  // purchase. PaymentStatusCard words both cases and points back to the event,
  // where availability may have changed (spec 011 FR-020).
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-10">
      <PageHeading
        title={order.status === "EXPIRED" ? "Order expired" : "Order cancelled"}
        subtitle={`Order ${order.order_id}`}
      />
      <PaymentStatusCard status={order.status} eventSlug={slug} />
    </main>
  );
}
