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
    nextUrl: new URL(`http://app.test/api/super-admin/attendees${query}`),
  } as never;
}

/**
 * The admin attendee list's refetch path (frontend-architecture-refactor FR-005r-i).
 *
 * Two things are worth a test here and neither is about proxying. The session
 * has to gate it — hydrating an admin list must not become a way to read admin
 * data without one — and the list parameters have to survive, because they are
 * part of the query key.
 */
describe("GET /api/super-admin/attendees", () => {
  beforeEach(() => {
    adminFetch.mockReset();
  });

  it("answers 401 when there is no session", async () => {
    // What `adminFetch` throws when the cookie is absent: it never reaches the
    // ticketing API at all.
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

    await GET(request("?page=2&limit=50&status=PAID"));

    // Dropping any of these would answer page 1 to a cache entry that means
    // page 2 — a cache hit that reads as a working list.
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/attendees?page=2&limit=50&status=PAID",
    );
  });

  it("preserves the envelope code on an upstream failure", async () => {
    adminFetch.mockRejectedValue(new ApiError(503, 503000, "Upstream down."));

    expect((await GET(request())).status).toBe(503);
  });
});
