"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { Page } from "@/types/common/paging";
import type { AttendeeSummary } from "@/types/order/order";

/**
 * One page of the admin attendee list, from the cache the page was hydrated
 * with (frontend-architecture-refactor FR-005r). Keyed on the query string it was fetched with, so a
 * filter change is a different entry rather than the same one reused (FR-005b).
 */
export function useAdminAttendees(
  query: string,
  /**
   * Which surface to read (spec 027 FR-231). `super-admin` spans every event;
   * `admin` is the caller's own, scoped upstream from their session.
   *
   * THE QUERY KEY CARRIES IT — see `useAdminOrders` for why.
   */
  scope: "super-admin" | "admin" = "super-admin",
) {
  return useQuery({
    queryKey: [...queryKeys.adminAttendees(query), scope],
    queryFn: () =>
      apiFetch<Page<AttendeeSummary>>(
        `/api/${scope}/attendees${query === "" ? "" : `?${query}`}`,
      ),
    staleTime: STALE_LIVE,
  });
}
