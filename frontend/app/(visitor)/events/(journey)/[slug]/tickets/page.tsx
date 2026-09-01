import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import Link from "next/link";
import { notFound } from "next/navigation";

import { TicketSelection } from "@/components/visitor/ticket/ticket-selection";
import { StatusAlert } from "@/components/ui/feedback";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import type { EventDetail } from "@/types/event/event";
import type { PackageSummary } from "@/types/ticket/package";
import type { TicketTypeSummary } from "@/types/ticket/ticket-type";

/**
 * A server component (frontend-architecture-refactor FR-023), fetching the shell and the initial
 * ticket-type and package reads (T070).
 *
 * Only the shell: what sits inside it is irreducibly client — a quantity
 * stepper per row, an availability check on "Buy Ticket", and the terms dialog
 * that opens only if the check comes back clear.
 *
 * The ticket types and packages are **dehydrated into the page's query cache**
 * rather than handed down (FR-005r): quota is the figure on this screen that
 * moves while a guest is looking at it, so it is the read that most needs to be
 * renewable without a navigation. The event detail stays a prop — it is the
 * journey's chrome, not a live figure.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * These three reads must never be cached, and are not.
 *
 * Quota is live inventory, and a cached list would offer a guest tickets that
 * are gone (FR-004, Constitution Principle VII). The server wrapper sends
 * `no-store` on every call, and the API answers from the cache the last
 * committed write refreshed — going THROUGH it is what keeps the answer current,
 * not going around it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default async function TicketSelectionPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const queryClient = getQueryClient();

  let event: EventDetail;

  try {
    // Together: the three are independent, and awaiting them in sequence would
    // cost their sum on the screen a guest is most impatient with.
    //
    // `fetchQuery` for the two hydrated reads, not `prefetchQuery`: prefetch
    // never throws and dehydration drops errored queries, so a failed read
    // would ship an empty cache and paint an empty list instead of reaching the
    // branches below (research R14).
    [event] = await Promise.all([
      apiFetch<EventDetail>(`/event/${encodeURIComponent(slug)}`),
      queryClient.fetchQuery({
        queryKey: queryKeys.eventTicketTypes(slug),
        queryFn: () =>
          apiFetch<TicketTypeSummary[]>(`/ticket/${encodeURIComponent(slug)}`),
        staleTime: STALE_LIVE,
      }),
      queryClient.fetchQuery({
        queryKey: queryKeys.eventPackages(slug),
        queryFn: () =>
          apiFetch<PackageSummary[]>(`/packages/${encodeURIComponent(slug)}`),
        staleTime: STALE_LIVE,
      }),
    ]);
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.status === 404 || error.code === API_CODES.notFound)
    ) {
      notFound();
    }

    return (
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-10">
        <StatusAlert>
          {error instanceof ApiError
            ? error.message
            : "We could not load this event right now. Please try again in a moment."}
        </StatusAlert>
        <p className="mt-4 text-sm">
          <Link href="/events" className="underline">
            Back to all events
          </Link>
        </p>
      </main>
    );
  }

  return (
    <div className="flex-1">
      {/* The countdown and the progress rail come from the event layout, which
          keeps them mounted across the whole journey. */}

      {/* No event title or banner here: the design opens straight onto the
          ticket list, and each row already names the event and its date. */}
      <main className="mx-auto w-full max-w-6xl px-6 pt-2 pb-14">
        <h1 className="sr-only">{event.name}</h1>

        <HydrationBoundary state={dehydrate(queryClient)}>
          <TicketSelection
            eventId={event.id}
            eventSlug={slug}
            eventName={event.name}
          />
        </HydrationBoundary>
      </main>
    </div>
  );
}
