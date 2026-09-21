import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DatePicker } from "./date-picker";

afterEach(cleanup);

/**
 * ONE FILE, BECAUSE THERE IS ONE COMPONENT (spec 028 FR-265).
 *
 * These assertions arrive from `date-time-picker.test.tsx` and
 * `date-time-range-picker.test.tsx`, both deleted with the components they
 * covered. They are kept rather than rewritten: the merge is meant to preserve
 * behaviour, and a test rewritten alongside the code it guards proves only that
 * the two agree.
 */

/** Opens the popover, which is the only way to reach either control. */
async function open(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByRole("button", { name }));
}

/** Renders a single picker on September 2026 and opens it. */
function openSingle(props: Record<string, unknown> = {}) {
  const onChange = vi.fn(() => {});
  render(
    <DatePicker
      type="single"
      value="2026-09-15T09:00"
      onChange={onChange}
      {...props}
    />,
  );
  fireEvent.click(screen.getByRole("button"));
  return onChange;
}

/** Renders a range and opens it, returning the spy. */
function openRange(props: Record<string, unknown> = {}) {
  const onChange = vi.fn(() => {});
  render(
    <DatePicker
      type="range"
      start="2026-09-20T09:00"
      end="2026-09-22T17:30"
      onChange={onChange}
      {...props}
    />,
  );
  fireEvent.click(screen.getByRole("button"));
  return onChange;
}

/**
 * One day cell of a NAMED month.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE MONTH IS NOT OPTIONAL, AND LEAVING IT OUT GAVE A FALSE FAILURE.
 *
 * A month grid carries leading and trailing days from its neighbours: September
 * 2026 opens with August 30th and 31st. Matching on the printed number alone
 * finds August 30 before September 30 — a day that is correctly disabled, in a
 * test asserting the 30th is selectable.
 *
 * `getByRole("button", { name: "21" })` is no better: a day's accessible name is
 * its full label ("Monday, September 21st, 2026"), and those digits also appear
 * in the hour and minute columns beside the calendar.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function day(number: string, month = "September"): HTMLElement {
  const cell = screen.getAllByRole("gridcell").find((el) => {
    if (el.textContent?.trim() !== number) return false;
    const label = el.querySelector("button")?.getAttribute("aria-label") ?? "";
    return label.includes(month);
  });
  if (!cell) throw new Error(`no ${month} day cell showing ${number}`);
  return cell;
}

/**
 * Whether a day is refused.
 *
 * The `gridcell` is the `<td>`; the `disabled` attribute sits on the `<button>`
 * inside it, so a check on the cell alone reports every day as selectable and
 * the bound assertions pass against no bounds at all.
 */
function isBlocked(cell: HTMLElement): boolean {
  const target = cell.querySelector("button") ?? cell;
  return (
    target.hasAttribute("disabled") ||
    target.getAttribute("aria-disabled") === "true"
  );
}

