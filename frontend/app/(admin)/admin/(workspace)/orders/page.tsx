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
 * The event Admin's orders (spec 027 FR-231).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO EVENT COLUMN AND NO EVENT FILTER — SINGLE-EVENT BY DEFINITION.
 *
 * An Admin holds exactly one event, so an Event select here would be a control
 * with one option, and an Event column would repeat the same value down the
 * page. The Super Admin's version of this screen has both; this one has
 * neither, and that is the whole difference between them.
 *
 * The scope is not this page's to choose. `/api/admin/orders` forwards to a
 * route that forces the event from the session, and drops any `event_id` a
 * client sends — so there is no parameter here that could widen the list.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A standalone PAGE rather than a tab on the event detail. Both were tabs for
 * part of 2026-09-11 and the decision was reversed the same afternoon: the
 * detail page was never what scoped them — the token is.
 *
 * A server component (frontend-architecture-refactor FR-023). Every filter
 * lives in the address rather than in component state (FR-032d).
 */
export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const status = list.filters.status;
  const search = list.filters.search;

  const query = buildListQuery(list);
  const queryClient = getQueryClient();
  const [failure, summary] = await Promise.all([
    loadOrders(queryClient, query),
    loadSummary(query),
  ]);

  return (
    <main className="mx-auto w-full flex-1 px-6 py-8">
      <PageHeading
        title="Orders"
        subtitle="Read-only view of every order placed for your event."
      />

      {/*
        The counts follow the search and ignore the status filter (FR-234), so
        the cards agree with the rows beneath them while staying usable as the
        way an operator switches between statuses.
      */}
      {/*
        ALWAYS RENDERED (spec 027 FR-255). A summary that will not load reads as
        zeros rather than removing the row — a TRADE recorded in that
        clarification: the zeros state "no paid orders" and "no revenue" on a
        request that never answered. A dash-and-note treatment was declined.

        Unchanged: the TABLE below stays independent of the summary.
      */}
      <OrderStatusCards
        summary={summary ?? EMPTY_ORDER_SUMMARY}
        basePath="/admin/orders"
        activeStatus={status}
      />

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          {/* No `events`: single-event by definition, so the event filter is
              ABSENT rather than disabled (FR-231, FR-240). */}
          <OrderTable
            query={query}
            scope="admin"
            status={status}
            search={search}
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
 *
 * The query key carries the scope, matching `useAdminOrders`: one key answering
 * different rows in two workspaces would let the Admin's subset appear in the
 * Super Admin's list, where it would look plausible.
 */
async function loadOrders(
  queryClient: ReturnType<typeof getQueryClient>,
  query: string,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      queryKey: [...queryKeys.adminOrders(query), "admin"],
      queryFn: () => adminFetch<Page<OrderSummary>>(`/admin/orders?${query}`),
      staleTime: STALE_LIVE,
    });
    return null;
  } catch (error) {
    return error instanceof ApiError
      ? error.message
      : "Could not load orders. Please try again.";
  }
}

/**
 * Null on failure, which renders as no cards.
 *
 * The summary is a REPORT over the list, not the list. One that will not load
 * must not take the table down with it — an operator who cannot see the counts
 * can still find the order they were looking for.
 */
async function loadSummary(query: string): Promise<OrderListSummary | null> {
  try {
    return await adminFetch<OrderListSummary>(`/admin/orders/summary?${query}`);
  } catch {
    return null;
  }
}
