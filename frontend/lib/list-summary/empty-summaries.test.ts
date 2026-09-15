import { describe, expect, it } from "bun:test";

import { EMPTY_ATTENDEE_SUMMARY, EMPTY_ORDER_SUMMARY } from "./empty-summaries";

/**
 * The fallback a page renders when its summary never arrived (FR-255).
 *
 * Asserted as a SHAPE rather than a snapshot: what matters is that no status is
 * missing and no figure is absent, because a card row with three cards instead
 * of four reads as a filtering bug rather than as a failed read.
 */
describe("the empty summaries", () => {
  it("carries every order status at zero", () => {
    const names = EMPTY_ORDER_SUMMARY.statuses.map((s) => s.status);
    expect(names).toEqual(["PENDING", "PAID", "CANCELLED", "EXPIRED"]);
    expect(EMPTY_ORDER_SUMMARY.statuses.every((s) => s.total === 0)).toBe(true);
  });

  it("zeroes both revenue figures and the count behind them", () => {
    // "0.00", not "0": these are currency strings the formatter parses, and a
    // bare "0" would render differently from every other amount on the page.
    expect(EMPTY_ORDER_SUMMARY.gross_revenue).toBe("0.00");
    expect(EMPTY_ORDER_SUMMARY.net_revenue).toBe("0.00");
    expect(EMPTY_ORDER_SUMMARY.settled_orders).toBe(0);
  });

  it("carries every admission state at zero", () => {
    const names = EMPTY_ATTENDEE_SUMMARY.statuses.map((s) => s.status);
    expect(names).toEqual(["ACTIVE", "USED", "REVOKED"]);
    expect(EMPTY_ATTENDEE_SUMMARY.ticket_holders).toBe(0);
  });
});
