import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actualLibServerApi from "@/lib/server/api";

const adminFetch = mock();

mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  adminFetch: (...args: unknown[]) => adminFetch(...args),
}));

const { GET } = await import("./route");

/**
 * The events a Super Admin may place a staff account on (spec 027 FR-199).
 *
 * The route exists because the picker is a client component and a client
 * component cannot reach the API (Principle X).
 */
describe("GET /api/super-admin/events/options", () => {
  beforeEach(() => {
    adminFetch.mockReset();
    adminFetch.mockResolvedValue([{ id: "e1", name: "JIVE Jakarta" }]);
  });

  it("asks for the whole catalogue, not a page", async () => {
    await GET();
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/events/options");
  });

  it("returns what the API served", async () => {
    const response = await GET();
    expect(await response.json()).toEqual([{ id: "e1", name: "JIVE Jakarta" }]);
  });
});
