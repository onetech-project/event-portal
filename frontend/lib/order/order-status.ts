/**
 * Order statuses that can never change again, so nothing needs to keep asking.
 *
 * A plain predicate rather than a hook, which is why it sits in `lib/order/`
 * and not in `hooks/order/` (frontend-architecture-refactor FR-033e-v): it is called from the payment
 * stream's stop condition as well as from two components, and none of those
 * callers wants a React binding.
 */
const FINAL_ORDER_STATUSES: ReadonlySet<string> = new Set([
  "PAID",
  "CANCELLED",
  "EXPIRED",
]);

export function isFinalOrderStatus(status: string | undefined): boolean {
  return status !== undefined && FINAL_ORDER_STATUSES.has(status);
}
