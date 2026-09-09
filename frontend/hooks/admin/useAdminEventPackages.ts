"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { STALE_LIVE } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import type { PackageAdminView } from "@/types/ticket/package";

/**
 * One event's packages, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r-ii).
 *
 * Its own key and its own handler rather than a composite with the ticket types
 * above: a package's availability is derived from its constituents' remaining
 * quota, so the two move together often — but a shared key would refetch this
 * list every time a ticket type changed, and would make either list's failure
 * the other's.
 */
export function useAdminEventPackages(eventId: string) {
  return useQuery({
    queryKey: queryKeys.adminPackages(eventId),
    queryFn: () =>
      apiFetch<PackageAdminView[]>(
        `/api/super-admin/events/${encodeURIComponent(eventId)}/packages`,
      ),
    staleTime: STALE_LIVE,
  });
}