describe("DatePicker, as a single date and time", () => {
  /**
   * ONE field, reading `27/08/2026, 09.00` (design node 1583-1240).
   *
   * The first version was a calendar button beside a separate time input, which
   * read as two settings and allowed a time with no date — a state that produces
   * no valid value at all.
   */
  it("shows the date and time in one control", () => {
    render(
      <DatePicker type="single" value="2026-08-27T09:00" onChange={vi.fn()} />,
    );

    expect(
      screen.getByRole("button", { name: "27/08/2026, 09.00" }),
    ).toBeInTheDocument();
    // No second control beside it.
    expect(screen.queryByLabelText("Time")).toBeNull();
  });

  /**
   * Empty is UNSET, and stays reachable: for the leaderboard's window an empty
   * bound is a real setting — count from the beginning — not a field somebody
   * forgot to fill in.
   */
  it("invites a date and time when there is none", () => {
    render(<DatePicker type="single" value="" onChange={vi.fn()} />);

    expect(
      screen.getByRole("button", { name: /pick a date and time/i }),
    ).toBeInTheDocument();
  });

  /**
   * The time sits BESIDE the calendar rather than behind a second click — as
   * three endless columns rather than a list of half hours (FR-247).
   */
  it("shows the time beside the calendar, as hour, minute and meridiem", async () => {
    const user = userEvent.setup();
    render(
      <DatePicker type="single" value="2026-08-27T09:00" onChange={vi.fn()} />,
    );
    await open(user, /27\/08\/2026/);

    const chosen = screen
      .getAllByRole("option")
      .filter((el) => el.getAttribute("aria-selected") === "true")
      .map((el) => el.textContent);

    expect(chosen).toEqual(["09", "00", "AM"]);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE VALUE CONTRACT IS WHAT MUST NOT MOVE.
   *
   * The components merged; `YYYY-MM-DDTHH:mm` did not. Every caller speaks that
   * shape because `toApiDateTime` and `toDateTimeLocal` convert between it and
   * the API's, so a control that started emitting anything else would push a
   * timezone conversion into every call site.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("reports a chosen time in the datetime-local shape its caller speaks", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <DatePicker type="single" value="2026-08-27T09:00" onChange={onChange} />,
    );
    await open(user, /27\/08\/2026/);

    await user.click(screen.getByRole("button", { name: /next hour/i }));

    expect(onChange).toHaveBeenCalledWith("2026-08-27T10:00");
  });

  /** The columns display 12-hour; the value stays 24-hour. */
  it("emits a 24-hour value when the meridiem moves", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <DatePicker type="single" value="2026-08-27T09:00" onChange={onChange} />,
    );
    await open(user, /27\/08\/2026/);

    await user.click(screen.getByRole("button", { name: /next am or pm/i }));

    expect(onChange).toHaveBeenCalledWith("2026-08-27T21:00");
  });

  /**
   * The time SURVIVES a date change.
   *
   * The calendar hands back a `Date` at midnight, so passing it through
   * wholesale would reset an 18:00 end time to 00:00 every time somebody
   * corrected the day — a data loss with no visible cause.
   */
  it("keeps the time when a new day is picked", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <DatePicker type="single" value="2026-08-27T18:00" onChange={onChange} />,
    );
    await open(user, /27\/08\/2026/);

    const grid = await screen.findByRole("grid");
    const august30 = within(grid)
      .getAllByRole("button")
      .find(
        (d) =>
          d.textContent === "30" && d.getAttribute("data-outside") === null,
      );
    await user.click(august30!);

    expect(onChange).toHaveBeenCalledWith("2026-08-30T18:00");
  });

  /*
    Spec 026 FR-016d. A DATETIME bound holds the time on the bound's own day —
    what a day bound cannot do, and why a ticket's admission window could be set
    to 00:00 on an event that began at 09:23.
  */
  it("holds a time change on the bound's day at the bound's time", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <DatePicker
        type="single"
        value="2026-08-27T08:00"
        min="2026-08-27T09:23"
        onChange={onChange}
      />,
    );
    await open(user, /27\/08\/2026/);

    await user.click(screen.getByRole("button", { name: /next hour/i }));

    // 09:00 is still before 09:23, so the bound's own time is what is reported.
    expect(onChange).toHaveBeenCalledWith("2026-08-27T09:23");
  });

  it("holds a day picked onto the bound's day at the bound's time", async () => {
    /*
      THIS MONTH, computed. The calendar opens on TODAY's month rather than the
      value's, so fixed dates would pick a day in whatever month the suite
      happens to run in — the first draft of this test clicked the 27th of the
      wrong month and passed nothing through the bound at all.
    */
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const monthName = now.toLocaleString("en-US", { month: "long" });
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <DatePicker
        type="single"
        value={`${month}-20T00:00`}
        min={`${month}-15T09:23`}
        onChange={onChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: /\/\d{4}, 00\.00/ }));

    await user.click(day("15", monthName).querySelector("button")!);

    expect(onChange).toHaveBeenCalledWith(`${month}-15T09:23`);
  });

  it("can be disabled entirely", () => {
    render(
      <DatePicker
        type="single"
        value="2026-08-27T09:00"
        onChange={vi.fn()}
        disabled
      />,
    );

    expect(screen.getByRole("button", { name: /27\/08\/2026/ })).toBeDisabled();
  });
});

