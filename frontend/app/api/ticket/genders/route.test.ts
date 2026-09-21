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

/**
 * The gender list's refetch path (FR-005a-i).
 *
 * In normal use nothing calls this: the list is hydrated with a session-long
 * freshness window and the dropdown is filled in the first paint. It exists for
 * the eviction case, which is otherwise silent — an empty required field on a
 * screen the guest has already committed to.
 */
describe("GET /api/ticket/genders", () => {
  beforeEach(() => {
    apiFetch.mockReset();
  });

  it("answers with the master list", async () => {
    apiFetch.mockResolvedValue([{ id: 1, name: "Male" }]);

    const response = await GET(request);

    expect(await response.json()).toEqual([{ id: 1, name: "Male" }]);
    expect(apiFetch).toHaveBeenCalledWith("/ticket/genders", expect.anything());
  });

  it("preserves the envelope code rather than answering an empty list", async () => {
    // An empty list would look like "no genders configured" and render a valid
    // but unusable form.
    apiFetch.mockRejectedValue(new ApiError(503, 503000, "Upstream down."));

    const response = await GET(request);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: 503000,
      message: "Upstream down.",
    });
  });
});
