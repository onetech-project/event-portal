"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { STALE_LIVE } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import type { Page } from "@/types/common/paging";
import type { ScannerOption } from "@/types/order/order";

/** One page of options, matching what the pickers ask for elsewhere. */
const PAGE_SIZE = 10;

/**
 * Who could have admitted a ticket here, for the Scanner filter (spec 027
 * FR-268).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LAZY, AND THE `enabled` FLAG IS WHAT MAKES IT SO.
 *
 * Nothing is requested until the control is opened. Three filters each loading
 * a list on mount is the bounded prefetch `AsyncCombobox` exists to replace
 * (FR-198), and this one is the only fetching filter on a page that already
 * makes two requests before the operator touches anything.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE SUPER ADMIN'S COPY NEEDS AN EVENT AND HAS NO SENSIBLE DEFAULT. The column
 * names who admitted tickets on ONE event, so "every keeper on every event"
 * would offer people who could never appear in it. With no event chosen the
 * query stays disabled rather than asking for a set nobody wants.
 */
export function useAdminScannerOptions({
  scope,
  eventId,
  search = "",
  enabled = true,
}: {
  scope: "super-admin" | "admin";
  /**
   * NARROWS the options to one event. Absent spans every event, which is what
   * the Super Admin's unfiltered list shows; the Admin's copy sends none because
   * their route takes the scope from the session.
   */
  eventId?: string;
  search?: string;
  enabled?: boolean;
}) {
  const needle = search.trim();

  const result = useInfiniteQuery({
    queryKey: [...queryKeys.adminScannerOptions(scope, eventId ?? ""), needle],
    initialPageParam: 1,
    // A full page means there may be another; a short one is the end.
    getNextPageParam: (last: ScannerOption[], all) =>
      last.length < PAGE_SIZE ? undefined : all.length + 1,
    // This application's own endpoint, never the API's (Principle X).
    queryFn: async ({ pageParam }): Promise<ScannerOption[]> => {
      const params = new URLSearchParams({
        page: String(pageParam),
        limit: String(PAGE_SIZE),
      });
      if (needle !== "") params.set("query", needle);
      if (scope === "super-admin" && eventId) params.set("event_id", eventId);

      const page = await apiFetch<Page<ScannerOption>>(
        `/api/${scope}/attendees/scanners?${params.toString()}`,
      );
      return page.items;
    },
    staleTime: STALE_LIVE,
    enabled,
  });

  return {
    options: result.data?.pages.flat() ?? [],
    isPending: result.isPending,
    isFetching: result.isFetching,
    hasMore: result.hasNextPage,
    loadingMore: result.isFetchingNextPage,
    loadMore: () => void result.fetchNextPage(),
  };
}
