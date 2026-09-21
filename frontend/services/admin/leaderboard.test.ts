import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());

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

const { setLeaderboardWindow } = await import("./leaderboard");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ from: null, to: null });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("setLeaderboardWindow", () => {
  it("sends both bounds", async () => {
    await setLeaderboardWindow({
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
    await setLeaderboardWindow({ from: null, to: null });

    const body = adminFetch.mock.calls[0][1].body as Record<string, unknown>;
    expect(body).toHaveProperty("from", null);
    expect(body).toHaveProperty("to", null);
  });

  // The event is never named: the API takes it from the session (FR-109).
  it("names no event", async () => {
    await setLeaderboardWindow({ from: null, to: null });
    expect(adminFetch.mock.calls[0][1].body).not.toHaveProperty("event_id");
  });

  it("passes a backwards-window refusal through", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Refused.", {
        to: "The leaderboard must end after it starts.",
      }),
    );

    const result = await setLeaderboardWindow({
      from: "2026-09-03T00:00:00.000Z",
      to: "2026-09-01T00:00:00.000Z",
    });

    expect(result.fieldErrors).toMatchObject({
      to: "The leaderboard must end after it starts.",
    });
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await setLeaderboardWindow({ from: null, to: null });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
