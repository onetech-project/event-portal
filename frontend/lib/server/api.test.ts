import { beforeEach, describe, expect, it, mock } from "bun:test";
import { stubEnv, stubGlobal } from "@/lib/test/globals";

import * as actualLogger from "./logger";

// A type-only import, which is erased at runtime and so does not defeat the
// mocks below. The values come from the dynamic import further down — that
// binding carries no type, which is why this line exists.
import type { ApiError as ApiErrorShape } from "./api";

const inboundHeaders = new Map<string, string>();
const readSessionToken = mock();
const logApiCall = mock();

mock.module("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => inboundHeaders.get(name.toLowerCase()) ?? null,
  }),
}));

mock.module("./session", () => ({
  readSessionToken: () => readSessionToken(),
}));

mock.module("./logger", () => ({
  ...actualLogger,
  logApiCall: (...args: unknown[]) => logApiCall(...args),
}));

const {
  API_CODES,
  ApiError,
  apiFetch,
  apiRequest,
  adminFetch,
  adminFetchBlob,
} = await import("./api");

const fetchMock = mock();

/** The API's own envelope, which is what every JSON endpoint returns. */
function envelope(data: unknown, code = 200000) {
  return new Response(JSON.stringify({ code, message: "Success", data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function failure(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The headers the wrapper actually sent on the nth call. */
function sentHeaders(call = 0): Record<string, string> {
  return fetchMock.mock.calls[call][1].headers as Record<string, string>;
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(envelope({ ok: true }));
  stubGlobal("fetch", fetchMock);
  inboundHeaders.clear();
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  logApiCall.mockReset();
  stubEnv("TRUST_PROXY_HEADERS", "true");
});

describe("the envelope", () => {
  it("returns the data, not the wrapper around it", async () => {
    fetchMock.mockResolvedValue(envelope({ order_number: "ORD-1" }));

    await expect(apiFetch("/ticket/order/ORD-1")).resolves.toEqual({
      order_number: "ORD-1",
    });
  });

  // A DELETE answers 204 and a caller awaiting it must not blow up on an empty
  // body. `response.json()` on nothing throws.
  it("survives a 204 with no body", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(apiFetch("/admin/events/evt-1")).resolves.toBeUndefined();
  });

  it("survives a 200 whose body is empty", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 200 }));

    await expect(apiFetch("/admin/events/evt-1")).resolves.toBeUndefined();
  });

  /**
   * The envelope's own code is logged, not an assumed success.
   *
   * A 2xx carrying some other code is exactly the disagreement worth having in
   * the log — recording 200000 regardless would erase it.
   */
  it("logs the code the envelope carried, not the one the status implies", async () => {
    fetchMock.mockResolvedValue(envelope({ ok: true }, 200001));

    await apiFetch("/event");

    expect(logApiCall.mock.calls[0][0]).toMatchObject({ code: 200001 });
  });
});

describe("error mapping", () => {
  /**
   * Callers branch on the number, never on the message text (FR-003). A wrapper
   * that flattened this to an Error would force every caller to match strings.
   */
  it("preserves the code, the message and the detail payload", async () => {
    fetchMock.mockResolvedValue(
      failure(400, {
        code: API_CODES.validation,
        message: "Validation failed.",
        data: { start_date: "Must be in the future." },
      }),
    );

    await expect(apiFetch("/admin/events")).rejects.toMatchObject({
      status: 400,
      code: API_CODES.validation,
      message: "Validation failed.",
      data: { start_date: "Must be in the future." },
    });
  });

  // A proxy or gateway failing in front of the API answers with HTML. The
  // caller still needs one error shape, and a numeric code.
  it("makes a well-formed error out of a response that is not an envelope", async () => {
    fetchMock.mockResolvedValue(
      new Response("<html>502 Bad Gateway</html>", { status: 502 }),
    );

    const error = await apiFetch("/event").catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      code: 502000,
      message: "Request failed with status 502.",
    });
  });

  it("falls back to a status-derived code when the envelope names none", async () => {
    fetchMock.mockResolvedValue(failure(500, { message: "boom" }));

    await expect(apiFetch("/event")).rejects.toMatchObject({ code: 500000 });
  });

  /**
   * A dropped connection surfaces as a TypeError from fetch. Wrapping it means
   * callers only ever handle one error shape — and the message is one a guest
   * can act on, rather than "fetch failed".
   */
  it("wraps a transport failure as an ApiError with the network code", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const error = await apiFetch("/event").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiErrorShape).code).toBe(API_CODES.network);
    expect((error as ApiErrorShape).message).toContain("Check your connection");
  });

  it("logs a transport failure with the transport's own words", async () => {
    fetchMock.mockRejectedValue(new TypeError("getaddrinfo ENOTFOUND api"));

    await apiFetch("/event").catch(() => {});

    expect(logApiCall.mock.calls[0][0]).toMatchObject({
      status: 0,
      code: API_CODES.network,
      message: "getaddrinfo ENOTFOUND api",
    });
  });

  // FR-005p: on a validation failure `data` is a map keyed by the fields the
  // guest submitted, so it travels on the error but never into the log.
  it("never logs the error's detail payload", async () => {
    fetchMock.mockResolvedValue(
      failure(400, {
        code: API_CODES.validation,
        message: "Validation failed.",
        data: { email: "rina@example.com is already registered" },
      }),
    );

    await apiFetch("/ticket/book").catch(() => {});

    expect(JSON.stringify(logApiCall.mock.calls)).not.toContain("rina@");
  });
});

