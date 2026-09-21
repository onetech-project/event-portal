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

function request(query = "") {
  return {
    nextUrl: new URL(`http://app.test/api/admin/tenants${query}`),
  } as never;
}

/**
 * The tenants options a staff picker searches (spec 027 FR-198).
 *
 * The route exists because the picker loads lazily and a client component
 * cannot reach the API (Principle X). Two things are worth asserting: the search
 * parameters survive, because they are the query key — and which upstream the
 * SURFACE selects, since FR-203 lets a Super Admin search across every event and
 * an event-less request from them must not be sent to the Admin's list, whose
 * event comes from a session that has none.
 */
describe("GET /api/admin/tenants", () => {
  beforeEach(() => {
    adminFetch.mockReset();
    adminFetch.mockResolvedValue({
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      total_pages: 0,
    });
  });

  it("forwards the search parameters verbatim", async () => {
    await GET(request("?query=kopi&limit=20"));
    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/tenants?query=kopi&limit=20",
    );
  });

  it("asks the admin surface when no event is named", async () => {
    await GET(request("?query=kopi"));
    expect(String(adminFetch.mock.calls[0]?.[0])).toStartWith("/admin/tenants");
  });

  /**
   * An event Admin's list takes the event from their session (FR-044); a Super
   * Admin is bound to none. Naming the wider surface is not an escalation — it
   * is permissioned to role 5 alone, so an Admin who sent one is refused by the
   * API, not by this file.
   */
  it("asks the super-admin surface when an event is named", async () => {
    await GET(request("?event_id=e-1&query=kopi"));
    expect(String(adminFetch.mock.calls[0]?.[0])).toStartWith(
      "/super-admin/tenants",
    );
    expect(String(adminFetch.mock.calls[0]?.[0])).toContain("event_id=e-1");
  });

  /**
   * FR-203: a Super Admin's roster filter searches EVERY event, so it names no
   * event at all. Inferring the surface from `event_id` alone sent exactly this
   * request to `/admin/tenants`, which resolves an event from a session that has
   * none.
   */
  it("asks the super-admin surface for an event-less super-admin search", async () => {
    await GET(request("?scope=super-admin&query=kopi"));
    expect(String(adminFetch.mock.calls[0]?.[0])).toStartWith(
      "/super-admin/tenants",
    );
  });

  /** `scope` is this application's own routing hint and means nothing upstream. */
  it("does not forward the scope hint", async () => {
    await GET(request("?scope=super-admin&query=kopi&limit=20"));
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/tenants?query=kopi&limit=20",
    );
  });
});
