import { describe, expect, it } from "bun:test";

import { statusColumnsFrom, unitsIn } from "./status-columns";

const row = (...statuses: string[]) => ({
  soldByStatus: statuses.map((status) => ({
    status,
    units: 1,
    holds_inventory: true,
  })),
});

/**
 * The rule FR-256's split is most likely to lose (spec 027 FR-243).
 *
 * Both new tables read their columns from here, so a hard-coded list in either
 * one would have to replace this function rather than quietly shadow it.
 */
describe("statusColumnsFrom", () => {
  it("returns a column for a status it has never heard of", () => {
    expect(statusColumnsFrom([row("PAID", "REFUNDED")])).toEqual([
      "PAID",
      "REFUNDED",
    ]);
  });

  it("keeps the API's order and does not repeat a status", () => {
    expect(
      statusColumnsFrom([row("PENDING", "PAID"), row("PAID", "EXPIRED")]),
    ).toEqual(["PENDING", "PAID", "EXPIRED"]);
  });

  it("has no columns when nothing has sold", () => {
    expect(statusColumnsFrom([row()])).toEqual([]);
  });
});

describe("unitsIn", () => {
  it("reports zero for a status this row has none in", () => {
    // Absent means NONE, not unknown — a blank cell would read as missing data.
    expect(unitsIn(row("PAID").soldByStatus, "PENDING")).toBe(0);
  });

  it("reports the units it has", () => {
    expect(unitsIn(row("PAID").soldByStatus, "PAID")).toBe(1);
  });
});
