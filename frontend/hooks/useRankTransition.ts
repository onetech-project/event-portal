"use client";

import { useEffect, useState } from "react";

/**
 * What changed between two rankings, and how each row should move.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TRANSPORT-AGNOSTIC, AND THAT IS THE POINT (spec 027 FR-178).
 *
 * It takes two lists and returns a diff. It knows nothing about SSE, about
 * authentication, or about which screen renders it — so the visitor leaderboard
 * reuses it unchanged by handing it its own data, rather than inheriting the
 * admin's endpoint along with the animation.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The minimum a row must carry to be tracked across an update. */
export type Rankable = {
  /** Stable across updates — this is what identifies a row as "the same one". */
  email: string;
  rank: number;
};

/** How one row got to where it is. */
export type RankMove =
  /** Present before and after, at the same place. */
  | "still"
  /** Moved UP the table (a smaller rank number). */
  | "up"
  /** Moved DOWN the table. */
  | "down"
  /** Not in the previous ranking at all. */
  | "entered"
  /** In the previous ranking and not in this one. */
  | "left";

export type RankTransition = {
  /** Keyed by email, so a row can ask how it arrived without an index scan. */
  moves: Map<string, RankMove>;
  /** True while an update is being animated. */
  animating: boolean;
};

/**
 * Compares each render's ranking against the previous one.
 *
 * `animating` goes true when something moved and clears itself after
 * `durationMs`, which is what lets a row carry a transient highlight class
 * without every consumer wiring its own timer.
 *
 * The FIRST ranking produces no moves. Everything would otherwise read as
 * `entered` on load and the whole board would animate itself in — which looks
 * like ten simultaneous events rather than a page arriving.
 */
export function useRankTransition<T extends Rankable>(
  ranking: readonly T[],
  durationMs = 900,
): RankTransition {
  // A signature rather than the array itself: a re-render with an identical
  // ranking must not re-animate, and React compares a dependency by identity —
  // which a freshly-fetched array never shares with the last one.
  const signature = ranking.map((row) => `${row.email}:${row.rank}`).join("|");

  /*
    The diff is computed DURING RENDER, not in an effect.

    An effect that called setState synchronously would trigger a cascading
    render, which is a real cost and which this project's lint rules refuse.
    Adjusting state during render when a prop changes is the pattern React
    documents for exactly this: the render is discarded and re-run with the new
    state before anything is committed, so no extra paint happens.

    The FIRST snapshot is seeded with the current signature, which is what makes
    the first ranking produce no moves — otherwise every row reads as `entered`
    on load and the whole board animates itself in.
  */
  const [snapshot, setSnapshot] = useState<Snapshot>(() => ({
    signature,
    ranks: toRanks(ranking),
    moves: new Map<string, RankMove>(),
  }));

  // Which change is currently playing, or null. Held as the SIGNATURE rather
  // than a boolean so a second change during an animation restarts the timer
  // instead of being swallowed by one already in flight.
  const [playing, setPlaying] = useState<string | null>(null);

  if (snapshot.signature !== signature) {
    const ranks = toRanks(ranking);
    const moves = diffRanks(snapshot.ranks, ranks);
    setSnapshot({ signature, ranks, moves });
    setPlaying(
      [...moves.values()].some((move) => move !== "still") ? signature : null,
    );
  }

  useEffect(() => {
    if (playing === null) return;
    // The effect's only synchronous work is scheduling. `setPlaying` runs from
    // the timer, which is not a synchronous update inside an effect.
    const timer = setTimeout(() => setPlaying(null), durationMs);
    return () => clearTimeout(timer);
  }, [playing, durationMs]);

  return { moves: snapshot.moves, animating: playing !== null };
}

type Snapshot = {
  signature: string;
  ranks: Map<string, number>;
  moves: Map<string, RankMove>;
};

function toRanks(ranking: readonly Rankable[]): Map<string, number> {
  return new Map(ranking.map((row) => [row.email, row.rank]));
}

/** Where each competitor went between two rankings. */
function diffRanks(
  before: Map<string, number>,
  current: Map<string, number>,
): Map<string, RankMove> {
  const moves = new Map<string, RankMove>();

  for (const [email, rank] of current) {
    const was = before.get(email);
    if (was === undefined) moves.set(email, "entered");
    else if (was === rank) moves.set(email, "still");
    // A SMALLER rank number is higher up the table, so 5 -> 4 is moving UP.
    else moves.set(email, was > rank ? "up" : "down");
  }

  // Rows that were there and are not any more — promoted onto the podium, or
  // pushed off the end of the page. This only reports that they are gone; the
  // screen decides which it was.
  for (const email of before.keys()) {
    if (!current.has(email)) moves.set(email, "left");
  }

  return moves;
}
