import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { ApiError } from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});

const { GET } = await import("./route");

const request = { signal: new AbortController().signal } as never;
const context = (slug: string) => ({ params: Promise.resolve({ slug }) });

/** The quota refetch path — the read the focus refresh exists for (FR-005r-i). */
describe("GET /api/events/[slug]/ticket-types", () => {
  beforeEach(() => {
    apiFetch.mockReset();
  });

  it("answers with the ticket types for the event in the address", async () => {
    apiFetch.mockResolvedValue([{ id: "t1", quota: 4 }]);

    const response = await GET(request, context("a-gig"));

    expect(await response.json()).toEqual([{ id: "t1", quota: 4 }]);
    expect(apiFetch).toHaveBeenCalledWith("/ticket/a-gig", expect.anything());
  });

  it("encodes the slug rather than interpolating it raw", async () => {
    apiFetch.mockResolvedValue([]);

    // A slug is user-supplied. Interpolated raw, `../admin/orders` walks the
    // proxy off its own path.
    await GET(request, context("../admin/orders"));

    expect(apiFetch).toHaveBeenCalledWith(
      "/ticket/..%2Fadmin%2Forders",
      expect.anything(),
    );
  });

  it("preserves the envelope code", async () => {
    apiFetch.mockRejectedValue(new ApiError(404, 404002, "No such event."));

    const response = await GET(request, context("gone"));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: 404002,
      message: "No such event.",
    });
  });
});
