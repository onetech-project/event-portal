"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * Rows that TRAVEL to their new place when a ranking changes (spec 029 FR-028).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FLIP, AND WHY IT IS NOT A CSS ENTER ANIMATION.
 *
 * Both boards used to fade a moved row in with a 12px slide, which animates the
 * row ARRIVING rather than the row MOVING: nothing travels, the rows around it
 * jump, and a climb from eighth to third looks exactly like a climb from eighth
 * to seventh. What a reader is watching for is the overtake itself.
 *
 * So: measure where every row was (First), let React put it where it now is
 * (Last), translate it back by the difference (Invert), and animate that away
 * (Play). The browser interpolates a transform on the compositor, so twenty
 * rows moving at once cost no layout per frame.
 *
 * NO MOTION LIBRARY, for research R19's reason: this is thirty lines against
 * ~40kB that every visitor's phone downloads at the venue, on the one screen
 * where that cost lands hardest.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Shared by the visitor board and the staff table, so an overtake looks the
 * same on the venue screen as on the console — the same reason
 * `useRankTransition` is transport-agnostic.
 */

/** Matches `tw-animate-css`'s own default, so classes and this agree. */
const DEFAULT_DURATION_MS = 450;

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/**
 * `useLayoutEffect` in the browser and `useEffect` on the server.
 *
 * Both boards are server-rendered, and React warns that `useLayoutEffect` does
 * nothing during SSR. It has to be the layout one in the browser: an effect
 * that ran after paint would show the row in its new place for a frame and then
 * yank it back, which is the flicker FLIP exists to avoid.
 */
const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

export type RowFlip = {
  /** Registers a row's element. Pass the SAME key the ranking is diffed on. */
  register: (
    key: string,
  ) => (node: HTMLElement | null) => (() => void) | undefined;
};

export function useRowFlip(
  /**
   * Changes exactly when the order does — `useRankTransition`'s own signature
   * is the natural value. Positions are re-read on every render; they are
   * ANIMATED only when this changes, so a re-render that moved nothing (a
   * hover, a refetch returning the same board) plays nothing.
   */
  signature: string,
  durationMs: number = DEFAULT_DURATION_MS,
): RowFlip {
  const nodes = useRef(new Map<string, HTMLElement>());
  const callbacks = useRef(new Map<string, ReturnType<RowFlip["register"]>>());
  const positions = useRef(new Map<string, number>());
  const previousSignature = useRef(signature);

  useIsomorphicLayoutEffect(() => {
    const now = new Map<string, number>();
    for (const [key, node] of nodes.current) now.set(key, node.offsetTop);

    const moved = previousSignature.current !== signature;
    previousSignature.current = signature;

    if (moved && !prefersReducedMotion()) {
      for (const [key, top] of now) {
        const before = positions.current.get(key);
        // A row with no previous position is ENTERING — its own animation is a
        // fade-in class, because there is no "from" to travel out of.
        if (before === undefined || before === top) continue;
        nodes.current.get(key)?.animate(
          [
            { transform: `translateY(${before - top}px)` },
            { transform: "translateY(0px)" },
          ],
          // Ease OUT of the move: the row leaves quickly and settles, which is
          // what reads as "overtaken" rather than "slid".
          { duration: durationMs, easing: "cubic-bezier(0.2, 0, 0, 1)" },
        );
      }
    }

    // Built from the rows mounted NOW, so a row that has gone is forgotten here
    // and a later arrival under its key reads as entering, not travelling.
    positions.current = now;
    for (const key of callbacks.current.keys()) {
      if (!nodes.current.has(key)) callbacks.current.delete(key);
    }
  });

  return {
    register: (key: string) => {
      const existing = callbacks.current.get(key);
      if (existing !== undefined) return existing;

      /*
        CACHED PER KEY. A fresh closure every render would make React detach and
        re-attach every ref on every render, and each detach forgets the row.

        ───────────────────────────────────────────────────────────────────────
        A DETACH IS NOT AN UNMOUNT, SO IT FORGETS THE NODE AND NOTHING ELSE.

        StrictMode detaches and re-attaches every ref once on mount while the
        element stays put. When the detach also dropped the cached callback and
        the row's position, the next render handed React a new callback, React
        detached the old one, the position went again, and that repeated on
        every render. The layout pass never found a "before", so no row ever
        travelled under `next dev` (measured 2026-09-17). Positions and the
        cache are pruned in the layout pass instead, from the rows actually
        mounted.
        ───────────────────────────────────────────────────────────────────────

        A cleanup rather than a `null` call, so the detach knows WHICH node it
        is releasing and cannot evict a replacement already attached.
      */
      const callback = (node: HTMLElement | null) => {
        if (node === null) return undefined;
        nodes.current.set(key, node);
        return () => {
          if (nodes.current.get(key) === node) nodes.current.delete(key);
        };
      };
      callbacks.current.set(key, callback);
      return callback;
    },
  };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION).matches
  );
}
