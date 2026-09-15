import { describe, expect, it } from "bun:test";

import { rangePresets } from "./date-presets";

/** The preset with that label, or a failure naming what was offered. */
function preset(label: string, now: Date) {
  const found = rangePresets(now).find((p) => p.label === label);
  if (!found) {
    throw new Error(
      `no preset "${label}" — offered: ${rangePresets(now)
        .map((p) => p.label)
        .join(", ")}`,
    );
  }
  return found;
}

describe("rangePresets", () => {
  /**
   * The six the design names, in the design's order (spec 028 FR-265).
   *
   * Order is asserted rather than membership: each pair reads current-then-
   * previous and the pairs widen, which is what makes the column scannable. An
   * alphabetical sort slipped in later would keep every label and destroy that.
   */
  it("offers the six named periods, widest last", () => {
    expect(rangePresets(new Date(2026, 8, 14)).map((p) => p.label)).toEqual([
      "Today",
      "Yesterday",
      "This week",
      "Last week",
      "This month",
      "Last month",
    ]);
  });

  it("makes today a single day, midnight to 23:59", () => {
    const now = new Date(2026, 8, 14, 13, 45);

    expect(preset("Today", now)).toMatchObject({
      start: "2026-09-14T00:00",
      end: "2026-09-14T23:59",
    });
  });

  it("makes yesterday the day before, not the last 24 hours", () => {
    const now = new Date(2026, 8, 14, 13, 45);

    expect(preset("Yesterday", now)).toMatchObject({
      start: "2026-09-13T00:00",
      end: "2026-09-13T23:59",
    });
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * MONDAY TO SUNDAY, AND SUNDAY IS THE TRAP.
   *
   * `getDay()` numbers Sunday 0, so the obvious `- (day - 1)` sends Sunday
   * FORWARD six days: on Sunday the 20th, "this week" would report the week
   * beginning the 21st — a range containing neither today nor any day the
   * reader has lived through. It is the one input where a wrong answer is not
   * merely off by a little, and it is also the input nobody runs the test on.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("runs the week Monday to Sunday, from a Wednesday", () => {
    // Wednesday 2026-09-16.
    const now = new Date(2026, 8, 16);

    expect(preset("This week", now)).toMatchObject({
      start: "2026-09-14T00:00", // Monday
      end: "2026-09-20T23:59", // Sunday
    });
  });

  it("keeps Sunday in the week that is ending, not the one starting", () => {
    // Sunday 2026-09-20.
    const now = new Date(2026, 8, 20);

    expect(preset("This week", now)).toMatchObject({
      start: "2026-09-14T00:00",
      end: "2026-09-20T23:59",
    });
  });

  it("keeps Monday at the START of its own week", () => {
    const now = new Date(2026, 8, 14); // Monday

    expect(preset("This week", now).start).toBe("2026-09-14T00:00");
  });

  it("makes last week the previous calendar week, not a rolling seven days", () => {
    const now = new Date(2026, 8, 16); // Wednesday

    expect(preset("Last week", now)).toMatchObject({
      start: "2026-09-07T00:00",
      end: "2026-09-13T23:59",
    });
  });

  it("runs this month from the 1st to the last day", () => {
    const now = new Date(2026, 8, 14);

    expect(preset("This month", now)).toMatchObject({
      start: "2026-09-01T00:00",
      end: "2026-09-30T23:59", // September has 30 days
    });
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * "LAST MONTH" MUST NOT OVERFLOW INTO THIS ONE (FR-265, stated explicitly).
   *
   * `new Date(y, m, 31); d.setMonth(d.getMonth() - 1)` on the 31st of March
   * asks for the 31st of February and gets the 3rd of March — so "last month"
   * would report a range ending inside the current month, and the reader would
   * have to count days to disbelieve it.
   *
   * The 31st is the input that exposes it and the one a test written on an
   * arbitrary day never supplies.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("does not let last month spill into this one, from the 31st", () => {
    const now = new Date(2026, 2, 31); // 31 March 2026

    expect(preset("Last month", now)).toMatchObject({
      start: "2026-02-01T00:00",
      end: "2026-02-28T23:59",
    });
  });

  it("ends February on the 29th in a leap year", () => {
    const now = new Date(2028, 2, 15); // March 2028; 2028 is a leap year

    expect(preset("Last month", now).end).toBe("2028-02-29T23:59");
  });

  it("crosses the year boundary backwards in January", () => {
    const now = new Date(2026, 0, 10);

    expect(preset("Last month", now)).toMatchObject({
      start: "2025-12-01T00:00",
      end: "2025-12-31T23:59",
    });
  });

  /**
   * Local fields throughout, never `toISOString()`.
   *
   * A UTC conversion east of Greenwich turns local midnight on the 1st into
   * 17:00 on the LAST DAY OF THE PREVIOUS MONTH, so "this month" would begin in
   * last month — for every reader in Jakarta and for none in London.
   */
  it("builds the boundary from local fields, not a UTC conversion", () => {
    const now = new Date(2026, 8, 1, 0, 30);

    expect(preset("This month", now).start).toBe("2026-09-01T00:00");
  });
});
