import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { useChangedKeys } from "./useChangedKeys";

const values = (entries: Record<string, string>) =>
  new Map(Object.entries(entries));

describe("useChangedKeys", () => {
  it("reports nothing on the first set of values", () => {
    // Everything would otherwise read as changed on load, and the whole podium
    // would flash itself in.
    const { result } = renderHook(() =>
      useChangedKeys(values({ a: "Arjuna", b: "Budi" })),
    );

    expect([...result.current]).toEqual([]);
  });

  it("names the key whose value changed, and only that one", () => {
    const { result, rerender } = renderHook(
      ({ names }: { names: Record<string, string> }) =>
        useChangedKeys(values(names)),
      {
        initialProps: {
          names: { a: "Arjuna", b: "Budi" } as Record<string, string>,
        },
      },
    );

    rerender({ names: { a: "Arjuna Wijaya", b: "Budi" } });

    expect([...result.current]).toEqual(["a"]);
  });

  it("says nothing about a key that merely arrived", () => {
    // A new row is a new competitor, not an edit.
    const { result, rerender } = renderHook(
      ({ names }: { names: Record<string, string> }) =>
        useChangedKeys(values(names)),
      { initialProps: { names: { a: "Arjuna" } as Record<string, string> } },
    );

    rerender({ names: { a: "Arjuna", b: "Budi" } });

    expect([...result.current]).toEqual([]);
  });

  it("clears itself once the flash has run", async () => {
    const { result, rerender } = renderHook(
      ({ names }: { names: Record<string, string> }) =>
        useChangedKeys(values(names), 20),
      { initialProps: { names: { a: "Arjuna" } as Record<string, string> } },
    );

    rerender({ names: { a: "Arjuna Wijaya" } });
    expect([...result.current]).toEqual(["a"]);

    await new Promise((resolve) => setTimeout(resolve, 40));
    rerender({ names: { a: "Arjuna Wijaya" } });
    expect([...result.current]).toEqual([]);
  });
});
