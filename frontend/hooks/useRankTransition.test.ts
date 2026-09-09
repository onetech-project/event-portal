import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { useRankTransition, type Rankable } from "./useRankTransition";

const row = (email: string, rank: number): Rankable => ({ email, rank });

describe("useRankTransition", () => {
  it("animates nothing on the first ranking", () => {
    // Otherwise every row reads as `entered` on load and the whole board
    // animates itself in — which looks like ten simultaneous events rather than
    // a page arriving.
    const { result } = renderHook(() =>
      useRankTransition([row("a@x.com", 4), row("b@x.com", 5)]),
    );

    expect(result.current.moves.size).toBe(0);
    expect(result.current.animating).toBe(false);
  });

  it("reports which direction each row moved", async () => {
    const { result, rerender } = renderHook(
      ({ ranking }) => useRankTransition(ranking),
      { initialProps: { ranking: [row("a@x.com", 4), row("b@x.com", 5)] } },
    );

    // They swap: a drops, b climbs.
    rerender({ ranking: [row("b@x.com", 4), row("a@x.com", 5)] });

    await waitFor(() => expect(result.current.moves.size).toBe(2));
    expect(result.current.moves.get("b@x.com")).toBe("up");
    expect(result.current.moves.get("a@x.com")).toBe("down");
  });

  it("calls a smaller rank number UP", async () => {
    // The one that is easy to get backwards: rank 4 is ABOVE rank 5, so going
    // from 5 to 4 is moving up the table even though the number went down.
    const { result, rerender } = renderHook(
      ({ ranking }) => useRankTransition(ranking),
      { initialProps: { ranking: [row("a@x.com", 9)] } },
    );

    rerender({ ranking: [row("a@x.com", 4)] });

    await waitFor(() => expect(result.current.moves.get("a@x.com")).toBe("up"));
  });

  it("marks a row that was not there before as entered", async () => {
    const { result, rerender } = renderHook(
      ({ ranking }) => useRankTransition(ranking),
      { initialProps: { ranking: [row("a@x.com", 4)] } },
    );

    rerender({ ranking: [row("a@x.com", 4), row("new@x.com", 5)] });

    await waitFor(() =>
      expect(result.current.moves.get("new@x.com")).toBe("entered"),
    );
    // The row that did not move says so, rather than being absent.
    expect(result.current.moves.get("a@x.com")).toBe("still");
  });

  it("marks a row that has gone as left", async () => {
    // This is how a promotion onto the podium reaches the table: the row simply
    // stops being in the page. The hook reports it; the screen decides what
    // that means.
    const { result, rerender } = renderHook(
      ({ ranking }) => useRankTransition(ranking),
      { initialProps: { ranking: [row("a@x.com", 4), row("b@x.com", 5)] } },
    );

    rerender({ ranking: [row("b@x.com", 4)] });

    await waitFor(() =>
      expect(result.current.moves.get("a@x.com")).toBe("left"),
    );
  });

  it("does not animate when the ranking is unchanged", async () => {
    /*
      The regression this pins.

      A fresh fetch produces a NEW array every time, so comparing by identity
      would re-animate the whole board on every poll, heartbeat or re-render —
      rows flashing for no reason. The hook compares a signature instead.
    */
    const { result, rerender } = renderHook(
      ({ ranking }) => useRankTransition(ranking),
      { initialProps: { ranking: [row("a@x.com", 4)] } },
    );

    // A different array, same content.
    rerender({ ranking: [row("a@x.com", 4)] });

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(result.current.animating).toBe(false);
  });

  it("clears `animating` once the movement has played", async () => {
    const { result, rerender } = renderHook(
      ({ ranking }) => useRankTransition(ranking, 40),
      { initialProps: { ranking: [row("a@x.com", 5)] } },
    );

    rerender({ ranking: [row("a@x.com", 4)] });
    await waitFor(() => expect(result.current.animating).toBe(true));

    // It clears itself, so no consumer has to wire its own timer to take a
    // highlight class back off.
    await waitFor(() => expect(result.current.animating).toBe(false));
  });
});
