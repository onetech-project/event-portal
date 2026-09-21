import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useEventTerms = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/event/useEventTerms", () => ({
  useEventTerms: (...args: unknown[]) => useEventTerms(...args),
}));

const { TermsViewer } = await import("./terms-viewer");

/**
 * The reading area, with measurements a test can dictate.
 *
 * `scrollHeight` and `clientHeight` are read-only in jsdom and always zero, so
 * the numbers this component's whole decision rests on cannot be exercised
 * without overriding them. They are installed on the prototype for the duration
 * of one test and removed after.
 */
function measureRegionAs(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
) {
  const defs: Array<[string, number]> = [
    ["scrollTop", scrollTop],
    ["clientHeight", clientHeight],
    ["scrollHeight", scrollHeight],
  ];
  for (const [prop, value] of defs) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get() {
        return this.getAttribute("role") === "region" ? value : 0;
      },
    });
  }
  return () => {
    for (const [prop] of defs) {
      Reflect.deleteProperty(HTMLElement.prototype, prop);
    }
  };
}

/** Captures the IntersectionObserver so a test can deliver an entry itself. */
let deliverIntersection: (() => void) | null = null;

beforeEach(() => {
  deliverIntersection = null;
  useEventTerms.mockReset().mockReturnValue({
    isSuccess: true,
    isPending: false,
    isError: false,
    data: { content: "<p>Terms</p>" },
  });

  class StubIO {
    constructor(private readonly cb: (entries: unknown[]) => void) {
      deliverIntersection = () => this.cb([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  }
  (
    globalThis as unknown as { IntersectionObserver: unknown }
  ).IntersectionObserver = StubIO;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
    class {
      observe() {}
      disconnect() {}
    };
});

afterEach(cleanup);

describe("TermsViewer", () => {
  /**
   * THE DEFECT, WITH THE MEASUREMENTS THAT PRODUCED IT.
   *
   * Captured from a failing acceptance run on 2026-09-02: `scrollTop 0,
   * clientHeight 475, scrollHeight 481`. The guest had not scrolled a pixel.
   *
   * Six pixels of overflow clears `TOLERANCE` (4), so the overflow guard admits
   * it — and the trailing sentinel, a 1px box sitting inside the container's
   * bottom padding, intersects the root at `threshold: 0` even from the top. The
   * IntersectionObserver path called `fire()` directly and `fire()` asks only
   * "does this overflow", never "is the reader at the bottom", so the box ticked
   * itself and the guest was recorded as having accepted terms they never saw.
   *
   * It is the same class of defect the TOLERANCE comment already describes, one
   * size up again: a small overflow satisfying a bottom test while resting at the
   * top.
   *
   * The fix routes the observer through `evaluate()`, which measures position:
   * 0 + 475 >= 481 - 4 is false, so it refuses. This costs the accessibility
   * property nothing — a reader who genuinely reaches the end satisfies that
   * inequality however they got there, which the test below asserts.
   */
  it("does not tick when the end is visible but the reader is at the top", async () => {
    const restore = measureRegionAs(0, 475, 481);
    const onReachedEnd = vi.fn();

    render(
      <TermsViewer
        eventSlug="gig"
        eventName="A Gig"
        onReachedEnd={onReachedEnd}
      />,
    );

    await waitFor(() => expect(deliverIntersection).not.toBeNull());
    deliverIntersection?.();

    expect(onReachedEnd).not.toHaveBeenCalled();
    restore();
  });

  /**
   * The other half, and the reason the fix is not "ignore the observer".
   *
   * FR-046: the observer is the PRIMARY mechanism, because a screen-reader user
   * reading to the end may never generate a scroll event. Routing it through the
   * position check must not cost that — and does not, because reaching the end
   * IS the position check being satisfied.
   */
  it("ticks when the reader has actually reached the bottom", async () => {
    const restore = measureRegionAs(481 - 475, 475, 481);
    const onReachedEnd = vi.fn();

    render(
      <TermsViewer
        eventSlug="gig"
        eventName="A Gig"
        onReachedEnd={onReachedEnd}
      />,
    );

    await waitFor(() => expect(deliverIntersection).not.toBeNull());
    deliverIntersection?.();

    await waitFor(() => expect(onReachedEnd).toHaveBeenCalledTimes(1));
    restore();
  });

  /**
   * FR-014d. A document shown in full has not been read — it has been shown, and
   * agreeing is manual-only.
   */
  it("never ticks for a document that does not overflow at all", async () => {
    const restore = measureRegionAs(0, 800, 400);
    const onReachedEnd = vi.fn();

    render(
      <TermsViewer
        eventSlug="gig"
        eventName="A Gig"
        onReachedEnd={onReachedEnd}
      />,
    );

    await waitFor(() => expect(deliverIntersection).not.toBeNull());
    deliverIntersection?.();

    expect(onReachedEnd).not.toHaveBeenCalled();
    restore();
  });

  it("fires at most once for one opening", async () => {
    const restore = measureRegionAs(6, 475, 481);
    const onReachedEnd = vi.fn();

    render(
      <TermsViewer
        eventSlug="gig"
        eventName="A Gig"
        onReachedEnd={onReachedEnd}
      />,
    );

    await waitFor(() => expect(deliverIntersection).not.toBeNull());
    deliverIntersection?.();
    deliverIntersection?.();
    deliverIntersection?.();

    await waitFor(() => expect(onReachedEnd).toHaveBeenCalledTimes(1));
    restore();
  });
});
