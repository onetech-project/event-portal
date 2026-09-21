import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const apiRequest = vi.hoisted(() => vi.fn());
const readVisitorToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiRequest: (...args: unknown[]) => apiRequest(...args),
  };
});
vi.mock("@/lib/server/visitor", () => ({
  readVisitorToken: (...args: unknown[]) => readVisitorToken(...args),
}));

const { GET } = await import("./route");

const request = (signal = new AbortController().signal) =>
  ({ signal }) as unknown as import("next/server").NextRequest;
const context = { params: Promise.resolve({ eventId: "ev-1" }) };

beforeEach(() => {
  apiRequest.mockReset();
  apiRequest.mockResolvedValue(new Response("data: {}\n\n", { status: 200 }));
  readVisitorToken.mockReset();
  readVisitorToken.mockResolvedValue(null);
});

describe("GET /api/leaderboard/[eventId]/stream", () => {
  it("answers as an event stream nothing may buffer", async () => {
    const response = await GET(request(), context);

    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.headers.get("Cache-Control")).toContain("no-cache");
    expect(response.headers.get("X-Accel-Buffering")).toBe("no");
  });

  it("streams to an anonymous viewer, sending no visitor token", async () => {
    const response = await GET(request(), context);

    expect(response.status).toBe(200);
    expect(apiRequest.mock.calls[0][0]).toBe("/leaderboard/ev-1/stream");
    expect(apiRequest.mock.calls[0][1].visitorToken).toBeUndefined();
  });

  it("forwards the visitor token when the visitor has identified themselves", async () => {
    readVisitorToken.mockResolvedValue("visitor-token-1");

    await GET(request(), context);

    expect(readVisitorToken).toHaveBeenCalledWith("ev-1");
    expect(apiRequest.mock.calls[0][1].visitorToken).toBe("visitor-token-1");
  });

  it("passes the viewer's abort signal upstream", async () => {
    const controller = new AbortController();

    await GET(request(controller.signal), context);

    expect(apiRequest.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it("answers a refusal as JSON with its status, not as a silent stream", async () => {
    apiRequest.mockResolvedValue(
      new Response(JSON.stringify({ code: 429001, message: "Too many" }), {
        status: 429,
      }),
    );

    const response = await GET(request(), context);

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 429001 });
  });
});
