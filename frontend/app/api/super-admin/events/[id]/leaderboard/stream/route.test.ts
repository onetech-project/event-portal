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

/** The route's own `[id]`, as Next hands it: a promise. */
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  openAdminStream.mockClear();
  openAdminStream.mockImplementation(
    async () => new Response("data: {}\n\n", { status: 200 }),
  );
});

describe("GET /api/super-admin/events/[id]/leaderboard/stream", () => {
  it("opens the NAMED event's stream, never the Admin's", async () => {
    // The Admin's stream reads the event from the session, and a Super Admin's
    // session carries none: it would subscribe to nothing and never say so.
    await GET(request(), params("e-1"));

    expect(openAdminStream.mock.calls[0][0]).toBe(
      "/super-admin/events/e-1/leaderboard/stream",
    );
  });

  it("escapes the id rather than letting it reshape the upstream path", async () => {
    // The segment is whatever the browser asked for. Unescaped, `a/../b` would
    // walk the API path somewhere this route was never meant to reach.
    await GET(request(), params("a/../b"));

    expect(openAdminStream.mock.calls[0][0]).toBe(
      "/super-admin/events/a%2F..%2Fb/leaderboard/stream",
    );
  });

  it("answers as an event stream that nothing may buffer", async () => {
    const response = await GET(request(), params("e-1"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.headers.get("Cache-Control")).toContain("no-cache");
    expect(response.headers.get("X-Accel-Buffering")).toBe("no");
  });

  it("passes the client's abort signal upstream", async () => {
    // The browser going away must close the upstream connection too, or the
    // API keeps a subscriber alive for a reader that has gone.
    const controller = new AbortController();

    await GET(request(controller.signal), params("e-1"));

    expect(openAdminStream.mock.calls[0][1]).toBe(controller.signal);
  });

  it("answers 401 when there is no session, rather than redirecting", async () => {
    openAdminStream.mockImplementation(async () => {
      throw new FakeApiError(401);
    });

    const response = await GET(request(), params("e-1"));

    expect(response.status).toBe(401);
  });

  it("answers 503 when the API cannot be reached", async () => {
    openAdminStream.mockImplementation(async () => {
      throw new Error("connect ECONNREFUSED");
    });

    const response = await GET(request(), params("e-1"));

    expect(response.status).toBe(503);
  });

  /*
    An event that does not exist is the API's 404, refused before it opens the
    stream. Laundered into a 503 it would have EventSource retry, forever, a
    board for an event that is never going to appear.
  */
  it("passes an unknown event's 404 through", async () => {
    openAdminStream.mockImplementation(
      async () => new Response("not found", { status: 404 }),
    );

    const response = await GET(request(), params("e-unknown"));

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).not.toBe("text/event-stream");
  });

  it("passes an upstream refusal's status through", async () => {
    // An event Admin holding this URL is refused by the API: the route reads
    // the event from the address, so it is granted to the Super Admin alone.
    openAdminStream.mockImplementation(
      async () => new Response("forbidden", { status: 403 }),
    );

    const response = await GET(request(), params("e-1"));

    expect(response.status).toBe(403);
  });
});
