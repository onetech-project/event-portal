import {
  LeaderboardPodium,
  type PodiumEntry,
} from "@/components/shared/leaderboard-podium";
import type { PublicEntry } from "@/types/points/visitor";

/**
 * The public board's top three (spec 029 FR-004, design node 1493-53).
 *
 * THE PLINTHS THEMSELVES MOVED to `components/shared/leaderboard-podium.tsx` on
 * 2026-09-16, when the console stopped drawing its own. What stays here is the
 * one thing that makes this the PUBLIC podium: it hands over the opaque
 * `entry_id` and has no email to hand over (FR-005), and it passes no `action`,
 * so there is nothing on it to press.
 */
export function PublicPodium({
  entries,
  ownEntryId,
}: Readonly<{ entries: PublicEntry[]; ownEntryId?: string }>) {
  return (
    <LeaderboardPodium
      entries={entries.map(toPodiumEntry)}
      ownKey={ownEntryId}
    />
  );
}

function toPodiumEntry(entry: PublicEntry): PodiumEntry {
  return {
    key: entry.entry_id,
    username: entry.username,
    points: entry.points,
    rank: entry.rank,
  };
}
