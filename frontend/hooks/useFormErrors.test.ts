import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({
  error: vi.fn<(...args: unknown[]) => string>(() => "toast-id"),
  dismiss: vi.fn(),
}));

vi.mock("sonner", () => ({ toast }));

const { useFormErrors } = await import("./useFormErrors");

const REFUSED = {
  status: "error" as const,
  message: "Some fields are missing or invalid.",
  fieldErrors: {
    name: "A name is required.",
    event_start_date: "Must fall within the event's own dates.",
  },
};

/** The id the hook's toast carries — the same on every call from one form. */
function toastId(): unknown {
  const call = toast.error.mock.calls.at(-1);
  return (call?.[1] as { id?: unknown } | undefined)?.id;
}

describe("useFormErrors", () => {
  beforeEach(() => {
    toast.error.mockClear();
    toast.dismiss.mockClear();
  });

  it("places what the form renders and toasts the rest", () => {
    const place = vi.fn();
    const { result } = renderHook(() =>
      useFormErrors({ rendered: ["name"], place }),
    );

    act(() => result.current.apply(REFUSED));

    expect(place).toHaveBeenCalledTimes(1);
    expect(place).toHaveBeenCalledWith("name", "A name is required.");
    expect(result.current.placed).toEqual({ name: "A name is required." });
    // The message leads, as the heading; the sentence no input shows explains it.
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      "Some fields are missing or invalid.",
      expect.objectContaining({
        description: "Must fall within the event's own dates.",
      }),
    );
  });

  it("puts the sentences under the title the form names", () => {
    const { result } = renderHook(() =>
      useFormErrors({ rendered: ["name"], title: "Event not saved" }),
    );

    act(() => result.current.apply(REFUSED));

    expect(toast.error).toHaveBeenCalledWith(
      "Event not saved",
      expect.objectContaining({
        description:
          "Some fields are missing or invalid. Must fall within the event's own dates.",
      }),
    );
  });

  // Nothing is left to say when every field error landed on an input, and a
  // toast repeating "Some fields are missing or invalid." over them is noise.
  it("toasts nothing when every sentence was placed", () => {
    const { result } = renderHook(() =>
      useFormErrors({ rendered: ["name", "event_start_date"] }),
    );

    act(() => result.current.apply(REFUSED));

    expect(toast.error).not.toHaveBeenCalled();
    expect(result.current.placed).toEqual({
      name: "A name is required.",
      event_start_date: "Must fall within the event's own dates.",
    });
  });

  // A refusal never accumulates onto the last one: the second REPLACES the
  // first toast rather than stacking beneath it. Under a FRESH id, with the
  // first dismissed — reusing one across a dismissal let Sonner's late
  // dismissal delete the new toast (`useToastSlot`).
  it("replaces the previous refusal's toast rather than adding one", () => {
    const { result } = renderHook(() => useFormErrors({ rendered: [] }));

    act(() => result.current.apply(REFUSED));
    const first = toastId();
    act(() =>
      result.current.apply({ status: "error", message: "Try again later." }),
    );

    expect(first).toEqual(expect.any(String));
    expect(toast.dismiss).toHaveBeenCalledWith(first);
    expect(toastId()).not.toBe(first);
    expect(toast.error).toHaveBeenLastCalledWith(
      "Try again later.",
      expect.objectContaining({ description: undefined }),
    );
  });

  it("forgets the refusal and dismisses its toast on clear, and on a success", () => {
    const { result } = renderHook(() => useFormErrors({ rendered: ["name"] }));

    act(() => result.current.apply(REFUSED));
    const first = toastId();
    act(() => result.current.clear());
    expect(result.current.placed).toEqual({});
    expect(toast.dismiss).toHaveBeenLastCalledWith(first);

    toast.dismiss.mockClear();
    act(() => result.current.apply(REFUSED));
    const second = toastId();
    act(() => result.current.apply({ status: "success" }));
    expect(result.current.placed).toEqual({});
    expect(toast.dismiss).toHaveBeenLastCalledWith(second);
  });

  // Two forms on one page keep two toasts: one form's clear must not take down
  // the other's refusal.
  it("gives each form its own toast", () => {
    const one = renderHook(() => useFormErrors({ rendered: [] }));
    const two = renderHook(() => useFormErrors({ rendered: [] }));

    act(() => one.result.current.apply(REFUSED));
    const first = toastId();
    act(() => two.result.current.apply(REFUSED));

    expect(toastId()).not.toBe(first);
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
    // Unplaced on this step, so it is said now rather than lost.
    expect(toast.error).toHaveBeenCalledWith(
      "That username is already taken.",
      expect.anything(),
    );
    expect(result.current.placed).toEqual({});

    rerender({ rendered: ["username"] });
    expect(result.current.placed).toEqual({
      username: "That username is already taken.",
    });
  });
});
