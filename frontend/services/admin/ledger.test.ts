import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});

vi.mock("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

// `adjustBalance` and its cases were deleted on 2026-09-10 with FR-221: the
// dialog that called it is gone and the capability is API-only now. The
// endpoint keeps its own coverage in the Go suite and in event-admin.spec.ts.
const { proofsForEntry } = await import("./ledger");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({});
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("proofsForEntry", () => {
  it("asks for one entry's proofs", async () => {
    adminFetch.mockResolvedValue([
      {
        id: "p-1",
        url: "https://store/x",
        content_type: "image/jpeg",
        expires_in_seconds: 300,
      },
    ]);

    const result = await proofsForEntry("e-1");

    expect(adminFetch).toHaveBeenCalledWith("/admin/ledger/e-1/proofs");
    expect(result.proofs?.[0].url).toBe("https://store/x");
  });

  it("escapes the id on its way into the path", async () => {
    adminFetch.mockResolvedValue([]);
    await proofsForEntry("a/b");
    expect(adminFetch.mock.calls[0][0]).toBe("/admin/ledger/a%2Fb/proofs");
  });

  it("refuses without a session", async () => {
    readSessionToken.mockResolvedValue(undefined);
    expect((await proofsForEntry("e-1")).status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
