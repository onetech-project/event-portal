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

/** The package refetch path — its own key, so its own fetcher (FR-005r-i). */
describe("GET /api/events/[slug]/packages", () => {
  beforeEach(() => {
    apiFetch.mockReset();
  });

  it("answers with the packages for the event in the address", async () => {
    apiFetch.mockResolvedValue([{ id: "p1" }]);

    const response = await GET(request, context("a-gig"));

    expect(await response.json()).toEqual([{ id: "p1" }]);
    expect(apiFetch).toHaveBeenCalledWith("/packages/a-gig", expect.anything());
  });

  it("encodes the slug", async () => {
    apiFetch.mockResolvedValue([]);

    await GET(request, context("../admin/fees"));

    expect(apiFetch).toHaveBeenCalledWith(
      "/packages/..%2Fadmin%2Ffees",
      expect.anything(),
    );
  });

  it("preserves the envelope code", async () => {
    apiFetch.mockRejectedValue(new ApiError(502, 502000, "Upstream down."));

    expect((await GET(request, context("a-gig"))).status).toBe(502);
  });
});
