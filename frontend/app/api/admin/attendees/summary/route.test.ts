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
    nextUrl: new URL(`http://app.test/api/admin/attendees/summary${query}`),
  } as never;
}

/**
 * The attendees summary's refetch path (spec 027 FR-234, FR-235).
 *
 * The session has to gate it, and the filters have to reach the API — including
 * `status`, which the SERVICE then ignores. Stripping it here would move that
 * rule into a proxy that cannot explain it.
 */
describe("GET /api/admin/attendees/summary", () => {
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

  /**
   * FORWARDED ON PURPOSE. The counts ignore it upstream (FR-234) — the rule
   * lives in the service, not here, so one filter object serves the list and
   * its summary.
   */
  it("forwards the status filter for the service to ignore", async () => {
    adminFetch.mockResolvedValue({ statuses: [] });

    await GET(request("?status=PAID"));

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/attendees/summary?status=PAID",
    );
  });

  /**
   * THE SCOPE IS NOT THE CLIENT'S TO NAME. An Admin holds one event; sending
   * another event's id must not reach the API, where it would be refused and
   * read as a bug in this file.
   */
  it("drops event_id rather than forwarding it", async () => {
    adminFetch.mockResolvedValue({ statuses: [] });

    await GET(request("?event_id=someone-elses&search=budi"));

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/attendees/summary?search=budi",
    );
  });

  it("asks for the unfiltered summary when there is no query", async () => {
    adminFetch.mockResolvedValue({ statuses: [] });

    await GET(request());

    expect(adminFetch).toHaveBeenCalledWith("/admin/attendees/summary");
  });

  it("preserves the envelope code on an upstream failure", async () => {
    adminFetch.mockRejectedValue(new ApiError(503, 503000, "Upstream down."));

    expect((await GET(request())).status).toBe(503);
  });
});
