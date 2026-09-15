import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { EventListCards } from "@/components/super-admin/event/event-list-cards";
import { EventTable } from "@/components/super-admin/event/event-table";
import { NewEventPanel } from "@/components/super-admin/event/new-event-panel";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { EventAdminView, EventTableStats } from "@/types/event/event";

/**
 * A server component (frontend-architecture-refactor FR-023).
 *
 * The list is fetched on the server with the admin's credential never leaving
 * it, and **dehydrated into the page's query cache** (FR-005r) rather than
 * handed to the list as a prop — so an operator returning to a tab they left
 * open sees a list that has caught up (FR-005t). Only the "New event" toggle,
 * the form behind it and the list's own rendering are client code; the page
 * heading is passed into that island as a child so it stays server-rendered.
 *
 * Which page to read comes from the address rather than component state (spec
 * 021 FR-011) — that is what leaves the read on the server, and the same query
 * string is what identifies the cache entry (FR-005b).
 */
export default async function AdminEventsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const query = buildListQuery(list);
  const queryClient = getQueryClient();
  const failure = await loadEvents(queryClient, query);

  // The page's rows are in the cache by now; the stats are read against THEIR
  // ids. Uncached on purpose — see the route — so a quota that moved a second
  // ago is right while the rows themselves stay cached.
  const page = queryClient.getQueryData<Page<EventAdminView>>(
    queryKeys.adminEvents(query),
  );
  const stats = await loadStats((page?.items ?? []).map((event) => event.id));

  return (
    <main className="mx-auto w-full flex-1 px-6 py-8">
      <NewEventPanel>
        <PageHeading title="Events" subtitle="All events, in every status." />
      </NewEventPanel>

      <EventListCards
        total={page?.total ?? 0}
        published={stats.status_counts.PUBLISHED ?? 0}
        draft={stats.status_counts.DRAFT ?? 0}
        completed={stats.status_counts.COMPLETED ?? 0}
      />

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <EventTable
            query={query}
            quotas={stats.remaining_quota}
            status={list.filters.status}
            search={list.filters.search}
          />
        </HydrationBoundary>
      )}
    </main>
  );
}

/**
 * Seeds this page of the list into the request's query cache, or returns the
 * reason there is nothing to show.
 *
 * `fetchQuery` rather than `prefetchQuery`: this page branches on the outcome,
 * and prefetch neither throws nor dehydrates a failed read — the list would
 * render empty rather than saying what went wrong (research R14).
 */
async function loadEvents(
  queryClient: ReturnType<typeof getQueryClient>,
  query: string,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      queryKey: queryKeys.adminEvents(query),
      queryFn: () =>
        adminFetch<Page<EventAdminView>>(`/super-admin/events?${query}`),
      staleTime: STALE_LIVE,
    });
    return null;
  } catch (error) {
    return error instanceof ApiError
      ? error.message
      : "Could not load events. Please try again.";
  }
}

/**
 * The table's uncached numbers: remaining quota per event, and how many events
 * hold each status (FR-232, FR-233).
 *
 * Empty on failure rather than an error screen. These are a REPORT over the
 * list, not the list — an operator who cannot see a quota figure can still open
 * an event and fix it.
 */
async function loadStats(ids: string[]): Promise<EventTableStats> {
  const empty: EventTableStats = { remaining_quota: {}, status_counts: {} };
  try {
    return await adminFetch<EventTableStats>(
      `/super-admin/events/quotas?ids=${encodeURIComponent(ids.join(","))}`,
    );
  } catch {
    return empty;
  }
}
