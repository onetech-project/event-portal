"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { PackageSummary } from "@/types/ticket/package";

/**
 * One event's ticket packages, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r).
 *
 * A package owns no inventory of its own — `available_units` is derived from
 * its constituents — so it moves for the same reason quota does, and refreshes
 * alongside it. Its own key rather than a shared one: a key with no fetcher of
 * its own cannot be renewed after an eviction (FR-005r-i).
 */
export function usePackages(slug: string) {
  return useQuery({
    queryKey: queryKeys.eventPackages(slug),
    queryFn: () =>
      apiFetch<PackageSummary[]>(
        `/api/events/${encodeURIComponent(slug)}/packages`,
      ),
    enabled: slug !== "",
    staleTime: STALE_LIVE,
  });
}
