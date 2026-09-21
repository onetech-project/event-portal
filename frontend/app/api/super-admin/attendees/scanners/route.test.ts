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

function req(query = "") {
  return {
    nextUrl: new URL(
      `http://app.test/api/super-admin/attendees/scanners${query}`,
    ),
  } as never;
}

/**
 * The Super Admin's Scanner filter options (spec 027 FR-268).
 */
describe("GET /api/super-admin/attendees/scanners", () => {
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

  /**
   * `event_id` IS FORWARDED HERE — the opposite of the Admin's copy, and of
   * every other Super Admin list route, which widens to all events without one.
   *
   * "Every gate keeper on every event" is not a set any Scanner filter wants:
   * the column names who admitted tickets on ONE event.
   */
  it("forwards the event the options belong to", async () => {
    await GET(req("?event_id=e1&page=1&limit=10"));

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/attendees/scanners?event_id=e1&page=1&limit=10",
    );
  });

  /**
   * The API refuses a request with no event, and this handler forwards rather
   * than second-guessing it — a check here would be a second, divergent rule
   * that could drift from the one that actually enforces.
   */
  it("forwards a request with no event rather than refusing it itself", async () => {
    await GET(req());

    expect(adminFetch).toHaveBeenCalledWith("/super-admin/attendees/scanners");
  });
});
