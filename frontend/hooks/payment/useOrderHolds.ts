"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import type { PaymentOrderHold } from "@/types/payment/payment";

/**
 * What the order holds per ticket type against what remains.
 *
 * This is the figure that sizes a quota top-up, and it is not available
 * anywhere else: the sold count on the ticket-type editor counts released
 * orders too, so it overstates what has actually been sold and would lead an
 * operator to add too few seats.
 *
 * The second of the two admin reads that stay in the browser — see
 * `useOrderNotifications.ts` for why.
 */
export function useOrderHolds(orderId: string) {
  return useQuery({
    queryKey: queryKeys.adminOrderHolds(orderId),
    queryFn: () =>
      apiFetch<PaymentOrderHold[]>(
        `/api/super-admin/payment/${encodeURIComponent(orderId)}/holds`,
      ),
    enabled: orderId !== "",
    staleTime: 0,
  });
}
