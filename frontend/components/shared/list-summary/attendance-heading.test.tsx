import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

/**
 * The Attendance Overview's page header (spec 028 FR-264).
 *
 * The picker inside it owns the address and is tested beside itself. What this
 * file owns is the CAPTION — the sentence the range qualifies — and the one
 * thing a caption must never do is read as a failed lookup.
 */
mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: mock() }),
  usePathname: () => "/super-admin/attendees",
  useSearchParams: () => new URLSearchParams(""),
}));

const { AttendanceHeading } = await import("./attendance-heading");

afterEach(cleanup);

/** The caption under the title. */
function caption(): string {
  return screen.getByRole("heading").nextElementSibling?.textContent ?? "";
}

describe("AttendanceHeading", () => {
  it("titles the page", () => {
    render(<AttendanceHeading />);

    expect(
      screen.getByRole("heading", { name: "Attendance Overview" }),
    ).toBeInTheDocument();
  });

  it("names the event and the applied window", () => {
    render(
      <AttendanceHeading
        eventName="JIVE Jakarta"
        start="2026-09-03"
        end="2026-09-10"
      />,
    );

    expect(caption()).toBe(
      "Total Registrations — JIVE Jakarta — 3 Sep – 10 Sep",
    );
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * AN ABSENT EVENT MUST NOT LEAVE A DOUBLED SEPARATOR.
   *
   * A Super Admin who has chosen no event is looking at every event — a real
   * state, not a failed lookup. Concatenating the segments would produce "Total
   * Registrations —  — September 2026", which reads as a name that failed to
   * load, so the reader would go looking for a problem that is not there.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("drops the event segment rather than leaving a gap", () => {
    render(<AttendanceHeading start="2026-09-03" end="2026-09-10" />);

    expect(caption()).toBe("Total Registrations — 3 Sep – 10 Sep");
  });

  /** No range applied still names a period — the caption is a sentence. */
  it("names the current month when no range is applied", () => {
    const now = new Date();
    render(<AttendanceHeading eventName="JIVE Jakarta" />);

    expect(caption()).toContain(String(now.getFullYear()));
    expect(caption()).toContain("JIVE Jakarta");
  });

  /** The picker is IN the header, which is the deviation FR-264 records. */
  it("carries the date picker beside the caption", () => {
    render(<AttendanceHeading eventName="JIVE Jakarta" />);

    expect(screen.getByText("All dates")).toBeInTheDocument();
  });
});
