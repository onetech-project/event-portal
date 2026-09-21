import { beforeEach, describe, expect, it, vi } from "vitest";

// Parameters named and USED, so the signature that types `mock.calls` is real
// rather than something a comment asserts.
const openAdminStream = vi.hoisted(() =>
  vi.fn(async (path: string, signal: AbortSignal) => {
    void signal;
    return new Response(`data: {"path":${JSON.stringify(path)}}\n\n`, {
      status: 200,
    });
  }),
);

class FakeApiError extends Error {
  constructor(readonly status: number) {
    super("api error");
  }
}

vi.mock("@/lib/server/api", () => ({
  openAdminStream,
  ApiError: FakeApiError,
}));

const { GET } = await import("./route");

/** The shape the handler reads off the request. */
const request = (signal = new AbortController().signal) =>
  ({ signal }) as unknown as import("next/server").NextRequest;

beforeEach(() => {
  openAdminStream.mockClear();
  openAdminStream.mockImplementation(
    async () => new Response("data: {}\n\n", { status: 200 }),
  );
});

describe("GET /api/admin/leaderboard/stream", () => {
  it("answers as an event stream that nothing may buffer", async () => {
    // A proxy that buffers turns a stream into one long download delivered when
    // it ends — which for a stream is never. Two headers say so, because Nginx
    // and Next both buffer by default.
    const response = await GET(request());

    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.headers.get("Cache-Control")).toContain("no-cache");
    expect(response.headers.get("X-Accel-Buffering")).toBe("no");
  });

  it("passes the client's abort signal upstream", async () => {
    // The browser going away must close the upstream connection too, or the API
    // keeps a subscriber alive for a reader that has gone.
    const controller = new AbortController();

    await GET(request(controller.signal));

    expect(openAdminStream.mock.calls[0][1]).toBe(controller.signal);
  });

  it("answers 401 when there is no session, rather than redirecting", async () => {
    // The caller is EventSource, which follows no redirect usefully — pointed
    // at an HTML sign-in page it would reconnect against it forever.
    openAdminStream.mockImplementation(async () => {
      throw new FakeApiError(401);
    });

    const response = await GET(request());

    expect(response.status).toBe(401);
  });

  it("answers 503 when the API cannot be reached", async () => {
    // Not a thrown error: EventSource retries on its own schedule, and an
    // exception here would surface as a broken page instead.
    openAdminStream.mockImplementation(async () => {
      throw new Error("connect ECONNREFUSED");
    });

    const response = await GET(request());

    expect(response.status).toBe(503);
  });

  it("passes an upstream refusal's status through", async () => {
    // A 403 from the API is the API's answer and must not be laundered into a
    // 503, which would have the browser retry a request that will never work.
    openAdminStream.mockImplementation(
      async () => new Response("forbidden", { status: 403 }),
    );

    const response = await GET(request());

    expect(response.status).toBe(403);
  });
});
