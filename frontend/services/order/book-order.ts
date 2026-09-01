"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { apiFetch } from "@/lib/server/api";
import type { BookResponse } from "@/types/order/order";
import type { CheckoutItemInput } from "@/types/ticket/selection";

export type BookResult = ActionResult & { order?: BookResponse };

/**
 * Books the selection on the Terms & Conditions "Agree" click: creates the
 * PENDING order and holds the seats for an hour. No payment involvement.
 *
 * A mutation, so it is an action (frontend-architecture-refactor FR-014) — and the one where that
 * matters most on the guest journey, because it is what takes inventory out of
 * circulation.
 *
 * No retry anywhere in this path: a second attempt could double-book seats the
 * first one already holds.
 */
export async function bookOrder(
  eventId: string,
  items: CheckoutItemInput[],
): Promise<BookResult> {
  if (!eventId || items.length === 0) {
    return { status: "error", message: "Choose at least one ticket." };
  }

  try {
    const order = await apiFetch<BookResponse>("/ticket/book", {
      method: "POST",
      body: { event_id: eventId, items },
    });
    return { status: "success", order };
  } catch (error) {
    return actionFailure(error);
  }
}

/**
 * Records the agreement on a booked order — the second half of the same Agree
 * click. Idempotent on the server, so the dialog's retry path is safe.
 */
export async function recordAgreement(
  orderId: string,
  eventTermsId: string,
  /**
   * The VERSION read, which is what actually detects a mid-flow edit.
   *
   * The id alone cannot: an admin edit overwrites the terms row in place and
   * preserves its id, so the id comparison this endpoint shipped with could
   * never fire for the case it existed to catch (spec 022 fixed both sides).
   */
  eventTermsUpdatedAt: string | null,
): Promise<ActionResult> {
  try {
    await apiFetch<void>(
      `/ticket/terms-condition/${encodeURIComponent(orderId)}`,
      {
        method: "POST",
        body: {
          agreed: true,
          event_terms_id: eventTermsId,
          event_terms_updated_at: eventTermsUpdatedAt,
        },
      },
    );
    return { status: "success" };
  } catch (error) {
    return actionFailure(error);
  }
}
