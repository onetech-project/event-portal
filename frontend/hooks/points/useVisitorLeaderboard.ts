"use client";

import { useEffect, useState } from "react";

import type {
  PublicBoard,
  PublicBoardFrame,
  PublicEntry,
} from "@/types/points/visitor";

/**
 * The public leaderboard's live subscription (spec 029 research R9).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BOARD ARRIVES IN THE FRAME; THE VISITOR'S OWN TOTAL IS RE-READ, AND ONLY
 * WHEN IT MOVED.
 *
 * Every frame carries the whole top twenty, so the board simply replaces. What
 * a frame cannot carry is the visitor's own total when they are OUTSIDE the top
 * twenty — nobody below twentieth is ever named in a public response (FR-007).
 * So the server tells each viewer "your entry changed" and nothing about anyone
 * else, and this hook counts those notices. The page re-reads the standing when
 * the count moves; rank and gaps it derives from the entries itself.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type VisitorLeaderboard = {
  /** The top twenty as last pushed, starting from the server-rendered board. */
  entries: PublicEntry[];
  /**
   * How many frames have reported the viewer's own entry changed. A counter,
   * not a flag, so two changes in a row are two refreshes.
   */
  ownChanges: number;
  /** True once the stream is open, so nothing claims to be live early. */
  connected: boolean;
};

export function useVisitorLeaderboard({
  eventId,
  initial,
  identified = false,
}: {
  eventId: string;
  initial: PublicBoard;
  /**
   * Whether this device has identified a visitor.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * IT IS A DEPENDENCY, NOT DECORATION: the stream has to be RE-OPENED when it
   * becomes true.
   *
   * The token travels in an HttpOnly cookie that the proxy route reads when the
   * connection is made — so a stream opened before identification is an
   * ANONYMOUS subscriber for its whole life, and the server rightly never tells
   * it that the viewer's own entry changed. The symptom is precise and easy to
   * misread: the board's rows update live while the standing card sits at the
   * old total, because only the card depends on `changed`. Measured 2026-09-16,
   * in the staff-removal scenario.
   * ───────────────────────────────────────────────────────────────────────────
   */
  identified?: boolean;
}): VisitorLeaderboard {
  const [entries, setEntries] = useState<PublicEntry[]>(initial.entries);
  const [ownChanges, setOwnChanges] = useState(0);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    // A browser or webview without EventSource keeps the server-rendered board:
    // a degraded screen rather than a ReferenceError.
    if (typeof EventSource === "undefined") return;

    // SAME-ORIGIN. The browser never addresses the API, and the visitor token
    // stays in its HttpOnly cookie for the proxy route to read.
    const source = new EventSource(
      `/api/leaderboard/${encodeURIComponent(eventId)}/stream`,
    );

    source.onopen = () => setConnected(true);

    source.onmessage = (event) => {
      let frame: PublicBoardFrame;
      try {
        frame = JSON.parse(event.data) as PublicBoardFrame;
      } catch {
        // One malformed frame is dropped; the next one will be fine.
        return;
      }
      if (Array.isArray(frame.entries)) setEntries(frame.entries);
      if (Array.isArray(frame.changed) && frame.changed.length > 0) {
        setOwnChanges((count) => count + 1);
      }
    };

    // EventSource reconnects on its own. Closing here would turn a blip into a
    // board that never moves again.
    source.onerror = () => setConnected(false);

    return () => source.close();
    // `identified` closes and re-opens the stream, so the server can recognise
    // the viewer it is now talking to.
  }, [eventId, identified]);

  return { entries, ownChanges, connected };
}
