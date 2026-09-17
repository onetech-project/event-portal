"use client";

import { Pencil } from "lucide-react";
import { useState } from "react";

import {
  AdjustPointsDialog,
  type AdjustTarget,
} from "@/components/admin/leaderboard/adjust-points-dialog";
import { LeaderboardPodium as Podium } from "@/components/shared/leaderboard-podium";
import { Button } from "@/components/ui/button";
import type { Standing } from "@/types/points/admin";

/**
 * The top three on the console (design nodes 1109-7764, 1568-30759).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT NO LONGER DRAWS ANYTHING (clarified 2026-09-16).
 *
 * This file used to be a second copy of the plinths — its own crown, its own
 * empty state, its own animation — beside the visitor board's. The drawing now
 * lives once, in `components/shared/leaderboard-podium.tsx`, so the podium
 * behind the stage and the podium on the console cannot drift apart.
 *
 * WHAT IS LEFT HERE IS WHAT ONLY THE CONSOLE HAS: the pencil, and the dialog it
 * opens. The dialog's state has to live in a client component that survives the
 * podium re-rendering, and `LeaderboardView` above it is a SERVER component —
 * hoisting the state there would put `"use client"` on the whole composition to
 * hold one boolean.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It takes WHATEVER it has, up to three: early in an event there are one or two
 * scorers and the podium is the whole screen, and with the table starting at #4
 * a hidden podium would mean the leader appeared NOWHERE. The shared component
 * draws the empty places.
 */
export function LeaderboardPodium({
  standings,
}: Readonly<{ standings: Standing[] }>) {
  const [adjusting, setAdjusting] = useState<AdjustTarget>(null);
  const top = standings.slice(0, 3);
  if (top.length === 0) return null;

  return (
    <>
      <Podium
        // KEYED ON THE EMAIL, which is the console's identity for a visitor and
        // is never rendered — the shared podium takes a key it does not draw.
        entries={top.map((standing) => ({
          key: standing.email,
          username: standing.username,
          points: standing.points,
          rank: standing.rank,
        }))}
        action={(entry) => (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            // NAMES THE VISITOR. Three identical pencils sit on this screen and
            // the one thing a reader must be sure of before opening it is whose
            // points are about to move.
            aria-label={`Adjust points for ${entry.username}`}
            onClick={() => {
              const standing = top.find((row) => row.email === entry.key);
              if (standing === undefined) return;
              setAdjusting({
                email: standing.email,
                username: standing.username,
                // The BALANCE, not the in-window figure: it is what the
                // deduction cap measures against (FR-110, amended).
                points: standing.balance,
              });
            }}
          >
            <Pencil aria-hidden className="size-3.5" />
          </Button>
        )}
      />

      <AdjustPointsDialog
        // Keyed by visitor: a new target is a new instance with empty boxes.
        key={adjusting?.email ?? "none"}
        target={adjusting}
        onClose={() => setAdjusting(null)}
      />
    </>
  );
}
