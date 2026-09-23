import { describe, expect, it } from "vitest";

import { API_CODES, ApiError } from "./api";
import { proxyStream } from "./stream-route";

/**
 * The status mapping both leaderboard stream routes share.
 *
 * Tested HERE as well as through each route, because this is the one place a
 * change reaches both: a regression in it would pass one route's tests only if
 * that route's tests happened to cover the case.
 */
describe("proxyStream", () => {
  it("pipes an open stream through with headers nothing may buffer", async () => {
    const response = await proxyStream(
      async () => new Response("data: {}\n\n", { status: 200 }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.headers.get("Cache-Control")).toBe(
      "no-cache, no-transform",
    );
    expect(response.headers.get("X-Accel-Buffering")).toBe("no");
    expect(await response.text()).toBe("data: {}\n\n");
  });

  it("answers an API refusal's own status, never a redirect", async () => {
    // EventSource follows no redirect usefully; the 401 is what it can act on.
    const response = await proxyStream(async () => {
      throw new ApiError(401, API_CODES.unauthorized, "Signed out.");
    });

    expect(response.status).toBe(401);
  });

  it("answers 503 for a failure that is not the API's", async () => {
    // Retried by EventSource on its own schedule — the right answer to a blip.
    const response = await proxyStream(async () => {
      throw new Error("connect ECONNREFUSED");
    });

    expect(response.status).toBe(503);
  });

  it("passes an upstream non-OK status through unchanged", async () => {
    // A 404 for an event that does not exist is final. Laundered into a 503 it
    // would have EventSource retry, forever, a stream that cannot open.
    for (const status of [403, 404]) {
      const response = await proxyStream(
        async () => new Response("refused", { status }),
      );
      expect(response.status).toBe(status);
      expect(response.headers.get("Content-Type")).not.toBe(
        "text/event-stream",
      );
    }
  });

  it("does not dress an empty upstream answer up as a stream", async () => {
    // The status is passed through as the route always did; what matters is
    // the Content-Type. EventSource refuses anything that is not
    // `text/event-stream`, so a bodiless answer ends the attempt rather than
    // looking like a live connection that never sends a frame.
    const response = await proxyStream(
      async () => new Response(null, { status: 200 }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).not.toBe("text/event-stream");
    expect(await response.text()).toBe("stream unavailable");
  });
});
