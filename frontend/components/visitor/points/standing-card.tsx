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
  ahead,
  countdown,
}: Readonly<{
  points: string;
  gap: StandingGap;
  /**
   * How many people stand between the visitor and first place, LIVE — what the
   * "…more participants" figure is made of. Undefined below a full board, where
   * the count would be the rank FR-026 withholds.
   *
   * A count rather than a rank, because a visitor not yet on a board with room
   * left has people ahead of them and no place of their own (FR-027). It comes
   * from `deriveStanding`, which recomputes it from every frame the board
   * pushes, so the sentence moves within the FR-011 bound without a reload,
   * exactly as the chip beside it does.
   */
  ahead?: number;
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
            {/* The design's arrow (node 1680-9964). Not on "defend": there is
                nowhere above first place to point. */}
            {gap.kind === "defend" ? null : (
              <ArrowUp aria-hidden className="size-3 shrink-0" />
            )}
            {/*
              THE SENTENCE IS ONE FLEX ITEM, deliberately. This row is a flex
              container, so each text run inside it would become its own
              anonymous item and take the `gap` — putting six pixels between
              "Need" and the figure and again before "to claim". Wrapped, the
              words lay out as words.
            */}
            <span>{progressCopy(gap, ahead)}</span>
          </p>
        </div>
      </div>

      {countdown}
    </section>
  );
}

/**
 * What the visitor is told about the distance, by which distance it is
 * (contracts/frontend.md §7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RACE COUNTS PARTICIPANTS; THE CLIMB COUNTS POINTS (reversed 2026-09-16).
 *
 * "Need 19 more participants to claim 1st place!" is node 1680-9964's own
 * sentence, and FR-025 now says it too. This file used to argue the opposite —
 * that overtaking nineteen people is not a number anybody can earn — and that
 * reading was overruled: for somebody already ON the board, the people between
 * them and the top are what they are racing.
 *
 * The race is also what a visitor NOT YET on a board with room left is told
 * (FR-027, changed 2026-09-17): everyone on it is ahead of them, and joining it
 * costs a single point, which is not a goal worth a sentence.
 *
 * The other sentence still counts POINTS, and must: below a FULL board the
 * number of people ahead is the rank FR-026 withholds, so there is nothing to
 * count for them — only the score that would put them on the board.
 *
 * BOTH MOVE LIVE. The count comes from `deriveStanding`, recomputed from every
 * frame the public stream pushes, so being overtaken changes this sentence
 * within the FR-011 bound and without a reload.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The singular matters at exactly the moment it is most read — one place short.
 */
function progressCopy(gap: StandingGap, ahead?: number): ReactNode {
  if (gap.kind === "defend") {
    // Node 1524-30067's words since 2026-09-17 (FR-024).
    return "🏆 You're in 1st place! Keep it up!";
  }

  if (gap.kind === "first") {
    /*
      NOBODY TO COUNT. On an empty board nobody is ahead, and "Need 0 more
      participants" is not a sentence — while one point is exactly what first
      place costs (FR-027). A missing count lands here too, rather than putting
      "Need NaN more participants" on somebody's screen.
    */
    if (ahead === undefined || ahead < 1) {
      return (
        <>
          Need{" "}
          <Figure>{`${formatPoints(gap.points)} more ${pointUnit(gap.points)}`}</Figure>{" "}
          to claim 1st place!
        </>
      );
    }
    return (
      <>
        Need{" "}
        <Figure>
          {`${ahead.toLocaleString("en-US")} more ${ahead === 1 ? "participant" : "participants"}`}
        </Figure>{" "}
        to claim 1st place!
      </>
    );
  }

  return (
    <>
      <Figure>{`${formatPoints(gap.points)} more ${pointUnit(gap.points)}`}</Figure>{" "}
      to reach Top 20!
    </>
  );
}

/**
 * The part of the sentence the design sets apart (node 1680-9964): the count
 * and what it counts, bold and in the foreground colour while the words around
 * them stay in the pill's cyan.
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
