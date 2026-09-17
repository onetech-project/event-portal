import { describe, expect, it } from "bun:test";

import type { PublicEntry } from "@/types/points/visitor";

import { deriveStanding } from "./standing";

function board(count: number, points: (rank: number) => string): PublicEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    entry_id: `entry-${index + 1}`,
    rank: index + 1,
    username: `Player_${index + 1}`,
    points: points(index + 1),
  }));
}

const TWENTY = board(20, (rank) => String((21 - rank) * 100));

describe("deriveStanding", () => {
  it("tells the leader to defend, with no distance", () => {
    const derived = deriveStanding(TWENTY, "entry-1", "2000");

    expect(derived).toEqual({
      rank: 1,
      onBoard: true,
      gap: { kind: "defend" },
    });
  });

  it("gives a visitor inside the twenty their place and the distance to first", () => {
    const derived = deriveStanding(TWENTY, "entry-8", "1300");

    expect(derived.rank).toBe(8);
    expect(derived.onBoard).toBe(true);
    // Seven people stand between eighth place and the top (FR-025).
    expect(derived.ahead).toBe(7);
    // 2000 (first) − 1300.
    expect(derived.gap).toEqual({ kind: "first", points: "700" });
  });

  it("still owes one point when level with the leader", () => {
    const derived = deriveStanding(TWENTY, "entry-2", "2000");

    expect(derived.gap).toEqual({ kind: "first", points: "1" });
  });

  /*
    FR-026. The rank comes from the matched entry, so an absent visitor has no
    place to take one from — which is the guarantee, not a filter applied after.
  */
  it("never yields a rank for somebody outside the twenty", () => {
    const derived = deriveStanding(TWENTY, "entry-99", "150");

    expect(derived.rank).toBeUndefined();
    // Nor a count of the people ahead: on a full board that count IS the rank.
    expect(derived.ahead).toBeUndefined();
    expect(derived.onBoard).toBe(false);
    // Twentieth holds 100; the visitor holds 150 — but they are not on the
    // board, so the floor applies rather than a negative distance.
    expect(derived.gap).toEqual({ kind: "top20", points: "1" });
  });

  it("measures the distance to twentieth for somebody below it", () => {
    const derived = deriveStanding(TWENTY, "entry-99", "40");

    expect(derived.gap).toEqual({ kind: "top20", points: "60" });
  });

  /*
    FR-027, reversed 2026-09-17. A board with room left on it is one point from
    being joined, so joining it is not the race: first place is. Everybody on
    it is ahead of a visitor who is not, so they are the count.
  */
  it("races a visitor who is not on a board with room left for first place", () => {
    const derived = deriveStanding(
      board(5, (rank) => String((6 - rank) * 100)),
      "entry-99",
      "0",
    );

    expect(derived.rank).toBeUndefined();
    expect(derived.onBoard).toBe(false);
    expect(derived.ahead).toBe(5);
    // First holds 500.
    expect(derived.gap).toEqual({ kind: "first", points: "500" });
  });

  it("owes one point to first on a board nobody has scored on yet", () => {
    const derived = deriveStanding([], "entry-99", "0");

    expect(derived.ahead).toBe(0);
    expect(derived.gap).toEqual({ kind: "first", points: "1" });
  });

  it("rounds a fractional distance up", () => {
    const entries = board(2, (rank) => (rank === 1 ? "100.50" : "50"));

    expect(deriveStanding(entries, "entry-2", "50").gap).toEqual({
      kind: "first",
      points: "51",
    });
  });

  it("treats an anonymous viewer as nobody on the board", () => {
    const derived = deriveStanding(TWENTY, undefined, "0");

    expect(derived.rank).toBeUndefined();
    expect(derived.onBoard).toBe(false);
  });
});
