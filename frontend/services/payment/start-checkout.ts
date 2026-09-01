"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { apiFetch } from "@/lib/server/api";
import type { CheckoutQRResponse } from "@/types/payment/payment";

/**
 * The result carries the API's own error whole, not just a message.
 *
 * The checkout screen branches on the numeric code — an already-started payment
 * returns the current QR payload alongside 409004, and the guest is shown that
 * code rather than an error. Flattening the failure to a sentence would throw
 * the payload away and turn a recoverable state into a dead end.
 */
export type CheckoutResult = ActionResult & {
  payment?: CheckoutQRResponse;
};

/**
 * Starts payment for a held order: the call that carries the buyer and holder
 * forms and returns the QR.
 *
 * A mutation, so it is an action (frontend-architecture-refactor FR-014). No retry: a blind second
 * attempt races the idempotent-return branch, and the screen decides what to do
 * with each failure code instead.
 */
export async function startCheckout(
  orderNumber: string,
  body: unknown,
): Promise<CheckoutResult> {
  try {
    const payment = await apiFetch<CheckoutQRResponse>(
      `/ticket/checkout/${encodeURIComponent(orderNumber)}`,
      { method: "POST", body },
    );

    // NOTE: no `revalidatePath` here, deliberately. The order screen reads its
    // live state through a client query (one of the six interactive reads), and
    // a server cache invalidation does nothing for that. Refreshing it is the
    // CALLER's obligation — see the checkout form, which invalidates the order
    // key on success (frontend-architecture-refactor FR-005b, FR-020).

    return { status: "success", payment };
  } catch (error) {
    return actionFailure(error);
  }
}
