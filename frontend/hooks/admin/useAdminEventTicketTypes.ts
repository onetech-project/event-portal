"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { STALE_LIVE } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

/**
 * One event's ticket types, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r-ii).
 *
 * The quota and the sold buckets move because GUESTS act — a booking takes
 * seats, an expiry gives them back — so this half of the event-detail screen
 * has to be able to renew itself without a navigation. The event record it sits
 * beside moves only because this admin acts, and stays a prop for that reason.
 *
 * `STALE_LIVE` rather than the client default: at `staleTime: 0` the entry is
 * stale the moment it arrives, so the browser would re-request what the server
 * had just rendered and replace the figures milliseconds later (FR-005t).
 */
export function useAdminEventTicketTypes(eventId: string) {
  return useQuery({
    queryKey: queryKeys.adminTicketTypes(eventId),
    // This application's own endpoint, never the API's (FR-001).
    queryFn: () =>
      apiFetch<TicketTypeAdminView[]>(
        `/api/super-admin/events/${encodeURIComponent(eventId)}/ticket-types`,
      ),
    staleTime: STALE_LIVE,
  });
}
