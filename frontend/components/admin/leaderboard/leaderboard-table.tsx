"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { useRankTransition, type RankMove } from "@/hooks/useRankTransition";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { initialsOf } from "@/lib/points/visitor-name";
import type { Leaderboard, Standing } from "@/types/points/admin";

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
}: Readonly<{ leaderboard: Leaderboard; searching: boolean; query: string }>) {
  const empty = leaderboard.standings.length === 0;
  // The diff drives the row choreography below. Transport-agnostic (FR-178):
  // it compares two rankings and knows nothing about where they came from.
  const { moves } = useRankTransition(leaderboard.standings);

  return (
    <ServerDataTable
      columns={columns}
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
  // Up the table: rises into place, briefly lit.
  up: "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 motion-safe:duration-500 motion-safe:bg-primary/5",
  down: "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-3 motion-safe:duration-500",
  // New to this page — usually somebody displaced from the podium above.
  entered:
    "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-6 motion-safe:duration-700 motion-safe:bg-highlight/5",
  // A row PROMOTED to the podium leaves the table one short until the next
  // fetch (FR-177): it is gone from `standings`, so nothing renders for it and
  // no replacement is invented from a page the client does not hold.
  left: "",
};

const column = createColumnHelper<DataTableFeatures, Standing>();

const columns = column.columns([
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
]);
