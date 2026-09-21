import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useAction } from "./useAction";

/** An action that will not resolve until the test says so. */
function deferred() {
  let release: (value: { status: "success" }) => void = () => {};
  const promise = new Promise<{ status: "success" }>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release({ status: "success" }) };
}

describe("useAction", () => {
  it("returns the action's own result rather than a flag it invented", async () => {
    const action = vi.fn().mockResolvedValue({ status: "success", data: 42 });
    const { result } = renderHook(() => useAction(action));

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.run("arg");
    });

    expect(outcome).toEqual({ status: "success", data: 42 });
    expect(action).toHaveBeenCalledWith("arg");
  });

  it("reports pending while the action is in flight", async () => {
    const { promise, release } = deferred();
    const { result } = renderHook(() => useAction(() => promise));

    act(() => {
      void result.current.run();
    });
    await waitFor(() => expect(result.current.isPending).toBe(true));

    await act(async () => {
      release();
      await promise;
    });
    expect(result.current.isPending).toBe(false);
  });

  /**
   * The reason this hook exists (FR-018).
   *
   * `pending` alone cannot do this: two clicks in the same tick both read the
   * old value, both pass, and both fire — which on the booking path means two
   * orders holding two sets of seats. The guard is a ref, so it is set
   * synchronously and the second call sees it.
   */
  it("blocks a second call fired in the same tick as the first", async () => {
    const { promise, release } = deferred();
    const action = vi.fn(() => promise);
    const { result } = renderHook(() => useAction(action));

    let second: unknown;
    await act(async () => {
      const first = result.current.run();
      second = await result.current.run();
      release();
      await first;
    });

    expect(action).toHaveBeenCalledTimes(1);
    // The blocked call reports nothing rather than a fabricated failure — it
    // did not happen, and a caller must not render an error for it.
    expect(second).toBeNull();
  });

  it("allows a second call once the first has settled", async () => {
    const action = vi.fn().mockResolvedValue({ status: "success" });
    const { result } = renderHook(() => useAction(action));

    await act(async () => {
      await result.current.run();
    });
    await act(async () => {
      await result.current.run();
    });

    expect(action).toHaveBeenCalledTimes(2);
  });

  // A failure must not wedge the button shut — the guard has to clear even when
  // the action throws rather than returning an error result.
  it("releases the guard when the action throws", async () => {
    const action = vi.fn().mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useAction(action));

    await act(async () => {
      await expect(result.current.run()).rejects.toThrow("boom");
    });

    expect(result.current.isPending).toBe(false);

    action.mockResolvedValue({ status: "success" });
    await act(async () => {
      await result.current.run();
    });
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("surfaces a failed result's own message, not a generic one", async () => {
    const action = vi.fn().mockResolvedValue({
      status: "error",
      message: "Only 1 Regular ticket remains.",
    });
    const { result } = renderHook(() => useAction(action));

    await act(async () => {
      await result.current.run();
    });

    expect(result.current.isError).toBe(true);
    expect(result.current.error).toBe("Only 1 Regular ticket remains.");
  });

  it("reports no error for a failure that carried no message", async () => {
    const action = vi.fn().mockResolvedValue({ status: "error" });
    const { result } = renderHook(() => useAction(action));

    await act(async () => {
      await result.current.run();
    });

    expect(result.current.isError).toBe(true);
    expect(result.current.error).toBeNull();
  });

  // A reopened dialog must start clean rather than showing the failure that
  // closed it last time.
  it("clears the last result on reset", async () => {
    const action = vi
      .fn()
      .mockResolvedValue({ status: "error", message: "No" });
    const { result } = renderHook(() => useAction(action));

    await act(async () => {
      await result.current.run();
    });
    act(() => result.current.reset());

    expect(result.current.isError).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.result).toBeNull();
  });
});

describe("useAction's error line", () => {
  // FR-016b. A non-form write has nowhere to place a field error, so a field
  // map's sentences belong in the one line it shows — reading `message` alone
  // is how they went unseen.
  it("includes field errors, not only the message", async () => {
    const action = vi.fn().mockResolvedValue({
      status: "error",
      fieldErrors: { order_id: "Choose an order to resend." },
    });
    const { result } = renderHook(() => useAction(action));

    await act(async () => {
      await result.current.run();
    });

    expect(result.current.error).toBe("Choose an order to resend.");
  });

  it("is null after a success", async () => {
    const action = vi.fn().mockResolvedValue({ status: "success" });
    const { result } = renderHook(() => useAction(action));

    await act(async () => {
      await result.current.run();
    });

    expect(result.current.error).toBeNull();
  });
});
