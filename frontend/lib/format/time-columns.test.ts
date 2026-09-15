import { describe, expect, it } from "bun:test";

import {
  columnWindow,
  fromTimeParts,
  toTimeParts,
  wrapIndex,
} from "./time-columns";

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * MIDNIGHT AND NOON ARE THE WHOLE POINT OF THIS FILE.
 *
 * `hour % 12` maps BOTH 00 and 12 to 0, so a naive picker renders "00 AM" and
 * "00 PM" and stores a value twelve hours out. Nothing about that is visible: the
 * form looks right and the ticket admits on the wrong half of the day.
 *
 * Confirmed RED against `hour24 % 12` before this file was trusted — that
 * expression fails the first two assertions below and passes every other test
 * here, which is exactly why the boundaries are asserted rather than a midpoint.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
describe("toTimeParts", () => {
  it("reads midnight as 12 AM, never 00 AM", () => {
    expect(toTimeParts("00:00")).toEqual({
      hour12: 12,
      minute: 0,
      meridiem: "AM",
    });
  });

  it("reads noon as 12 PM, never 00 PM", () => {
    expect(toTimeParts("12:00")).toEqual({
      hour12: 12,
      minute: 0,
      meridiem: "PM",
    });
  });

  it("reads the last minute before noon as AM", () => {
    expect(toTimeParts("11:59")).toEqual({
      hour12: 11,
      minute: 59,
      meridiem: "AM",
    });
  });

  it("reads the first minute after noon as PM", () => {
    expect(toTimeParts("12:01").meridiem).toBe("PM");
    expect(toTimeParts("13:00")).toEqual({
      hour12: 1,
      minute: 0,
      meridiem: "PM",
    });
  });

  it("reads the last minute of the day", () => {
    expect(toTimeParts("23:59")).toEqual({
      hour12: 11,
      minute: 59,
      meridiem: "PM",
    });
  });

  /**
   * An empty value is UNSET, which is a real state — the leaderboard's window
   * treats an empty bound as a setting. A picker that threw here would take the
   * whole form down over a field nobody had filled in yet.
   */
  it("falls back to midnight rather than throwing on an empty value", () => {
    expect(() => toTimeParts("")).not.toThrow();
    expect(toTimeParts("").hour12).toBe(12);
  });
});

describe("fromTimeParts", () => {
  it("writes 12 AM as 00", () => {
    expect(fromTimeParts({ hour12: 12, minute: 0, meridiem: "AM" })).toBe(
      "00:00",
    );
  });

  it("writes 12 PM as 12", () => {
    expect(fromTimeParts({ hour12: 12, minute: 0, meridiem: "PM" })).toBe(
      "12:00",
    );
  });

  it("writes an afternoon hour twelve higher", () => {
    expect(fromTimeParts({ hour12: 1, minute: 5, meridiem: "PM" })).toBe(
      "13:05",
    );
  });

  it("pads both halves", () => {
    expect(fromTimeParts({ hour12: 9, minute: 7, meridiem: "AM" })).toBe(
      "09:07",
    );
  });
});

/** Every minute of the day survives a round trip, both directions. */
describe("the round trip", () => {
  it("returns every hour of the day unchanged", () => {
    for (let hour = 0; hour < 24; hour += 1) {
      const value = `${String(hour).padStart(2, "0")}:30`;
      expect(fromTimeParts(toTimeParts(value))).toBe(value);
    }
  });
});

describe("wrapIndex", () => {
  it("continues past the last value at the first", () => {
    expect(wrapIndex(11, 1, 12)).toBe(0);
  });

  it("continues before the first value at the last", () => {
    // JavaScript's `%` returns a NEGATIVE remainder, so `-1 % 12` is `-1`. The
    // correction is what makes a backwards nudge land on the last option rather
    // than on an index no array holds.
    expect(wrapIndex(0, -1, 12)).toBe(11);
  });

  it("survives a step larger than the column", () => {
    expect(wrapIndex(0, 25, 12)).toBe(1);
    expect(wrapIndex(0, -25, 12)).toBe(11);
  });

  it("refuses to divide by an empty column", () => {
    expect(wrapIndex(0, 3, 0)).toBe(0);
  });
});

describe("columnWindow", () => {
  const options = [1, 2, 3, 4, 5];

  it("puts the selection in the centre", () => {
    const window = columnWindow(options, 2, 2);
    expect(window).toHaveLength(5);
    expect(window[2]).toBe(3);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * A LIST SHORTER THAN THE WINDOW IS DRAWN WHOLE, ONCE.
   *
   * AM/PM in a seven-row window wrapped to AM PM AM PM AM PM AM — two choices
   * rendered three and a half times, which reads as a long list and leaves the
   * reader comparing one "AM" against another.
   *
   * Movement is unaffected: `wrapIndex` still carries a step from PM back to AM.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("does not repeat a list shorter than the window", () => {
    // Seven slots either way, so the column keeps its height and its centre —
    // but AM and PM appear ONCE each, not three and a half times.
    expect(columnWindow(["AM", "PM"], 0, 3)).toEqual([
      null,
      null,
      null,
      "AM",
      "PM",
      null,
      null,
    ]);
    expect(columnWindow(["AM", "PM"], 1, 3)).toEqual([
      null,
      null,
      "AM",
      "PM",
      null,
      null,
      null,
    ]);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE SELECTION SITS AT INDEX `radius` IN EVERY COLUMN, SHORT OR LONG.
   *
   * That is what puts the chosen AM on the SAME LINE as the chosen hour and
   * minute. Centring a two-row block inside the taller column instead leaves it
   * floating a row above them — which is what this padding replaced.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("puts the selection at the centre index whatever the list's length", () => {
    expect(columnWindow(["AM", "PM"], 0, 3)[3]).toBe("AM");
    expect(columnWindow(["AM", "PM"], 1, 3)[3]).toBe("PM");
    // A long column agrees, which is why the two line up.
    expect(columnWindow([1, 2, 3, 4, 5, 6, 7, 8], 5, 3)[3]).toBe(6);
  });

  it("returns the same number of slots for every column", () => {
    expect(columnWindow(["AM", "PM"], 0, 3)).toHaveLength(7);
    expect(columnWindow([1, 2, 3, 4, 5, 6, 7, 8], 0, 3)).toHaveLength(7);
  });

  /**
   * The cap is `<`, not `<=`. Five options in a five-row window already show
   * each value exactly once — rotated so the selection sits in the middle, which
   * is the wrapping working rather than a repeat.
   */
  it("still rotates a list exactly as long as the window", () => {
    expect(columnWindow(options, 4, 2)).toEqual([3, 4, 5, 1, 2]);
  });

  it("wraps at the ends rather than running out", () => {
    // Selected the LAST option: the values below it come from the top.
    expect(columnWindow(options, 4, 2)).toEqual([3, 4, 5, 1, 2]);
    // Selected the FIRST: the values above it come from the bottom.
    expect(columnWindow(options, 0, 2)).toEqual([4, 5, 1, 2, 3]);
  });
});
