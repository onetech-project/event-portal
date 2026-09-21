import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Attendance Overview header's date range (spec 028 FR-264, FR-240).
 *
 * The PICKER is `DatePicker`, tested beside it. What this file owns is the
 * ADDRESS — which parameters the choice writes, in what shape, and what else the
 * change resets. That is where the failures live: a range that writes one end,
 * a clear that leaves a parameter behind, or a filter change that keeps the
 * reader on page 4 of a result set that no longer has one.
 */
const replace = vi.hoisted(() => vi.fn());
let query = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/super-admin/attendees",
  useSearchParams: () => new URLSearchParams(query),
}));

const { DateRangeFilter } = await import("./date-range-filter");

beforeEach(() => {
  replace.mockClear();
  query = "";
});

afterEach(cleanup);

/** The address the filter navigated to, as parameters. */
function navigatedTo(): URLSearchParams {
  expect(replace).toHaveBeenCalledTimes(1);
  const [url] = replace.mock.calls[0] as unknown as [string];
  return new URLSearchParams(url.split("?")[1] ?? "");
}

/** Opens the popover and clicks a named preset. */
function pickPreset(label: string) {
  fireEvent.click(screen.getAllByRole("button")[0]!);
  fireEvent.click(screen.getByText(label));
}

describe("DateRangeFilter", () => {
  it("invites a range when none is applied", () => {
    render(<DateRangeFilter start={undefined} end={undefined} />);

    expect(screen.getAllByRole("button")[0]!.textContent).toContain(
      "All dates",
    );
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE ADDRESS CARRIES DAYS, NOT `YYYY-MM-DDTHH:mm`.
   *
   * The API accepts either and WIDENS a bare `end_date` to the end of that day,
   * so a day is both shorter and more forgiving. Writing `T23:59` instead would
   * work and would make the address unreadable for a parameter whose entire
   * purpose is surviving a paste into a message.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("writes both ends to the address as plain days", () => {
    render(<DateRangeFilter start={undefined} end={undefined} />);

    pickPreset("Today");

    const params = navigatedTo();
    expect(params.get("start_date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(params.get("end_date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * PAGE 4 OF THE OLD WINDOW IS RARELY PAGE 4 OF THE NEW ONE.
   *
   * It is frequently past the end of it, which serves an empty table reading as
   * "no results" rather than as "you are past the last page" — the same reason
   * every other filter control here deletes `page`.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("returns to the first page when the range changes", () => {
    query = "page=4&status=USED";
    render(<DateRangeFilter start={undefined} end={undefined} />);

    pickPreset("Today");

    const params = navigatedTo();
    expect(params.get("page")).toBeNull();
    // AND LEAVES THE OTHER FILTERS ALONE: a status choice is independent of the
    // window, and silently dropping it would be one filter resetting another
    // for no reason the reader could see.
    expect(params.get("status")).toBe("USED");
  });

  /**
   * Clearing drops BOTH parameters.
   *
   * A leftover `start_date` reaches the API as an open-ended window — every row
   * from that day onwards — while the control reads "All dates". The list and
   * the control would disagree, and the control is the only one of them the
   * reader can see.
   */
  it("drops both parameters when the range is cleared", () => {
    query = "start_date=2026-09-03&end_date=2026-09-10&page=2";
    render(<DateRangeFilter start="2026-09-03" end="2026-09-10" />);

    fireEvent.click(screen.getByRole("button", { name: /clear the date/i }));

    const params = navigatedTo();
    expect(params.get("start_date")).toBeNull();
    expect(params.get("end_date")).toBeNull();
    expect(params.get("page")).toBeNull();
  });

  /** Nothing to clear means no dead control occupying the space. */
  it("offers no clear until a range is applied", () => {
    render(<DateRangeFilter start={undefined} end={undefined} />);

    expect(
      screen.queryByRole("button", { name: /clear the date/i }),
    ).toBeNull();
  });

  it("shows the applied range on the trigger", () => {
    render(<DateRangeFilter start="2026-09-03" end="2026-09-10" />);

    const label = screen.getAllByRole("button")[0]!.textContent ?? "";
    expect(label).toContain("03/09/2026");
    expect(label).toContain("10/09/2026");
    // NO TIMES: the control offers no hour columns, so printing an hour would
    // show a setting with no switch.
    expect(label).not.toContain("00.00");
    expect(label).not.toContain("23.59");
  });
});
