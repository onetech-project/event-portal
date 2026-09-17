"use client";

import { useEffect, useState } from "react";

/**
 * Which values just changed, for the length of a flash.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE PODIUM DOES NOT ANIMATE ITS PLACES — IT ANIMATES ITS NAMES.
 *
 * Rank movement on the top three was refused deliberately (clarified
 * 2026-09-16): three plinths sliding past each other is the busiest thing on a
 * venue screen and says nothing the crown does not. What DOES deserve notice is
 * a competitor renaming themselves mid-event, because the name a room has been
 * watching suddenly reads differently — so that one gets a scale and a glow.
 *
 * Kept general rather than written into the podium: "which of these values just
 * changed" is a question any live list can ask, and the timer that clears the
 * flash is the fiddly half.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The FIRST set of values produces nothing. Everything would otherwise read as
 * changed on load and the whole podium would flash itself in.
 */
export function useChangedKeys(
  /** Keyed by whatever identifies the row — the value is what is watched. */
  values: ReadonlyMap<string, string>,
  durationMs = 1200,
): ReadonlySet<string> {
  // A signature rather than the map: React compares dependencies by identity,
  // which a freshly built map never shares with the last one.
  const signature = [...values]
    .map(([key, value]) => `${key}:${value}`)
    .join("|");

  /*
    Compared DURING RENDER, the pattern `useRankTransition` uses for the same
    reason: an effect that called setState synchronously would cascade a second
    render, which this project's lint rules refuse. The first snapshot is seeded
    with the current values, so a first render flashes nothing.
  */
  const [snapshot, setSnapshot] = useState<{
    signature: string;
    values: ReadonlyMap<string, string>;
    changed: ReadonlySet<string>;
  }>(() => ({ signature, values, changed: new Set<string>() }));

  const [playing, setPlaying] = useState<string | null>(null);

  if (snapshot.signature !== signature) {
    const changed = new Set<string>();
    for (const [key, value] of values) {
      const before = snapshot.values.get(key);
      // A key that was not there before is ARRIVING, not changing: its row is
      // new, and flashing it would announce an edit nobody made.
      if (before !== undefined && before !== value) changed.add(key);
    }
    setSnapshot({ signature, values, changed });
    setPlaying(changed.size > 0 ? signature : null);
  }

  useEffect(() => {
    if (playing === null) return;
    const timer = setTimeout(() => setPlaying(null), durationMs);
    return () => clearTimeout(timer);
  }, [playing, durationMs]);

  return playing === null ? EMPTY : snapshot.changed;
}

/** One shared empty set, so a caller's dependencies do not change per render. */
const EMPTY: ReadonlySet<string> = new Set<string>();
