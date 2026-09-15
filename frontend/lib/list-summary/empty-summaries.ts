import type {
  AttendeeListSummary,
  OrderListSummary,
} from "@/types/order/order";

/**
 * What "no summary" looks like (spec 027 FR-255).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE DEFINITION, BECAUSE FOUR PAGES ASK THE SAME QUESTION.
 *
 * Both list pages exist in both workspaces, and each renders a card row. Written
 * inline, the four would drift on which statuses appear and whether revenue is
 * "0.00" or "0" — and a card row that differs between workspaces is a bug nobody
 * reports because each looks plausible alone.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ZEROS ON A FAILED READ ARE A RECORDED TRADE, NOT AN OVERSIGHT.
 *
 * The cards used to disappear when the summary would not load. They now read 0 —
 * which STATES "no paid orders" and "no revenue" on a request that never
 * answered. That was chosen deliberately on 2026-09-12, over a dash-and-note
 * treatment, and the reasoning is in the spec's clarification for FR-255.
 *
 * If you are here because the zeros looked wrong: they are, in the sense that
 * the page cannot support them. Read that entry before changing this.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The status names mirror the master lists the API zero-fills from — order
 * statuses and ticket statuses. A status added to either reaches the API's own
 * projection first; this is only the fallback for when that projection never
 * arrived.
 */
const ORDER_STATUSES = ["PENDING", "PAID", "CANCELLED", "EXPIRED"] as const;
const TICKET_STATUSES = ["ACTIVE", "USED", "REVOKED"] as const;

export const EMPTY_ORDER_SUMMARY: OrderListSummary = {
  statuses: ORDER_STATUSES.map((status) => ({ status, total: 0 })),
  gross_revenue: "0.00",
  net_revenue: "0.00",
  settled_orders: 0,
};

export const EMPTY_ATTENDEE_SUMMARY: AttendeeListSummary = {
  ticket_holders: 0,
  statuses: TICKET_STATUSES.map((status) => ({ status, total: 0 })),
};