describe("DatePicker, as a range", () => {
  it("shows both ends with their own times on the trigger", () => {
    render(
      <DatePicker
        type="range"
        start="2026-09-20T09:00"
        end="2026-09-22T17:30"
        onChange={() => {}}
      />,
    );

    const label = screen.getByRole("button").textContent ?? "";
    expect(label).toContain("09");
    expect(label).toContain("17");
    expect(label).toContain("—");
  });

  /**
   * `""` means UNSET and must stay reachable — the leaderboard's window treats
   * an empty bound as a real setting, and every caller speaks the same
   * `YYYY-MM-DDTHH:mm` shape `<input type="datetime-local">` produced.
   */
  it("shows a placeholder rather than a half-built range when unset", () => {
    render(
      <DatePicker
        type="range"
        start=""
        end=""
        onChange={() => {}}
        placeholder="Pick the sales window"
      />,
    );

    expect(screen.getByRole("button")).toHaveTextContent(
      "Pick the sales window",
    );
  });

  it("offers a Start and an End time block", () => {
    openRange();

    expect(screen.getByText("Start")).toBeInTheDocument();
    expect(screen.getByText("End")).toBeInTheDocument();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * CHANGING ONE END'S TIME LEAVES THE OTHER END ALONE.
   *
   * The failure this catches is a picker that rebuilds the whole range from one
   * column, silently resetting the other end — which an organiser would only
   * notice after the ticket went on sale at midnight.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("changes only the start when the start time moves", () => {
    const onChange = openRange();

    const startGroup = screen.getByText("Start").parentElement!;
    fireEvent.click(
      within(startGroup).getByRole("button", { name: /next hour/i }),
    );

    expect(onChange).toHaveBeenCalledWith({
      start: "2026-09-20T10:00",
      end: "2026-09-22T17:30",
    });
  });

  it("changes only the end when the end time moves", () => {
    const onChange = openRange();

    const endGroup = screen.getByText("End").parentElement!;
    fireEvent.click(
      within(endGroup).getByRole("button", { name: /next minute/i }),
    );

    expect(onChange).toHaveBeenCalledWith({
      start: "2026-09-20T09:00",
      end: "2026-09-22T17:31",
    });
  });

  /**
   * The SINGLE variant's bounds (clarified 2026-09-16).
   *
   * It had none until the leaderboard's duration needed them — which is why an
   * organiser could set a duration outside their own event and see a board that
   * disagreed with the dates they had chosen. Same matcher as the range below,
   * asserted separately because it is a separate `Calendar` in the same file and
   * the two have drifted before.
   */
  it("disables days outside the bounds and keeps the bound days themselves", () => {
    openSingle({ min: "2026-09-10", max: "2026-09-20" });

    expect(isBlocked(day("5"))).toBe(true);
    expect(isBlocked(day("25"))).toBe(true);
    // The first and last day of the span are IN it, at both ends.
    expect(isBlocked(day("10"))).toBe(false);
    expect(isBlocked(day("20"))).toBe(false);
    expect(isBlocked(day("15"))).toBe(false);
  });

  it("bounds one side alone, leaving the other open", () => {
    openSingle({ min: "2026-09-10" });

    expect(isBlocked(day("5"))).toBe(true);
    expect(isBlocked(day("25"))).toBe(false);
  });

  it("leaves every day selectable when the single picker is given no bounds", () => {
    openSingle();

    expect(isBlocked(day("5"))).toBe(false);
    expect(isBlocked(day("25"))).toBe(false);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE BOUNDS DISABLE WHAT IS OUTSIDE THEM, NOT WHAT IS INSIDE.
   *
   * react-day-picker reads `{ before, after }` as ONE `DateInterval` matcher and
   * disables the days BETWEEN them — the exact inverse of a bound. Written that
   * way the calendar would grey out the entire allowed window and leave
   * everything else selectable.
   *
   * The typechecker caught it once (the one-object form requires both keys), but
   * a version where both bounds are always given would typecheck and be wrong.
   * This asserts the behaviour instead.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("leaves days inside the bounds selectable", () => {
    openRange({ min: "2026-09-20", max: "2026-09-30" });

    expect(isBlocked(day("25"))).toBe(false);
  });

  it("disables a day after the upper bound", () => {
    openRange({ min: "2026-09-01", max: "2026-09-20" });

    expect(isBlocked(day("25"))).toBe(true);
  });

  it("disables a day before the lower bound", () => {
    openRange({ min: "2026-09-20", max: "2026-09-30" });

    expect(isBlocked(day("15"))).toBe(true);
  });

  it("leaves the bound's OWN day selectable at both ends", () => {
    // The upper bound is an end-of-day instant, not midnight — otherwise the
    // last day an organiser may sell on would itself be greyed out.
    openRange({ min: "2026-09-20", max: "2026-09-30" });

    expect(isBlocked(day("20"))).toBe(false);
    expect(isBlocked(day("30"))).toBe(false);
  });

  // A datetime bound disables the same whole days a day bound does.
  it("reads only the date of a datetime bound for the calendar", () => {
    openRange({ min: "2026-09-20T09:23", max: "2026-09-30T17:00" });

    expect(isBlocked(day("20"))).toBe(false);
    expect(isBlocked(day("30"))).toBe(false);
    expect(isBlocked(day("15"))).toBe(true);
  });

  it("leaves every day selectable when no bounds are given", () => {
    openRange();

    expect(isBlocked(day("15"))).toBe(false);
    expect(isBlocked(day("25"))).toBe(false);
  });

  /**
   * The trigger prints both endpoints as ONE string and `Button` carries
   * `whitespace-nowrap`, so in a narrow column the text ran under the icon and
   * off the edge. `min-w-0` is what lets a flex child shrink below its content;
   * `truncate` is what ends it with an ellipsis instead of a cut-off digit
   * (FR-252).
   */
  it("lets the trigger's text truncate rather than overflow", () => {
    render(
      <DatePicker
        type="range"
        start="2026-09-01T09:23"
        end="2026-09-24T09:23"
        onChange={() => {}}
      />,
    );

    const label = screen.getByRole("button").querySelector("span.truncate");
    expect(label).not.toBeNull();
    expect(label!.className).toContain("min-w-0");
  });
});

describe("DatePicker, without times", () => {
  /**
   * `time={false}` is the Attendance Overview header's setting (FR-264): the
   * list filters on a DAY, and offering an hour would invite a window the URL
   * parameter cannot carry.
   */
  it("renders no hour or minute columns", () => {
    render(
      <DatePicker
        type="range"
        start="2026-09-20T09:00"
        end="2026-09-22T17:30"
        onChange={() => {}}
        time={false}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(screen.queryByText("Start")).toBeNull();
    expect(screen.queryByText("End")).toBeNull();
    // NOT `queryAllByRole("option")`: `captionLayout="dropdown"` renders month
    // and year `<select>`s, so the calendar alone answers with 113 options and
    // the assertion would fail against a correct picker. The time columns'
    // steppers are what actually distinguishes them.
    expect(screen.queryAllByRole("button", { name: /next hour/i }).length).toBe(
      0,
    );
    expect(
      screen.queryAllByRole("button", { name: /next minute/i }).length,
    ).toBe(0);
  });

  /**
   * AND THE TRIGGER DROPS THE CLOCK TOO.
   *
   * The stored value still carries `T09:00` — nothing rewrites the caller's
   * string — so a trigger that formatted it unconditionally would show a time
   * the reader has no control to change. That is worse than a wrong time: it is
   * a setting with no switch.
   */
  it("prints dates alone on the trigger", () => {
    render(
      <DatePicker
        type="range"
        start="2026-09-20T09:00"
        end="2026-09-22T17:30"
        onChange={() => {}}
        time={false}
      />,
    );

    const label = screen.getByRole("button").textContent ?? "";
    expect(label).toContain("20/09/2026");
    expect(label).not.toContain("09.00");
    expect(label).not.toContain("17.30");
  });
});

describe("DatePicker, with presets", () => {
  it("offers the named periods left of the calendar", () => {
    openRange({ presets: true });

    const column = document.querySelector("[data-slot='date-presets']");
    expect(column).not.toBeNull();
    expect(
      within(column as HTMLElement).getByText("Today"),
    ).toBeInTheDocument();
    expect(
      within(column as HTMLElement).getByText("Last month"),
    ).toBeInTheDocument();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * A PRESET APPLIES ON THE CLICK, AND SETS BOTH ENDS (FR-265).
   *
   * The declined alternative was to seed the calendar and let the operator
   * adjust, which makes "today" mean "a day near today" and leaves a control
   * looking answered while reporting nothing. A preset that emits one end is the
   * same failure in smaller form — the range stays half-built and the list does
   * not narrow.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("sets both ends immediately when one is clicked", () => {
    const onChange = openRange({ presets: true });

    fireEvent.click(screen.getByText("Today"));

    expect(onChange).toHaveBeenCalledTimes(1);
    const [next] = onChange.mock.calls[0] as unknown as [
      { start: string; end: string },
    ];
    expect(next.start.endsWith("T00:00")).toBe(true);
    expect(next.end.endsWith("T23:59")).toBe(true);
    expect(next.start.slice(0, 10)).toBe(next.end.slice(0, 10));
  });

  /** A single picker has no preset column — every preset names a span. */
  it("stays off a single picker", () => {
    render(
      <DatePicker type="single" value="2026-08-27T09:00" onChange={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(document.querySelector("[data-slot='date-presets']")).toBeNull();
  });
});
