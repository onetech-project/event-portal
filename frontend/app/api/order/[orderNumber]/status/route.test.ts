import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const apiRequest = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiRequest: (...args: unknown[]) => apiRequest(...args),
  };
});

const { GET } = await import("./route");

/** A request whose signal the handler is expected to forward. */
function requestFor(orderNumber = "ORD-20260818-A1B2C3D4") {
  const controller = new AbortController();
  return {
    request: { signal: controller.signal } as never,
    controller,
    context: { params: Promise.resolve({ orderNumber }) },
  };
}

function sse(body: string) {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

beforeEach(() => {
  apiRequest.mockReset().mockResolvedValue(sse("data: {}\n\n"));
});

describe("the upstream call", () => {
  it("asks the API for this order's stream, as a stream", async () => {
    const { request, context } = requestFor();

    await GET(request, context);

    expect(apiRequest).toHaveBeenCalledWith(
      "/ticket/checkout/ORD-20260818-A1B2C3D4/status",
      expect.objectContaining({
        headers: { Accept: "text/event-stream" },
      }),
    );
  });

  it("encodes the order number into the path", async () => {
    const { request, context } = requestFor("ORD/1");

    await GET(request, context);

    expect(apiRequest.mock.calls[0][0]).toBe("/ticket/checkout/ORD%2F1/status");
  });

  /**
   * The guest navigating away must close the upstream connection too.
   *
   * The API caps concurrent streams per address at ten. Without this the cap
   * fills with connections nobody is listening to, and the eleventh real guest
   * — on the same office or campus network — is refused a payment screen.
   */
  it("forwards the request's abort signal so a closed tab closes the stream", async () => {
    const { request, controller, context } = requestFor();

    await GET(request, context);

    expect(apiRequest.mock.calls[0][1].signal).toBe(controller.signal);
  });
});

describe("the stream itself", () => {
  /**
   * Piped through untouched, deliberately.
   *
   * The protocol carries a distinction this proxy must not flatten: an unnamed
   * `data:` frame reaches `onmessage`, while the server's NAMED `keep-alive`
   * beat does not — and the client uses exactly that difference to tell "the
   * stream is alive" from "the order changed". Parsing and re-emitting frames
   * here is the obvious way to lose it, so the body object is passed straight
   * along.
   */
  it("passes the upstream body through without reading it", async () => {
    const upstream = sse(
      'event: keep-alive\ndata: 1\n\ndata: {"status":"PAID"}\n\n',
    );
    apiRequest.mockResolvedValue(upstream);
    const { request, context } = requestFor();

    const response = await GET(request, context);

    expect(response.body).toBe(upstream.body);
    expect(upstream.bodyUsed).toBe(false);
  });

  it("preserves a named keep-alive frame verbatim", async () => {
    apiRequest.mockResolvedValue(
      sse('event: keep-alive\ndata: 1\n\ndata: {"status":"PENDING"}\n\n'),
    );
    const { request, context } = requestFor();

    const response = await GET(request, context);
    const text = await response.text();

    // The name survives — without it every beat would land on onmessage and the
    // screen would treat a heartbeat as an order change.
    expect(text).toContain("event: keep-alive");
    expect(text).toContain('data: {"status":"PENDING"}');
  });

  it("declares the stream's own content type", async () => {
    const { request, context } = requestFor();

    const response = await GET(request, context);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/event-stream; charset=utf-8",
    );
  });

  /**
   * `no-transform` matters as much as `no-cache`, and `X-Accel-Buffering`
   * matters more than either in the deployment this ships into: nginx buffers
   * proxied responses by default, which turns a live stream into one long
   * silence followed by everything at once.
   */
  it("tells every intermediary not to buffer or rewrite it", async () => {
    const { request, context } = requestFor();

    const response = await GET(request, context);

    expect(response.headers.get("Cache-Control")).toBe(
      "no-cache, no-store, no-transform",
    );
    expect(response.headers.get("X-Accel-Buffering")).toBe("no");
    expect(response.headers.get("Connection")).toBe("keep-alive");
  });
});

/**
 * The over-cap refusal, which is the case this handler most has to get right.
 *
 * The API answers 429/429001 before any SSE framing when an address already
 * holds ten connections. Wrapping that in a stream would hand the browser an
 * EventSource that opens successfully and then says nothing — indistinguishable
 * from a hung payment, and EventSource retries such a connection forever
 * because only a network-level drop stops it.
 */
describe("an over-cap refusal", () => {
  beforeEach(() => {
    apiRequest.mockResolvedValue(
      new Response(
        JSON.stringify({
          code: API_CODES.rateLimited,
          message: "Too many open status streams.",
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      ),
    );
  });

  it("arrives as JSON with the API's status, never as a stream", async () => {
    const { request, context } = requestFor();

    const response = await GET(request, context);

    expect(response.status).toBe(429);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(response.headers.get("Content-Type")).not.toContain("event-stream");
  });

  it("carries the API's own code and message through", async () => {
    const { request, context } = requestFor();

    const response = await GET(request, context);

    await expect(response.json()).resolves.toEqual({
      code: API_CODES.rateLimited,
      message: "Too many open status streams.",
    });
  });

  it("keeps a numeric code even when the refusal carries no envelope", async () => {
    apiRequest.mockResolvedValue(new Response("nope", { status: 503 }));
    const { request, context } = requestFor();

    const response = await GET(request, context);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: 503000 });
  });
});

describe("an unreachable API", () => {
  it("reports the failure as JSON rather than an empty stream", async () => {
    apiRequest.mockRejectedValue(
      new ApiError(0, API_CODES.network, "Could not reach the server."),
    );
    const { request, context } = requestFor();

    const response = await GET(request, context);

    // Status 0 is not a status a browser can be given; it becomes 502.
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      code: API_CODES.network,
    });
  });

  it("survives a failure that is not an ApiError at all", async () => {
    apiRequest.mockRejectedValue(new Error("something else entirely"));
    const { request, context } = requestFor();

    const response = await GET(request, context);

    expect(response.status).toBe(502);
    // The internal message is not repeated to the guest.
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain("something else entirely");
  });
});
