"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { TicketTypeSummary } from "@/types/ticket/ticket-type";

/**
 * One event's ticket types and their remaining quota, from the cache the page
 * was hydrated with (frontend-architecture-refactor FR-005r).
 *
 * Quota is the figure on this screen that actually moves while a guest is
 * looking at it, which is what earns it a window-focus refresh: someone who
 * left the tab open through a sale should not be offered seats that are gone
 * (FR-005t, FR-005u).
 */
export function useTicketTypes(slug: string) {
  return useQuery({
    queryKey: queryKeys.eventTicketTypes(slug),
    // This application's own endpoint, never the API's (frontend-architecture-refactor FR-001).
    queryFn: () =>
      apiFetch<TicketTypeSummary[]>(
        `/api/events/${encodeURIComponent(slug)}/ticket-types`,
      ),
    enabled: slug !== "",
    staleTime: STALE_LIVE,
  });
}
