"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { PublicResendResponse } from "@/types/order/delivery";

/**
 * A refusal the screen turns into a countdown rather than an error.
 *
 * The endpoint allows one send per order per minute, and the seconds remaining
 * come back with the 429. Losing them would leave the button either permanently
 * disabled or permanently retryable, and neither tells the guest when to try
 * again.
 */
export type GuestResendResult = ActionResult & {
  sent?: PublicResendResponse;
  retryAfterSeconds?: number;
};

/**
 * Re-sends a guest their own ticket email from the confirmation screen.
 *
 * Keyed by the order number the guest actually holds, and it never learns where
 * the mail went — distinct from the admin resend, which is keyed by the order's
 * identifier behind a session and does report the address.
 *
 * A mutation, so it is an action (frontend-architecture-refactor FR-014). No retry: an automatic
 * second attempt would only ever earn the cooldown below and make the button
 * look broken.
 */
export async function resendGuestTicketEmail(
  orderNumber: string,
): Promise<GuestResendResult> {
  if (!orderNumber) {
    return { status: "error", message: "No order to resend." };
  }

  try {
    const sent = await apiFetch<PublicResendResponse>("/ticket/resend-email", {
      method: "POST",
      // The object, not a string: the wrapper serialises what it is given, and
      // pre-stringifying sends a JSON *string* as the whole body — which the
      // server cannot bind, and it answered "accepted" while sending nothing.
      body: { order_id: orderNumber },
    });
    return { status: "success", sent };
  } catch (error) {
    if (error instanceof ApiError && error.code === API_CODES.rateLimited) {
      return {
        status: "error",
        // The code travels too: the screen tells "too soon" from "failed" by it,
        // and the two have opposite remedies (wait vs. try something else), so
        // they must not read alike.
        code: error.code,
        message: error.message,
        retryAfterSeconds: retryAfterFrom(error.data),
      };
    }
    return actionFailure(error);
  }
}

/** The seconds the cooldown reports, when it reports them. */
function retryAfterFrom(data: unknown): number | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const seconds = (data as { retry_after_seconds?: unknown })
    .retry_after_seconds;
  return typeof seconds === "number" ? seconds : undefined;
}
