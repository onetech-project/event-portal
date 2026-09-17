"use client";

import { Crown, ShieldHalf } from "lucide-react";
import type { ReactNode } from "react";

import { useChangedKeys } from "@/hooks/useChangedKeys";
import { formatPoints } from "@/lib/points/format-points";
import { initialsOf } from "@/lib/points/visitor-name";
import { cn } from "@/lib/utils";

/** One place on the podium, whoever is reading it. */
export type PodiumEntry = {
  /** Stable identity: the opaque entry id publicly, the email on the console. */
  key: string;
  username: string;
  points: string;
  rank: number;
};

/**
 * THE top three — one podium for the venue screen and the console (spec 029
 * FR-004, design node 1493-53).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT WAS DRAWN TWICE, AND THE COPIES HAD ALREADY DIVERGED.
 *
 * `admin/leaderboard/leaderboard-podium.tsx` drew the same plinths with its own
 * crown, its own empty state and its own animation, and the note at the top of
 * the public one explained why they must not be shared: the staff podium keyed
 * on the visitor's EMAIL, and a shared component would need a prop saying
 * "leave the email out" that somebody would one day forget to pass.
 *
 * That argument is answered rather than ignored. This takes a `key` it never
 * renders and never has an email to leak: the console passes one, the board
 * passes its opaque entry id, and there is no prop to forget. What the console
 * adds is an `action` — its pencil — which the board simply does not pass.
 *
 * NO RANK ANIMATION, deliberately (clarified 2026-09-16): three plinths sliding
 * past each other is the busiest thing on a venue screen and says nothing the
 * crown does not. A NAME that changes mid-event does get noticed — see
 * `useChangedKeys`.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Arranged 2-1-3 on screen and 1-2-3 in the DOM: the tallest plinth reads first,
 * and a screen reader still hears the ranking in order.
 *
 * FEWER THAN THREE is the opening minutes of every event, so the missing places
 * are drawn as empty plinths rather than left out — a podium with one column
 * reads as a broken page. They are `aria-hidden`: nobody is there to announce.
 */
export function LeaderboardPodium({
  entries,
  ownKey,
  action,
}: Readonly<{
  entries: PodiumEntry[];
  /** Marks one plinth as the reader's own, with the design's "YOU" tag. */
  ownKey?: string;
  /**
   * What staff may DO to a place — the console's pencil. Absent on the public
   * board, which is what keeps it a board rather than a console.
   */
  action?: (entry: PodiumEntry) => ReactNode;
}>) {
  const places = [1, 2, 3] as const;

  // A renamed competitor is the one thing on this podium worth noticing.
  const renamed = useChangedKeys(
    new Map(entries.map((entry) => [entry.key, entry.username])),
  );

  return (
    <ol
      aria-label="Top three"
      className="mx-auto flex w-full max-w-150 items-end justify-center gap-3 sm:gap-6"
    >
      {places.map((place) => {
        const entry = entries.find((candidate) => candidate.rank === place);
        return entry ? (
          <Plinth
            key={entry.key}
            entry={entry}
            place={place}
            own={ownKey !== undefined && entry.key === ownKey}
            renamed={renamed.has(entry.key)}
            action={action?.(entry)}
          />
        ) : (
          <EmptyPlinth key={`empty-${place}`} place={place} />
        );
      })}
    </ol>
  );
}

/** Where each place sits on screen: 2nd, 1st, 3rd — tallest in the middle. */
const PLACE_ORDER = { 1: "order-2", 2: "order-1", 3: "order-3" } as const;