describe("the admin credential", () => {
  it("attaches the session token to an admin call", async () => {
    await adminFetch("/admin/events");

    expect(sentHeaders().Authorization).toBe("Bearer jwt-abc");
  });

  // The guest half of the API must never carry one, and the distinction is the
  // whole reason `adminFetch` exists as a separate entry point.
  it("attaches nothing to an unauthenticated call", async () => {
    await apiFetch("/event");

    expect(sentHeaders()).not.toHaveProperty("Authorization");
    expect(readSessionToken).not.toHaveBeenCalled();
  });

  /**
   * With no session the call is refused HERE, before the request is made.
   *
   * Reaching the API to be told 401 costs a round trip to learn what this side
   * already knew, and the message is the one the admin needs either way.
   */
  it("refuses an admin call with no session, without calling the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const error = await adminFetch("/admin/events").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiErrorShape).code).toBe(API_CODES.unauthorized);
    expect((error as ApiErrorShape).message).toContain("sign in again");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

/**
 * The admin document downloads (spec 026) answer with bytes, not an envelope.
 *
 * They are fetched on this side because the credential is: the cookie is
 * `HttpOnly`, so the browser cannot attach it and cannot reach the API at all
 * (FR-006). That also keeps the token out of the URL, where it would be written
 * into API logs, proxy logs and browser history.
 */
describe("adminFetchBlob", () => {
  function pdf(status = 200, disposition?: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/pdf",
    };
    if (disposition !== undefined) {
      headers["Content-Disposition"] = disposition;
    }
    return new Response(
      new Blob(["%PDF-1.4 fake"], { type: "application/pdf" }),
      {
        status,
        headers,
      },
    );
  }

  it("attaches the session credential in the header, never in the URL", async () => {
    fetchMock.mockResolvedValue(pdf());

    await adminFetchBlob("/admin/orders/abc/tickets");

    expect(sentHeaders().Authorization).toBe("Bearer jwt-abc");
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("jwt-abc");
  });

  it("returns the bytes on success", async () => {
    fetchMock.mockResolvedValue(pdf());

    const file = await adminFetchBlob("/admin/orders/abc/tickets");

    expect(await file.blob.text()).toContain("%PDF");
  });

  it("reads the filename the server assigned", async () => {
    fetchMock.mockResolvedValue(
      pdf(200, 'attachment; filename="tickets-ORD-1.pdf"'),
    );

    const file = await adminFetchBlob("/admin/orders/abc/tickets");

    expect(file.filename).toBe("tickets-ORD-1.pdf");
  });

  // A proxy that strips the header must not produce a wrong name; the caller
  // supplies one built from the order number instead.
  it("reports no filename when the header is absent", async () => {
    fetchMock.mockResolvedValue(pdf(200));

    const file = await adminFetchBlob("/admin/orders/abc/tickets");

    expect(file.filename).toBe("");
  });

  it("parses the error envelope on a refusal", async () => {
    fetchMock.mockResolvedValue(
      failure(400, {
        code: 400007,
        message: "A registration has no receipt.",
        data: null,
      }),
    );

    await expect(
      adminFetchBlob("/admin/orders/abc/receipt"),
    ).rejects.toMatchObject({
      status: 400,
      code: 400007,
      message: "A registration has no receipt.",
    });
  });

  it("refuses without a session rather than sending an anonymous request", async () => {
    readSessionToken.mockResolvedValue(undefined);

    await expect(
      adminFetchBlob("/admin/orders/abc/tickets"),
    ).rejects.toMatchObject({ code: API_CODES.unauthorized });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the visitor's address", () => {
  /**
   * FR-005c. Once the application server is the only caller, every visitor
   * arrives at the API from one address unless this header carries their own —
   * and per-address protections stop distinguishing anyone.
   */
  it("forwards x-real-ip in preference to the chain", async () => {
    inboundHeaders.set("x-real-ip", "203.0.113.7");
    inboundHeaders.set("x-forwarded-for", "198.51.100.1, 203.0.113.7");

    await apiFetch("/event");

    expect(sentHeaders()["X-Forwarded-For"]).toBe("203.0.113.7");
  });

  /**
   * The LAST hop, not the first.
   *
   * The first entry is whatever the client claimed; the last is what the proxy
   * nearest this server actually accepted the connection from. Taking the first
   * would launder a spoofed address through us — the precise attack the
   * forwarding rule exists to close.
   */
  it("takes the last hop of the chain, never the client-supplied first", async () => {
    inboundHeaders.set("x-forwarded-for", "1.2.3.4, 5.6.7.8, 203.0.113.9");

    await apiFetch("/event");

    expect(sentHeaders()["X-Forwarded-For"]).toBe("203.0.113.9");
  });

  it("sends a single-entry chain, not the inbound one appended to", async () => {
    inboundHeaders.set("x-forwarded-for", "1.2.3.4, 203.0.113.9");

    await apiFetch("/event");

    expect(sentHeaders()["X-Forwarded-For"]).not.toContain(",");
  });

  // Off by configuration: a deployment with no proxy in front of it must not
  // believe a header any client can set.
  it("forwards nothing when proxy headers are not trusted", async () => {
    stubEnv("TRUST_PROXY_HEADERS", "false");
    inboundHeaders.set("x-real-ip", "203.0.113.7");

    await apiFetch("/event");

    expect(sentHeaders()).not.toHaveProperty("X-Forwarded-For");
  });

  it("forwards nothing when the request carries no address at all", async () => {
    await apiFetch("/event");

    expect(sentHeaders()).not.toHaveProperty("X-Forwarded-For");
  });
});

describe("the request itself", () => {
  // FR-004, Constitution VII: event listings, ticket types and quota are live
  // inventory. A reusable render cache would offer a guest tickets that are gone.
  it("never uses a reusable render cache", async () => {
    await apiFetch("/event");

    expect(fetchMock.mock.calls[0][1].cache).toBe("no-store");
  });

  it("serialises the body and declares its type", async () => {
    await apiFetch("/ticket/book", { method: "POST", body: { a: 1 } });

    expect(fetchMock.mock.calls[0][1].body).toBe('{"a":1}');
    expect(sentHeaders()["Content-Type"]).toBe("application/json");
  });

  // A GET has no body, and declaring a content type for one that does not exist
  // makes some proxies wait for it.
  it("declares no content type when there is no body", async () => {
    await apiFetch("/event");

    expect(sentHeaders()).not.toHaveProperty("Content-Type");
  });

  /**
   * FR-005n. The API registers its propagator unconditionally and samples
   * parent-based — it was written expecting an upstream service to become the
   * trace root, which is now this one.
   */
  it("always sends a traceparent", async () => {
    await apiFetch("/event");

    expect(sentHeaders().traceparent).toMatch(
      /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/,
    );
  });

  it("continues an inbound trace rather than starting a new one", async () => {
    inboundHeaders.set(
      "traceparent",
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    );

    await apiFetch("/event");

    expect(sentHeaders().traceparent).toContain(
      "4bf92f3577b34da6a3ce929d0e0e4736",
    );
  });
});

/**
 * `apiRequest` exists for the three responses that carry no envelope: the
 * payment status stream, the QR image, and HEAD. They must reach the API
 * through this module rather than around it, or FR-003's "only place" stops
 * being true the moment one of them is written.
 */
describe("apiRequest, the raw entry point", () => {
  it("returns the response without touching the body", async () => {
    const stream = new Response("data: {}\n\n", {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
    fetchMock.mockResolvedValue(stream);

    const response = await apiRequest("/ticket/order/ORD-1/status");

    expect(response).toBe(stream);
    expect(response.bodyUsed).toBe(false);
  });

  // Nothing here reads the body — a stream must stay unread — so the status is
  // all there is to log, scaled to keep the numeric-code invariant.
  it("logs a failure by its status rather than by a body it must not read", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 429 }));

    await apiRequest("/ticket/order/ORD-1/status");

    expect(logApiCall.mock.calls[0][0]).toMatchObject({
      status: 429,
      code: 429000,
    });
  });

  it("carries the credential when asked to", async () => {
    await apiRequest("/admin/orders/ord-1/qris", { auth: true });

    expect(sentHeaders().Authorization).toBe("Bearer jwt-abc");
  });
});
