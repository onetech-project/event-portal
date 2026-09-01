/**
 * Where an order belongs right now (spec 011 FR-021, frontend-architecture-refactor FR-010d).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * One decision, four callers.
 *
 * Three screens forward to one another — the holder forms, the QR payment
 * screen and the confirmation — and each of them was deciding for itself, twice
 * over: once on the server before rendering, once in the browser for the
 * transitions the server could not see. Four copies of one rule, each correct
 * on its own and each a place for the rule to drift.
 *
 * The decision is pure and lives here; **acting** on it stays with the caller,
 * because the two halves cannot share a mechanism: a server component issues
 * `redirect()`, a mounted client component calls `router.replace()`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  orderCheckoutPath,
  orderDonePath,
  orderFormsPath,
} from "@/lib/order/order-routes";
import type { TicketOrderDetail } from "@/types/order/order";

/** The three screens an order moves between, named as the rail names them. */
export type OrderStep = "forms" | "checkout" | "done";

/**
 * The step this order belongs on, or `null` when it belongs wherever it is.
 *
 * `null` is not "unknown" — it is the deliberate outcome for an order that has
 * **ended without a purchase** (FR-010e). An EXPIRED or CANCELLED order may
 * still carry `payment_started`, so a rule written on that flag alone would
 * send a guest whose order died to the payment screen, or worse to a
 * confirmation reporting a purchase that never completed. Each screen words the
 * ending for itself instead.
 */
export function currentOrderStep(order: TicketOrderDetail): OrderStep | null {
  if (order.status === "EXPIRED" || order.status === "CANCELLED") return null;
  if (order.status === "PAID") return "done";
  if (order.status !== "PENDING") return null;

  return order.payment_started ? "checkout" : "forms";
}

/**
 * The address to forward to, or `null` to stay put.
 *
 * `from` is the screen asking. It is what makes this usable by all four
 * callers: the confirmation asks "should I still be showing this?" in exactly
 * the same terms the forms screen does, and neither has to know the other's
 * rules.
 *
 * An order under the wrong event is **not** handled here. That is a dead end,
 * not a forward (spec 007 FR-013), and turning it into one would quietly make a
 * wrong address work.
 */
export function orderStepRedirect(
  order: TicketOrderDetail,
  eventSlug: string,
  orderNumber: string,
  from: OrderStep,
): string | null {
  if (order.event.slug !== eventSlug) return null;

  const step = currentOrderStep(order);
  if (step === null || step === from) return null;

  return {
    forms: orderFormsPath,
    checkout: orderCheckoutPath,
    done: orderDonePath,
  }[step](eventSlug, orderNumber);
}
