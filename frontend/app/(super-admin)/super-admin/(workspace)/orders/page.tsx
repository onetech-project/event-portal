import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { EMPTY_ORDER_SUMMARY } from "@/lib/list-summary/empty-summaries";
import { OrderStatusCards } from "@/components/shared/list-summary/order-status-cards";
import { OrderTable } from "@/components/super-admin/order/order-table";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { OrderListSummary, OrderSummary } from "@/types/order/order";

/**
 * A server component (frontend-architecture-refactor FR-023).
 *
 * Every filter lives in the address rather than in component state (FR-032d),
 * and so does the page (spec 021 FR-011) — which is what lets this page fetch
 * exactly the rows it renders. The two buttons on each row are a client island,
 * because a dialog and an in-place confirmation are the two things a navigation
 * cannot carry.
 */
export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const status = list.filters.status;
  const eventId = list.filters.event_id;
  const search = list.filters.search;

  const query = buildListQuery(list);
  const queryClient = getQueryClient();

  // THE EVENT CATALOGUE IS NO LONGER FETCHED HERE (spec 027 FR-269).
  //
  // This page used to read every event on the server and hand the list down as a
  // prop, so a console with three hundred events paid for all of them on every
  // page load — to render a control most visits never open. The filter is a lazy
  // combobox now: nothing until it is opened, then a page at a time, searched by
  // the server.
  // THE NAME OF THE EVENT THIS LIST IS FILTERED TO, and only when it is.
  //
  // The filter is a lazy combobox now (FR-269), so on a shared link or a reload
  // it holds an id it has no name for until someone opens it. One lookup for one
  // event is what lets the trigger say "MANJO Jakarta" rather than "Selected
  // event" — and it costs nothing on the unfiltered view, which is most of them.
  const selectedEventName = await eventNameFor(eventId);

  const [failure, summary] = await Promise.all([
    loadOrders(queryClient, query),
    loadSummary(query),
  ]);

  return (
    <main className="mx-auto w-full flex-1 px-6 py-8">
      <PageHeading
        title="Orders"
        subtitle="Read-only view of every order placed."
      />

      {/* The counts follow the search and the event filter, and ignore the
          status filter (FR-234) — see OrderStatusCards for why. */}
      {/*
        ALWAYS RENDERED (spec 027 FR-255). A summary that will not load reads as
        zeros rather than removing the row — a TRADE recorded in that
        clarification: the zeros state "no paid orders" and "no revenue" on a
        request that never answered. A dash-and-note treatment was declined.

        Unchanged: the TABLE below stays independent of the summary.
      */}
      <OrderStatusCards
        summary={summary ?? EMPTY_ORDER_SUMMARY}
        basePath="/super-admin/orders"
        activeStatus={status}
      />

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <OrderTable
            query={query}
            status={status}
            eventId={eventId}
            search={search}
            showEventFilter
            selectedEventName={selectedEventName}
          />
        </HydrationBoundary>
      )}
    </main>
  );
}

/**
 * Seeds this page of the list into the request's query cache, or returns the
 * reason there is nothing to show. `fetchQuery`, because this page branches on
 * the outcome (research R14).
 */
async function loadOrders(
  queryClient: ReturnType<typeof getQueryClient>,
  query: string,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      // The SCOPE is part of the key (spec 027 FR-231). The Admin's copy of
      // this list answers a strict subset for the same query string, so one
      // key serving both would let the narrower answer render here — where it
      // would look entirely plausible.
      queryKey: [...queryKeys.adminOrders(query), "super-admin"],
      queryFn: () =>
        adminFetch<Page<OrderSummary>>(`/super-admin/orders?${query}`),
      staleTime: STALE_LIVE,
    });
    return null;
  } catch (error) {
    return error instanceof ApiError
      ? error.message
      : "Could not load orders. Please try again.";
  }
}

/** Null on failure — the cards are a report over the list, not the list. */
async function loadSummary(query: string): Promise<OrderListSummary | null> {
  try {
    return await adminFetch<OrderListSummary>(
      `/super-admin/orders/summary?${query}`,
    );
  } catch {
    return null;
  }
}

/**
 * One event's name, for the filter trigger. Undefined when nothing is filtered.
 *
 * SWALLOWS ITS FAILURE ON PURPOSE. The name is a label on a control; the list
 * below it is what the operator came for. A failed lookup leaves the trigger
 * reading "Selected event", which is worse than the name and far better than an
 * error screen over a list that loaded perfectly well.
 */
async function eventNameFor(eventId?: string): Promise<string | undefined> {
  if (!eventId) return undefined;
  try {
    const event = await adminFetch<{ name: string }>(
      `/super-admin/events/${eventId}`,
    );
    return event.name;
  } catch {
    return undefined;
  }
}
