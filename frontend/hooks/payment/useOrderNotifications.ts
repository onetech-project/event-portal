"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import type { PaymentNotification } from "@/types/payment/payment";

/**
 * Every notification recorded against one order — accepted and refused, newest
 * first — so it can be matched against the gateway's own dashboard before a
 * resend is requested.
 *
 * A read, and that is the design rather than an omission. When a guest's
 * notification is lost the order expires and its seats go back on sale; the
 * recovery is for ops to top the quota up and ask the gateway to resend that
 * transaction's notification, which settles the order through the ordinary
 * path. Nothing in this app records that a payment happened — the gateway
 * stays the single source of payment truth.
 *
 * One of the two admin reads that stay in the browser (frontend-architecture-refactor FR-005): it
 * feeds a dialog opened on demand over a list, and is re-read while an operator
 * watches. Its credential is a cookie this code cannot see, so the request goes
 * to a read-only route handler here, which holds it.
 */
export function useOrderNotifications(orderId: string) {
  return useQuery({
    queryKey: queryKeys.adminOrderNotifications(orderId),
    queryFn: () =>
      apiFetch<PaymentNotification[]>(
        `/api/super-admin/payment/${encodeURIComponent(orderId)}/notifications`,
      ),
    enabled: orderId !== "",
    // Live operational state: never served from a cache.
    staleTime: 0,
  });
}
