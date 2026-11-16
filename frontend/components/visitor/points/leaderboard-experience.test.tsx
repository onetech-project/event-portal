import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

import type {
  PublicBoard,
  PublicEntry,
  VisitorStanding,
} from "@/types/points/visitor";

/** A hand-rolled EventSource, so a test can push a frame at the board. */
class FakeEventSource {
  static last: FakeEventSource | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
}
// @ts-expect-error — the hook only needs this shape.
globalThis.EventSource = FakeEventSource;

/*
  All three exports, not just the one used: `mock.module` replaces the module
  for the whole test process, and a partial mock surfaces as "Export named
  'usePathname' not found" in a neighbouring file.
*/
const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/events/manjo-2026/leaderboard",
  useSearchParams: () => new URLSearchParams(),
}));

const forgetVisitor = vi.fn();
vi.mock("@/services/points/visitor/forget-visitor", () => ({
  forgetVisitor: (...args: unknown[]) => forgetVisitor(...args),
}));

const { INTRO_HOLD_MS, LeaderboardExperience } =
  await import("./leaderboard-experience");

function entries(count: number): PublicEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    entry_id: `entry-${index + 1}`,
    rank: index + 1,
    username: `Player_${String(index + 1).padStart(2, "0")}`,
    points: String((count - index) * 100),
  }));
}

function standing(overrides: Partial<VisitorStanding> = {}): VisitorStanding {
  return {
    entry_id: "entry-3",
    username: "Arjuna",
    username_is_default: false,
    points: "300",
    rank: 3,
    gap: { kind: "first", points: "200" },
    ends_at: "2026-10-01T00:00:00Z",
    mission: {
      state: "open",
      points_per_upload: "100",
      used_today: 0,
      daily_limit: 5,
      accounts: {
        follow_event: "manjo.expo",
        follow_platform: "manjoindonesia",
        platform_name: "Manjo",
      },
    },
    ...overrides,
  };
}

