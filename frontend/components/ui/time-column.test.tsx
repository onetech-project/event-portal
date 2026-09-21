import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TimeColumn } from "./time-column";

afterEach(cleanup);

const HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * ASSERT THE VALUE AND THE SELECTED OPTION, NEVER A SCROLL OFFSET.
 *
 * happy-dom reports `scrollTop`, `scrollHeight` and every bounding box as 0, so
 * a test that checked "the selection is centred" by measuring pixels would pass
 * against any implementation at all — including one that rendered nothing.
 *
 * The centre is a fixed index in the rendered window instead, so "centred" is a
 * statement about which option carries `aria-selected`, which is both true in a
 * real browser and checkable here.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
function selected(): string | null {
  const option = screen
    .getAllByRole("option")
    .find((el) => el.getAttribute("aria-selected") === "true");
  return option?.textContent ?? null;
}

describe("TimeColumn", () => {
  it("marks exactly one option as selected, and it is the value given", () => {
    render(
      <TimeColumn options={HOURS} value={5} onChange={() => {}} label="Hour" />,
    );

    const chosen = screen
      .getAllByRole("option")
      .filter((el) => el.getAttribute("aria-selected") === "true");

    expect(chosen).toHaveLength(1);
    expect(selected()).toBe("5");
  });

  it("shows the values either side of the selection", () => {
    render(
      <TimeColumn options={HOURS} value={5} onChange={() => {}} label="Hour" />,
    );

    const shown = screen.getAllByRole("option").map((el) => el.textContent);
    expect(shown).toEqual(["2", "3", "4", "5", "6", "7", "8"]);
  });

  it("advances by one when the next chevron is pressed", () => {
    const onChange = vi.fn(() => {});
    render(
      <TimeColumn options={HOURS} value={5} onChange={onChange} label="Hour" />,
    );

    fireEvent.click(screen.getByRole("button", { name: /next hour/i }));

    expect(onChange).toHaveBeenCalledWith(6);
  });

  it("goes back by one when the previous chevron is pressed", () => {
    const onChange = vi.fn(() => {});
    render(
      <TimeColumn options={HOURS} value={5} onChange={onChange} label="Hour" />,
    );

    fireEvent.click(screen.getByRole("button", { name: /previous hour/i }));

    expect(onChange).toHaveBeenCalledWith(4);
  });

  /**
   * THE WRAP IS THE REQUIREMENT (FR-247). A column that stopped at 12 would
   * satisfy every test above and still be the wrong control.
   */
  it("continues at the first value after the last", () => {
    const onChange = vi.fn(() => {});
    render(
      <TimeColumn
        options={HOURS}
        value={12}
        onChange={onChange}
        label="Hour"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /next hour/i }));

    expect(onChange).toHaveBeenCalledWith(1);
  });

  it("continues at the last value before the first", () => {
    const onChange = vi.fn(() => {});
    render(
      <TimeColumn options={HOURS} value={1} onChange={onChange} label="Hour" />,
    );

    fireEvent.click(screen.getByRole("button", { name: /previous hour/i }));

    expect(onChange).toHaveBeenCalledWith(12);
  });

  it("shows values from the other end when the selection is at an edge", () => {
    render(
      <TimeColumn options={HOURS} value={1} onChange={() => {}} label="Hour" />,
    );

    // Wrapping is visible, not just reachable: 11 and 12 sit above 1.
    expect(screen.getAllByRole("option").map((el) => el.textContent)).toEqual([
      "10",
      "11",
      "12",
      "1",
      "2",
      "3",
      "4",
    ]);
    expect(selected()).toBe("1");
  });

  it("keeps the selection centred after the value moves", () => {
    const { rerender } = render(
      <TimeColumn options={HOURS} value={5} onChange={() => {}} label="Hour" />,
    );
    expect(selected()).toBe("5");

    rerender(
      <TimeColumn options={HOURS} value={6} onChange={() => {}} label="Hour" />,
    );

    // Same position in the window; a different value under it.
    //
    // The centre is derived from the rendered length rather than written as a
    // literal, so changing how many values a column shows does not break this —
    // what it asserts is that the selection does not MOVE within the window.
    const options = screen.getAllByRole("option");
    expect(selected()).toBe("6");
    expect(options[Math.floor(options.length / 2)]?.textContent).toBe("6");
  });

  it("renders a value however it is asked to", () => {
    render(
      <TimeColumn
        options={[0, 5]}
        value={5}
        onChange={() => {}}
        label="Minute"
        render={(m) => String(m).padStart(2, "0")}
      />,
    );

    expect(selected()).toBe("05");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * `wrap={false}` IS FOR A COLUMN WITH NOTHING TO TRAVEL.
   *
   * AM/PM is two options: every step lands on the other one, so an endless
   * column is a toggle pretending to be a list. Bounded, the chevron pointing at
   * the value already selected is DISABLED rather than looping back to where it
   * started — which is the part a silent no-op would hide.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("stops at the last option when bounded", () => {
    const onChange = vi.fn(() => {});
    render(
      <TimeColumn
        options={["AM", "PM"]}
        value="PM"
        onChange={onChange}
        label="AM or PM"
        wrap={false}
      />,
    );

    const next = screen.getByRole("button", { name: /next am or pm/i });
    expect(next).toBeDisabled();
    fireEvent.click(next);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stops at the first option when bounded", () => {
    const onChange = vi.fn(() => {});
    render(
      <TimeColumn
        options={["AM", "PM"]}
        value="AM"
        onChange={onChange}
        label="AM or PM"
        wrap={false}
      />,
    );

    const previous = screen.getByRole("button", {
      name: /previous am or pm/i,
    });
    expect(previous).toBeDisabled();
    fireEvent.click(previous);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("still moves between the two when bounded", () => {
    const onChange = vi.fn(() => {});
    render(
      <TimeColumn
        options={["AM", "PM"]}
        value="AM"
        onChange={onChange}
        label="AM or PM"
        wrap={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /next am or pm/i }));
    expect(onChange).toHaveBeenCalledWith("PM");
  });

  /** A wrapping column never disables its chevrons — it can always go further. */
  it("leaves both chevrons live on a wrapping column", () => {
    render(
      <TimeColumn options={HOURS} value={1} onChange={() => {}} label="Hour" />,
    );

    expect(
      screen.getByRole("button", { name: /previous hour/i }),
    ).not.toBeDisabled();
    expect(
      screen.getByRole("button", { name: /next hour/i }),
    ).not.toBeDisabled();
  });
});
