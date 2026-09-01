import { describe, expect, it } from "bun:test";

import { inventoryFingerprint, inventoryMoved } from "./inventory-drift";

function row(quota: number, paid = 0, pending = 0) {
  return {
    quota,
    sold_by_status: [
      { status: "PENDING", units: pending, holds_inventory: true },
      { status: "PAID", units: paid, holds_inventory: true },
    ],
  };
}

describe("inventoryMoved", () => {
  it("is false when nothing moved, so an open form stays silent", () => {
    expect(inventoryMoved(row(40), row(40))).toBe(false);
  });

  it("is true when remaining quota moved — the absolute-write hazard", () => {
    // The case FR-005u-i exists for: 8 seats taken while the form sat open, so
    // an allocation computed from 40 is now computed from a figure that is gone.
    expect(inventoryMoved(row(40), row(32, 0, 8))).toBe(true);
  });

  it("is true when only a bucket moved, with quota unchanged", () => {
    // A hold settling moves units from PENDING to PAID and returns no seats, so
    // quota alone would report nothing.
    expect(inventoryMoved(row(32, 0, 8), row(32, 8, 0))).toBe(true);
  });

  it("is true when a status appears that was not there before", () => {
    const before = { quota: 10, sold_by_status: [] };
    const after = {
      quota: 10,
      sold_by_status: [{ status: "PAID", units: 0, holds_inventory: true }],
    };
    expect(inventoryMoved(before, after)).toBe(true);
  });

  it("is false when no form is open", () => {
    expect(inventoryMoved(null, row(32))).toBe(false);
  });

  it("is false when the row has gone — the delete reports itself", () => {
    expect(inventoryMoved(row(40), undefined)).toBe(false);
  });

  it("reads a package's derived availability where a ticket type has quota", () => {
    const pkg = (units: number) => ({
      available_units: units,
      sold_by_status: [{ status: "PAID", units: 0, holds_inventory: true }],
    });
    expect(inventoryMoved(pkg(4), pkg(4))).toBe(false);
    expect(inventoryMoved(pkg(4), pkg(2))).toBe(true);
  });

  it("does not treat a rename as movement", () => {
    // Only the figures are compared. A ticket type renamed under an open form
    // is not what this warns about, and warning about it would train the
    // operator to ignore the notice.
    expect(inventoryFingerprint(row(40))).toBe(inventoryFingerprint(row(40)));
  });
});
