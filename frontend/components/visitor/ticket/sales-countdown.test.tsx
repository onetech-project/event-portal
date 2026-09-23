import { act, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SalesCountdown } from "./sales-countdown";

/** An ISO timestamp `days` days from now, so the countdown has real values. */
function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

const REGION = "Time remaining until the event starts";

/** The four numbers on screen, read off the label each one sits above. */
function unitValues(): string[] {
  return ["Days", "Hours", "Min", "Sec"].map(
    (unit) => screen.getByText(unit).previousElementSibling?.textContent ?? "",
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SalesCountdown", () => {
  it("renders nothing when the event has no start date", () => {
    const { container } = render(<SalesCountdown startDate={null} />);

    expect(container).toBeEmptyDOMElement();
  });

  // Spec 007 FR-003, clarified 2026-09-23: it used to vanish at the start, which
  // left the journey's framing with a hole in it the moment doors opened. It now
  // stays, under the label it always had, with nothing left to count.
  it("stays on screen at zero once the event has started", () => {
    render(<SalesCountdown startDate={inDays(-1)} />);

    const countdown = screen.getByRole("region", { name: REGION });
    expect(countdown).toHaveTextContent(/event starts in/i);
    expect(unitValues()).toEqual(["00", "00", "00", "00"]);
    // A day past the start is -1 on the days unit if nothing floors it.
    expect(countdown.textContent).not.toContain("-");
  });

  // The same rule reached from the other side: the start passes while the guest
  // is looking at it. It must land on zero and stay there, not tick past it into
  // negatives and not unmount on the tick that crosses.
  it("stops at zero when the start passes while it is on screen, and stays there", () => {
    vi.useFakeTimers();
    render(
      <SalesCountdown startDate={new Date(Date.now() + 3000).toISOString()} />,
    );
    expect(unitValues()).toEqual(["00", "00", "00", "03"]);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(unitValues()).toEqual(["00", "00", "00", "00"]);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    const countdown = screen.getByRole("region", { name: REGION });
    expect(unitValues()).toEqual(["00", "00", "00", "00"]);
    expect(countdown.textContent).not.toContain("-");
  });

  it("renders nothing for an unparseable start date", () => {
    const { container } = render(<SalesCountdown startDate={"not-a-date"} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows days, hours, minutes and seconds for a future event", () => {
    render(<SalesCountdown startDate={inDays(3)} />);

    for (const unit of ["Days", "Hours", "Min", "Sec"]) {
      expect(screen.getByText(unit)).toBeTruthy();
    }
  });

  it("labels what it is counting down to", () => {
    // FR-017: the payment screen shows this alongside the payment-expiry timer,
    // so a label naming a date rather than a duration is not enough.
    render(<SalesCountdown startDate={inDays(3)} />);

    expect(screen.getByText(/event starts in/i)).toBeTruthy();
  });

  it("does not cap the day count at two digits", () => {
    // The unit blocks are two characters wide by default; an event a year out
    // must still show its real day count rather than a truncated one.
    render(<SalesCountdown startDate={inDays(400)} />);

    const days = screen.getByText("Days").previousElementSibling;
    expect(days?.textContent).toMatch(/^\d{3}$/);
  });

  /**
   * The server emits no countdown at all (FR-026).
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * This is a live countdown inside a SERVER-RENDERED page. Seeding its initial
   * value during render means computing it twice — once on the server, once at
   * hydration — separated by however long the response took. One second of drift
   * is enough: React declares a mismatch and throws the whole tree away.
   *
   * That regeneration is not a cosmetic warning. It discards in-flight
   * interaction, which is how the bug surfaced — the acceptance suite's
   * ticket-gate scenario lost a click on the quantity stepper and failed with
   * the control "not found", three components away from the countdown that
   * caused it.
   *
   * Two server renders separated in time must therefore be byte-identical, and
   * the only value that satisfies that for a live clock is nothing. A countdown
   * the server computed is stale before it arrives — the same judgement FR-025
   * makes about loading shells: better absent than wrong.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  it("emits nothing on the server, so hydration has nothing to disagree with", () => {
    const startDate = inDays(3);

    const first = renderToString(<SalesCountdown startDate={startDate} />);

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 1500);
    const second = renderToString(<SalesCountdown startDate={startDate} />);
    vi.useRealTimers();

    expect(first).toBe(second);
    expect(first).toBe("");
  });

  // Zeros look stable enough to render on the server, and they are not: the
  // server deciding the start has passed and a browser whose clock is a second
  // behind deciding it has not is exactly the mismatch above. Zeros are shown
  // only once the browser has worked them out (FR-008).
  it("emits nothing on the server for a start that has passed, either", () => {
    expect(renderToString(<SalesCountdown startDate={inDays(-1)} />)).toBe("");
  });

  // The other half: once mounted, it does show. An "emit nothing" fix that
  // never started counting would satisfy the test above and be useless.
  it("starts counting as soon as it has mounted", () => {
    render(<SalesCountdown startDate={inDays(3)} />);

    expect(screen.getByText(/event starts in/i)).toBeTruthy();
    expect(screen.getByText("Days")).toBeTruthy();
  });
});
