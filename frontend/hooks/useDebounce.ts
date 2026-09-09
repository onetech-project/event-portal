"use client";

import { useEffect, useState } from "react";

/**
 * The settled value of something that changes as fast as a person can type.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LOAD-BEARING, NOT COSMETIC (spec 027 FR-171).
 *
 * Every staff list searches on the SERVER. Undebounced, one query per keystroke
 * is one database round trip per keystroke — and on the leaderboard, where a
 * searched read cannot use the sorted-set accelerator, it is one full ledger
 * aggregate per keystroke.
 *
 * It also bounds the cache. `query` is part of a cached list's key (FR-175), so
 * without this every prefix a person types would become its own entry: typing
 * "kopi" would leave four. Debounced, what gets cached is what somebody
 * actually searched for.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The FIRST value is returned immediately rather than after a delay. A list
 * arriving blank for 300ms on first paint reads as a slow page, and there is
 * nothing to debounce yet — the initial value came from the URL, not from
 * typing.
 */
export function useDebounce<T>(value: T, delayMs = 300): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    if (value === settled) return;

    const timer = setTimeout(() => setSettled(value), delayMs);
    // Cleared on every change, which is what makes this a debounce rather than
    // a throttle: a person still typing keeps resetting the clock, and only the
    // pause at the end fires.
    return () => clearTimeout(timer);
  }, [value, settled, delayMs]);

  return settled;
}
