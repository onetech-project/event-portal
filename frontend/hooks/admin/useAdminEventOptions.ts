"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { EventOption } from "@/types/event/event";

/**
 * How many events one page carries. Small, because the list pages as the reader
 * scrolls (spec 027 FR-208) and a large first request buys nothing but latency.
 */
const PAGE_SIZE = 10;

/**
 * The events a staff picker offers (spec 027 FR-199, FR-208).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LAZY, SEARCHED AND PAGED — WHICH THIS ENDPOINT DID NOT USED TO BE.
 *
 * `GET /super-admin/events/options` returned the WHOLE catalogue and took no
 * parameters, deliberately: the admin order and attendee filters render it into
 * a plain select, and a truncated one would be a filter that quietly lies. That
 * is still true, and those callers still send no `limit` and still get
 * everything.
 *
 * A staff picker is the opposite case. It opens rarely, so fetching every event
 * to render it is work nobody reads; and it can page, because it is a combobox
 * with somewhere to scroll. So the endpoint gained OPTIONAL `query`, `page` and
 * `limit`, and this hook is the caller that sends them.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `enabled` is what makes it lazy: nothing until the picker is opened.
 */
export function useAdminEventOptions(enabled = true, search = "") {
  const needle = search.trim();

  return useAdminEventPages(enabled, needle);
}

function useAdminEventPages(enabled: boolean, needle: string) {
  const result = useInfiniteQuery({
    // Keyed on the SEARCH, so two terms cannot share an entry (FR-005b).
    queryKey: [...queryKeys.adminEventOptions, needle],
    initialPageParam: 1,
    // A full page means there may be another; a short one is the end. No count
    // query, which would cost more than the page it describes.
    getNextPageParam: (last: EventOption[], all) =>
      last.length < PAGE_SIZE ? undefined : all.length + 1,
    // This application's own endpoint, never the API's (Principle X).
    queryFn: async ({ pageParam }): Promise<EventOption[]> => {
      const params = new URLSearchParams({
        page: String(pageParam),
        limit: String(PAGE_SIZE),
      });
      if (needle !== "") params.set("query", needle);
      return apiFetch<EventOption[]>(
        `/api/super-admin/events/options?${params.toString()}`,
      );
    },
    staleTime: STALE_LIVE,
    enabled,
  });

  // Flattened here rather than at each call site — the page shape is this
  // hook's business, not the picker's.
  return {
    options: result.data?.pages.flat() ?? [],
    isPending: result.isPending,
    isFetching: result.isFetching,
    hasMore: result.hasNextPage,
    loadingMore: result.isFetchingNextPage,
    loadMore: () => void result.fetchNextPage(),
  };
}
