import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Leaderboard, Standing } from "@/types/points/admin";

mock.module("next/navigation", () => ({
  usePathname: () => "/admin/leaderboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: mock(), replace: mock() }),
}));

const { LeaderboardTable } = await import("./leaderboard-table");

afterEach(cleanup);

function standing(rank: number, handle: string, points: string): Standing {
  return {
    rank,
    username: handle,
    email: `${handle}@example.com`,
    points,
    last_at: "2026-09-03T10:00:00Z",
  };
}

/*
 * The rows are the ones the SERVER already chose (FR-171, FR-174).
 *
 * This fixture therefore starts at #4: the top three are on the podium and the
 * server excludes them from the page (FR-172). A fixture that included them
 * would be describing a response the API cannot produce.
 */
function board(standings: Standing[], over = 12): Leaderboard {
  return {
    podium: [],
    standings,
    page: 1,
    limit: 20,
    total: over,
    total_pages: Math.ceil(over / 20),
    from: null,
    to: null,
  };
}

const ROWS = [
  standing(4, "jive_04812345", "12050"),
  standing(5, "jive_77120099", "9800"),
  standing(6, "jive_31005522", "7400"),
];

describe("LeaderboardTable", () => {
  it("shows each competitor's rank, handle, address and points", async () => {
    render(
      <LeaderboardTable leaderboard={board(ROWS)} searching={false} query="" />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).getByText("#4")).toBeInTheDocument();
    expect(within(table).getByText("jive_04812345")).toBeInTheDocument();
    expect(
      within(table).getByText("jive_04812345@example.com"),
    ).toBeInTheDocument();
    expect(within(table).getByText("12,050")).toBeInTheDocument();
  });

  it("starts at #4 — the podium's three never appear here", async () => {
    // FR-172. The server does the slice; this asserts the screen does not put
    // them back, which a client-side "show everything" regression would.
    render(
      <LeaderboardTable leaderboard={board(ROWS)} searching={false} query="" />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).queryByText("#1")).toBeNull();
    expect(within(table).queryByText("#2")).toBeNull();
    expect(within(table).queryByText("#3")).toBeNull();
  });

  it("shows the HANDLE, never a name derived from the address", async () => {
    // FR-169: the handle exists so the leaderboard need not show an address.
    // The screen used to derive one from the email's local part, which leaks
    // the very thing the handle replaces.
    render(
      <LeaderboardTable leaderboard={board(ROWS)} searching={false} query="" />,
    );

    const table = await screen.findByRole("table");
    // The address appears exactly once — in the Email column — and not as a
    // display name in the Username column.
    expect(
      within(table).getAllByText("jive_04812345@example.com"),
    ).toHaveLength(1);
  });

  it("explains an empty search by naming the podium", async () => {
    /*
      NOT "no results", and this is the whole reason the empty state is a prop.

      The top three are excluded from this table, so a search for the runner-up
      matches nothing HERE while they are visible on the podium above. Told "no
      results", an admin would reasonably conclude that person is not competing
      — which is false, and the accepted cost of FR-172 only stays acceptable
      because the screen explains it.
    */
    render(
      <LeaderboardTable leaderboard={board([], 0)} searching query="ada" />,
    );

    expect(
      await screen.findByText(/nobody below the top three matches/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/podium above/i)).toBeInTheDocument();
    expect(screen.queryByText("No results.")).toBeNull();
  });

  it("says something different when nobody has scored past the top three", async () => {
    // An early event, not a failed search. Same empty table, different fact —
    // and telling an operator "no match" when they searched for nothing would
    // send them looking for a filter they never set.
    render(
      <LeaderboardTable
        leaderboard={board([], 0)}
        searching={false}
        query=""
      />,
    );

    expect(
      await screen.findByText(/only the top three have scored/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/matches that search/i)).toBeNull();
  });

  it("reports the page the server served, not a count of the rows on screen", async () => {
    // Server-side paging (FR-174): three rows are shown out of fifty. A pager
    // built from `data.length` would say "1 to 3 of 3" and hide the other 47.
    render(
      <LeaderboardTable
        leaderboard={board(ROWS, 50)}
        searching={false}
        query=""
      />,
    );

    expect(await screen.findByText(/of 50 entries/i)).toBeInTheDocument();
  });
});
