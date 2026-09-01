import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { notFound, redirect } from "next/navigation";

import { OrderView } from "@/components/visitor/order/order-view";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { isMissing } from "@/lib/api-error";
import { orderStepRedirect } from "@/lib/order/order-step";
import { queryKeys } from "@/lib/query-key";
import { apiFetch } from "@/lib/server/api";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * A server component (frontend-architecture-refactor FR-023), and the order-step routing happens here
 * — before anything renders (FR-010d, FR-010f).
 *
 * The client effect this replaces could only redirect AFTER painting: the guest
 * saw the holder forms for a frame before being sent to the QR screen, or the
 * QR screen before being sent to the confirmation. Deciding on the server means
 * the wrong screen is never produced at all.
 *
 * The order is fetched once here and **dehydrated into the page's query cache**
 * (FR-005r), so the forms are in the first paint rather than behind a spinner
 * and the screen can keep up with an order that settles or expires while it
 * sits open. It is not handed down as well: one source, not two.
 *
 * The gender master list is NOT seeded here (FR-005a-ii). It is fetched by the
 * browser once and held for the session — seeding it would pay a server round
 * trip on every navigation that renders a form, for a list that cannot have
 * changed since the last one.
 */
/**
 * Resolves the order for this request, once (SC-041).
 *
 * Through the request-scoped query client, so anything else on this request
 * that needs the order reads what this fetched rather than issuing a second
 * upstream read.
 */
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

export default async function OrderPage({
  params,
}: Readonly<{ params: Promise<{ slug: string; orderNumber: string }> }>) {
  const { slug, orderNumber } = await params;
  const queryClient = getQueryClient();

  let order: TicketOrderDetail;
  try {
    // `fetchQuery`, not `prefetchQuery`: this page branches on the outcome, and
    // prefetch neither throws nor dehydrates a failed read (research R14). The
    // request-scoped client keeps this to one upstream read (SC-041).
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

  // An order reached through the wrong event is a dead end, decided here rather
  // than after the page has painted (FR-026c, spec 007 FR-013). It outranks the
  // step forwards below: a wrong address must not be turned into a working one.
  if (order.event.slug !== slug) {
    notFound();
  }

  // One rule, four callers (FR-010d). The decision is shared; issuing it is not
  // — a server component redirects, a mounted client component replaces.
  const forward = orderStepRedirect(order, slug, orderNumber, "forms");
  if (forward !== null) redirect(forward);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <OrderView eventSlug={slug} orderNumber={orderNumber} />
    </HydrationBoundary>
  );
}
