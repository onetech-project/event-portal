import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";

import { useFormErrors } from "./useFormErrors";

const REFUSED = {
  status: "error" as const,
  message: "Some fields are missing or invalid.",
  fieldErrors: {
    name: "A name is required.",
    event_start_date: "Must fall within the event's own dates.",
  },
};

describe("useFormErrors", () => {
  it("places what the form renders and keeps the rest for its alert", () => {
    const place = mock();
    const { result } = renderHook(() =>
      useFormErrors({ rendered: ["name"], place }),
    );

    act(() => result.current.apply(REFUSED));

    expect(place).toHaveBeenCalledTimes(1);
    expect(place).toHaveBeenCalledWith("name", "A name is required.");
    expect(result.current.placed).toEqual({ name: "A name is required." });
    expect(result.current.unplaced).toEqual([
      "Some fields are missing or invalid.",
      "Must fall within the event's own dates.",
    ]);
  });

  // A refusal never accumulates onto the last one: an admin who corrects one
  // field must not keep reading the first attempt's other complaint.
  it("replaces the previous refusal rather than adding to it", () => {
    const { result } = renderHook(() => useFormErrors({ rendered: [] }));

    act(() => result.current.apply(REFUSED));
    act(() =>
      result.current.apply({ status: "error", message: "Try again later." }),
    );

    expect(result.current.unplaced).toEqual(["Try again later."]);
  });

  it("forgets the refusal on clear, and on a success", () => {
    const { result } = renderHook(() => useFormErrors({ rendered: [] }));

    act(() => result.current.apply(REFUSED));
    act(() => result.current.clear());
    expect(result.current.unplaced).toEqual([]);

    act(() => result.current.apply(REFUSED));
    act(() => result.current.apply({ status: "success" }));
    expect(result.current.unplaced).toEqual([]);
  });

  // The wizard's case: the names rendered change as the steps do, and the split
  // follows them rather than the names that were current when it was applied.
  it("re-splits against the names rendered now", () => {
    const { result, rerender } = renderHook(
      ({ rendered }: { rendered: string[] }) => useFormErrors({ rendered }),
      { initialProps: { rendered: [] as string[] } },
    );

    act(() =>
      result.current.apply({
        status: "error",
        fieldErrors: { username: "That username is already taken." },
      }),
    );
    expect(result.current.unplaced).toEqual([
      "That username is already taken.",
    ]);

    rerender({ rendered: ["username"] });
    expect(result.current.placed).toEqual({
      username: "That username is already taken.",
    });
    expect(result.current.unplaced).toEqual([]);
  });
});
