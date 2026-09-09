import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = mock();
const readSessionToken = mock();

mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  adminFetch: (...args: unknown[]) => adminFetch(...args),
}));

mock.module("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

const { adjustBalance, proofsForEntry } = await import("./ledger");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({});
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("adjustBalance", () => {
  it("sends the target, the signed delta and the reason", async () => {
    await adjustBalance({
      email: "ada@example.com",
      delta: "-20",
      reason: "Mis-keyed",
    });

    expect(adminFetch).toHaveBeenCalledWith("/admin/points/adjust", {
      method: "POST",
      body: { email: "ada@example.com", delta: "-20", reason: "Mis-keyed" },
    });
  });

  /**
   * FR-110: any amount, either direction, no cap and no approval.
   *
   * The control is accountability rather than restriction, so a client-side
   * magnitude limit would refuse exactly the case corrections exist for — an
   * award mis-keyed by two orders of magnitude.
   */
  it("imposes no limit on magnitude or sign", async () => {
    for (const delta of ["-1000000", "1000000", "0.5", "-0.5"]) {
      adminFetch.mockClear();
      const result = await adjustBalance({ email: "ada@example.com", delta });

      expect(result.status).toBe("success");
      expect(adminFetch.mock.calls[0][1].body.delta).toBe(delta);
    }
  });

  // The event is never named: the API takes it from the session, which is what
  // makes another event's ledger unaddressable (FR-109).
  it("names no event", async () => {
    await adjustBalance({ email: "ada@example.com", delta: "5" });
    expect(adminFetch.mock.calls[0][1].body).not.toHaveProperty("event_id");
  });

  /**
   * FR-114. A balance exists only for someone who attended, so the refusal has
   * to reach the email field — reported as a banner, an admin retypes the
   * amount rather than the address that was actually wrong.
   */
  it("puts a no-ticket refusal against the email", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Refused.", {
        email: "no ticket at this event",
      }),
    );

    const result = await adjustBalance({
      email: "nobody@example.com",
      delta: "5",
    });

    expect(result.fieldErrors).toMatchObject({
      email: "no ticket at this event",
    });
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await adjustBalance({
      email: "ada@example.com",
      delta: "5",
    });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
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
