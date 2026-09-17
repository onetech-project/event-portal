import { describe, expect, it } from "bun:test";

import {
  clampToBounds,
  formatDateTimeLocal,
  formatPeriodLabel,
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

describe("formatPeriodLabel", () => {
  const september = new Date(2026, 8, 14);

  /** The design's compact pair (spec 028 FR-264). */
  it("names both ends of an applied range", () => {
    expect(
      formatPeriodLabel("2026-09-03T00:00", "2026-09-10T23:59", september),
    ).toBe("3 Sep – 10 Sep");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * NO RANGE IS NOT NO CAPTION.
   *
   * The caption is a sentence — "Total Registrations — JIVE Jakarta —
   * September 2026" — and an empty `{period}` leaves it ending in a dangling
   * dash, which reads as a failed lookup rather than as "no filter applied".
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("names the current month when no range is applied", () => {
    expect(formatPeriodLabel("", "", september)).toBe("September 2026");
  });

  it("names the current month when only one end is set", () => {
    expect(formatPeriodLabel("2026-09-03T00:00", "", september)).toBe(
      "September 2026",
    );
  });

  /**
   * The year is dropped when it cannot mislead and kept when it can. "3 Jan –
   * 10 Jan" read in September is a range the reader has to guess the year of,
   * and the guess would be wrong.
   */
  it("keeps the year when the range is not in the current one", () => {
    expect(
      formatPeriodLabel("2025-12-28T00:00", "2026-01-04T23:59", september),
    ).toBe("28 Dec 2025 – 4 Jan 2026");
  });

  /**
   * Spelled-out month names, never `toLocaleString`.
   *
   * A server component renders this on the SERVER and hydrates it in the
   * BROWSER. `Intl` reads each runtime's own locale, so the two would disagree
   * for any reader whose machine is not set to English — a hydration mismatch
   * over a word nobody asked to translate.
   */
  it("uses English month names regardless of the runtime locale", () => {
    expect(formatPeriodLabel("", "", new Date(2026, 1, 2))).toBe(
      "February 2026",
    );
  });
});

describe("clampToBounds", () => {
  // Spec 026 FR-016d. The reported refusal was reachable because 00:00 on an
  // event's first day was selectable while the event began at 09:23.
  it("holds a value on the bound's own day at the bound's time", () => {
    expect(
      clampToBounds("2026-09-01T00:00", "2026-09-01T09:23", "2026-09-24T09:23"),
    ).toBe("2026-09-01T09:23");
    expect(
      clampToBounds("2026-09-24T23:00", "2026-09-01T09:23", "2026-09-24T09:23"),
    ).toBe("2026-09-24T09:23");
  });

  it("leaves a value inside the bounds alone", () => {
    expect(
      clampToBounds("2026-09-10T12:00", "2026-09-01T09:23", "2026-09-24T09:23"),
    ).toBe("2026-09-10T12:00");
  });

  // A DAY bound is the calendar's to enforce; the time on its day is free.
  it("does nothing for a day bound", () => {
    expect(clampToBounds("2026-09-01T00:00", "2026-09-01", "2026-09-24")).toBe(
      "2026-09-01T00:00",
    );
  });

  it("leaves an empty value empty", () => {
    expect(clampToBounds("", "2026-09-01T09:23")).toBe("");
  });
});
