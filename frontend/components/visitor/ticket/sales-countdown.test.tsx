import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, jest } from "bun:test";

import { SalesCountdown } from "./sales-countdown";

/** An ISO timestamp `days` days from now, so the countdown has real values. */
function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

afterEach(() => {
  jest.useRealTimers();
});

describe("SalesCountdown", () => {
  it("renders nothing when the event has no start date", () => {
    const { container } = render(<SalesCountdown startDate={null} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing once the event has started", () => {
    // Counting into the negative would be worse than silence: the rows already
    // say sales have closed.
    const { container } = render(<SalesCountdown startDate={inDays(-1)} />);

    expect(container).toBeEmptyDOMElement();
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

    jest.useFakeTimers();
    jest.setSystemTime(Date.now() + 1500);
    const second = renderToString(<SalesCountdown startDate={startDate} />);
    jest.useRealTimers();

    expect(first).toBe(second);
    expect(first).toBe("");
  });

  // The other half: once mounted, it does show. An "emit nothing" fix that
  // never started counting would satisfy the test above and be useless.
  it("starts counting as soon as it has mounted", () => {
    render(<SalesCountdown startDate={inDays(3)} />);

    expect(screen.getByText(/event starts in/i)).toBeTruthy();
    expect(screen.getByText("Days")).toBeTruthy();
  });
});
