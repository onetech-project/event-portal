import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, jest } from "bun:test";

import { EventEndCountdown } from "./event-end-countdown";

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

/** `endsAt`, `seconds` from the frozen now. */
function endingIn(seconds: number): string {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

describe("EventEndCountdown", () => {
  it("counts down to the moment earning stops", () => {
    jest.useFakeTimers();
    // 1 day, 12 hours, 46 minutes, 57 seconds.
    const endsAt = endingIn(86_400 + 12 * 3_600 + 46 * 60 + 57);

    render(<EventEndCountdown endsAt={endsAt} />);
    act(() => {
      jest.advanceTimersByTime(0);
    });

    const countdown = screen.getByRole("region", { name: "Event ends in" });
    expect(countdown).toHaveTextContent("1");
    expect(countdown).toHaveTextContent("12");
    expect(countdown).toHaveTextContent("46");
    expect(countdown).toHaveTextContent("57");
    expect(countdown).toHaveTextContent("DAYS");
    expect(countdown).toHaveTextContent("SECONDS");
  });

  it("ticks every second", () => {
    jest.useFakeTimers();
    render(<EventEndCountdown endsAt={endingIn(120)} />);
    act(() => {
      jest.advanceTimersByTime(0);
    });
    expect(screen.getByText("2")).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(60_000);
    });

    expect(screen.getByText("1")).toBeInTheDocument();
  });

  // An ended event says so with zeros; rendering nothing would read as a
  // countdown that failed to load.
  it("stops at zero rather than counting into the negative", () => {
    jest.useFakeTimers();
    render(<EventEndCountdown endsAt={endingIn(-3_600)} />);
    act(() => {
      jest.advanceTimersByTime(0);
    });

    const countdown = screen.getByRole("region", { name: "Event ends in" });
    expect(countdown.textContent).not.toContain("-");
    expect(screen.getAllByText("0")).toHaveLength(4);
  });

  /*
    Null until mounted: a value computed during render is computed twice, and a
    second of drift between server and hydration throws the tree away.
  */
  it("renders nothing before the browser can compute it", () => {
    jest.useFakeTimers();
    const { container } = render(<EventEndCountdown endsAt="not-a-date" />);

    expect(container).toBeEmptyDOMElement();
  });
});
