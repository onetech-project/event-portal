import { describe, expect, it } from "bun:test";

import { currentOrderStep, orderStepRedirect } from "./order-step";
import type { TicketOrderDetail } from "@/types/order/order";

const ORDER = "ORD-20260801-A1B2C3D4";
const SLUG = "jazz-night-2026";

function order(overrides: Partial<TicketOrderDetail> = {}): TicketOrderDetail {
  return {
    order_id: ORDER,
    status: "PENDING",
    payment_started: false,
    event: { slug: SLUG },
    ...overrides,
  } as TicketOrderDetail;
}

/**
 * The rule four screens used to carry a copy of each (frontend-architecture-refactor FR-010d).
 *
 * The cases below are the ones the copies were most likely to disagree about,
 * and each is a visible defect rather than a technicality.
 */
describe("currentOrderStep", () => {
  it("puts an unpaid order with no payment started on the forms", () => {
    expect(currentOrderStep(order())).toBe("forms");
  });

  it("puts an order whose payment started on the QR screen", () => {
    expect(currentOrderStep(order({ payment_started: true }))).toBe("checkout");
  });

  it("puts a settled order on the confirmation", () => {
    expect(currentOrderStep(order({ status: "PAID" }))).toBe("done");
  });

  it.each(["EXPIRED", "CANCELLED"] as const)(
    "leaves a %s order where it is, even with payment started",
    (status) => {
      // The flag survives the ending, so a rule written on it alone would send a
      // guest whose order died to the payment screen — or to a confirmation
      // reporting a purchase that never happened (FR-010e).
      expect(currentOrderStep(order({ status, payment_started: true }))).toBe(
        null,
      );
    },
  );
});

describe("orderStepRedirect", () => {
  it("returns null when the order is already on the screen asking", () => {
    expect(orderStepRedirect(order(), SLUG, ORDER, "forms")).toBe(null);
  });

  it("forwards the forms screen to the QR once payment has started", () => {
    expect(
      orderStepRedirect(order({ payment_started: true }), SLUG, ORDER, "forms"),
    ).toBe(`/events/${SLUG}/orders/${ORDER}/checkout`);
  });

  it("forwards the confirmation back to the forms for an unstarted order", () => {
    expect(orderStepRedirect(order(), SLUG, ORDER, "done")).toBe(
      `/events/${SLUG}/orders/${ORDER}`,
    );
  });

  it("forwards the QR screen to the confirmation once settled", () => {
    expect(
      orderStepRedirect(order({ status: "PAID" }), SLUG, ORDER, "checkout"),
    ).toBe(`/events/${SLUG}/orders/${ORDER}/success`);
  });

  it("forwards an order that ended nowhere at all", () => {
    for (const from of ["forms", "checkout", "done"] as const) {
      expect(
        orderStepRedirect(order({ status: "EXPIRED" }), SLUG, ORDER, from),
      ).toBe(null);
    }
  });

  it("never forwards an order opened under the wrong event", () => {
    // That is a dead end, not a forward: forwarding would turn a wrong address
    // into a working one (spec 007 FR-013).
    expect(
      orderStepRedirect(
        order({ status: "PAID" }),
        "another-event",
        ORDER,
        "forms",
      ),
    ).toBe(null);
  });
});
