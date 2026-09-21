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

// The handler takes no request: its destination is fixed and it reads no
// parameters, so there is nothing for a caller to influence.

/**
 * The social platform list's refetch path (frontend-architecture-refactor FR-005r-i).
 *
 * Two things are worth a test here and neither is about proxying. The session
 * has to gate it — hydrating an admin list must not become a way to read admin
 * data without one — and the list parameters have to survive, because they are
 * part of the query key.
 */
describe("GET /api/super-admin/social-media", () => {
  beforeEach(() => {
    adminFetch.mockReset();
  });

  it("answers 401 when there is no session", async () => {
    // What `adminFetch` throws when the cookie is absent: it never reaches the
    // ticketing API at all.
    adminFetch.mockRejectedValue(
      new ApiError(401, API_CODES.unauthorized, "Your session has expired."),
    );

    const response = await GET();

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: API_CODES.unauthorized,
      message: "Your session has expired.",
    });
  });

  it("addresses one fixed path", async () => {
    adminFetch.mockResolvedValue([]);

    await GET();

    // No argument reaches it, so there is nothing a caller could redirect.
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/social-media");
  });

  it("preserves the envelope code on an upstream failure", async () => {
    adminFetch.mockRejectedValue(new ApiError(503, 503000, "Upstream down."));

    expect((await GET()).status).toBe(503);
  });
});
