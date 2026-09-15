"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { Page } from "@/types/common/paging";
import type { OrderSummary } from "@/types/order/order";

/**
 * One page of the admin order list, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r).
 *
 * The list an operator is most likely to leave open, and the one most likely to
 * have moved when they come back to it: orders settle and expire on their own.
 * Keyed on the query string it was fetched with, filters included (FR-005b).
 */
export function useAdminOrders(
  query: string,
  /**
   * Which surface to read (spec 027 FR-231). `super-admin` spans every event;
   * `admin` is the caller's own, scoped upstream from their session.
   *
   * THE QUERY KEY CARRIES IT. Two workspaces answering different rows to one
   * key would let a cached page from one appear in the other — and the Admin's
   * answer is a strict subset, so the wrong one looks plausible.
   */
  scope: "super-admin" | "admin" = "super-admin",
) {
  return useQuery({
    queryKey: [...queryKeys.adminOrders(query), scope],
    queryFn: () =>
      apiFetch<Page<OrderSummary>>(
        `/api/${scope}/orders${query === "" ? "" : `?${query}`}`,
      ),
    staleTime: STALE_LIVE,
  });
}
