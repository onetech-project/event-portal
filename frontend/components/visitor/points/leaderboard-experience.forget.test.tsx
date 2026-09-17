import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ReactElement } from "react";

import type { PublicBoard, VisitorStanding } from "@/types/points/visitor";

/*
  ITS OWN FILE, and the 500-line ceiling is only half the reason (FR-033b,
  FR-034's qualifier). The other half is that this is one flow end to end — a
  device that stops identifying its visitor, because they asked it to or because
  the identity lapsed — and it reads better beside its own fixtures than buried
  among the arrival stages.
*/
class FakeEventSource {
  static last: FakeEventSource | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  close() {}
}
globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  usePathname: () => "/events/jive-2026/leaderboard",
  useSearchParams: () => new URLSearchParams(),
}));

const forgetVisitor = mock();
mock.module("@/services/points/visitor/forget-visitor", () => ({
  forgetVisitor: (...args: unknown[]) => forgetVisitor(...args),
}));

const changeUsername = mock();
mock.module("@/services/points/visitor/change-username", () => ({
  changeUsername: (...args: unknown[]) => changeUsername(...args),
}));

const { LeaderboardExperience } = await import("./leaderboard-experience");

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
        follow_event: "jive.expo",
        follow_platform: "manjoindonesia",
        platform_name: "Manjo",
      },
    },
  };
}

function show(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

afterEach(cleanup);
beforeEach(() => {
  forgetVisitor.mockReset().mockResolvedValue(undefined);
  changeUsername.mockReset();
  globalThis.fetch = mock(
    async () => new Response(JSON.stringify(standing()), { status: 200 }),
  ) as unknown as typeof fetch;
});

describe("LeaderboardExperience, forgetting a device", () => {
  it("forgets this device, and the board offers to start again", async () => {
    // NOT A SIGN-OUT (FR-081): there is no session to end, and Principle XII
    // forbids calling it one. What goes is the cookie saying which visitor THIS
    // PHONE has been drawing — worth having because phones get handed around.
    forgetVisitor.mockReset().mockResolvedValue(undefined);
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="jive-2026"
        initialStanding={standing()}
        startOnBoard
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Forget this device" }));
    const asking = await screen.findByRole("dialog");
    // It asks first, and says what happens without calling this a session.
    expect(forgetVisitor).not.toHaveBeenCalled();
    expect(asking.textContent).not.toMatch(/sign|log ?out|session|account/i);

    await act(async () => {
      fireEvent.click(
        within(asking).getByRole("button", { name: /yes, forget it/i }),
      );
    });

    expect(forgetVisitor).toHaveBeenCalledWith("event-1");
    // The board is anonymous again — WITHOUT a reload, which would replay the
    // arrival at somebody who has just pressed a button.
    expect(
      await screen.findByRole("button", { name: "COME JOIN US!" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("YOUR TOTAL POINTS")).toBeNull();
  });
});

/*
  Spec 026 FR-019b, SC-064. The identity lapsed between identifying and renaming
  — the cookie expired, or was cleared — and the rename answers `identify: true`.

  The dialog opens HERE, in place. `openIdentify` seeded the identification
  state once, at mount, so the way the mission page asks — a same-route
  `router.replace(…?identify=1)` — would change the address and open nothing.
*/
describe("LeaderboardExperience, a rename after the identity lapsed", () => {
  it("closes the rename, forgets the standing and asks who the visitor is", async () => {
    changeUsername.mockResolvedValue({ status: "error", identify: true });
    show(
      <LeaderboardExperience
        initial={board(5)}
        slug="jive-2026"
        initialStanding={standing()}
        startOnBoard
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Change username" }));
    fireEvent.change(await screen.findByPlaceholderText("Arjuna"), {
      target: { value: "Bima" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(
      await screen.findByText("Welcome to the JIVE Challenge!"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Change Username")).toBeNull();
    expect(screen.queryByPlaceholderText("Arjuna")).toBeNull();
    // The board no longer calls this device anybody. By text: the open dialog
    // hides the page behind it from the accessibility tree.
    expect(screen.queryByText("YOUR TOTAL POINTS")).toBeNull();
    expect(screen.getByText("COME JOIN US!")).toBeInTheDocument();
  });
});
