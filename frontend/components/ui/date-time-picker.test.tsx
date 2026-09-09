import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { DateTimePicker } from "./date-time-picker";

afterEach(cleanup);

/** Opens the popover, which is the only way to either control. */
async function open(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByRole("button", { name }));
}

describe("DateTimePicker", () => {
  /**
   * ONE field, reading `27/08/2026, 09.00` (design node 1583-1240).
   *
   * The first version was a calendar button beside a separate time input,
   * which read as two settings and allowed a time with no date — a state that
   * produces no valid value at all.
   */
  it("shows the date and time in one control", () => {
    render(<DateTimePicker value="2026-08-27T09:00" onChange={mock()} />);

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
    render(<DateTimePicker value="" onChange={mock()} />);

    expect(
      screen.getByRole("button", { name: /pick a date and time/i }),
    ).toBeInTheDocument();
  });

  it("offers the times beside the calendar, not behind another click", async () => {
    const user = userEvent.setup();
    render(<DateTimePicker value="2026-08-27T09:00" onChange={mock()} />);
    await open(user, /27\/08\/2026/);

    const times = await screen.findByRole("listbox", { name: "Time" });
    expect(
      within(times).getByRole("option", { name: "09:00" }),
    ).toHaveAttribute("aria-selected", "true");
    // Half-hourly: 48 rows can be scanned, 1440 cannot.
    expect(within(times).getAllByRole("option")).toHaveLength(48);
  });

  it("reports a chosen time in the datetime-local shape its caller speaks", async () => {
    const onChange = mock();
    const user = userEvent.setup();
    render(<DateTimePicker value="2026-08-27T09:00" onChange={onChange} />);
    await open(user, /27\/08\/2026/);

    const times = await screen.findByRole("listbox", { name: "Time" });
    await user.click(within(times).getByRole("option", { name: "18:30" }));

    expect(onChange).toHaveBeenCalledWith("2026-08-27T18:30");
  });

  /**
   * The time SURVIVES a date change.
   *
   * The calendar hands back a `Date` at midnight, so passing it through
   * wholesale would reset an 18:00 end time to 00:00 every time somebody
   * corrected the day — a data loss with no visible cause.
   */
  it("keeps the time when a new day is picked", async () => {
    const onChange = mock();
    const user = userEvent.setup();
    render(<DateTimePicker value="2026-08-27T18:00" onChange={onChange} />);
    await open(user, /27\/08\/2026/);

    const grid = await screen.findByRole("grid");
    const august30 = within(grid)
      .getAllByRole("button")
      .find(
        (day) =>
          day.textContent === "30" && day.getAttribute("data-outside") === null,
      );
    await user.click(august30!);

    expect(onChange).toHaveBeenCalledWith("2026-08-30T18:00");
  });

  it("can be disabled entirely", () => {
    render(
      <DateTimePicker value="2026-08-27T09:00" onChange={mock()} disabled />,
    );

    expect(screen.getByRole("button", { name: /27\/08\/2026/ })).toBeDisabled();
  });
});
