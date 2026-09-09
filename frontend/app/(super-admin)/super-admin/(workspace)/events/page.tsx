import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { EventList } from "@/components/super-admin/event/event-list";
import { NewEventPanel } from "@/components/super-admin/event/new-event-panel";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { EventAdminView } from "@/types/event/event";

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

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
      <NewEventPanel>
        <PageHeading title="Events" subtitle="All events, in every status." />
      </NewEventPanel>

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <EventList query={query} />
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
