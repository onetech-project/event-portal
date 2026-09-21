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
    nextUrl: new URL(
      `http://app.test/api/admin/users/username-available${query}`,
    ),
  } as never;
}

/**
 * Whether a username is still free (spec 027 FR-204).
 *
 * The route exists because the check runs on blur, in the browser, which cannot
 * reach the API (Principle X). Two things are worth asserting: the username
 * survives the hop, and the SURFACE selects the upstream — uniqueness is global,
 * so both answer identically and only the permission differs.
 */
describe("GET /api/admin/users/username-available", () => {
  beforeEach(() => {
    adminFetch.mockReset();
    adminFetch.mockResolvedValue({ username: "budi_01", available: true });
  });

  it("asks the admin surface by default", async () => {
    await GET(request("?username=budi_01"));
    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/users/username-available?username=budi_01",
    );
  });

  it("asks the super-admin surface when the scope says so", async () => {
    await GET(request("?username=budi_01&scope=super-admin"));
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/users/username-available?username=budi_01",
    );
  });

  /** `scope` is this application's own routing hint and means nothing upstream. */
  it("does not forward the scope hint", async () => {
    await GET(request("?username=budi_01&scope=super-admin"));
    expect(String(adminFetch.mock.calls[0]?.[0])).not.toContain("scope=");
  });
});
