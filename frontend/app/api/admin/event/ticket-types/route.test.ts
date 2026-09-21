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

beforeEach(() => {
  adminFetch.mockReset();
  adminFetch.mockResolvedValue([]);
});

/**
 * The event Admin's own ticket types (spec 027 FR-231, FR-245).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ROUTE IS THE SUBJECT, AND IT IS THE THING THAT WAS WRONG.
 *
 * Before this existed, the Admin workspace refetched its ticket types from
 * `/api/super-admin/…`, which an event Admin has no permission to call.
 * `auth.Authorize` fails CLOSED, so the refetch 403'd and React Query quietly
 * kept the entry the server had hydrated — a list that could never renew itself,
 * on a page that looked perfectly healthy.
 *
 * Found while restoring Delete (FR-245): the delete succeeded and the row stayed
 * on screen.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("GET /api/admin/event/ticket-types", () => {
  it("reads the ADMIN route, never the Super Admin's", async () => {
    await GET();

    expect(adminFetch).toHaveBeenCalledWith("/admin/ticket-types");
  });

  /**
   * NO `event_id`. The API route forces the event from the caller's session, so
   * there is no parameter here that could widen the scope (FR-231). A caller
   * that started passing one would be asking for an event it may not hold.
   */
  it("names no event, because the session does", async () => {
    await GET();

    const [path] = adminFetch.mock.calls[0] as [string];
    expect(path).not.toContain("event_id");
  });

  it("answers with what the API returned", async () => {
    adminFetch.mockResolvedValue([{ id: "x" }]);

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ id: "x" }]);
  });

  /**
   * Live data, never cached: quota and the sold buckets move because guests act.
   * A cached copy is a figure that has already moved.
   */
  it("refuses to be cached", async () => {
    const response = await GET();

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
