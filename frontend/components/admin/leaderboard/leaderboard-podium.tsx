import { Crown, ShieldHalf } from "lucide-react";

import { useRankTransition, type RankMove } from "@/hooks/useRankTransition";
import { initialsOf } from "@/lib/points/visitor-name";
import type { Standing } from "@/types/points/admin";

/**
 * The top three, on a podium (design nodes 1109-7764, 1568-30759).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FIRST PLACE WEARS THE EVENT'S COLOUR. SECOND AND THIRD DO NOT.
 *
 * The winner's plinth, ring, badge and score are all `--primary`, which the
 * event's own palette replaces at runtime (`BrandedWorkspace`) and which falls
 * back to the design's crimson when no colour is set. Second and third use
 * `--highlight`, a fixed cyan, precisely so the ordering survives whatever
 * colour an organiser picks: if all three took the brand, the podium would say
 * nothing that the numbers underneath do not.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## Each plinth stands on its own ground
 *
 * A tinted gradient panel with a wide rounded top (node 1568:30872) — the piece
 * that was missing, and the reason the podium used to look like three cards
 * floating on the page rather than a podium. It is behind the content and does
 * not size it: the winner's is taller because the winner's column is.
 *
 * ## The badge OVERLAPS the avatar, and that is why it is absolute
 *
 * First place is crowned; second and third carry a shield (nodes 1568:30887,
 * 1568:30923). Both sit at the top of the column and are pulled down over the
 * avatar ring, so the ring appears to pass behind them. In flow they would push
 * the avatar down instead and the intersection would not happen.
 *
 * Arranged 2-1-3, not 1-2-3. The centre is the tallest and reads first; a
 * left-to-right ranking would put the winner in the corner.
 *
 * It takes WHATEVER it has, up to three.
 *
 * It used to hide itself below three competitors, on the reasoning that a
 * podium with an empty plinth shows more furniture than result. That was wrong
 * for the case it actually matters in: early in an event there are one or two
 * scorers and the podium is the whole screen, so hiding it left the page
 * looking broken. With the table starting at #4, hiding the podium would also
 * mean the leader appeared NOWHERE.
 *
 * Nothing is invented to fill the gaps — two competitors get two plinths.
 */
export function LeaderboardPodium({
  standings,
}: Readonly<{ standings: Standing[] }>) {
  const top = standings.slice(0, 3);
  // Called BEFORE the early return, because hooks cannot be conditional. It
  // costs nothing on an empty podium — an empty ranking produces no moves.
  const { moves } = useRankTransition(top);
  if (top.length === 0) return null;

  return (
    <ol
      // A LIST, and ordered 1-2-3 in the DOM regardless of where each sits on
      // screen. `order-*` moves the winner to the middle visually; a screen
      // reader and the tab sequence still get the actual ranking.
      aria-label="Top three"
      className="mx-auto flex w-full max-w-[600px] items-end justify-center gap-3 sm:gap-6"
    >
      {top.map((standing, index) => (
        <Plinth
          key={standing.email}
          standing={standing}
          move={moves.get(standing.email) ?? "still"}
          place={(index + 1) as 1 | 2 | 3}
          // The winner to the CENTRE, second to its left, third to its right.
          // Written as an order class rather than by reordering the array,
          // because the array order is what a screen reader reads.
          className={PLACE_ORDER[index]}
        />
      ))}
    </ol>
  );
}

/**
 * How each plinth arrives, by what the diff said about it.
 *
 * `entered` is the promotion case: a competitor who was in the TABLE a moment
 * ago and is now on the podium, so they rise into place from below.
 */
const PODIUM_MOTION: Record<RankMove, string> = {
  still: "",
  up: "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-4 motion-safe:duration-500",
  down: "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-4 motion-safe:duration-500",
  entered:
    "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-8 motion-safe:duration-700",
  // A plinth cannot render while being gone; listed so the map is total and a
  // new RankMove cannot be added without deciding what the podium does with it.
  left: "",
};

/** Where each place sits on screen: 2nd, 1st, 3rd — tallest in the middle. */
const PLACE_ORDER = ["order-2", "order-1", "order-3"] as const;

