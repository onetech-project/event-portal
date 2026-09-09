"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { Page } from "@/types/common/paging";
import type { EventAdminView } from "@/types/event/event";

/**
 * One page of the admin event list, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r).
 *
 * Keyed on the query string it was fetched with, not on an enumerated set of
 * parameters (FR-005b): the key has to carry everything that changes the
 * answer, and the query string is that set by construction. An enumerated key
 * omits whatever filter is added next, and serves page 1's rows for page 2.
 */
export function useAdminEvents(query: string) {
  return useQuery({
    queryKey: queryKeys.adminEvents(query),
    // This application's own endpoint, never the API's (frontend-architecture-refactor FR-001). The
    // session travels as the cookie the browser cannot read.
    queryFn: () =>
      apiFetch<Page<EventAdminView>>(
        `/api/super-admin/events${query === "" ? "" : `?${query}`}`,
      ),
    staleTime: STALE_LIVE,
  });
}