/** Renders inside a fresh query cache, as the application's provider does. */
function show(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

function board(count: number): PublicBoard {
  return {
    event: {
      id: "event-1",
      name: "MANJO 2026",
      slug: "manjo-2026",
      logo_url: "",
    },
    ends_at: "2026-10-01T00:00:00Z",
    mission: { points_per_upload: "100", enabled: true },
    entries: entries(count),
  };
}

/** Installs a `matchMedia` answering `reduce` as asked. */
function prefersReducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion: reduce"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

function totalOf(card: HTMLElement): HTMLElement {
  return within(card).getByRole("heading", { name: "YOUR TOTAL POINTS" })
    .parentElement as HTMLElement;
}

const fetchMock = vi.fn();

beforeEach(() => {
  replace.mockClear();
  // The address is changed SHALLOWLY (see the component): a navigation would
  // remount the experience and replay the intro.
  window.history.replaceState = replace as unknown as History["replaceState"];
  prefersReducedMotion(false);
  FakeEventSource.last = null;
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(standing({ points: "900" })), { status: 200 }),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LeaderboardExperience", () => {
  it("strips the parameter AGAIN when something puts it back", async () => {
    /*
      THE DEFECT THIS PINS, measured in a browser on 2026-09-16.

      A server action's response re-applies Next's own router state, which still
      holds the address the route was entered with — so `?view=board` came back
      the moment a visitor identified, and the next reload skipped the arrival.
      The acceptance scenario failed on a click, fifteen seconds and two stages
      away from the cause.

      A one-shot effect cannot see that: it has already run. This asserts the
      address is cleaned again after the parameter reappears.
    */
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        startOnBoard
      />,
    );
    expect(replace).toHaveBeenCalledTimes(1);

    // Something restores the query — `pushState` stands in for the router's own
    // re-sync, which is not reachable from a unit test.
    act(() => {
      window.history.pushState(
        null,
        "",
        "/events/manjo-2026/leaderboard?view=board",
      );
    });
    // …and any render afterwards puts it right.
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    fireEvent.click(screen.getByRole("button", { name: "COME JOIN US!" }));

    expect(replace).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenLastCalledWith(
      null,
      "",
      "/events/manjo-2026/leaderboard",
    );
  });

  // FR-003: returning from the mission page does not replay the arrival, and
  // the parameter that said so leaves the address.
  it("starts on the board for view=board, and strips it from the address", () => {
    vi.useFakeTimers();
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        startOnBoard
      />,
    );

    expect(
      screen.getByRole("heading", { name: "LEADERBOARD" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Welcome to")).toBeNull();
    expect(replace).toHaveBeenCalledWith(
      null,
      "",
      "/events/manjo-2026/leaderboard",
    );

    // And nothing later drags it back to the intro.
    act(() => {
      vi.advanceTimersByTime(INTRO_HOLD_MS * 2);
    });
    expect(
      screen.getByRole("heading", { name: "LEADERBOARD" }),
    ).toBeInTheDocument();
  });

  it("leaves the address alone on a fresh arrival", () => {
    show(<LeaderboardExperience initial={board(5)} slug="manjo-2026" />);

    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the podium for 1 to 3 and the list for 4 to 20", () => {
    show(
      <LeaderboardExperience
        initial={board(20)}
        slug="manjo-2026"
        startOnBoard
      />,
    );

    expect(screen.getByRole("list", { name: /top three/i })).toHaveTextContent(
      "Player_01",
    );
    const table = screen.getByRole("table", { name: "Standings" });
    expect(table).toHaveTextContent("Player_04");
    expect(table).toHaveTextContent("Player_20");
  });

  it("offers the way in to a visitor this device does not recognise", async () => {
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        startOnBoard
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "COME JOIN US!" }));

    expect(
      await screen.findByText("Welcome to the Manjo Challenge!"),
    ).toBeInTheDocument();
  });

  it("opens the dialog on arrival for identify=1, and strips it from the address", async () => {
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        startOnBoard
        openIdentify
      />,
    );

    expect(
      await screen.findByText("Welcome to the Manjo Challenge!"),
    ).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith(
      null,
      "",
      "/events/manjo-2026/leaderboard",
    );
  });

  it("shows a recognised visitor their chip, their card and the mission", () => {
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        initialStanding={standing()}
        startOnBoard
      />,
    );

    expect(screen.queryByRole("button", { name: "COME JOIN US!" })).toBeNull();
    expect(screen.getByText("Arjuna")).toBeInTheDocument();
    expect(screen.getByText("YOUR TOTAL POINTS")).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/events/manjo-2026/leaderboard/mission",
    );
    // The board marks their own place, and nobody else's.
    const podium = screen.getByRole("list", { name: /top three/i });
    expect(within(podium).getAllByText("YOU")).toHaveLength(1);
  });

  /*
    Research R9: rank and both gaps come from the STREAM's entries, so an
    overtake by somebody else moves the chip without `/me` being re-read.
  */
  it("re-derives the rank from the board rather than from the last read", async () => {
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        // Read as third; the board below has this entry fifth.
        initialStanding={standing({ entry_id: "entry-5", rank: 3 })}
        startOnBoard
      />,
    );

    await waitFor(() => expect(screen.getByText("Rank 5")).toBeInTheDocument());
    expect(screen.queryByText("Rank 3")).toBeNull();
  });

  /*
    OFF THE BOARD, which is what the re-read is FOR (FR-007): the twenty rows
    cannot carry a total for somebody absent from them, so `/me` is the only
    source and its result is what must reach the card. On-board it no longer is
    — since 2026-09-21 the live entry wins there, which is the point of the
    test above.
  */
  it("re-reads the standing only when a frame says the visitor's own entry moved", async () => {
    // The re-read answers for the SAME visitor, who is off the board here.
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify(standing({ entry_id: "entry-99", points: "900" })),
        { status: 200 },
      ),
    );
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        initialStanding={standing({ entry_id: "entry-99" })}
        startOnBoard
      />,
    );
    // Seeded from the server's read: nothing has been fetched yet.
    expect(fetchMock).not.toHaveBeenCalled();

    // Somebody ELSE moves: the board changes, the standing is not re-read.
    act(() =>
      FakeEventSource.last?.onmessage?.({
        data: JSON.stringify({ entries: board(5).entries, changed: [] }),
      }),
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // The visitor's OWN entry moves: their total can only come from `/me`.
    act(() =>
      FakeEventSource.last?.onmessage?.({
        data: JSON.stringify({
          entries: board(5).entries,
          changed: ["entry-99"],
        }),
      }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "/api/leaderboard/event-1/me",
    );
    expect(await screen.findByText("900")).toBeInTheDocument();
  });
  it("follows a frame that moves the visitor's own total, without waiting for the re-read", async () => {
    fetchMock.mockReset();
    fetchMock.mockReturnValue(new Promise(() => {}));

    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        // Third on 300, which is what the board below says too.
        initialStanding={standing({ points: "300" })}
        startOnBoard
      />,
    );

    const card = await screen.findByRole("region", { name: "Your standing" });
    expect(await within(card).findByText("300")).toBeInTheDocument();

    // They earn 200, and the leader is away on 1200.
    act(() =>
      FakeEventSource.last?.onmessage?.({
        data: JSON.stringify({
          entries: [
            {
              entry_id: "entry-1",
              rank: 1,
              username: "Player_01",
              points: "1200",
            },
            { entry_id: "entry-3", rank: 2, username: "Arjuna", points: "500" },
            {
              entry_id: "entry-2",
              rank: 3,
              username: "Player_02",
              points: "400",
            },
            {
              entry_id: "entry-4",
              rank: 4,
              username: "Player_04",
              points: "200",
            },
            {
              entry_id: "entry-5",
              rank: 5,
              username: "Player_05",
              points: "100",
            },
          ],
          changed: ["entry-3"],
        }),
      }),
    );

    // The board's figure, not the read's: 500, and 1200 − 500 to first.
    expect(within(card).getByText("500")).toBeInTheDocument();
    expect(within(card).getByText(/Need/).textContent).toBe(
      "Need 700 points more to claim 1st place!",
    );
    // The stale read is gone from the card, and its distance with it.
    expect(within(card).queryByText("300")).toBeNull();
  });

  /*
    The query cache outlives a navigation, so a visitor coming back from the
    mission would otherwise be shown the total this page held before they
    earned — while the board beside it showed the new one.
  */
  it("prefers the server's fresh read over a standing left in the cache", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(
      ["visitor-standing", "event-1"],
      standing({ entry_id: "entry-99", points: "0" }),
    );

    render(
      <QueryClientProvider client={client}>
        <LeaderboardExperience
          initial={board(5)}
          slug="manjo-2026"
          // Off the board, so the READ is what the card shows — see above.
          initialStanding={standing({ entry_id: "entry-99", points: "500" })}
          startOnBoard
        />
      </QueryClientProvider>,
    );

    // SCOPED to the standing card. The page also renders a live countdown to
    // `ends_at`, and whenever one of its units is a bare "0" an unscoped
    // `queryByText("0")` matched the countdown instead of a stale total — this
    // failed at ~05:00 UTC on 2026-09-17, when the minutes read 0, and in a
    // commit hook later that day.
    const card = await screen.findByRole("region", { name: "Your standing" });
    const total = totalOf(card);
    expect(await within(total).findByText("500")).toBeInTheDocument();
    expect(within(total).queryByText("0")).toBeNull();
  });

  // FR-006: with nobody on the board, an explicit empty state replaces both.
  it("says the board is empty instead of drawing an empty podium", () => {
    show(
      <LeaderboardExperience
        initial={board(0)}
        slug="manjo-2026"
        startOnBoard
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "No points on the board yet",
    );
    expect(screen.queryByRole("list", { name: /top three/i })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
