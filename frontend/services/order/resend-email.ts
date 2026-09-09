"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { ResendResponse } from "@/types/order/delivery";

/**
 * Sends a paid order's tickets to its buyer again.
 *
 * Reports who it actually went to. There is exactly one recipient — the order's
 * buyer — and echoing the address back is what lets support confirm they have
 * helped the person on the phone rather than mailed a typo for the second time.
 */
export async function resendTicketEmail(
  orderId: string,
): Promise<ActionResult> {
  if (!orderId) return { status: "error", message: "No order to resend." };

  try {
    await requireAdminSession();
    const result = await adminFetch<ResendResponse>(
      `/super-admin/orders/${orderId}/resend-email`,
      { method: "POST" },
    );
    return {
      status: "success",
      message: `${result.message} to ${result.sent_to}.`,
    };
  } catch (error) {
    return actionFailure(error);
  }
}
