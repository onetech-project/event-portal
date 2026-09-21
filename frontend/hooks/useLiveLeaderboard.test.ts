import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

/** A hand-rolled EventSource, so the tests drive the stream rather than a server. */
class FakeEventSource {
  static last: FakeEventSource | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  close() {
    this.closed = true;
  }
}

// @ts-expect-error — jsdom has no EventSource; the hook only needs this shape.
globalThis.EventSource = FakeEventSource;

const { useLiveLeaderboard } = await import("./useLiveLeaderboard");

const podium = [
  // `balance` is the all-time total the adjust dialog caps against (FR-223);
  // it equals `points` while no leaderboard window is set.
  {
    rank: 1,
    username: "a",
    username_is_default: true,
    email: "a@x.com",
    points: "50",
    balance: "50",
    last_at: "",
  },
];

beforeEach(() => {
  refresh.mockClear();
  FakeEventSource.last = null;
});
afterEach(() => FakeEventSource.last?.close());

describe("useLiveLeaderboard", () => {
  it("opens a SAME-ORIGIN stream, never the API directly", () => {
    // The session is an HTTP-only cookie the browser cannot read, and
    // EventSource cannot set an Authorization header. The token must stay on
    // the server, so this has to go through the app's own proxy route.
    renderHook(() => useLiveLeaderboard({ refreshTable: true }));

    expect(FakeEventSource.last?.url).toBe("/api/admin/leaderboard/stream");
  });

  it("applies the podium from the very first frame", async () => {
    // FR-177: the podium is live everywhere, including while searching or on a
    // deep page, because it answers "who is winning".
    const { result } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: false }),
    );

    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });

    await waitFor(() => expect(result.current.podium).toEqual(podium));
  });

  it("treats the FIRST frame as a baseline, not a movement", async () => {
    /*
      The server sends the podium immediately on connect so a browser can tell a
      working stream from a broken one. Treated as a movement it would put "the
      ranking has moved" on every searched page the instant it opened — false,
      and it trains readers to ignore the cue that matters.
    */
    const { result } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: false }),
    );

    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });

    await waitFor(() => expect(result.current.podium).toEqual(podium));
    expect(result.current.stale).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("re-reads the table on an unfiltered first page", async () => {
    const { result } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: true }),
    );

    // Baseline, then the movement.
    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });
    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(result.current.stale).toBe(false);
  });

  it("marks the table stale instead of re-sorting it under a reader", async () => {
    /*
      FR-177's whole point. On a search or a deep page, refreshing would move
      rows under someone's cursor — and a result can vanish mid-read because its
      rank changed, which reads as the search breaking.
    */
    const { result } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: false }),
    );

    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });
    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });

    await waitFor(() => expect(result.current.stale).toBe(true));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("re-reads when the reader asks, and clears the cue", async () => {
    const { result } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: false }),
    );
    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });
    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });
    await waitFor(() => expect(result.current.stale).toBe(true));

    result.current.refresh();

    await waitFor(() => expect(result.current.stale).toBe(false));
    expect(refresh).toHaveBeenCalled();
  });

  it("survives a malformed frame", async () => {
    // Dropping one bad message beats tearing the stream down: closing here
    // would leave the screen dead for the rest of the session.
    const { result } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: true }),
    );

    FakeEventSource.last?.onmessage?.({ data: "not json" });
    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });
    FakeEventSource.last?.onmessage?.({ data: JSON.stringify({ podium }) });

    await waitFor(() => expect(result.current.podium).toEqual(podium));
  });

  it("does not close the stream on an error", async () => {
    // EventSource reconnects on its own. Closing on the first blip is what
    // turns a dropped packet into a permanently dead screen.
    const { result } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: true }),
    );
    FakeEventSource.last?.onopen?.();
    await waitFor(() => expect(result.current.connected).toBe(true));

    FakeEventSource.last?.onerror?.();

    await waitFor(() => expect(result.current.connected).toBe(false));
    expect(FakeEventSource.last?.closed).toBe(false);
  });

  it("opens nothing when disabled", () => {
    // The kill switch a page can hold, so a screen that must not stream simply
    // does not open a connection.
    renderHook(() =>
      useLiveLeaderboard({ enabled: false, refreshTable: true }),
    );

    expect(FakeEventSource.last).toBeNull();
  });

  it("closes the stream when the screen goes away", () => {
    const { unmount } = renderHook(() =>
      useLiveLeaderboard({ refreshTable: true }),
    );
    const source = FakeEventSource.last;

    unmount();

    expect(source?.closed).toBe(true);
  });
});
