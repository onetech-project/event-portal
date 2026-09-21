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

const request = (signal = new AbortController().signal) =>
  ({ signal }) as unknown as import("next/server").NextRequest;
const context = { params: Promise.resolve({ id: "sub-1" }) };

const PROOFS = {
  proofs: [
    {
      role: "follow_event",
      url: "https://store.example/a",
      expires_at: "2026-09-18T10:05:00Z",
    },
    {
      role: "follow_platform",
      url: "https://store.example/b",
      expires_at: "2026-09-18T10:05:00Z",
    },
    {
      role: "story",
      url: "https://store.example/c",
      expires_at: "2026-09-18T10:05:00Z",
    },
  ],
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(PROOFS);
});

describe("GET /api/super-admin/story-submissions/[id]/proofs", () => {
  it("returns the three links from the super-admin surface", async () => {
    const response = await GET(request(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(PROOFS);
    expect(adminFetch.mock.calls[0][0]).toBe(
      "/super-admin/story-submissions/sub-1/proofs",
    );
  });

  // Presigned reads expire in five minutes; a cached copy would outlive the
  // credential and then serve a dead address.
  it("is never cached", async () => {
    const response = await GET(request(), context);

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("passes a refusal straight back", async () => {
    adminFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        404,
        404001,
        "That submission was not found.",
      ),
    );

    const response = await GET(request(), context);

    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe(404001);
  });

  it("passes the caller's abort signal upstream", async () => {
    const controller = new AbortController();

    await GET(request(controller.signal), context);

    expect(adminFetch.mock.calls[0][1].signal).toBe(controller.signal);
  });
});
