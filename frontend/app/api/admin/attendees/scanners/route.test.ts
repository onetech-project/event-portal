import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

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

/** The request shape Next hands a route handler; only `nextUrl` is read. */
function req(query = "") {
  return {
    nextUrl: new URL(`http://app.test/api/admin/attendees/scanners${query}`),
  } as never;
}

/**
 * The event Admin's Scanner filter options (spec 027 FR-268).
 *
 * The route exists because the filter is a client component and a client
 * component cannot reach the API (Principle X).
 */
describe("GET /api/admin/attendees/scanners", () => {
  beforeEach(() => {
    adminFetch.mockReset();
    adminFetch.mockResolvedValue({
      items: [{ id: "u1", name: "Budi" }],
      page: 1,
      limit: 10,
      total: 1,
      total_pages: 1,
    });
  });

  it("forwards the paging and search the picker asked for", async () => {
    await GET(req("?page=2&limit=10&query=bud"));

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/attendees/scanners?page=2&limit=10&query=bud",
    );
  });

  /**
   * `event_id` IS DROPPED, not forwarded.
   *
   * This list is single-event by definition and the API takes the scope from
   * the session. Passing one along would offer a scope the API is built to
   * ignore, and the mismatch would read as a bug in the handler.
   */
  it("drops an event_id a caller tried to supply", async () => {
    await GET(req("?event_id=someone-elses-event&limit=10"));

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/attendees/scanners?limit=10",
    );
  });

  it("returns what the API served", async () => {
    const response = await GET(req());
    expect(await response.json()).toMatchObject({
      items: [{ id: "u1", name: "Budi" }],
    });
  });
});
