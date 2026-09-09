"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import type { Standing } from "@/types/points/admin";

/**
 * The live leaderboard's subscription (spec 027 FR-176, FR-177).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE PODIUM ARRIVES IN THE MESSAGE; THE TABLE IS RE-READ, AND ONLY WHEN SAFE.
 *
 * The podium is three rows and is live in every view, so the server sends it.
 * The table is paged, searched and filtered — its contents depend on the
 * address the browser is on, which the server does not know — so this hook
 * calls `router.refresh()` to re-run the page's own query with whatever
 * parameters are in the URL.
 *
 * That refresh happens ONLY on an unfiltered first page. On a search or a deep
 * page it would re-sort rows under someone's cursor, and a result can vanish
 * mid-read because its rank moved — which reads as the search breaking. Those
 * views get `stale`, and show a cue instead.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type LiveLeaderboard = {
  /** The podium as last pushed, or null before the first message arrives. */
  podium: Standing[] | null;
  /** True when the TABLE is behind and this view chose not to re-sort it. */
  stale: boolean;
  /** Re-reads the table and clears `stale`. What the cue's button calls. */
  refresh: () => void;
  /** True once the stream is open. Used to avoid promising live updates early. */
  connected: boolean;
};

export function useLiveLeaderboard({
  enabled = true,
  refreshTable,
}: {
  /** False turns the stream off entirely — the kill switch a page can hold. */
  enabled?: boolean;
  /**
   * Whether this view may re-sort its table. FR-177: unfiltered, page 1 only.
   * Passed in rather than derived here, because "which view is this" belongs to
   * the page that owns the URL.
   */
  refreshTable: boolean;
}): LiveLeaderboard {
  const router = useRouter();
  const [podium, setPodium] = useState<Standing[] | null>(null);
  const [stale, setStale] = useState(false);
  const [connected, setConnected] = useState(false);

  // A ref, so changing view does not tear the stream down and reconnect — the
  // stream effect below must not depend on this value.
  //
  // Synced in an EFFECT, not during render: writing `.current` while rendering
  // is a React violation (the render may be discarded, leaving the ref ahead of
  // the committed tree) and the lint rule that names it is right.
  const mayRefresh = useRef(refreshTable);
  useEffect(() => {
    mayRefresh.current = refreshTable;
  }, [refreshTable]);

  const refresh = useCallback(() => {
    setStale(false);
    router.refresh();
  }, [router]);

  useEffect(() => {
    if (!enabled) return;
    // EventSource is not universal — some embedded webviews ship without it,
    // and a test environment may too. A missing constructor means no live
    // updates, which is a degraded screen; a ReferenceError means no screen at
    // all, which is a broken one.
    if (typeof EventSource === "undefined") return;

    const source = new EventSource("/api/admin/leaderboard/stream");

    source.onopen = () => setConnected(true);

    // The FIRST frame is a BASELINE, not a movement.
    //
    // The server sends the podium immediately on connect, so a browser can tell
    // a working stream from a broken one. Treated as a movement it would put
    // "the ranking has moved since this page was loaded" on every searched or
    // deep page the instant it opened — which is false, and trains readers to
    // ignore the cue that matters.
    let seenFirst = false;

    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { podium?: Standing[] };
        if (payload.podium) setPodium(payload.podium);
      } catch {
        // A malformed frame is dropped rather than thrown. The next one will be
        // fine, and tearing the stream down over one bad message would leave
        // the screen dead for the rest of the session.
        return;
      }

      if (!seenFirst) {
        seenFirst = true;
        return;
      }

      if (mayRefresh.current) router.refresh();
      else setStale(true);
    };

    source.onerror = () => {
      // EventSource reconnects on its own, so this is not fatal and must not
      // close the stream — closing here is what turns a blip into a permanently
      // dead screen. `connected` goes false so nothing claims to be live.
      setConnected(false);
    };

    return () => source.close();
    // `refreshTable` is deliberately ABSENT: it is read through a ref, so
    // paging or searching does not drop and re-open the connection.
  }, [enabled, router]);

  return { podium, stale, refresh, connected };
}
