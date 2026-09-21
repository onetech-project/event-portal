import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());
const readVisitorToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});
vi.mock("@/lib/server/visitor", () => ({
  readVisitorToken: (...args: unknown[]) => readVisitorToken(...args),
}));

const { GET } = await import("./route");

const request = (signal = new AbortController().signal) =>
  ({ signal }) as unknown as import("next/server").NextRequest;
const context = { params: Promise.resolve({ eventId: "ev-1" }) };

const STANDING = {
  entry_id: "3f9c",
  username: "Arjuna",
  username_is_default: false,
  points: "18120",
  rank: 8,
  gap: { kind: "first", points: "6060" },
  ends_at: "2026-09-21T15:00:00Z",
  mission: {
    state: "open",
    points_per_upload: "100",
    used_today: 0,
    daily_limit: 5,
  },
};

beforeEach(() => {
  apiFetch.mockReset();
  apiFetch.mockResolvedValue(STANDING);
  readVisitorToken.mockReset();
  readVisitorToken.mockResolvedValue("visitor-token-1");
});

describe("GET /api/leaderboard/[eventId]/me", () => {
  it("returns the standing for an identified visitor", async () => {
    const response = await GET(request(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(STANDING);
    expect(apiFetch.mock.calls[0][0]).toBe("/leaderboard/ev-1/me");
    expect(apiFetch.mock.calls[0][1].visitorToken).toBe("visitor-token-1");
  });

  /*
    A device that has not identified itself has nothing to ask the API WITH, so
    asking anyway would spend a request to be told the same thing.
  */
  it("refuses without a cookie, and without calling the API at all", async () => {
    readVisitorToken.mockResolvedValue(null);

    const response = await GET(request(), context);

    expect(response.status).toBe(401);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("passes an expired token's refusal straight back", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(401, 401002, "Enter the email address."),
    );

    const response = await GET(request(), context);

    expect(response.status).toBe(401);
    expect((await response.json()).code).toBe(401002);
  });

  it("never caches one visitor's figures", async () => {
    const response = await GET(request(), context);

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
