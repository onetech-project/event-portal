import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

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

const { savePointSettings } = await import("./point-settings");

const input = {
  tenantRule: {
    // CONDITIONS is active, and the multiply branch is populated anyway. That
    // is the shape every save has to send (FR-211), so it is the shape the
    // fixture uses.
    mode: "CONDITIONS" as const,
    multiply: { amount: "10000", point: "10" },
    conditions: [{ operator: ">" as const, amount: "20000", point: "20" }],
  },
  defaultBoothAward: "10",
  defaultAwardLimit: 1 as number | null,
  defaultAwardPeriod: "LIFETIME" as const,
  socialPointsPerUpload: "10",
  socialUploadLimit: 1,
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
        tenant_rule: {
          mode: "CONDITIONS",
          multiply: { amount: "10000", point: "10" },
          conditions: [{ operator: ">", amount: "20000", point: "20" }],
        },
        default_booth_award: "10",
        default_award_limit: 1,
        default_award_period: "LIFETIME",
        social_points_per_upload: "10",
        social_upload_limit: 1,
      },
    });
  });

  /*
   * THE INACTIVE BRANCH IS SENT, and this is the assertion that observes it.
   *
   * The API refuses a partial document rather than merging it into what is
   * stored (FR-211), so a save that dropped `multiply` while in CONDITIONS mode
   * would be rejected — and, before the two modes shared one document, the same
   * omission silently reset the step amount instead. Either way the symptom
   * appears one mode switch later, which is why it is asserted here rather than
   * left to a scenario.
   */
  it("sends the branch the mode is not using", async () => {
    await savePointSettings(input);

    const body = adminFetch.mock.calls[0][1].body as {
      tenant_rule: { mode: string; multiply: unknown };
    };
    expect(body.tenant_rule.mode).toBe("CONDITIONS");
    expect(body.tenant_rule.multiply).toEqual({
      amount: "10000",
      point: "10",
    });
  });

  // The prefix left this payload with its column (migration 000039), and the
  // minimum left with its rule (FR-068). Neither may come back by accident.
  it("sends neither the handle prefix nor a minimum", async () => {
    await savePointSettings(input);

    const body = adminFetch.mock.calls[0][1].body as Record<string, unknown>;
    expect(body).not.toHaveProperty("username_prefix");
    expect(body).not.toHaveProperty("min_transaction_amount");
    expect(body).not.toHaveProperty("step_amount");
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
