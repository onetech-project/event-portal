import { cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { createElement, StrictMode } from "react";

import { useRowFlip } from "./useRowFlip";

/**
 * The travel itself — the part no component test can see.
 *
 * happy-dom reports `offsetTop` as 0 for every element, so a rendered list has
 * no distances to measure. Here the nodes are stubs whose positions the test
 * chooses, which is the only place the FLIP arithmetic is actually observable:
 * a row that was 60px higher must be translated +60px and eased to zero.
 */

type Fake = { offsetTop: number; animate: ReturnType<typeof mock> };

function node(offsetTop: number): Fake {
  return { offsetTop, animate: mock() };
}

afterEach(() => {
  // The hook asks the platform; a test that left this set would silently
  // disable every animation in the next file.
  (window as unknown as { matchMedia?: unknown }).matchMedia = undefined;
});

function reducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

describe("useRowFlip", () => {
  it("translates a row back to where it was, then eases it to zero", () => {
    reducedMotion(false);
    const row = node(120);
    const { result, rerender } = renderHook(
      ({ signature }: { signature: string }) => useRowFlip(signature),
      { initialProps: { signature: "a:1|b:2" } },
    );

    // Registered at 120px, measured on the first layout pass.
    result.current.register("a")(row as unknown as HTMLElement);
    rerender({ signature: "a:1|b:2" });
    expect(row.animate).not.toHaveBeenCalled();

    // The board changes and the row is now 60px HIGHER.
    row.offsetTop = 60;
    rerender({ signature: "a:2|b:1" });

    expect(row.animate).toHaveBeenCalledTimes(1);
    const [frames] = row.animate.mock.calls[0] as [
      Array<{ transform: string }>,
      { duration: number },
    ];
    // +60px puts it back where the reader last saw it…
    expect(frames[0].transform).toBe("translateY(60px)");
    // …and the animation carries it to where it now is.
    expect(frames[1].transform).toBe("translateY(0px)");
  });

  it("animates nothing when the order did not change", () => {
    // A refetch that returns the same board, a hover, a parent re-render: the
    // rows are where they were, and a re-render is not an event.
    reducedMotion(false);
    const row = node(120);
    const { result, rerender } = renderHook(
      ({ signature }: { signature: string }) => useRowFlip(signature),
      { initialProps: { signature: "a:1" } },
    );
    result.current.register("a")(row as unknown as HTMLElement);
    rerender({ signature: "a:1" });

    row.offsetTop = 60;
    rerender({ signature: "a:1" });

    expect(row.animate).not.toHaveBeenCalled();
  });

  it("animates nothing for a reader who asked their system for less motion", () => {
    reducedMotion(true);
    const row = node(120);
    const { result, rerender } = renderHook(
      ({ signature }: { signature: string }) => useRowFlip(signature),
      { initialProps: { signature: "a:1" } },
    );
    result.current.register("a")(row as unknown as HTMLElement);
    rerender({ signature: "a:1" });

    row.offsetTop = 60;
    rerender({ signature: "a:2" });

    expect(row.animate).not.toHaveBeenCalled();
  });

  it("leaves an ENTERING row to its own fade", () => {
    // A row with no previous position has no distance to travel: there is no
    // "from". Translating it from zero would be a no-op animation that still
    // costs a compositor layer.
    reducedMotion(false);
    const arrival = node(200);
    const { result, rerender } = renderHook(
      ({ signature }: { signature: string }) => useRowFlip(signature),
      { initialProps: { signature: "a:1" } },
    );

    result.current.register("new")(arrival as unknown as HTMLElement);
    rerender({ signature: "a:1|new:2" });

    expect(arrival.animate).not.toHaveBeenCalled();
  });

  it("still travels after StrictMode detaches and re-attaches every ref", () => {
    /*
      The stub tests above call the ref by hand, so they never see what React
      does with it. Development's StrictMode detaches and re-attaches each ref
      once on mount while the element STAYS mounted — and a detach that threw
      away the cached callback and the row's position made every later render
      churn the ref, wiping the position before the layout pass could read it.
      Measured 2026-09-17: under `next dev` no row travelled at all, while a
      promotion onto the podium (a class, not a measurement) still animated.
    */
    reducedMotion(false);
    const animated: string[] = [];
    const offsetTop = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetTop",
    );
    const animate = (HTMLElement.prototype as { animate?: unknown }).animate;
    // No layout under the test DOM: place each row by its index.
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        const parent = this.parentElement;
        return parent === null ? 0 : [...parent.children].indexOf(this) * 60;
      },
    });
    (HTMLElement.prototype as { animate?: unknown }).animate = function (
      this: HTMLElement,
    ) {
      animated.push(this.textContent ?? "");
    };

    function List({ order }: { order: string[] }) {
      const flip = useRowFlip(order.join("|"));
      return createElement(
        "ul",
        null,
        order.map((key) =>
          createElement("li", { key, ref: flip.register(key) }, key),
        ),
      );
    }
    const strict = (order: string[]) =>
      createElement(StrictMode, null, createElement(List, { order }));

    try {
      const { rerender } = render(strict(["a", "b", "c"]));
      // A render that moved nothing — a countdown tick, a standing refetch.
      rerender(strict(["a", "b", "c"]));
      rerender(strict(["a", "c", "b"]));

      expect(animated.sort()).toEqual(["b", "c"]);
    } finally {
      if (offsetTop === undefined) {
        delete (HTMLElement.prototype as { offsetTop?: number }).offsetTop;
      } else {
        Object.defineProperty(HTMLElement.prototype, "offsetTop", offsetTop);
      }
      (HTMLElement.prototype as { animate?: unknown }).animate = animate;
      cleanup();
    }
  });

  it("hands back the SAME callback for a key, so refs do not churn", () => {
    /*
      A fresh closure per render makes React detach and re-attach every ref on
      every render — calling each with null first — and the map would churn
      through a null state between the measurement and the animation.
    */
    const { result } = renderHook(() => useRowFlip("a:1"));

    expect(result.current.register("a")).toBe(result.current.register("a"));
    expect(result.current.register("a")).not.toBe(result.current.register("b"));
  });
});
