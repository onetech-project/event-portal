import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});

vi.mock("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { setLeaderboardWindow } = await import("./leaderboard");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ from: null, to: null });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

/** The event Admin's console: their event is the one their credential names. */
const ADMIN = { workspace: "admin" } as const;
/** The Super Admin's board for one event, named by the address it is at. */
const SUPER = { workspace: "super-admin", eventId: "e-1" } as const;

describe("setLeaderboardWindow", () => {
  it("sends both bounds", async () => {
    await setLeaderboardWindow(ADMIN, {
      from: "2026-09-01T00:00:00.000Z",
      to: "2026-09-03T00:00:00.000Z",
    });

    expect(adminFetch).toHaveBeenCalledWith("/admin/leaderboard", {
      method: "PUT",
      body: {
        from: "2026-09-01T00:00:00.000Z",
        to: "2026-09-03T00:00:00.000Z",
      },
    });
  });

  /**
   * null is UNBOUNDED on that side — the default all-time ranking, and a real
   * configuration rather than a field left blank. It must be SENT, or the API
   * would leave the previous bound in place and the admin could never widen the
   * window back out.
   */
  it("sends null for an unbounded side rather than omitting it", async () => {
    await setLeaderboardWindow(ADMIN, { from: null, to: null });

    const body = adminFetch.mock.calls[0][1].body as Record<string, unknown>;
    expect(body).toHaveProperty("from", null);
    expect(body).toHaveProperty("to", null);
  });

  // The event is never named: the API takes it from the session (FR-109).
  it("names no event", async () => {
    await setLeaderboardWindow(ADMIN, { from: null, to: null });
    expect(adminFetch.mock.calls[0][1].body).not.toHaveProperty("event_id");
  });

  /*
    The Admin's flow is unchanged by the Super Admin's arriving beside it: this
    action never revalidated for them, and the dialog's own refresh is what
    re-reads their board.
  */
  it("revalidates nothing for the event Admin", async () => {
    await setLeaderboardWindow(ADMIN, { from: null, to: null });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  /*
    A GLOBAL credential carries no event, so the Super Admin's route names it in
    the PATH. Sent to the Admin's route instead, the API would look for the
    event in a session that has none.
  */
  it("names the event in the path for a Super Admin", async () => {
    await setLeaderboardWindow(SUPER, {
      from: "2026-09-01T00:00:00.000Z",
      to: null,
    });

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/e-1/leaderboard",
      { method: "PUT", body: { from: "2026-09-01T00:00:00.000Z", to: null } },
    );
    // Still not in the body: the path is the one place the event is named.
    expect(adminFetch.mock.calls[0][1].body).not.toHaveProperty("event_id");
  });

  it("escapes an event id rather than letting it reshape the path", async () => {
    await setLeaderboardWindow(
      { workspace: "super-admin", eventId: "a/../b" },
      { from: null, to: null },
    );

    expect(adminFetch.mock.calls[0][0]).toBe(
      "/super-admin/events/a%2F..%2Fb/leaderboard",
    );
  });

  it("revalidates that event's board for a Super Admin", async () => {
    await setLeaderboardWindow(SUPER, { from: null, to: null });

    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/leaderboard/e-1");
    expect(revalidatePath).not.toHaveBeenCalledWith("/admin/leaderboard");
  });

  it("revalidates nothing when the save is refused", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(404, API_CODES.notFound, "Event not found."),
    );

    const result = await setLeaderboardWindow(SUPER, { from: null, to: null });

    expect(result.status).toBe("error");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("passes a backwards-window refusal through", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Refused.", {
        to: "The leaderboard must end after it starts.",
      }),
    );

    const result = await setLeaderboardWindow(ADMIN, {
      from: "2026-09-03T00:00:00.000Z",
      to: "2026-09-01T00:00:00.000Z",
    });

    expect(result.fieldErrors).toMatchObject({
      to: "The leaderboard must end after it starts.",
    });
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await setLeaderboardWindow(ADMIN, { from: null, to: null });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
