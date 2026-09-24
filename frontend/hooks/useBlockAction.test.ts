import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const { useBlockAction } = await import("./useBlockAction");

beforeEach(() => {
  refresh.mockReset();
  toast.error.mockReset();
  toast.success.mockReset();
  toast.dismiss.mockReset();
});

describe("useBlockAction", () => {
  it("refreshes the page after a write that landed, and says nothing unasked", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() => result.current.run(async () => ({ status: "success" })));

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("toasts the confirmation a card asks for", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() =>
      result.current.run(async () => ({ status: "success" }), {
        success: "Terms saved.",
      }),
    );

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Terms saved.",
        expect.anything(),
      ),
    );
  });

  it("toasts the API's own words for a refusal", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() =>
      result.current.run(async () => ({
        status: "error",
        message: "That icon is not in the catalogue.",
      })),
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "That icon is not in the catalogue.",
        expect.anything(),
      ),
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  // FR-016b: a card has no field slots, so a field map's sentences are the
  // refusal's text rather than something silently dropped.
  it("toasts field errors when the refusal carries no message", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() =>
      result.current.run(async () => ({
        status: "error",
        fieldErrors: { title: "A title is required." },
      })),
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "A title is required.",
        expect.anything(),
      ),
    );
  });

  it("falls back to a line of its own for a refusal that said nothing", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() => result.current.run(async () => ({ status: "error" })));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "That did not work. Please try again.",
        expect.anything(),
      ),
    );
  });
});
