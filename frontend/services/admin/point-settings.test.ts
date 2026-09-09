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

const { savePointSettings } = await import("./point-settings");

const input = {
  stepAmount: "10000",
  pointsPerStep: "10",
  minTransactionAmount: "10000",
  defaultBoothAward: "10",
  defaultAwardLimit: 1 as number | null,
  defaultAwardPeriod: "LIFETIME" as const,
  usernamePrefix: "jive",
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({});
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("savePointSettings", () => {
  it("sends the whole configuration as decimal strings", async () => {
    await savePointSettings(input);

    expect(adminFetch).toHaveBeenCalledWith("/admin/point-settings", {
      method: "PUT",
      body: {
        step_amount: "10000",
        points_per_step: "10",
        min_transaction_amount: "10000",
        default_booth_award: "10",
        default_award_limit: 1,
        default_award_period: "LIFETIME",
        username_prefix: "jive",
      },
    });
  });

  // null is UNLIMITED — a real setting, not a missing one — so it must be SENT
  // rather than omitted, or the API would leave the previous number in place.
  it("sends null for unlimited rather than omitting it", async () => {
    await savePointSettings({ ...input, defaultAwardLimit: null });

    const body = adminFetch.mock.calls[0][1].body as Record<string, unknown>;
    expect(body).toHaveProperty("default_award_limit", null);
  });

  /**
   * FR-073 requires the refusal to NAME the offending value, and this screen
   * keys everything by the API's own names — its client-side validator does
   * too. So the field map passes through UNMAPPED.
   *
   * An earlier version mapped `step_amount` to `stepAmount` here, which filed
   * the message under a key the form never looked up: the refusal rendered
   * nowhere and the submission looked like it had silently failed. The
   * assertion is on the API's name for that reason.
   */
  it("passes the API's field map through under the API's names", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Refused.", {
        step_amount: "must be greater than zero",
      }),
    );

    const result = await savePointSettings(input);

    expect(result.fieldErrors).toMatchObject({
      step_amount: "must be greater than zero",
    });
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await savePointSettings(input);

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
