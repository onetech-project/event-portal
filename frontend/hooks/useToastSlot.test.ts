import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ dismiss: vi.fn() }));

vi.mock("sonner", () => ({ toast }));

const { useToastSlot } = await import("./useToastSlot");

describe("useToastSlot", () => {
  beforeEach(() => toast.dismiss.mockClear());

  it("dismisses nothing before it has shown anything", () => {
    const { result } = renderHook(() => useToastSlot());

    act(() => result.current.dismiss());

    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  /*
    THE REGRESSION. Reusing one id across a dismissal let Sonner's late
    dismissal delete the answer that replaced it (2026-09-24). The id handed out
    after a dismissal must be one nothing has dismissed.
  */
  it("hands out a fresh id each time, dismissing the one before it", () => {
    const { result } = renderHook(() => useToastSlot());

    let first = "";
    let second = "";
    act(() => {
      first = result.current.next();
    });
    expect(toast.dismiss).not.toHaveBeenCalled();

    act(() => {
      second = result.current.next();
    });

    expect(second).not.toBe(first);
    expect(toast.dismiss).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledWith(first);
  });

  it("dismisses the current toast once, and then has none", () => {
    const { result } = renderHook(() => useToastSlot());

    let id = "";
    act(() => {
      id = result.current.next();
    });
    act(() => result.current.dismiss());
    act(() => result.current.dismiss());

    expect(toast.dismiss).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledWith(id);
  });

  it("keeps two slots apart", () => {
    const one = renderHook(() => useToastSlot());
    const two = renderHook(() => useToastSlot());

    let a = "";
    let b = "";
    act(() => {
      a = one.result.current.next();
      b = two.result.current.next();
    });

    expect(a).not.toBe(b);
    act(() => one.result.current.dismiss());
    expect(toast.dismiss).toHaveBeenCalledWith(a);
    expect(toast.dismiss).not.toHaveBeenCalledWith(b);
  });

  it("returns the same functions across renders", () => {
    const { result, rerender } = renderHook(() => useToastSlot());
    const before = result.current;

    rerender();

    expect(result.current).toBe(before);
  });
});
