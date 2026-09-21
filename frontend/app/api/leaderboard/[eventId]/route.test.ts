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
const context = (eventId: string) => ({ params: Promise.resolve({ eventId }) });

describe("GET /api/leaderboard/[eventId]", () => {
  beforeEach(() => {
    apiFetch.mockReset();
  });

  it("answers with the public board, never cached", async () => {
    const board = { entries: [], event: { id: "ev-1" } };
    apiFetch.mockResolvedValue(board);

    const response = await GET(request, context("ev-1"));

    expect(await response.json()).toEqual(board);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(apiFetch.mock.calls[0][0]).toBe("/leaderboard/ev-1");
  });

  it("encodes the id, so a crafted value cannot reach another path", async () => {
    apiFetch.mockResolvedValue({});

    await GET(request, context("../admin/ledger"));

    expect(apiFetch.mock.calls[0][0]).toBe("/leaderboard/..%2Fadmin%2Fledger");
  });

  it("passes the API's refusal through with its status", async () => {
    apiFetch.mockRejectedValue(new ApiError(404, 404001, "Event not found."));

    const response = await GET(request, context("gone"));

    expect(response.status).toBe(404);
  });
});
