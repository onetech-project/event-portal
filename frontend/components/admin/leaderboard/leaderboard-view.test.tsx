import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Leaderboard, Standing } from "@/types/points/admin";

// Where the screen is mounted. The Admin's board by default; the Super Admin
// tests move it to one event's board, which is how the islands learn the event.
const at = vi.hoisted(() => ({
  pathname: "/admin/leaderboard",
  params: {} as Record<string, string>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => at.pathname,
  // The route's own parameters, read by the staff workspace hooks. An omitted
  // export is a module that will not load, not a value that is undefined.
  useParams: () => at.params,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/admin/leaderboard", () => ({
  setLeaderboardWindow: vi.fn(),
}));

/*
  jsdom has no EventSource, and the podium is a live component now.

  Stubbed rather than left to the hook's own guard: the guard exists for
  webviews that genuinely lack the API, and letting these tests fall through it
  would mean they silently stopped exercising the subscription at all.
*/
let opened = false;
function FakeEventSourceOpened() {
  return opened;
}

class StubEventSource {
  static last: StubEventSource | null = null;
  constructor(readonly url: string) {
    opened = true;
    StubEventSource.last = this;
  }
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  close() {
    this.closed = true;
  }
}
// @ts-expect-error — the hook only needs this shape.
globalThis.EventSource = StubEventSource;

const { LeaderboardView } = await import("./leaderboard-view");

afterEach(() => {
  cleanup();
  at.pathname = "/admin/leaderboard";
  at.params = {};
  StubEventSource.last = null;
});

