import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { useCopyToClipboard } from "./useCopyToClipboard";

const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function withClipboard(writeText: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: writeText === undefined ? undefined : { writeText },
  });
}

afterEach(() => {
  if (original) Object.defineProperty(navigator, "clipboard", original);
  else Reflect.deleteProperty(navigator as object, "clipboard");
});

describe("useCopyToClipboard", () => {
  it("reports success and remembers it", async () => {
    const writeText = mock(() => Promise.resolve());
    withClipboard(writeText);

    const { result } = renderHook(() => useCopyToClipboard());
    expect(result.current.copied).toBe(false);

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.copy("Ab3Cd4Ef5Gh6");
    });

    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith("Ab3Cd4Ef5Gh6");
    expect(result.current.copied).toBe(true);
  });

  /**
   * The clipboard is REFUSABLE by permission. A rejected write is an outcome,
   * not an exception to propagate — every caller would otherwise discover that
   * separately.
   */
  it("reports a refusal without throwing", async () => {
    withClipboard(mock(() => Promise.reject(new Error("denied"))));

    const { result } = renderHook(() => useCopyToClipboard());

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.copy("secret");
    });

    expect(ok).toBe(false);
    expect(result.current.copied).toBe(false);
  });

  /**
   * The trap this hook exists for: `navigator.clipboard?.writeText(v)` on an
   * ABSENT clipboard yields `undefined`, so `.then(…)` throws a TypeError in
   * exactly the insecure contexts the optional chain was meant to protect.
   */
  it("survives a browser with no clipboard at all", async () => {
    withClipboard(undefined);

    const { result } = renderHook(() => useCopyToClipboard());

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.copy("secret");
    });

    expect(ok).toBe(false);
    expect(result.current.copied).toBe(false);
  });

  /**
   * `reset` exists because the create wizard re-locks its step when the password
   * is rerolled: copying one value and then generating another would hand over a
   * credential the account does not have.
   */
  it("forgets a previous copy on reset", async () => {
    withClipboard(mock(() => Promise.resolve()));

    const { result } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("first");
    });
    expect(result.current.copied).toBe(true);

    act(() => result.current.reset());
    expect(result.current.copied).toBe(false);
  });
});
