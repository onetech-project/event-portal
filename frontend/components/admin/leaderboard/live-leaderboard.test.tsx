import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Standing } from "@/types/points/admin";

const refresh = vi.hoisted(() => vi.fn());
// Where the board is mounted. The Admin's by default; the Super Admin test moves
// it to one event's board, which is how the stream learns its event.
const at = vi.hoisted(() => ({
  pathname: "/admin/leaderboard",
  params: {} as Record<string, string>,
}));
// The full surface, not just `useRouter`. `mock.module` replaces a module for
// the whole test PROCESS, so a partial mock here surfaces as "Export named
// 'usePathname' not found" in a NEIGHBOURING file — a failure that never names
// this one. The adjust dialog (FR-223) pulled `useRouter` into this tree, which
// is what made it matter here.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => at.pathname,
  // The route's own parameters: the stream takes a Super Admin's event from
  // `[id]`.
  useParams: () => at.params,
  useSearchParams: () => new URLSearchParams(),
}));

class FakeEventSource {
  static last: FakeEventSource | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  close() {}
}
// @ts-expect-error — the hook only needs this shape.
globalThis.EventSource = FakeEventSource;

const { LiveLeaderboard } = await import("./live-leaderboard");

const standing = (handle: string, rank: number, points: string): Standing => ({
  rank,
  username: handle,
  username_is_default: true,
  email: `${handle}@example.com`,
  points,
  // The ALL-TIME total, which the adjust dialog caps deductions against
  // (FR-110, FR-223). Defaulted to the window figure here: the two agree
  // until a window is set, and no test in this file sets one.
  balance: points,
  last_at: "2026-09-04T10:00:00Z",
});

const SERVER = [standing("first", 1, "50"), standing("second", 2, "20")];

/**
 * Sends the BASELINE frame the server always emits on connect.
 *
 * It is not a movement (FR-177): treated as one it would put "the ranking has
 * moved" on every searched page the instant it opened. Every test that wants a
 * movement sends this first, exactly as a real connection does — and the test
 * that is ABOUT the baseline deliberately does not.
 */
function connect() {
  FakeEventSource.last?.onmessage?.({
    data: JSON.stringify({ podium: SERVER }),
  });
}

afterEach(cleanup);
beforeEach(() => {
  refresh.mockClear();
  FakeEventSource.last = null;
  at.pathname = "/admin/leaderboard";
  at.params = {};
});

describe("LiveLeaderboard", () => {
  it("subscribes to the Admin's own stream on the Admin's board", () => {
    render(<LiveLeaderboard podium={SERVER} live />);

    expect(FakeEventSource.last?.url).toBe("/api/admin/leaderboard/stream");
  });

  it("subscribes to the event in the address on a Super Admin's board", () => {
    // The Admin's stream reads the event from the credential, and a Super
    // Admin's carries none — so the event has to travel in the stream's path.
    at.pathname = "/super-admin/leaderboard/e-7";
    at.params = { id: "e-7" };

    render(<LiveLeaderboard podium={SERVER} live />);

    expect(FakeEventSource.last?.url).toBe(
      "/api/super-admin/events/e-7/leaderboard/stream",
    );
  });

  it("renders the SERVER's podium until a frame arrives", () => {
    // Not an empty podium while waiting: blanking a screen that has just
    // rendered correctly is worse than being a moment behind.
    render(<LiveLeaderboard podium={SERVER} live />);

    expect(screen.getByText("first")).toBeInTheDocument();
    expect(screen.getByText("second")).toBeInTheDocument();
  });

  it("replaces the podium when the stream pushes a new one", async () => {
    render(<LiveLeaderboard podium={SERVER} live />);

    connect();
    FakeEventSource.last?.onmessage?.({
      data: JSON.stringify({ podium: [standing("climber", 1, "90")] }),
    });

    expect(await screen.findByText("climber")).toBeInTheDocument();
    // The old leader is gone, not left behind beside the new one.
    expect(screen.queryByText("first")).toBeNull();
  });

  it("shows no cue on a live view — it just refreshes", async () => {
    // FR-177: an unfiltered first page may re-sort itself, so there is nothing
    // for the reader to decide.
    render(<LiveLeaderboard podium={SERVER} live />);

    connect();
    FakeEventSource.last?.onmessage?.({
      data: JSON.stringify({ podium: SERVER }),
    });

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("raises a cue instead of re-sorting a searched or deep page", async () => {
    /*
      The behaviour FR-177 exists for. Refreshing here would move rows under
      someone's cursor, and a search result can vanish mid-read because its rank
      changed — which reads as the search breaking.
    */
    render(<LiveLeaderboard podium={SERVER} live={false} />);

    connect();
    FakeEventSource.last?.onmessage?.({
      data: JSON.stringify({ podium: SERVER }),
    });

    const cue = await screen.findByRole("status");
    expect(cue).toHaveTextContent(/has moved/i);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("updates the PODIUM even on a view whose table is frozen", async () => {
    // The podium is live everywhere. Freezing it along with the table would
    // leave the top of the screen wrong while the cue said only the table was.
    render(<LiveLeaderboard podium={SERVER} live={false} />);

    connect();
    FakeEventSource.last?.onmessage?.({
      data: JSON.stringify({ podium: [standing("climber", 1, "90")] }),
    });

    expect(await screen.findByText("climber")).toBeInTheDocument();
  });

  it("catches up when the reader asks", async () => {
    render(<LiveLeaderboard podium={SERVER} live={false} />);
    connect();
    FakeEventSource.last?.onmessage?.({
      data: JSON.stringify({ podium: SERVER }),
    });
    await screen.findByRole("status");

    await userEvent.click(
      screen.getByRole("button", { name: /show the latest/i }),
    );

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    // And the cue goes, so it does not sit there implying it is still behind.
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("raises NO cue on the first frame", async () => {
    // Opening a searched page must not immediately claim the ranking moved.
    // The server sends a baseline frame on connect; it is not a movement.
    render(<LiveLeaderboard podium={SERVER} live={false} />);

    FakeEventSource.last?.onmessage?.({
      data: JSON.stringify({ podium: SERVER }),
    });

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
