import { describe, expect, it } from "bun:test";

import { isFinalOrderStatus } from "./order-status";

/**
 * This predicate is the payment stream's stop condition. Getting it wrong in
 * either direction is expensive: too generous and the browser stops watching an
 * order that has not settled, leaving a paying guest on a screen that never
 * updates; too strict and it keeps a connection open against an order that can
 * never change again.
 */
describe("isFinalOrderStatus", () => {
  it.each(["PAID", "CANCELLED", "EXPIRED"])(
    "%s can never change again",
    (status) => {
      expect(isFinalOrderStatus(status)).toBe(true);
    },
  );

  // PENDING is the whole reason the stream exists.
  it.each(["PENDING", "AWAITING_PAYMENT", ""])(
    "%s is not final, so watching continues",
    (status) => {
      expect(isFinalOrderStatus(status)).toBe(false);
    },
  );

  // An order whose status has not arrived yet is not finished — treating
  // undefined as final would stop the stream before it ever started.
  it("treats an absent status as not final", () => {
    expect(isFinalOrderStatus(undefined)).toBe(false);
  });

  // The API's statuses are upper-case and round-trip from a master list. A
  // lower-case match would be a coincidence, not a contract.
  it("does not match on case", () => {
    expect(isFinalOrderStatus("paid")).toBe(false);
  });
});
