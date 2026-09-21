import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { ApiError } from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});

const { GET } = await import("./route");

const request = { signal: new AbortController().signal } as never;

/**
 * The listing's refetch path (frontend-architecture-refactor FR-005r-i).
 *
 * What matters here is not that it proxies — it is that its destination is
 * fixed in the module. A handler that took its upstream path from the caller
 * would be a general-purpose "call the API" endpoint published to the browser,
 * which is the one thing FR-003a and FR-014a exist to prevent.
 */
describe("GET /api/events", () => {
  beforeEach(() => {
    apiFetch.mockReset();
  });

  it("answers with the rows the hydrated key describes", async () => {
    const rows = [{ id: "1", slug: "gig", name: "A Gig" }];
    apiFetch.mockResolvedValue(rows);

    const response = await GET(request);

    expect(await response.json()).toEqual(rows);
    expect(response.status).toBe(200);
    // Live data. A cached copy is a listing that has already moved.
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("addresses one fixed path, whatever the caller sends", async () => {
    apiFetch.mockResolvedValue([]);

    await GET({
      signal: new AbortController().signal,
      // A caller trying to redirect the proxy at something else.
      nextUrl: new URL("http://app.test/api/events?path=/admin/orders"),
    } as never);

    expect(apiFetch).toHaveBeenCalledWith("/event", expect.anything());
  });

  it("preserves the envelope code rather than flattening it to 500", async () => {
    apiFetch.mockRejectedValue(new ApiError(404, 404002, "No events."));

    const response = await GET(request);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: 404002,
      message: "No events.",
    });
  });

  it("answers 502 when the API could not be reached at all", async () => {
    // status 0 is no response, not a client error: the browser should retry.
    apiFetch.mockRejectedValue(new ApiError(0, 503000, "Network error."));

    expect((await GET(request)).status).toBe(502);
  });
});
