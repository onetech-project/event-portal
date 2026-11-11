import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { Leaderboard, Standing } from "@/types/points/admin";

vi.mock("@/services/points/adjust-visitor-points", () => ({
  adjustVisitorPoints: vi.fn(async () => ({ status: "success" })),
}));

const resetVisitorUsername = vi.fn();
const refresh = vi.fn();

vi.mock("@/services/points/reset-username", () => ({
  resetVisitorUsername: (...args: unknown[]) => resetVisitorUsername(...args),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/leaderboard",
  // The route's own parameters, read by the staff workspace hooks. An omitted
  // export is a module that will not load, not a value that is undefined.
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }),
}));

const { LeaderboardTable } = await import("./leaderboard-table");

afterEach(cleanup);
beforeEach(() => {
  resetVisitorUsername.mockReset().mockResolvedValue({ status: "success" });
  refresh.mockReset();
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

function standing(
  rank: number,
  handle: string,
  points: string,
  chosen = false,
): Standing {
  return {
    rank,
    username: handle,
    username_is_default: !chosen,
    email: `${handle}@example.com`,
    points,
    // The ALL-TIME total, which the adjust dialog caps deductions against
    // (FR-110, FR-223). Defaulted to the window figure here: the two agree
    // until a window is set, and no test in this file sets one.
    balance: points,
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
  standing(4, "manjo_04812345", "12050"),
  standing(5, "manjo_77120099", "9800"),
  standing(6, "manjo_31005522", "7400"),
];

/** One row whose visitor CHOSE their name — the only kind US7 can reset. */
const CHOSEN = [standing(4, "Arjuna", "12050", true)];

describe("LeaderboardTable", () => {
  it("shows each competitor's rank, handle, address and points", async () => {
    render(
      <LeaderboardTable leaderboard={board(ROWS)} searching={false} query="" />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).getByText("#4")).toBeInTheDocument();
    expect(within(table).getByText("manjo_04812345")).toBeInTheDocument();
    expect(
      within(table).getByText("manjo_04812345@example.com"),
    ).toBeInTheDocument();
    expect(within(table).getByText("12,050")).toBeInTheDocument();
  });

  // Spec 029 FR-008, clarified 2026-09-17: an admitted visitor who has earned
  // nothing is a row staff can find and credit, not a gap in the table.
  it("lists a participant on zero points as 0", async () => {
    render(
      <LeaderboardTable
        leaderboard={board([standing(4, "manjo_00000001", "0")])}
        searching={false}
        query=""
      />,
    );

    const table = await screen.findByRole("table");
    const row = within(table).getByText("manjo_00000001").closest("tr");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("0")).toBeInTheDocument();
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
      within(table).getAllByText("manjo_04812345@example.com"),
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

  it("opens the adjust dialog from a row's actions menu (FR-223)", async () => {
    /*
      THE ROW MENU IS PROVEN HERE, not in the acceptance suite.

      The table starts at #4 — the first three are on the podium — so driving
      this in a browser needs FOUR ticket-holding visitors on one event, and
      `/admin/points/adjust` refuses an address holding no ticket (FR-114), so
      they cannot be seeded cheaply. This tier renders standings directly.

      The menu and the podium's pencil open the SAME dialog component, and
      `event-admin.spec.ts` drives that component end to end through the pencil.
    */
    const user = userEvent.setup();
    render(
      <LeaderboardTable leaderboard={board(ROWS)} searching={false} query="" />,
    );

    // NAMES THE VISITOR: a page of these announces itself identically to a
    // screen reader otherwise.
    const menu = await screen.findByRole("button", {
      name: /actions for manjo_04812345/i,
    });
    await user.click(menu);
    await user.click(screen.getByRole("menuitem", { name: /adjust points/i }));

    expect(await screen.findByText(/edit visitor points/i)).toBeTruthy();
    // And it is about the visitor whose row was used.
    expect(screen.getAllByText("manjo_04812345").length).toBeGreaterThan(0);
  });

  it("offers no reset for a name the visitor never chose (FR-041)", async () => {
    /*
      THE ASSERTION THIS PAIR EXISTS FOR.

      A reset RESTORES the automatic `{prefix}_########` handle. Offered on a
      row that already carries one, it is a control that appears to do something
      and does nothing — and the admin who presses it on a genuinely offensive
      DEFAULT name learns nothing about why the name is still there.
    */
    const user = userEvent.setup();
    render(
      <LeaderboardTable leaderboard={board(ROWS)} searching={false} query="" />,
    );

    await user.click(
      await screen.findByRole("button", {
        name: /actions for manjo_04812345/i,
      }),
    );

    expect(
      screen.getByRole("menuitem", { name: /adjust points/i }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("menuitem", { name: /reset username/i }),
    ).toBeNull();
  });

  it("asks before it takes a chosen name away", async () => {
    const user = userEvent.setup();
    render(
      <LeaderboardTable
        leaderboard={board(CHOSEN)}
        searching={false}
        query=""
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: /actions for Arjuna/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: /reset username/i }));

    const dialog = await screen.findByRole("dialog");
    // The name being taken away is IN the question: this is the one screen on
    // which an admin can tell the reported name from the row above it.
    expect(dialog.textContent).toContain("Arjuna");
    expect(dialog.textContent).toContain("automatic handle");
    expect(resetVisitorUsername).not.toHaveBeenCalled();
  });

  it("resets on the admin's own event and refetches the board", async () => {
    const user = userEvent.setup();
    render(
      <LeaderboardTable
        leaderboard={board(CHOSEN)}
        searching={false}
        query=""
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: /actions for Arjuna/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: /reset username/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /yes, reset it/i }),
    );

    // The Admin's event comes from their credential, never from the page.
    expect(resetVisitorUsername).toHaveBeenCalledWith(
      { workspace: "admin" },
      "Arjuna@example.com",
    );
    // The handle moves on the podium, in this table and on the visitor's own
    // screen; all three are server reads.
    expect(refresh).toHaveBeenCalled();
  });

  it("toasts a refusal and refetches nothing", async () => {
    resetVisitorUsername.mockResolvedValue({
      status: "error",
      message: "Email address not registered.",
    });
    const user = userEvent.setup();
    render(
      <>
        <LeaderboardTable
          leaderboard={board(CHOSEN)}
          searching={false}
          query=""
        />
        <Toaster />
      </>,
    );

    await user.click(
      await screen.findByRole("button", { name: /actions for Arjuna/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: /reset username/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /yes, reset it/i }),
    );

    expect(
      await screen.findByText("Email address not registered."),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("toasts a refusal that carries only a field error (FR-016b)", async () => {
    // No message, and a name nothing here renders. This read the message alone
    // and showed nothing beside a board that had not changed. `rendered: []`
    // means every sentence, field errors included, is toasted rather than
    // placed (amended 2026-09-24).
    resetVisitorUsername.mockResolvedValue({
      status: "error",
      fieldErrors: { event_id: "That visitor is not at this event." },
    });
    const user = userEvent.setup();
    render(
      <>
        <LeaderboardTable
          leaderboard={board(CHOSEN)}
          searching={false}
          query=""
        />
        <Toaster />
      </>,
    );

    await user.click(
      await screen.findByRole("button", { name: /actions for Arjuna/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: /reset username/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /yes, reset it/i }),
    );

    expect(
      await screen.findByText("That visitor is not at this event."),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});
