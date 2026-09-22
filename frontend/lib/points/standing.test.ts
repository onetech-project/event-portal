import { describe, expect, it } from "vitest";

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
      points: "2000",
      gap: { kind: "defend" },
    });
  });

  it("gives a visitor inside the twenty their place and the distance to first", () => {
    const derived = deriveStanding(TWENTY, "entry-8", "1300");

    expect(derived.rank).toBe(8);
    expect(derived.onBoard).toBe(true);
    // 2000 (first) − 1300.
    expect(derived.gap).toEqual({ kind: "first", points: "700" });
  });

  /*
    A GENUINE TIE, not a read that disagrees with the board. Until 2026-09-21
    this passed `TWENTY` — where second holds 1900 — with an `ownPoints` of
    "2000", and was level with the leader only because the distance was measured
    from the argument. It is the board that says who is level now, so the
    fixture has to say it too.
  */
  it("still owes one point when level with the leader", () => {
    const derived = deriveStanding(
      board(2, () => "2000"),
      "entry-2",
      "2000",
    );

    expect(derived.gap).toEqual({ kind: "first", points: "1" });
  });

  /*
    FR-026. The rank comes from the matched entry, so an absent visitor has no
    place to take one from — which is the guarantee, not a filter applied after.
  */
  it("never yields a rank for somebody outside the twenty", () => {
    const derived = deriveStanding(TWENTY, "entry-99", "150");

    expect(derived.rank).toBeUndefined();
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
    being joined, so joining it is not the race: first place is — and since
    2026-09-21 the distance is measured in points, like every other gap.
  */
  it("races a visitor who is not on a board with room left for first place", () => {
    const derived = deriveStanding(
      board(5, (rank) => String((6 - rank) * 100)),
      "entry-99",
      "0",
    );

    expect(derived.rank).toBeUndefined();
    expect(derived.onBoard).toBe(false);
    // First holds 500.
    expect(derived.gap).toEqual({ kind: "first", points: "500" });
  });

  it("owes one point to first on a board nobody has scored on yet", () => {
    const derived = deriveStanding([], "entry-99", "0");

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

  /*
    THE READ GOES STALE BETWEEN A FRAME AND THE REFETCH IT TRIGGERS (measured
    2026-09-21, node 933-3173's sentence).

    A frame carrying the visitor's OWN new total only INVALIDATES `/me` — the
    board re-renders with the new entries and the old read in the same pass, and
    the refetch lands a round trip later. Measuring from `ownPoints` there
    answers with the total the visitor held BEFORE they earned, while their own
    row two inches below already shows the new one.

    The board is the fresher of the two whenever it can see the visitor at all,
    which is the module's whole premise. So when it can, it wins.
  */
  it("measures the distance from the live entry, not a read that has gone stale", () => {
    // The frame has the visitor eighth on 1300; `/me` still says 300.
    const derived = deriveStanding(TWENTY, "entry-8", "300");

    // 2000 (first) − 1300 (the live entry), not 2000 − 300.
    expect(derived.gap).toEqual({ kind: "first", points: "700" });
  });

  it("reports the total the live board holds for a visitor on it", () => {
    expect(deriveStanding(TWENTY, "entry-8", "300").points).toBe("1300");
  });

  /*
    OFF THE BOARD, THE READ IS ALL THERE IS. The twenty rows cannot carry a
    total for somebody absent from them (FR-007) — which is exactly why `/me` is
    re-read on an own-entry change in the first place.
  */
  it("falls back to the read total for a visitor the board cannot see", () => {
    expect(deriveStanding(TWENTY, "entry-99", "150").points).toBe("150");
  });
});
