import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { EventGrid } from "@/components/visitor/event/event-grid";
import { StatusAlert } from "@/components/ui/feedback";
import { ApiError, apiFetch } from "@/lib/server/api";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import type { EventSummary } from "@/types/event/event";

/**
 * The event listing, at `/events` (frontend-architecture-refactor FR-026b). `/` forwards here.
 *
 * It sits in a `(list)` route group — a folder that does not appear in the URL —
 * so that its shell and the purchase journey's shell can differ. Without the
 * group, one `events/loading.tsx` would have to stand in for both a card grid
 * and the journey's banner-and-sheet chrome, and one of the two would get the
 * wrong frame on a cold load (FR-024e).
 *
 * Ticket verification used to sit beside the grid in a two-column split; it now
 * lives on /tickets, reachable from the header nav, so the grid gets the full
 * width (spec 008 US3).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The rows are fetched here and **dehydrated** into the query cache the page
 * ships with (FR-005r), rather than handed down as a prop. The browser then
 * owns them: it can renew the listing on a window focus without a navigation,
 * and it pays nothing for the first paint, which already carries the rows.
 *
 * `fetchQuery`, not `prefetchQuery`, and the difference is load-bearing:
 * `prefetchQuery` never throws and `dehydrate` drops errored queries, so a
 * failed read would ship an empty cache and paint a spinner where this page
 * renders an error (FR-026). This page branches, so it needs the throw.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default async function EventListPage() {
  const queryClient = getQueryClient();
  const failure = await loadEvents(queryClient);

  return (
    <main className="mx-auto w-full max-w-[calc(100dvw-10rem)] flex-1 px-6 py-10">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">
          Upcoming events
        </h1>
        <p className="mt-1 text-muted-foreground">Buy tickets as a guest</p>
      </header>

      <section aria-label="Events">
        {failure !== null ? (
          <StatusAlert>{failure}</StatusAlert>
        ) : (
          <HydrationBoundary state={dehydrate(queryClient)}>
            <EventGrid />
          </HydrationBoundary>
        )}
      </section>
    </main>
  );
}

/**
 * Seeds the listing into the request's query cache, or returns the reason there
 * is nothing to show.
 */
async function loadEvents(
  queryClient: ReturnType<typeof getQueryClient>,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      queryKey: queryKeys.events,
      queryFn: () => apiFetch<EventSummary[]>("/event"),
      staleTime: STALE_LIVE,
    });
    return null;
  } catch (error) {
    return error instanceof ApiError
      ? error.message
      : "We could not load the events right now. Please try again in a moment.";
  }
}