/**
 * One competitor's column. The winner's is taller, wider and crowned.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY COLOUR IS A TOKEN. THE FIRST VERSION HARDCODED `text-white` AND
 * `bg-white/20`, TAKEN STRAIGHT FROM THE DESIGN — WHICH IS DARK-ONLY.
 *
 * Staff surfaces default to dark but carry a light switch (FR-167), and in
 * light theme the initials and the competitor's name came out white on white:
 * present, laid out correctly, and completely unreadable. The design cannot
 * answer for that case because it does not have one, so the tokens do —
 * `text-foreground` is legible against `--background` in both by definition.
 *
 * The RING and the SCORE colours are already `--primary`/`--highlight`, which
 * read on either ground, so those were never the problem.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function Plinth({
  standing,
  place,
  className,
  move,
}: Readonly<{
  standing: Standing;
  place: 1 | 2 | 3;
  className: string;
  move: RankMove;
}>) {
  const winner = place === 1;

  return (
    <li
      // `isolate` creates the stacking context the ground below depends on.
      //
      // PODIUM CHOREOGRAPHY (spec 027 FR-177). A place that CLIMBED fades in
      // moving up; a place that was displaced fades out moving down; a place
      // arriving from the table below fades in from underneath. `still` gets no
      // class at all, so a quiet podium never animates.
      //
      // `motion-safe:` throughout — somebody who has asked their system for
      // reduced motion gets the new ranking without the movement.
      className={`relative isolate flex w-[30%] max-w-[184px] flex-col items-center ${PODIUM_MOTION[move]} ${className}`}
    >
      {/*
        The ground (design node 1109:7946 / 1109:7964) — a tinted gradient panel
        with a wide rounded top, which is what makes this read as a podium
        rather than three cards floating on the page.

        ─────────────────────────────────────────────────────────────────────
        NO NEGATIVE Z-INDEX. THE FIRST VERSION USED `-z-10` AND WAS INVISIBLE.

        `position: relative` with `z-index: auto` does NOT create a stacking
        context, so a `-z-10` child is not placed behind its parent — it
        escapes to the nearest ancestor that IS one and paints behind that
        subtree's background. The page ground covered it completely, and the
        panel rendered every time while being impossible to see.

        Instead the li ISOLATES (creating the stacking context the old code
        assumed it had), this panel paints first, and the content below is
        `relative` so it paints after. Painting order does the layering; no
        z-index is needed at all.
        ─────────────────────────────────────────────────────────────────────

        Sized by `inset` rather than a fixed height, so the panel is exactly as
        tall as the column it stands under and the two cannot drift apart when
        a name wraps.
      */}
      <div
        aria-hidden
        className={
          winner
            ? "absolute inset-x-0 bottom-0 top-5 rounded-t-[54px] bg-linear-to-b from-primary/25 to-primary/[0.04] opacity-60"
            : "absolute inset-x-0 bottom-0 top-3 rounded-t-[54px] bg-linear-to-b from-highlight/25 to-highlight/[0.04] opacity-60"
        }
      />

      <div className="relative flex w-full flex-col items-center">
        {/*
        The avatar and its badge, in one positioned box. The badge is pulled
        UP out of it (`-top-*`) so it overlaps the ring — node 1568:30887 puts
        the shield's baseline inside the avatar's bounds.
      */}
        <div className="relative">
          <span
            aria-hidden
            className={
              winner
                ? "flex size-20 items-center justify-center rounded-full border-[3px] border-primary bg-foreground/10 text-[28px] font-bold uppercase text-foreground shadow-[0_10px_20px_color-mix(in_srgb,var(--primary)_40%,transparent)] sm:size-24 sm:text-[32px]"
                : "flex size-14 items-center justify-center rounded-full border-[3px] border-highlight bg-foreground/10 text-base font-bold uppercase text-foreground shadow-[0_10px_20px_color-mix(in_srgb,var(--highlight)_25%,transparent)] sm:size-[72px] sm:text-xl"
            }
          >
            {initialsOf(standing.username || standing.email)}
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

        <span className="mt-4 max-w-full truncate text-center text-sm font-semibold text-foreground sm:text-base">
          {standing.username || standing.email}
        </span>

        <span
          aria-hidden
          className={
            winner
              ? "mt-4 flex size-7 items-center justify-center rounded-full bg-primary text-sm font-extrabold text-primary-foreground"
              : "mt-4 flex size-7 items-center justify-center rounded-full bg-highlight text-sm font-extrabold text-black"
          }
        >
          {place}
        </span>

        {/*
        The score card. The plinth's own gradient is the panel behind the whole
        column now, so this is just the card — the winner's extra height comes
        from padding rather than from a magic pixel value that has to agree with
        its neighbour's.
      */}
        <div
          className={
            winner
              ? "mt-3 w-full rounded-[12px] border border-primary/60 bg-linear-to-b from-primary/25 to-primary/5 px-1 pb-10 pt-3 text-center shadow-[0_8px_8px_rgba(0,0,0,0.5)]"
              : "mt-3 w-full rounded-[12px] border border-highlight/50 bg-linear-to-b from-highlight/20 to-highlight/5 px-1 pb-4 pt-3 text-center shadow-[0_8px_8px_rgba(0,0,0,0.5)]"
          }
        >
          <span
            className={
              winner
                ? "text-[22px] font-bold tabular-nums text-primary"
                : "text-lg font-bold tabular-nums text-highlight"
            }
          >
            {Number(standing.points).toLocaleString("en-US")}
          </span>
        </div>
      </div>
    </li>
  );
}
