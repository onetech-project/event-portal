"use client";

import { useRankTransition, type RankMove } from "@/hooks/useRankTransition";
import { useRowFlip } from "@/hooks/useRowFlip";
import { formatPoints } from "@/lib/points/format-points";
import { initialsOf } from "@/lib/points/visitor-name";
import { cn } from "@/lib/utils";
import type { PublicEntry } from "@/types/points/visitor";

/** The last place the public board names (FR-004, FR-007). */
const LAST_PUBLIC_RANK = 20;
/** The podium holds 1–3; this list starts after it. */
const FIRST_LISTED_RANK = 4;

/**
 * Places 4 to 20 of the public board (spec 029 FR-004, design node 1493-53).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT FILTERS BY RANK ITSELF, EVEN THOUGH THE API SENDS NO MORE THAN TWENTY.
 *
 * Nobody below twentieth may be named on this page (FR-007), and the API is
 * where that is enforced. This is the second line: a frame that ever carried a
 * twenty-first entry would still draw seventeen rows, not eighteen.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Rows are keyed on the opaque `entry_id` — for React and for the movement diff
 * alike — never on the name, which two visitors may share and one may change
 * between frames.
 */
export function PublicStandingsList({
  entries,
  ownEntryId,
}: Readonly<{ entries: PublicEntry[]; ownEntryId?: string }>) {
  const rows = entries
    .filter(
      (entry) =>
        entry.rank >= FIRST_LISTED_RANK && entry.rank <= LAST_PUBLIC_RANK,
    )
    .slice(0, LAST_PUBLIC_RANK - FIRST_LISTED_RANK + 1);

  // Before the early return: hooks cannot be conditional, and an empty list
  // produces no moves.
  const { moves, departing, signature } = useRankTransition(
    rows.map((entry) => ({
      key: entry.entry_id,
      rank: entry.rank,
      entry,
    })),
  );
  // The rows TRAVEL (FR-028): measured before the update and animated from
  // where they were, rather than fading in where they landed.
  const flip = useRowFlip(signature);

  /*
    A ROW THAT LEFT IS STILL DRAWN, briefly, at the rank it held.

    Promotion onto the podium removes a competitor from this list entirely, so
    without this the row simply blinked out while everything below it jumped up.
    `departing` hands it back for the length of the animation; putting it in at
    its old rank is what lets it fade and slide out of the place it actually
    occupied.
  */
  const drawn = [
    ...rows.map((entry) => ({
      entry,
      move: moves.get(entry.entry_id) ?? ("still" as RankMove),
    })),
    ...departing.map((row) => ({ entry: row.entry, move: "left" as RankMove })),
  ].sort((a, b) => a.entry.rank - b.entry.rank);

  if (drawn.length === 0) return null;

  return (
    <div className="w-full overflow-x-auto">
      <table
        aria-label="Standings"
        className="w-full min-w-80 border-separate border-spacing-y-2 text-left"
      >
        <thead>
          <tr className="text-xs font-medium text-muted-foreground">
            <th scope="col" className="w-12 border-b px-4 pb-2 font-medium">
              #
            </th>
            <th scope="col" className="border-b px-4 pb-2 font-medium">
              Player
            </th>
            <th
              scope="col"
              className="border-b px-4 pb-2 text-right font-medium"
            >
              Total Points
            </th>
          </tr>
        </thead>
        <tbody>
          {drawn.map(({ entry, move }) => (
            <Row
              key={entry.entry_id}
              entry={entry}
              own={ownEntryId !== undefined && entry.entry_id === ownEntryId}
              move={move}
              // Registered by the key the ranking is diffed on, so the row the
              // hook measured is the row React kept.
              register={flip.register(entry.entry_id)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * How a row arrives, by what the diff said about it — the staff table's
 * vocabulary, so a climb looks the same on the venue screen as on the console.
 * `motion-safe:` throughout.
 */
const ROW_MOTION: Record<RankMove, string> = {
  still: "",
  /*
    UP AND DOWN CARRY NO CLASS ANY MORE. The travel is `useRowFlip`'s — the row
    is translated back to where it was and animated to where it is — and a fade
    on top of that would dim a row in the middle of the one movement a reader is
    trying to follow.
  */
  up: "",
  down: "",
  entered:
    "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-6 motion-safe:duration-700",
  // HELD for the length of the exit by `departing`, which is what makes this
  // reachable at all: React had already unmounted the row before.
  left: "pointer-events-none motion-safe:animate-out motion-safe:fade-out motion-safe:slide-out-to-top-4 motion-safe:duration-500 motion-safe:fill-mode-forwards",
};

function Row({
  entry,
  own,
  move,
  register,
}: Readonly<{
  entry: PublicEntry;
  own: boolean;
  move: RankMove;
  register: (node: HTMLElement | null) => void;
}>) {
  // Every cell carries the row's top and bottom rule, and the end cells its
  // rounded sides: a table row itself cannot be given a border radius.
  const cell = cn(
    "h-16.5 border-y px-4",
    own ? "border-primary/30" : "border-border",
  );

  return (
    <tr
      ref={register}
      data-own={own || undefined}
      data-move={move}
      className={cn(own ? "bg-primary/5" : "bg-card", ROW_MOTION[move])}
    >
      <td
        className={cn(
          cell,
          "w-12 rounded-l-xl border-l text-center font-semibold tabular-nums",
          own ? "text-primary" : "text-muted-foreground",
        )}
      >
        {entry.rank}
      </td>
      <td className={cell}>
        <span className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full border text-[13px] font-bold text-foreground uppercase",
              own
                ? "border-primary bg-linear-to-br from-primary to-[#8a0f30] shadow-[0_0_5px_color-mix(in_srgb,var(--primary)_30%,transparent)]"
                : "bg-foreground/5",
            )}
          >
            {initialsOf(entry.username)}
          </span>
          <span className="truncate text-sm font-semibold text-foreground">
            {entry.username}
          </span>
          {own ? (
            <span className="shrink-0 rounded-[4px] bg-primary px-1.5 py-0.5 text-[10px] leading-none font-bold text-primary-foreground">
              YOU
            </span>
          ) : null}
        </span>
      </td>
      <td
        className={cn(
          cell,
          "rounded-r-xl border-r text-right font-bold tabular-nums",
          own ? "text-primary" : "text-highlight",
        )}
      >
        {formatPoints(entry.points)}
      </td>
    </tr>
  );
}
