import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

import type { PublicBoard, VisitorStanding } from "@/types/points/visitor";

/*
  ITS OWN FILE, for `leaderboard-experience.forget.test.tsx`'s two reasons
  (FR-033b, FR-034's qualifier). The 500-line ceiling is half of it; the other
  half is that the ARRIVAL is one flow — intro, onboarding, board, and which of
  those stages a given device is shown — and it reads better beside its own
  fixtures than among the assertions about live frames and stale caches.
*/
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
  All three exports, not just the one used: the mock replaces the module for the
  whole test process, and a partial mock surfaces as "Export named 'usePathname'
  not found" in a neighbouring file.
*/
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/events/manjo-2026/leaderboard",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/points/visitor/forget-visitor", () => ({
  forgetVisitor: vi.fn(),
}));

const { INTRO_HOLD_MS, LeaderboardExperience } =
  await import("./leaderboard-experience");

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
    entries: Array.from({ length: count }, (_, index) => ({
      entry_id: `entry-${index + 1}`,
      rank: index + 1,
      username: `Player_${String(index + 1).padStart(2, "0")}`,
      points: String((count - index) * 100),
    })),
  };
}

function standing(): VisitorStanding {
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

beforeEach(() => {
  // The address is changed SHALLOWLY (see the component): a navigation would
  // remount the experience and replay the intro.
  window.history.replaceState = vi.fn() as unknown as History["replaceState"];
  prefersReducedMotion(false);
  FakeEventSource.last = null;
  globalThis.fetch = vi.fn(
    async () => new Response(JSON.stringify(standing()), { status: 200 }),
  ) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LeaderboardExperience — the arrival", () => {
  // FR-003: the intro hands over within three seconds.
  it("holds the intro for less than three seconds", () => {
    expect(INTRO_HOLD_MS).toBeLessThan(3000);
  });

  it("opens on the intro, then the onboarding, then the board", () => {
    vi.useFakeTimers();
    show(<LeaderboardExperience initial={board(5)} slug="manjo-2026" />);

    expect(
      screen.getByRole("heading", { name: "Welcome to Millions Vault" }),
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(INTRO_HOLD_MS - 1);
    });
    expect(
      screen.queryByRole("heading", { name: "How to Earn Points" }),
    ).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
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
    vi.useFakeTimers();
    prefersReducedMotion(true);
    show(<LeaderboardExperience initial={board(5)} slug="manjo-2026" />);

    act(() => {
      vi.advanceTimersByTime(0);
    });

    expect(
      screen.getByRole("heading", { name: "How to Earn Points" }),
    ).toBeInTheDocument();
  });

  /*
    A RECOGNISED DEVICE HAS READ THE INSTRUCTIONS (FR-003, changed 2026-09-21).

    "How to Earn Points" is the one stage of the arrival that teaches something,
    and a visitor this device already knows has been past it — at the venue, on
    every reload, between every mission. The branding still plays; only the
    instructions are skipped, and nothing has to be pressed.

    `recognised` is seeded from the SERVER's read of `/me`, so the decision is
    made on the first render and no onboarding is painted and then withdrawn.
  */
  it("skips the onboarding for a device that already has a visitor", () => {
    vi.useFakeTimers();
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="manjo-2026"
        initialStanding={standing()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Welcome to Millions Vault" }),
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(INTRO_HOLD_MS);
    });

    expect(
      screen.queryByRole("heading", { name: "How to Earn Points" }),
    ).toBeNull();
    expect(
      screen.getByRole("heading", { name: "LEADERBOARD" }),
    ).toBeInTheDocument();
  });
});
