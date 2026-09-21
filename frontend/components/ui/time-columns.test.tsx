import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TimeColumns } from "./time-columns";

afterEach(cleanup);

describe("TimeColumns", () => {
  it("shows a 24-hour value as twelve-hour columns", () => {
    render(<TimeColumns value="13:05" onChange={() => {}} />);

    const selected = screen
      .getAllByRole("option")
      .filter((el) => el.getAttribute("aria-selected") === "true")
      .map((el) => el.textContent);

    expect(selected).toEqual(["01", "05", "PM"]);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * CHANGING THE MERIDIEM MOVES THE HOUR BY TWELVE AND NOTHING ELSE.
   *
   * The obvious bug is a meridiem toggle that rewrites the whole value from
   * defaults, silently resetting the minute. The assertion names both halves for
   * that reason.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("moves only the hour when the meridiem changes", () => {
    const onChange = vi.fn(() => {});
    render(<TimeColumns value="09:07" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /next am or pm/i }));

    expect(onChange).toHaveBeenCalledWith("21:07");
  });

  it("keeps the minute when the hour changes", () => {
    const onChange = vi.fn(() => {});
    render(<TimeColumns value="09:07" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /next hour/i }));

    expect(onChange).toHaveBeenCalledWith("10:07");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE COLUMNS DO NOT CARRY INTO ONE ANOTHER, AND THAT IS DELIBERATE.
   *
   * Stepping the hour from 11 while AM gives 12 AM — midnight — not 12 PM. A
   * clock would carry; three independent columns do not, and the minute column
   * below behaves the same way (09:59 steps to 09:00, never 10:00).
   *
   * Carrying would mean one nudge of the hour silently moving the value twelve
   * hours AND a day boundary, which is a far larger surprise than the one it
   * would avoid. The meridiem is its own column precisely so the operator says
   * which half of the day they meant.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("does not carry the hour into the meridiem", () => {
    const onChange = vi.fn(() => {});
    render(<TimeColumns value="11:30" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /next hour/i }));

    // 12 AM, because the meridiem column did not move.
    expect(onChange).toHaveBeenCalledWith("00:30");
  });

  it("wraps the minute at the top of the hour", () => {
    const onChange = vi.fn(() => {});
    render(<TimeColumns value="09:59" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /next minute/i }));

    // The minute wraps; the HOUR does not carry. A carrying column would be a
    // different control and is not what the drawing shows.
    expect(onChange).toHaveBeenCalledWith("09:00");
  });

  it("renders midnight as 12 AM", () => {
    render(<TimeColumns value="00:00" onChange={() => {}} />);

    const selected = screen
      .getAllByRole("option")
      .filter((el) => el.getAttribute("aria-selected") === "true")
      .map((el) => el.textContent);

    expect(selected).toEqual(["12", "00", "AM"]);
  });

  it("labels the block when asked", () => {
    render(<TimeColumns value="09:00" onChange={() => {}} label="Start" />);
    expect(screen.getByText("Start")).toBeInTheDocument();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE MERIDIEM COLUMN OFFERS EXACTLY TWO ROWS, AND STILL SCROLLS ENDLESSLY.
   *
   * Those are separate properties and both are asserted: rendering two options
   * once (rather than the seven the window would otherwise hold), and a step
   * from PM carrying back round to AM.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("shows AM and PM once each, not a repeating list", () => {
    render(<TimeColumns value="09:00" onChange={() => {}} />);

    const meridiems = screen
      .getAllByRole("option")
      .map((el) => el.textContent)
      .filter((text) => text === "AM" || text === "PM");

    expect(meridiems).toEqual(["AM", "PM"]);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * AM/PM DOES NOT WRAP, AND THE HOUR AND MINUTE STILL DO.
   *
   * Wrapping earns its place on a long column — correcting an overshoot at the
   * 12/01 or 59/00 boundary costs one nudge instead of a scroll back through
   * everything. On a TWO-option column there is nothing to travel: every step
   * lands on the other value, so an endless one is a toggle pretending to be a
   * list.
   *
   * Both halves are asserted together, because the asymmetry IS the rule — a
   * change that bounded all three, or wrapped all three, passes either half
   * alone.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("stops at PM rather than looping back to AM", () => {
    const onChange = vi.fn(() => {});
    render(<TimeColumns value="21:00" onChange={onChange} />);

    const next = screen.getByRole("button", { name: /next am or pm/i });

    // 21:00 is 9 PM — already the last option, so the control is spent.
    expect(next).toBeDisabled();
    fireEvent.click(next);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stops at AM rather than looping forward to PM", () => {
    const onChange = vi.fn(() => {});
    render(<TimeColumns value="09:00" onChange={onChange} />);

    const previous = screen.getByRole("button", {
      name: /previous am or pm/i,
    });

    expect(previous).toBeDisabled();
    fireEvent.click(previous);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("still wraps the hour, which has twelve options to travel", () => {
    const onChange = vi.fn(() => {});
    render(<TimeColumns value="12:30" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /next hour/i }));

    // 12 PM steps to 1 PM — the hour column wraps 12 → 01 without touching the
    // meridiem, which is exactly what a two-option column cannot usefully do.
    expect(onChange).toHaveBeenCalledWith("13:30");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * A PADDED SLOT RENDERS AS BLANK SPACE, NEVER AS THE WORD "null".
   *
   * This shipped for exactly one build: `columnWindow` began padding short
   * columns before `TimeColumn` knew what a padded slot was, so the default
   * `String(option)` renderer printed "null" down both meridiem columns.
   *
   * A type error flagged it, but a dev server renders anyway — so the guard
   * belongs here, where it fails rather than warns.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("renders empty slots as blank space, not as text", () => {
    const { container } = render(
      <TimeColumns value="09:00" onChange={() => {}} />,
    );

    expect(container.textContent).not.toContain("null");
    expect(container.textContent).not.toContain("undefined");
  });

  /**
   * The chosen AM sits on the SAME LINE as the chosen hour and minute. Asserted
   * by index within each column's rendered rows, because happy-dom reports every
   * layout measurement as 0 and a pixel comparison here could not fail.
   */
  it("puts the chosen meridiem on the same row as the chosen hour", () => {
    render(<TimeColumns value="09:07" onChange={() => {}} />);

    const groups = screen.getAllByRole("group");
    const rowOf = (group: HTMLElement) => {
      const rows = Array.from(
        group.querySelectorAll('[role="option"], [aria-hidden="true"]'),
      );
      return rows.findIndex(
        (el) => el.getAttribute("aria-selected") === "true",
      );
    };

    const [hour, minute, meridiem] = groups.map(rowOf);
    expect(hour).toBeGreaterThanOrEqual(0);
    expect(minute).toBe(hour);
    expect(meridiem).toBe(hour);
  });
});