function standing(rank: number, handle: string, points: string): Standing {
  return {
    rank,
    username: handle,
    username_is_default: true,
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
 * The podium and the table arrive as SEPARATE lists now (FR-172), because the
 * server does the split: the podium is never narrowed by a search and the table
 * always starts at #4. A fixture that handed one list to both would be
 * describing a response the API cannot produce.
 */
function board(podium: Standing[], standings: Standing[] = []): Leaderboard {
  return {
    podium,
    standings,
    page: 1,
    limit: 20,
    total: standings.length,
    total_pages: standings.length > 0 ? 1 : 0,
    from: null,
    to: null,
  };
}

/**
 * The "Open Leaderboard" anchor, or null.
 *
 * Found by its TEXT and walked up to the anchor, not by the link role: the
 * shared Button stamps `role="button"` on whatever it renders, so the anchor
 * does not announce itself as a link.
 */
function publicLink(): HTMLAnchorElement | null {
  return (
    screen.queryByText(/open leaderboard/i)?.closest<HTMLAnchorElement>("a") ??
    null
  );
}

const PODIUM = [
  standing(1, "dot_mod", "24180"),
  standing(2, "ox_va", "19820"),
  standing(3, "geek_vape", "18400"),
];
const TABLE = [standing(4, "smok_tech", "12050")];

describe("LeaderboardView", () => {
  /**
   * Each competitor appears ONCE: the top three on the podium, the rest in the
   * table (design node 1568-30759). The winner showing up in both was the
   * previous arrangement and read as a duplicate row.
   */
  it("puts the top three on the podium and everyone else in the table", async () => {
    render(<LeaderboardView leaderboard={board(PODIUM, TABLE)} query="" />);

    expect(
      screen.getByRole("list", { name: /top three/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("dot_mod")).toHaveLength(1);

    const table = await screen.findByRole("table");
    expect(
      within(table).getByText("smok_tech@example.com"),
    ).toBeInTheDocument();
    expect(within(table).queryByText("dot_mod")).toBeNull();
  });

  /**
   * FR-133. The commonest state before an event opens, and by far the easiest
   * to render as a broken table instead — so it is a sentence, and the podium
   * and table stay away entirely rather than showing empty furniture.
   */
  it("renders an explicit empty state, not a blank table", () => {
    render(<LeaderboardView leaderboard={board([])} query="" />);

    expect(screen.getByText(/nobody has scored yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("list", { name: /top three/i })).toBeNull();
  });

  /** The duration is always reachable, including before anyone has scored. */
  it("offers the duration control whether or not anyone has scored", () => {
    const { unmount } = render(
      <LeaderboardView leaderboard={board([])} query="" />,
    );
    expect(
      screen.getByRole("button", { name: /set event time/i }),
    ).toBeInTheDocument();
    unmount();

    render(<LeaderboardView leaderboard={board(PODIUM, TABLE)} query="" />);
    expect(
      screen.getByRole("button", { name: /set event time/i }),
    ).toBeInTheDocument();
  });

  /**
   * A negative total is real: an admin adjustment is unrestricted, so a visitor
   * can end below zero and the ranking must show it rather than clamping.
   *
   * Asserted on the PODIUM, which is where a lone competitor now appears.
   */
  it("shows a negative total", async () => {
    render(
      <LeaderboardView
        leaderboard={board([standing(1, "owed_00000001", "-40")])}
        query=""
      />,
    );

    expect(await screen.findByText("-40")).toBeInTheDocument();
  });

  /**
   * A search that matched nothing must NOT replace the whole screen (FR-172).
   *
   * The podium and the search box have to stay visible for the operator to
   * correct themselves — and the person they searched for may well be ON the
   * podium, which is exactly the case the table cannot show.
   */
  it("keeps the podium and the search box when a search matches nothing", async () => {
    render(<LeaderboardView leaderboard={board(PODIUM, [])} query="nobody" />);

    expect(
      screen.getByRole("list", { name: /top three/i }),
    ).toBeInTheDocument();
    // Named by its PLACEHOLDER: the box draws no label — the design gives it a
    // magnifier and a placeholder — and `SearchParamInput` names an unlabelled
    // box after what it tells you to type rather than after `query` (FR-183).
    expect(
      screen.getByRole("searchbox", { name: /search by username or email/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/nobody below the top three matches/i),
    ).toBeInTheDocument();
    // NOT the whole-screen empty state, which says something else entirely.
    expect(screen.queryByText(/nobody has scored yet/i)).toBeNull();
  });

  /**
   * The regression an acceptance run found, pinned here where it is cheap.
   *
   * `LiveLeaderboard` used to sit inside the non-empty branch, so a leaderboard
   * that started empty opened NO stream — and the minutes after an event opens,
   * when live updates matter most, were exactly when they did not work. The
   * first sale left the screen saying "nobody has scored yet" until somebody
   * reloaded.
   *
   * Asserted through the STREAM being opened rather than through markup,
   * because the component renders nothing while there is no podium — which is
   * correct, and is why the bug was invisible.
   */
  /*
    THE PUBLIC LINK. The Admin's page passes a slug and no status, and has
    always had the link whenever the slug was known — that is unchanged.
  */
  it("links the public board for the Admin's event, as it always has", () => {
    render(
      <LeaderboardView
        leaderboard={board(PODIUM)}
        query=""
        eventSlug="alpha-fest"
      />,
    );

    expect(publicLink()).toHaveAttribute(
      "href",
      "/events/alpha-fest/leaderboard?view=board",
    );
  });

  /**
   * The public board serves PUBLISHED events only, so for a draft or a
   * finished one the link would open a 404 in a new tab. A Super Admin reaches
   * those boards routinely: the picker lists every event.
   */
  it("links the public board only for a published event", () => {
    const { rerender } = render(
      <LeaderboardView
        leaderboard={board(PODIUM)}
        query=""
        eventSlug="alpha-fest"
        eventStatus="PUBLISHED"
      />,
    );
    expect(publicLink()).not.toBeNull();

    for (const status of ["DRAFT", "COMPLETED"] as const) {
      rerender(
        <LeaderboardView
          leaderboard={board(PODIUM)}
          query=""
          eventSlug="alpha-fest"
          eventStatus={status}
        />,
      );
      expect(
        publicLink(),
        `a ${status} event has no public board to open`,
      ).toBeNull();
    }
  });

  it("offers no public link when the event could not be read", () => {
    render(<LeaderboardView leaderboard={board(PODIUM)} query="" />);

    expect(publicLink()).toBeNull();
    // The duration is still reachable: the API refuses a bad one either way.
    expect(
      screen.getByRole("button", { name: /set event time/i }),
    ).toBeInTheDocument();
  });

  it("renders the event picker it is given, beside the controls", () => {
    render(
      <LeaderboardView
        leaderboard={board([])}
        query=""
        picker={<div data-testid="picker" />}
      />,
    );

    expect(screen.getByTestId("picker")).toBeInTheDocument();
  });

  /**
   * THE ISLANDS ARE KEYED BY EVENT. Switching events must start the podium
   * over: a podium the OLD event's stream pushed would otherwise stay on
   * screen over the new event's board until the new stream's first frame —
   * the last event's winners, shown as this one's.
   */
  it("starts the live podium over when the event changes", async () => {
    at.pathname = "/super-admin/leaderboard/e-1";
    at.params = { id: "e-1" };
    const { rerender } = render(
      <LeaderboardView leaderboard={board(PODIUM)} query="" eventId="e-1" />,
    );
    const first = StubEventSource.last;
    expect(first?.url).toBe("/api/super-admin/events/e-1/leaderboard/stream");

    first?.onmessage?.({
      data: JSON.stringify({ podium: [standing(1, "old_leader", "999")] }),
    });
    expect(await screen.findByText("old_leader")).toBeInTheDocument();

    at.pathname = "/super-admin/leaderboard/e-2";
    at.params = { id: "e-2" };
    rerender(
      <LeaderboardView
        leaderboard={board([standing(1, "new_leader", "10")])}
        query=""
        eventId="e-2"
      />,
    );

    expect(await screen.findByText("new_leader")).toBeInTheDocument();
    expect(screen.queryByText("old_leader")).toBeNull();
    expect(first?.closed).toBe(true);
    expect(StubEventSource.last?.url).toBe(
      "/api/super-admin/events/e-2/leaderboard/stream",
    );
  });

  it("opens the live stream even while nobody has scored", () => {
    render(<LeaderboardView leaderboard={board([])} query="" />);

    expect(screen.getByText(/nobody has scored yet/i)).toBeInTheDocument();
    expect(
      FakeEventSourceOpened(),
      "the empty state opened no stream, so the first sale would never arrive",
    ).toBe(true);
  });
});
