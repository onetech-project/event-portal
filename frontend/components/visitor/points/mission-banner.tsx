import { Camera, ChevronRight } from "lucide-react";
import Link from "next/link";

import { formatPoints } from "@/lib/points/format-points";
import type { MissionState } from "@/types/points/visitor";

/**
 * The way in to the Instagram Story mission (spec 029 FR-042–FR-046, design
 * node 1493-53).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HIDDEN FOR `off` AND `ended`, AND SHOWN FOR EVERY OTHER STATE.
 *
 * Those two are the states nothing the visitor does can change: the event does
 * not run this mission, or earning has closed. "Not admitted" and "limit
 * reached" DO show it, because the mission page is where the reason is
 * explained — and a visitor who has been told to get their ticket scanned can
 * act on that (research R25).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function MissionBanner({
  slug,
  state,
  pointsPerUpload,
}: Readonly<{ slug: string; state: MissionState; pointsPerUpload: string }>) {
  if (state === "off" || state === "ended") return null;

  return (
    <Link
      href={`/events/${encodeURIComponent(slug)}/leaderboard/mission`}
      className="flex items-center gap-4 rounded-2xl border border-[#0f4d63] bg-linear-to-r from-highlight/15 to-highlight/5 px-5 py-4 shadow-[0_5px_20px_rgba(0,210,255,0.18)] transition hover:from-highlight/25"
    >
      <Camera aria-hidden className="size-7 shrink-0 text-highlight" />

      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {/* Capitals in the copy itself, for the countdown's reason. */}
        <span className="text-sm font-bold tracking-[0.7px] text-foreground">
          UPLOAD YOUR EXCITING INSTAGRAM STORY!
        </span>
        <span className="text-xs font-medium text-[#6be3ff]">
          Share your thrilling moments &amp; earn +
          {formatPoints(pointsPerUpload)} Points
        </span>
      </span>

      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-highlight opacity-60"
      />
    </Link>
  );
}