function Plinth({
  entry,
  place,
  own,
  renamed,
  action,
}: Readonly<{
  entry: PodiumEntry;
  place: 1 | 2 | 3;
  own: boolean;
  renamed: boolean;
  action?: ReactNode;
}>) {
  const winner = place === 1;

  return (
    <li
      // `isolate` makes the stacking context the ground below paints inside;
      // the staff podium's note on why a negative z-index vanishes applies.
      className={cn(
        "relative isolate flex w-[30%] max-w-46 flex-col items-center",
        PLACE_ORDER[place],
      )}
    >
      <Ground winner={winner} />

      {/* The winner's column is taller by its bottom padding, not by a fixed
          height that would have to agree with its neighbours' (node 1680:10022). */}
      <div
        className={cn(
          "relative flex w-full flex-col items-center",
          winner ? "pb-10" : "pb-2.5",
        )}
      >
        <div className="relative mt-3.5">
          <span
            aria-hidden
            className={cn(
              "flex items-center justify-center rounded-full border-[3px] bg-foreground/20 font-bold text-foreground uppercase",
              winner
                ? "size-20 border-primary text-[28px] shadow-[0_10px_20px_color-mix(in_srgb,var(--primary)_40%,transparent)] sm:size-24 sm:text-[32px]"
                : "size-14 border-highlight text-base shadow-[0_10px_20px_color-mix(in_srgb,var(--highlight)_25%,transparent)] sm:size-18 sm:text-xl",
            )}
          >
            {initialsOf(entry.username)}
          </span>
          {winner ? (
            <Crown
              aria-hidden
              className="absolute -top-4 left-1/2 size-8 -translate-x-1/2 fill-primary text-primary drop-shadow-[0_4px_8px_color-mix(in_srgb,var(--primary)_40%,transparent)]"
            />
          ) : (
            <ShieldHalf
              aria-hidden
              className="absolute -top-3 left-1/2 size-6 -translate-x-1/2 fill-highlight text-highlight drop-shadow-[0_4px_8px_color-mix(in_srgb,var(--highlight)_25%,transparent)]"
            />
          )}
        </div>

        <span className="mt-4 flex max-w-full items-center gap-1.5 px-1">
          {/*
            A RENAME IS THE PODIUM'S ONLY MOVEMENT (clarified 2026-09-16): the
            name a room has been watching suddenly reads differently, so it
            swells once and glows. `motion-safe:` like everything else here, and
            the transition is on the SPAN so it settles back by itself.
          */}
          <span
            data-renamed={renamed || undefined}
            className={cn(
              "truncate text-center text-sm font-semibold text-foreground transition-all duration-500 sm:text-base",
              renamed &&
                "motion-safe:scale-110 motion-safe:text-primary motion-safe:drop-shadow-[0_0_12px_color-mix(in_srgb,var(--primary)_70%,transparent)]",
            )}
          >
            {entry.username}
          </span>
          {own ? <YouMarker /> : null}
          {action}
        </span>

        <span
          aria-hidden
          className={cn(
            "mt-4 flex size-7 items-center justify-center rounded-full text-sm font-extrabold",
            winner
              ? "bg-primary text-primary-foreground"
              : "bg-highlight text-black",
          )}
        >
          {place}
        </span>

        <div
          className={cn(
            "mt-3 w-[90%] rounded-[12px] border px-1 py-3.5 text-center shadow-[0_8px_8px_rgba(0,0,0,0.5)]",
            winner
              ? "border-primary/60 bg-linear-to-b from-primary/35 to-primary/10"
              : "border-highlight/50 bg-linear-to-b from-highlight/25 to-highlight/5",
          )}
        >
          <span
            className={cn(
              "font-bold tabular-nums",
              winner ? "text-[22px] text-primary" : "text-lg text-highlight",
            )}
          >
            {formatPoints(entry.points)}
          </span>
        </div>
      </div>
    </li>
  );
}

/** A place nobody holds yet: the plinth's shape, and no name or score. */
function EmptyPlinth({ place }: Readonly<{ place: 1 | 2 | 3 }>) {
  const winner = place === 1;

  return (
    <li
      aria-hidden
      data-empty-place={place}
      className={cn(
        "relative isolate flex w-[30%] max-w-46 flex-col items-center opacity-50",
        PLACE_ORDER[place],
      )}
    >
      <Ground winner={winner} />
      {/* The winner's column is taller by its bottom padding, not by a fixed
          height that would have to agree with its neighbours' (node 1680:10022). */}
      <div
        className={cn(
          "relative flex w-full flex-col items-center",
          winner ? "pb-10" : "pb-2.5",
        )}
      >
        <span
          className={cn(
            "mt-3.5 rounded-full border-[3px] border-dashed border-muted-foreground/40",
            winner ? "size-20 sm:size-24" : "size-14 sm:size-18",
          )}
        />
        <span className="mt-4 text-sm font-semibold text-muted-foreground">
          —
        </span>
        <span className="mt-4 flex size-7 items-center justify-center rounded-full bg-muted text-sm font-extrabold text-muted-foreground">
          {place}
        </span>
        <div className="mt-3 w-[90%] rounded-[12px] border px-1 py-3.5 text-center">
          <span className="text-lg font-bold text-muted-foreground">—</span>
        </div>
      </div>
    </li>
  );
}

/**
 * The tinted panel each column stands on. Sized by `inset`, so it is exactly as
 * tall as its column; the winner's column is taller, so the winner's ground is.
 */
function Ground({ winner }: Readonly<{ winner: boolean }>) {
  return (
    <div
      aria-hidden
      className={cn(
        "absolute inset-x-0 bottom-0 top-0 rounded-t-[54px] bg-linear-to-b opacity-60",
        winner
          ? "from-primary/30 to-primary/5"
          : "from-highlight/25 to-highlight/5",
      )}
    />
  );
}

/** The design's "YOU" tag, beside the visitor's own name. */
function YouMarker() {
  return (
    <span className="shrink-0 rounded-[4px] bg-primary px-1.5 py-0.5 text-[10px] leading-none font-bold text-primary-foreground">
      YOU
    </span>
  );
}
