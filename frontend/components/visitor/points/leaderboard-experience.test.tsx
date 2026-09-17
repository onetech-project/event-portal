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
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";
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
const replace = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  usePathname: () => "/events/jive-2026/leaderboard",
  useSearchParams: () => new URLSearchParams(),
}));

const forgetVisitor = mock();
mock.module("@/services/points/visitor/forget-visitor", () => ({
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
        follow_event: "jive.expo",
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
      name: "JIVE 2026",
      slug: "jive-2026",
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

const fetchMock = mock();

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
  jest.useRealTimers();
});

describe("LeaderboardExperience", () => {
  // FR-003: the intro hands over within three seconds.
  it("holds the intro for less than three seconds", () => {
    expect(INTRO_HOLD_MS).toBeLessThan(3000);
  });

  it("opens on the intro, then the onboarding, then the board", () => {
    jest.useFakeTimers();
    show(<LeaderboardExperience initial={board(5)} slug="jive-2026" />);

    expect(
      screen.getByRole("heading", { name: "Welcome to Millions Vault" }),
    ).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(INTRO_HOLD_MS - 1);
    });
    expect(
      screen.queryByRole("heading", { name: "How to Earn Points" }),
    ).toBeNull();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(
      screen.getByRole("heading", { name: "How to Earn Points" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "View the Leaderboard" }),
    );

    expect(
      screen.getByRole("heading", { name: "LEADERBOARD" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: /top three/i }),
    ).toBeInTheDocument();
  });

  // FR-003: reduced motion replaces the held fade with an immediate change.
  it("skips the held intro when the device asks for reduced motion", () => {
    jest.useFakeTimers();
    prefersReducedMotion(true);
    show(<LeaderboardExperience initial={board(5)} slug="jive-2026" />);

    act(() => {
      jest.advanceTimersByTime(0);
    });

    expect(
      screen.getByRole("heading", { name: "How to Earn Points" }),
    ).toBeInTheDocument();
  });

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
        slug="jive-2026"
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
        "/events/jive-2026/leaderboard?view=board",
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
      "/events/jive-2026/leaderboard",
    );
  });

  // FR-003: returning from the mission page does not replay the arrival, and
  // the parameter that said so leaves the address.
  it("starts on the board for view=board, and strips it from the address", () => {
    jest.useFakeTimers();
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="jive-2026"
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
      "/events/jive-2026/leaderboard",
    );

    // And nothing later drags it back to the intro.
    act(() => {
      jest.advanceTimersByTime(INTRO_HOLD_MS * 2);
    });
    expect(
      screen.getByRole("heading", { name: "LEADERBOARD" }),
    ).toBeInTheDocument();
  });

  it("leaves the address alone on a fresh arrival", () => {
    show(<LeaderboardExperience initial={board(5)} slug="jive-2026" />);

    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the podium for 1 to 3 and the list for 4 to 20", () => {
    show(
      <LeaderboardExperience
        initial={board(20)}
        slug="jive-2026"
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
        slug="jive-2026"
        startOnBoard
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "COME JOIN US!" }));

    expect(
      await screen.findByText("Welcome to the JIVE Challenge!"),
    ).toBeInTheDocument();
  });

  it("opens the dialog on arrival for identify=1, and strips it from the address", async () => {
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="jive-2026"
        startOnBoard
        openIdentify
      />,
    );

    expect(
      await screen.findByText("Welcome to the JIVE Challenge!"),
    ).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith(
      null,
      "",
      "/events/jive-2026/leaderboard",
    );
  });

  it("shows a recognised visitor their chip, their card and the mission", () => {
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="jive-2026"
        initialStanding={standing()}
        startOnBoard
      />,
    );

    expect(screen.queryByRole("button", { name: "COME JOIN US!" })).toBeNull();
    expect(screen.getByText("Arjuna")).toBeInTheDocument();
    expect(screen.getByText("YOUR TOTAL POINTS")).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/events/jive-2026/leaderboard/mission",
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
        slug="jive-2026"
        // Read as third; the board below has this entry fifth.
        initialStanding={standing({ entry_id: "entry-5", rank: 3 })}
        startOnBoard
      />,
    );

    await waitFor(() => expect(screen.getByText("Rank 5")).toBeInTheDocument());
    expect(screen.queryByText("Rank 3")).toBeNull();
  });

  it("re-reads the standing only when a frame says the visitor's own entry moved", async () => {
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="jive-2026"
        initialStanding={standing()}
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
          changed: ["entry-3"],
        }),
      }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "/api/leaderboard/event-1/me",
    );
    expect(await screen.findByText("900")).toBeInTheDocument();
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
      standing({ points: "0" }),
    );

    render(
      <QueryClientProvider client={client}>
        <LeaderboardExperience
          initial={board(5)}
          slug="jive-2026"
          initialStanding={standing({ points: "500" })}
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
    expect(await within(card).findByText("500")).toBeInTheDocument();
    expect(within(card).queryByText("0")).toBeNull();
  });

  // FR-006: with nobody on the board, an explicit empty state replaces both.
  it("says the board is empty instead of drawing an empty podium", () => {
    show(
      <LeaderboardExperience
        initial={board(0)}
        slug="jive-2026"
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
