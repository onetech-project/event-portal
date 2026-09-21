"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  AdjustPointsDialog,
  type AdjustTarget,
} from "@/components/admin/leaderboard/adjust-points-dialog";
import { MoreHorizontal, Pencil, UserX } from "lucide-react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createColumnHelper } from "@tanstack/react-table";

import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { useFormErrors } from "@/hooks/useFormErrors";
import { useRankTransition, type RankMove } from "@/hooks/useRankTransition";
import { useRowFlip } from "@/hooks/useRowFlip";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { initialsOf } from "@/lib/points/visitor-name";
import { resetVisitorUsername } from "@/services/points/reset-username";
import type { Leaderboard, Standing } from "@/types/points/admin";
import { useStaffEventSurface } from "@/hooks/useStaffEventSurface";

/**
 * The ranking below the podium (design node 1568:30925).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT STARTS AT #4, IN EVERY STATE, SEARCH INCLUDED (FR-172).
 *
 * The top three are on the podium and appear here under no circumstances. The
 * SERVER does that slice now, and it has to: with paging on the server, a
 * browser-side `slice(3)` would leave page one three rows short and the pager's
 * total would describe a different list from the one on screen.
 *
 * The accepted cost, stated in the clarification rather than discovered later:
 * a search matching only a podium competitor finds nothing here while that
 * person is visible directly above. The empty state below is what makes that
 * readable — it names the podium instead of reporting that nobody was found.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## Searched and paged by the API (FR-171, FR-174)
 *
 * `query`, `page` and `limit` live in the address and the server component
 * re-fetches. This component holds NO filter state; it renders the page it was
 * given. That is what makes a search shareable and what lets it reach rows the
 * browser never had.
 */
export function LeaderboardTable({
  leaderboard,
  searching,
  query,
}: Readonly<{
  leaderboard: Leaderboard;
  searching: boolean;
  query: string;
}>) {
  /*
    THE DIALOG IS OWNED HERE, not by `LeaderboardView` (FR-223).

    The view is a SERVER component — it reads the ranking and renders it. Hoisting
    this state there would need a `"use client"` on the whole composition, pulling
    the page's layout into the browser bundle to hold one boolean. The podium owns
    its own for the same reason. Two instances, at most one open, and the server
    component stays on the server (Principle X).
  */
  const [adjusting, setAdjusting] = useState<AdjustTarget>(null);

  /*
    THE VISITOR WHOSE NAME IS ABOUT TO GO (FR-041). Offered only where the
    visitor CHOSE the name — `username_is_default === false` — because an
    automatic `{prefix}_########` is what a reset produces, so resetting one
    would be a control that visibly does nothing.

    The reset is what US7 exists for: a name on a public board that the venue
    cannot leave up. It is destructive in the sense that matters — somebody
    loses the name they picked — so it asks first, like every other undo on the
    console (FR-185).
  */
  const [resetting, setResetting] = useState<Standing | null>(null);
  /*
    WHY A RESET WAS REFUSED, IN FULL (FR-016b). This read the message alone,
    so a refusal carrying only field errors left the board looking unchanged
    with nothing to say why. The menu item is not an input: no name is rendered.
  */
  // Which console is resetting, from the address (spec 030 FR-029). It was
  // the literal `{ workspace: "admin" }` until then, which is the same value
  // this screen's own URL states.
  const surface = useStaffEventSurface();
  const refusal = useFormErrors({ rendered: [] });
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const reset = (row: Standing) => {
    refusal.clear();
    startTransition(async () => {
      const result = await resetVisitorUsername(surface, row.email);
      setResetting(null);
      if (result.status === "error") {
        // The API's own sentences. An invented reassurance here would hide a
        // reset that did not happen behind a board that looks unchanged
        // because it IS unchanged.
        refusal.apply(result);
        return;
      }
      // The board is a server read: the handle moves on the podium, in this
      // table and on the visitor's own screen. Refetching is how the three
      // stay agreed.
      router.refresh();
    });
  };

  const empty = leaderboard.standings.length === 0;
  // The diff drives the row choreography below. Transport-agnostic (FR-178):
  // it compares two rankings and knows nothing about where they came from.
  const { moves, signature } = useRankTransition(
    leaderboard.standings.map((row) => ({ key: row.email, rank: row.rank })),
  );
  /*
    THE SAME ANIMATION THE VENUE SCREEN PLAYS (clarified 2026-09-16).

    This table faded a moved row in where it landed; the visitor board now makes
    the row TRAVEL. One hook does it for both, so an overtake looks the same on
    the console as on the board behind the stage — the same reason
    `useRankTransition` is transport-agnostic and the podium is shared.
  */
  const flip = useRowFlip(signature);

  return (
    <>
      <FormErrorAlert errors={refusal.unplaced} />
      <ServerDataTable
        columns={columns({ onAdjust: setAdjusting, onReset: setResetting })}
        page={{
          items: leaderboard.standings,
          page: leaderboard.page,
          limit: leaderboard.limit,
          total: leaderboard.total,
          total_pages: leaderboard.total_pages,
        }}
        /*
        THE SEARCH BOX ALONE (node 1109-7764, FR-183).

        No title and no description: the board already carries its heading and
        its podium above this card, so a second title inside it would name the
        same thing twice.
      */
        header={
          <SearchParamInput
            name="query"
            placeholder="Search by username or email"
            value={query}
            className="w-full"
          />
        }
        rowClassName={(row) => ROW_MOTION[moves.get(row.email) ?? "still"]}
        rowRef={(row) => flip.register(row.email)}
        emptyContent={
          empty ? (
            searching ? (
              /*
              NOT "no results". The top three are excluded from this table, so a
              search for the runner-up legitimately matches nothing here while
              they are on the podium above — and an admin told "no visitor
              found" would reasonably conclude that person is not competing.
            */
              <>
                Nobody below the top three matches that search.
                <br />
                <span className="text-xs">
                  The first three places are on the podium above.
                </span>
              </>
            ) : (
              "Only the top three have scored so far."
            )
          ) : undefined
        }
      />
      <AdjustPointsDialog
        // Keyed by visitor: a new target is a new instance with empty boxes.
        key={adjusting?.email ?? "none"}
        target={adjusting}
        onClose={() => setAdjusting(null)}
      />
      <ConfirmDestructiveDialog
        open={resetting !== null}
        title="Reset this username?"
        description={
          <>
            <span className="font-medium text-foreground">
              {resetting?.username}
            </span>{" "}
            goes back to the automatic handle issued with their ticket. They can
            choose a new one afterwards, and the old name is not reserved.
          </>
        }
        confirmLabel="Yes, reset it"
        pendingLabel="Resetting…"
        pending={pending}
        onConfirm={() => {
          if (resetting) reset(resetting);
        }}
        onCancel={() => setResetting(null)}
      />
    </>
  );
}

