import { describe, expect, it } from "bun:test";

import {
  formatDateTimeLocal,
  mergeDateAndTime,
  parseDateTimeLocal,
} from "./date-time-local";

describe("parseDateTimeLocal", () => {
  it("reads the fields as LOCAL wall-clock time", () => {
    const date = parseDateTimeLocal("2026-08-28T09:00");

    expect(date).not.toBeNull();
    // Read back through the local getters, never `toISOString()`: going through
    // UTC shifts the value by the viewer's offset, so 09:00 in Jakarta comes
    // back as 02:00 and the bug appears only for people off UTC.
    expect(date!.getFullYear()).toBe(2026);
    expect(date!.getMonth()).toBe(7); // 0-based: August
    expect(date!.getDate()).toBe(28);
    expect(date!.getHours()).toBe(9);
    expect(date!.getMinutes()).toBe(0);
  });

  /** Empty is UNSET, which for the leaderboard window is a real setting. */
  it("returns null for empty or malformed input", () => {
    for (const value of ["", "not-a-date", "2026-08-28", "28/08/2026 09:00"]) {
      expect(parseDateTimeLocal(value)).toBeNull();
    }
  });
});

describe("mergeDateAndTime", () => {
  /**
   * The whole reason this function exists. The calendar hands back a `Date` at
   * midnight, so taking it wholesale would silently reset an end time of 18:00
   * to 00:00 every time somebody corrected the day.
   */
  it("keeps the time when the day changes", () => {
    const august30 = new Date(2026, 7, 30);

    expect(mergeDateAndTime(august30, "2026-08-28T18:00")).toBe(
      "2026-08-30T18:00",
    );
  });

  it("starts at midnight when there was no time to keep", () => {
    expect(mergeDateAndTime(new Date(2026, 7, 30), "")).toBe(
      "2026-08-30T00:00",
    );
  });

  it("pads single-digit months and days", () => {
    expect(mergeDateAndTime(new Date(2026, 0, 5), "2026-01-05T07:30")).toBe(
      "2026-01-05T07:30",
    );
  });
});

describe("formatDateTimeLocal", () => {
  /** The design's format exactly (node 1583-1240): day-first, dotted time. */
  it("renders the date and time the way the design writes them", () => {
    expect(formatDateTimeLocal(new Date(2026, 7, 27), "09:00")).toBe(
      "27/08/2026, 09.00",
    );
  });

  // No time yet is a real state — the field is one control and the date can be
  // chosen first.
  it("renders the date alone when there is no time", () => {
    expect(formatDateTimeLocal(new Date(2026, 7, 27), "")).toBe("27/08/2026");
  });

  it("pads single-digit days and months", () => {
    expect(formatDateTimeLocal(new Date(2026, 0, 5), "07:30")).toBe(
      "05/01/2026, 07.30",
    );
  });
});
