import { ArrowUp, Trophy } from "lucide-react";
import type { ReactNode } from "react";

import { formatPoints } from "@/lib/points/format-points";
import type { StandingGap } from "@/types/points/visitor";

/**
 * The recognised visitor's own figures (spec 029 FR-023–FR-027, design node
 * 1493-53).
 *
 * The total is the RANKING's figure — points earned inside the leaderboard
 * window — so the card and the board can never disagree about what a visitor
 * has (FR-023).
 *
 * The countdown is a SLOT rather than a prop: it ticks, so it is a client
 * component, and taking it as a child keeps this one free of the directive.
 */
export function StandingCard({
  points,
  gap,
  countdown,
}: Readonly<{
  points: string;
  gap: StandingGap;
  countdown?: ReactNode;
}>) {
  return (
    <section
      aria-label="Your standing"
      className="flex flex-col gap-6 rounded-[20px] border bg-card p-6 shadow-[0_20px_40px_rgba(0,0,0,0.4)] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"
        >
          <Trophy className="size-7" />
        </span>

        <div className="flex flex-col items-start gap-1">
          <h2 className="text-[13px] font-medium tracking-wide text-muted-foreground">
            YOUR TOTAL POINTS
          </h2>
          <p className="flex items-baseline gap-2">
            <span className="text-[32px] leading-8 font-extrabold text-primary tabular-nums">
              {formatPoints(points)}
            </span>
            <span className="text-sm font-semibold text-foreground">
              POINTS
            </span>
          </p>
          <p className="flex items-center gap-1.5 rounded-full border border-highlight/20 bg-highlight/10 px-3 py-1.5 text-[11px] text-highlight">
            {/* The design's arrow (node 933-3173). Not on "defend": there is
                nowhere above first place to point. */}
            {gap.kind === "defend" ? null : (
              <ArrowUp aria-hidden className="size-3 shrink-0" />
            )}
            {/*
              THE SENTENCE IS ONE FLEX ITEM, deliberately. This row is a flex
              container, so each text run inside it would become its own
              anonymous item and take the `gap` — putting six pixels between
              "Need" and the figure and again before "more to". Wrapped, the
              words lay out as words.
            */}
            <span>{progressCopy(gap)}</span>
          </p>
        </div>
      </div>

      {countdown}
    </section>
  );
}

/**
 * What the visitor is told about the distance (contracts/frontend.md §7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BOTH SENTENCES COUNT POINTS, IN ONE SHAPE (node 933-3173, 2026-09-21).
 *
 * "Need {X} points more to claim 1st place!" and "Need {X} points more to reach
 * Top 20!" differ by their last three words and nothing else, which is what
 * node 933-3173 draws and what FR-025 and FR-026 now say.
 *
 * Between 2026-09-16 and 2026-09-21 the first of these counted PARTICIPANTS —
 * the people between the visitor and the top — on the strength of node
 * 1680-9964. That reading is withdrawn: node 933-3173 is the same pill drawn
 * with the points gap, and a distance the visitor can close by earning beats a
 * count of people they can only outrank. The participant count is gone from the
 * page, not merely unused, so nothing computes it any more.
 *
 * THERE IS NO SPECIAL CASE LEFT. `gapTo` floors the distance at 1 in the API
 * and again in `deriveStanding`, so an empty board and a tie-broken second
 * place both arrive here as one point, and the singular handles them.
 *
 * IT MOVES LIVE, BUT NOT ON AN OVERTAKE. The gap comes from `deriveStanding`,
 * recomputed from every frame the public stream pushes, so the LEADER pulling
 * away changes this sentence within the FR-011 bound and without a reload.
 * Somebody going past the visitor does not: neither total moved. The chip
 * beside it still moves, in that same frame — which is the tell that the two
 * now answer different questions.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function progressCopy(gap: StandingGap): ReactNode {
  if (gap.kind === "defend") {
    // Node 1524-30067's words since 2026-09-17 (FR-024).
    return "🏆 You're in 1st place! Keep it up!";
  }

  const target = gap.kind === "first" ? "claim 1st place!" : "reach Top 20!";
  return (
    <>
      Need{" "}
      <Figure>{`${formatPoints(gap.points)} ${pointUnit(gap.points)}`}</Figure>{" "}
      {`more to ${target}`}
    </>
  );
}

/**
 * The part of the sentence the design sets apart (node 933-3173): the figure
 * and its noun, bold and in the foreground colour while the words around them
 * stay in the pill's cyan.
 *
 * It is the only part that MOVES — the rest of the sentence is the same on
 * every board — so emphasising it is what lets a visitor read the number
 * without reading the sentence again.
 */
function Figure({ children }: Readonly<{ children: ReactNode }>) {
  return <strong className="font-bold text-foreground">{children}</strong>;
}

/** A gap of 1 reads "point", and FR-027 makes that the requirement. */
function pointUnit(points: string): string {
  return points === "1" || Number(points) === 1 ? "point" : "points";
}
