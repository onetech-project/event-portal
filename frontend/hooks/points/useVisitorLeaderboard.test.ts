import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { PublicBoard, PublicEntry } from "@/types/points/visitor";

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

// @ts-expect-error — the hook only needs this shape.
globalThis.EventSource = FakeEventSource;

const { useVisitorLeaderboard } = await import("./useVisitorLeaderboard");

const entry = (rank: number, username: string): PublicEntry => ({
  entry_id: `id-${rank}`,
  rank,
  username,
  points: String(100 - rank),
});

const initial: PublicBoard = {
  event: { id: "ev-1", name: "JIVE", slug: "jive", logo_url: "" },
  ends_at: "2026-09-21T15:00:00Z",
  mission: { points_per_upload: "100", enabled: true },
  entries: [entry(1, "Dotmod"), entry(2, "OXVA")],
};

const send = (frame: unknown) =>
  act(() => FakeEventSource.last?.onmessage?.({ data: JSON.stringify(frame) }));

beforeEach(() => {
  FakeEventSource.last = null;
});
afterEach(() => FakeEventSource.last?.close());

describe("useVisitorLeaderboard", () => {
  it("opens a SAME-ORIGIN stream for its event, never the API", () => {
    renderHook(() => useVisitorLeaderboard({ eventId: "ev-1", initial }));

    expect(FakeEventSource.last?.url).toBe("/api/leaderboard/ev-1/stream");
  });

  it("starts from the server-rendered board and replaces it on every frame", async () => {
    const { result } = renderHook(() =>
      useVisitorLeaderboard({ eventId: "ev-1", initial }),
    );
    expect(result.current.entries).toEqual(initial.entries);

    const moved = [entry(1, "OXVA"), entry(2, "Dotmod")];
    send({ entries: moved, changed: [] });

    await waitFor(() => expect(result.current.entries).toEqual(moved));
  });

  it("counts a frame reporting the viewer's own change, and only those", async () => {
    const { result } = renderHook(() =>
      useVisitorLeaderboard({ eventId: "ev-1", initial }),
    );

    send({ entries: initial.entries, changed: [] });
    expect(result.current.ownChanges).toBe(0);

    send({ entries: initial.entries, changed: ["id-mine"] });
    send({ entries: initial.entries, changed: ["id-mine"] });

    await waitFor(() => expect(result.current.ownChanges).toBe(2));
  });

  it("reports connection, and survives a malformed frame", async () => {
    const { result } = renderHook(() =>
      useVisitorLeaderboard({ eventId: "ev-1", initial }),
    );

    act(() => FakeEventSource.last?.onopen?.());
    expect(result.current.connected).toBe(true);

    act(() => FakeEventSource.last?.onmessage?.({ data: "{not json" }));
    expect(result.current.entries).toEqual(initial.entries);

    act(() => FakeEventSource.last?.onerror?.());
    expect(result.current.connected).toBe(false);
    expect(FakeEventSource.last?.closed).toBe(false);
  });

  it("keeps the server-rendered board when EventSource is unavailable", () => {
    const original = globalThis.EventSource;
    // @ts-expect-error — simulating a webview without it.
    delete globalThis.EventSource;
    try {
      const { result } = renderHook(() =>
        useVisitorLeaderboard({ eventId: "ev-1", initial }),
      );
      expect(result.current.entries).toEqual(initial.entries);
      expect(result.current.connected).toBe(false);
    } finally {
      globalThis.EventSource = original;
    }
  });

  /*
    The token is read from the cookie when the connection is MADE. A stream
    opened before identification is an anonymous subscriber for its whole life,
    so the server never tells it the viewer's own entry moved — and the
    standing card sits at a stale total under a board that is updating.
  */
  it("re-opens the stream once this device has identified a visitor", () => {
    const { rerender } = renderHook(
      ({ identified }: { identified: boolean }) =>
        useVisitorLeaderboard({ eventId: "ev-1", initial, identified }),
      { initialProps: { identified: false } },
    );
    const anonymous = FakeEventSource.last;

    rerender({ identified: true });

    expect(anonymous?.closed).toBe(true);
    expect(FakeEventSource.last).not.toBe(anonymous);
    expect(FakeEventSource.last?.url).toBe("/api/leaderboard/ev-1/stream");
  });
});
