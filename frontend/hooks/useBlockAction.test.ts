import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const { useBlockAction } = await import("./useBlockAction");

beforeEach(() => {
  refresh.mockReset();
});

describe("useBlockAction", () => {
  it("refreshes the page after a write that landed", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() => result.current.run(async () => ({ status: "success" })));

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(result.current.message).toBeNull();
  });

  it("repeats the API's own words for a refusal", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() =>
      result.current.run(async () => ({
        status: "error",
        message: "That icon is not in the catalogue.",
      })),
    );

    await waitFor(() =>
      expect(result.current.message).toBe("That icon is not in the catalogue."),
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  // FR-016b: a card has no field slots, so a field map's sentences are the
  // refusal's text rather than something silently dropped.
  it("shows field errors when the refusal carries no message", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() =>
      result.current.run(async () => ({
        status: "error",
        fieldErrors: { title: "A title is required." },
      })),
    );

    await waitFor(() =>
      expect(result.current.message).toBe("A title is required."),
    );
  });

  it("falls back to a line of its own for a refusal that said nothing", async () => {
    const { result } = renderHook(() => useBlockAction());

    act(() => result.current.run(async () => ({ status: "error" })));

    await waitFor(() =>
      expect(result.current.message).toBe(
        "That did not work. Please try again.",
      ),
    );
  });
});
