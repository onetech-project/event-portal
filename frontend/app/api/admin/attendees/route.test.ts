import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});

const { GET } = await import("./route");

function request(query = "") {
  return {
    nextUrl: new URL(`http://app.test/api/admin/attendees${query}`),
  } as never;
}

/**
 * The event Admin's attendee list refetch path (spec 027 FR-231).
 *
 * Three things are worth a test and none is about proxying. The session has to
 * gate it; the list parameters have to survive, because they are part of the
 * query key; and `event_id` has to be DROPPED rather than forwarded — the
 * Admin's scope comes from their session upstream, and a proxy that passed one
 * along would be offering a scope the API is built to refuse.
 */
describe("GET /api/admin/attendees", () => {
  beforeEach(() => {
    adminFetch.mockReset();
  });

  it("answers 401 when there is no session", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(401, API_CODES.unauthorized, "Your session has expired."),
    );

    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: API_CODES.unauthorized,
      message: "Your session has expired.",
    });
  });

  it("passes the list parameters through, because the key carries them", async () => {
    adminFetch.mockResolvedValue({ items: [], page: 2, limit: 50 });

    await GET(request("?page=2&limit=50"));

    expect(adminFetch).toHaveBeenCalledWith("/admin/attendees?page=2&limit=50");
  });

  /**
   * THE SCOPE IS NOT THE CLIENT'S TO NAME. An Admin holds one event; sending
   * another event's id must not reach the API, where it would be refused and
   * read as a bug in this file.
   */
  it("drops event_id rather than forwarding it", async () => {
    adminFetch.mockResolvedValue({ items: [] });

    await GET(request("?event_id=someone-elses&page=1"));

    expect(adminFetch).toHaveBeenCalledWith("/admin/attendees?page=1");
  });

  it("asks for the unparameterised list when there is no query", async () => {
    adminFetch.mockResolvedValue({ items: [] });

    await GET(request());

    expect(adminFetch).toHaveBeenCalledWith("/admin/attendees");
  });

  it("preserves the envelope code on an upstream failure", async () => {
    adminFetch.mockRejectedValue(new ApiError(503, 503000, "Upstream down."));

    expect((await GET(request())).status).toBe(503);
  });
});
