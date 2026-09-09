import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { useDebounce } from "./useDebounce";

describe("useDebounce", () => {
  it("returns the first value immediately", () => {
    // A list that arrived blank for 300ms on first paint would read as a slow
    // page — and there is nothing to debounce yet, because the initial value
    // came from the URL rather than from typing.
    const { result } = renderHook(() => useDebounce("kopi", 50));

    expect(result.current).toBe("kopi");
  });

  it("holds the old value while the new one is still changing", async () => {
    const { result, rerender } = renderHook(
      ({ value }) => useDebounce(value, 50),
      { initialProps: { value: "k" } },
    );

    rerender({ value: "ko" });
    rerender({ value: "kop" });

    // Still the first value: nothing has settled, so nothing has been queried.
    expect(result.current).toBe("k");
  });

  it("settles on the last value once typing stops", async () => {
    const { result, rerender } = renderHook(
      ({ value }) => useDebounce(value, 20),
      { initialProps: { value: "k" } },
    );

    rerender({ value: "kopi" });

    // Polled, not slept. A fixed wait against a 20ms timer is a race the suite
    // loses under parallel load — this failed roughly one run in five that way,
    // which is worse than no test because it teaches people to re-run.
    await waitFor(() => expect(result.current).toBe("kopi"));
  });

  it("fires ONCE for a burst, not once per keystroke", async () => {
    // The whole point. Each intermediate value must not reach the server: the
    // timer is cleared on every change, so only the pause at the end fires.
    const seen: string[] = [];
    const { rerender } = renderHook(
      ({ value }) => {
        seen.push(useDebounce(value, 20));
        return null;
      },
      { initialProps: { value: "k" } },
    );

    for (const value of ["ko", "kop", "kopi"]) rerender({ value });

    // Whatever the render count, the DISTINCT settled values are only the first
    // and the last — never "ko" or "kop". Polled for the same reason as above.
    await waitFor(() => expect([...new Set(seen)]).toEqual(["k", "kopi"]));
  });
});