/**
 * How a row that moved arrives (spec 027 FR-177).
 *
 * The sequence the design asks for — highlight, lift, then travel, with the
 * rest of the list closing up behind — is expressed as ONE animation per row
 * rather than a hand-run timeline: the rows are re-rendered in their new order
 * by the server, so what is left to show is where each one CAME FROM. A
 * JavaScript timeline would have to hold the old order on screen while playing,
 * which means the table would be showing a ranking that is no longer true.
 *
 * `motion-safe:` throughout, so a reader who has asked their system for reduced
 * motion gets the new ranking without the movement.
 */
const ROW_MOTION: Record<RankMove, string> = {
  still: "",
  // The TRAVEL is `useRowFlip`'s (clarified 2026-09-16); what stays here is the
  // brief light on a row that climbed, which says which way it went once it has
  // stopped moving.
  up: "motion-safe:bg-primary/5",
  down: "",
  // New to this page — usually somebody displaced from the podium above.
  entered:
    "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-6 motion-safe:duration-700 motion-safe:bg-highlight/5",
  // A row PROMOTED to the podium leaves the table one short until the next
  // fetch (FR-177): it is gone from `standings`, so nothing renders for it and
  // no replacement is invented from a page the client does not hold.
  left: "",
};

const column = createColumnHelper<DataTableFeatures, Standing>();

/*
  Built by a FUNCTION rather than at module scope: the row action needs the
  caller's handler, and a module-scope definition has no way to reach it. Same
  reason `booth-activity-table` and `tenant-sales-table` do it.
*/
const columns = ({
  onAdjust,
  onReset,
}: {
  onAdjust: (target: NonNullable<AdjustTarget>) => void;
  /** ASKS. The reset itself happens once the dialog is confirmed. */
  onReset: (row: Standing) => void;
}) =>
  column.columns([
    column.accessor("rank", {
      header: "Rank",
      // Sorting is the RANKING's, and it is not the reader's to change: the order
      // is the product. (@tanstack/react-table 9.2.4 also does not sort — the row
      // model never reorders — so an enabled control would be a lie twice over.)
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-foreground">
          #{row.original.rank}
        </span>
      ),
    }),
    column.accessor("username", {
      header: "Username",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary"
          >
            {initialsOf(row.original.username || row.original.email)}
          </span>
          <span className="truncate font-medium">{row.original.username}</span>
        </span>
      ),
    }),
    column.accessor("email", {
      header: "Email",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground">
          {row.original.email}
        </span>
      ),
    }),
    column.accessor("points", {
      header: "Points",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-primary">
          {Number(row.original.points).toLocaleString("en-US")}
        </span>
      ),
    }),
    column.display({
      id: "actions",
      // FROZEN against the horizontal scroll (FR-257): these rows carry more
      // columns than a narrow window fits, so the controls are the first thing
      // to scroll out of reach on the surface where they are most used.
      meta: { frozen: true },
      header: "",
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={(props) => (
              <Button
                variant="ghost"
                size="icon"
                // NAMES THE VISITOR. A page of these announces itself identically
                // to a screen reader otherwise, and the one thing a reader must be
                // sure of before opening it is whose points are about to move.
                aria-label={`Actions for ${row.original.username || row.original.email}`}
                {...props}
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </Button>
            )}
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              className="w-fit whitespace-nowrap"
              onClick={() =>
                onAdjust({
                  email: row.original.email,
                  username: row.original.username,
                  // The BALANCE, not the row's in-window figure (revised
                  // 2026-09-11): the number the dialog shows has to be the one
                  // the deduction cap measures against, or an admin is refused
                  // an amount the screen accepted.
                  points: row.original.balance,
                })
              }
            >
              <Pencil aria-hidden className="size-4" />
              Adjust points
            </DropdownMenuItem>
            {/*
              ONLY FOR A NAME THE VISITOR CHOSE (FR-041). A default name is what
              the reset restores, so offering it on one is a control that does
              nothing — and the payload says which is which, so this does not
              have to guess from the shape of the string.
            */}
            {row.original.username_is_default ? null : (
              <DropdownMenuItem
                className="w-fit whitespace-nowrap"
                onClick={() => onReset(row.original)}
              >
                <UserX aria-hidden className="size-4" />
                Reset username
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    }),
  ]);
