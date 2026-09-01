"use client";

import { useQuery } from "@tanstack/react-query";

import { ApiError } from "@/lib/api-client";
import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * The guest's own order, re-read while they watch it.
 *
 * There is NO fixed refetch interval any more (FR-021d). The endpoint itself
 * stays — it serves the refetch a stream frame triggers, and the degraded-mode
 * reads `useCheckoutStatus` drives while the stream is known to be failing.
 * What is gone is the every-3-seconds read that ran underneath a perfectly
 * healthy stream and did nothing but cost requests.
 *
 * The fallback did not disappear with it: it moved to where it can be turned
 * off, which is the whole point. See `hooks/payment/useCheckoutStatus.ts`.
 */
export function useOrderDetail(
  orderNumber: string,
  /**
   * Whether returning to a backgrounded tab re-reads the order.
   *
   * On by default, and off on exactly one screen: the payment page, where
   * settlement arrives over a held-open stream and must have a single source
   * (frontend-architecture-refactor FR-005g, FR-005u). A second source there can report a settlement
   * twice, or answer "not settled" after the stream has already said otherwise.
   */
  { refetchOnFocus = true }: { refetchOnFocus?: boolean } = {},
) {
  return useQuery({
    queryKey: queryKeys.order(orderNumber),
    // This application's own endpoint, never the API's (frontend-architecture-refactor FR-001). The
    // FIRST read of an order is the server component's; this covers the
    // re-reads that follow — on focus, on reconnect, and while the stream is
    // known to be failing — none of which involve a navigation.
    queryFn: () =>
      apiFetch<TicketOrderDetail>(
        `/api/order/${encodeURIComponent(orderNumber)}`,
      ),
    enabled: orderNumber !== "",
    // The order arrives dehydrated from the server (FR-005r), so this resolves
    // from the cache on the first render rather than re-reading what the page
    // was rendered from. The freshness window is what stops that hydration
    // being discarded the instant it lands (FR-005t).
    staleTime: STALE_LIVE,
    // Cheap, event-driven, and not repeating: a guest returning from their
    // banking app gets a fresh read on focus without anything polling meanwhile.
    // The stream is authoritative on the payment screen, which is why that one
    // screen turns this off.
    refetchOnWindowFocus: refetchOnFocus,
    refetchOnReconnect: true,
    // An unknown order number stays unknown; retrying just repeats the 404.
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status === 404) && failureCount < 3,
  });
}
