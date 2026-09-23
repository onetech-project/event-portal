"use client";

import { RefreshCw } from "lucide-react";

import { LeaderboardPodium } from "@/components/admin/leaderboard/leaderboard-podium";
import { Button } from "@/components/ui/button";
import { useLiveLeaderboard } from "@/hooks/useLiveLeaderboard";
import { useStaffEventSurface } from "@/hooks/useStaffEventSurface";
import type { Standing } from "@/types/points/admin";

/**
 * The live half of the leaderboard (spec 027 FR-176, FR-177).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT OWNS THE PODIUM AND A CUE — NOT THE TABLE.
 *
 * The podium is pushed down the stream and re-rendered here in every view. The
 * TABLE stays a server component: when this view may re-sort (unfiltered, page
 * 1) the hook calls `router.refresh()` and the server re-runs its own query
 * with whatever is in the URL. On any other view it raises the cue below
 * instead, and the reader chooses when to catch up.
 *
 * That is why this component wraps only the podium: making it own the table too
 * would mean re-implementing paging, search and filters on the client, which is
 * the arrangement spec 027 spent FR-171 removing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function LiveLeaderboard({
  podium,
  live,
}: Readonly<{
  /** The podium the SERVER rendered. Used until the stream sends a newer one. */
  podium: Standing[];
  /** False on a searched or deep page: this view may not re-sort itself. */
  live: boolean;
}>) {
  // WHICH EVENT'S stream, from the address (spec 030 FR-032) — the same source
  // the table's reset and both dialogs read, so the four cannot disagree about
  // which event this screen is showing.
  const surface = useStaffEventSurface();
  const {
    podium: pushed,
    stale,
    refresh,
    connected,
  } = useLiveLeaderboard({ surface, refreshTable: live });

  return (
    <>
      {/*
        The pushed podium when one has arrived, the server's until then. Not
        `pushed ?? []` — an empty podium before the first frame would blank a
        screen that had just rendered correctly.
      */}
      <LeaderboardPodium standings={pushed ?? podium} />

      {stale ? (
        <div
          // POLITE, not assertive: an update that arrived while somebody is
          // reading is worth mentioning, not worth interrupting them for.
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-2 text-sm text-muted-foreground"
        >
          <span>The ranking has moved since this page was loaded.</span>
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw aria-hidden className="size-4" />
            Show the latest
          </Button>
        </div>
      ) : null}

      {/*
        WHEN the browser has actually subscribed, and nothing on screen.

        This used to be a visible "Live / Connecting…" pill. The design draws no
        such badge and it was removed on 2026-09-07 — but the pill was also the
        only way the acceptance suite could tell a subscribed browser from a
        painted one, so removing it broke both live scenarios: they wait on this
        attribute before recording a sale, because a sale announced BEFORE the
        effect runs is a frame nobody is listening for. That is a race in the
        test rather than in the product, and it is exactly how the searched-view
        scenario failed once already.

        So the signal stays and the chrome goes. Rendered LAST and `hidden`, so
        it takes no space and cannot become the first child of the view's
        `space-y-6`, which would push the podium down by the gap it inserts.
      */}
      <span hidden data-live={connected ? "connected" : "connecting"} />
    </>
  );
}
