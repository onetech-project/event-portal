import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { AttendeeTable } from "@/components/super-admin/order/attendee-table";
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
import type { AttendeeSummary } from "@/types/order/order";

/**
 * A server component (frontend-architecture-refactor FR-023, FR-005a).
 *
 * Both reads happen here, on the server, with the admin's credential never
 * leaving it. The event filter arrives as a search parameter rather than as
 * component state, which is what makes that possible — see `SearchParamSelect`.
 * Page and size arrive the same way (spec 021 FR-011), so a shared address
 * reopens this exact view rather than page N of some other result set.
 */
export default async function AdminAttendeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const eventId = list.filters.event_id;
  const search = list.filters.search;

  // Both together: the filter's options and the rows it filters are independent
  // reads, and awaiting them in sequence would make the page as slow as their
  // sum for no reason.
  const query = buildListQuery(list);
  const queryClient = getQueryClient();

  const [events, failure] = await Promise.all([
    // Every event, not the first page of them — `/super-admin/events` is paged now.
    // It stays a prop: a fixed filter list, not a live one.
    adminFetch<EventOption[]>("/super-admin/events/options"),
    loadAttendees(queryClient, query),
  ]);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
      <PageHeading
        title="Attendees"
        subtitle="Everyone holding a ticket — bought or registered for."
      />

      <Card className="mb-6">
        <CardContent>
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

          {/*
            Spec 022 FR-053. This is a RECOVERY route, not a convenience. A free
            registrant is never shown the address their e-ticket went to, so when
            one calls to say nothing arrived, an operator has a name and at best a
            guess at the address — a lookup demanding the exact address would
            leave them nothing to do.
          */}
          <SearchParamInput
            label="Find someone"
            name="search"
            value={search}
            placeholder="e.g. Halo, or example.com"
            hint="Part of a name, an email address, or an order number. Use this when a guest says their ticket never arrived."
          />
        </CardContent>
      </Card>

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <AttendeeTable query={query} />
        </HydrationBoundary>
      )}
    </main>
  );
}

/**
 * Seeds this page of the list into the request's query cache, or returns the
 * reason there is nothing to show.
 *
 * Caught rather than thrown, so a failed read renders this page's own message in
 * place of the table instead of replacing the whole screen with an error
 * boundary — which is what the client version did, and is the behaviour worth
 * preserving. `fetchQuery` rather than `prefetchQuery` is what makes that
 * branch reachable at all (research R14).
 */
async function loadAttendees(
  queryClient: ReturnType<typeof getQueryClient>,
  query: string,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      queryKey: queryKeys.adminAttendees(query),
      queryFn: () =>
        adminFetch<Page<AttendeeSummary>>(`/super-admin/attendees?${query}`),
      staleTime: STALE_LIVE,
    });
    return null;
  } catch (error) {
    return error instanceof ApiError
      ? error.message
      : "Could not load attendees. Please try again.";
  }
}
