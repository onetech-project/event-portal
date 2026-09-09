import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { OrderTable } from "@/components/super-admin/order/order-table";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { EventOption } from "@/types/event/event";
import type { OrderSummary } from "@/types/order/order";

/** The order statuses the filter offers, in the order an operator reads them. */
const STATUSES = ["PENDING", "PAID", "CANCELLED", "EXPIRED"] as const;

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

  const [events, failure] = await Promise.all([
    // The selector needs every event, not the first page of them — `/super-admin/events`
    // is paged now, so reading it here would silently shorten the dropdown. It
    // stays a prop: a fixed filter list, not a live one.
    adminFetch<EventOption[]>("/super-admin/events/options"),
    loadOrders(queryClient, query),
  ]);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
      <PageHeading
        title="Orders"
        subtitle="Read-only view of every order placed."
      />

      <Card className="mb-6">
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <SearchParamSelect
            label="Status"
            name="status"
            value={status}
            allLabel="All statuses"
            options={STATUSES.map((value) => ({ value, label: value }))}
          />
          <SearchParamSelect
            label="Event"
            name="event_id"
            value={eventId}
            allLabel="All events"
            options={events.map((event) => ({
              value: event.id,
              label: event.name,
            }))}
          />

          {/* FR-053: partial name, email or order number — the operator's lookup. */}
          <SearchParamInput
            label="Find an order"
            name="search"
            value={search}
            placeholder="Order number, buyer name, or part of an email"
            className="sm:col-span-2"
          />
        </CardContent>
      </Card>

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <OrderTable query={query} />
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
      queryKey: queryKeys.adminOrders(query),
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
