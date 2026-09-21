import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";
import type { AwardRecorded } from "@/types/points/booth";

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

const { awardPoints } = await import("./award-points");

const GRANTED: AwardRecorded = {
  entry_id: "6d1f0f0e-0000-4000-8000-000000000003",
  visitor_name: "Budi Santoso",
  points_awarded: "10",
  balance_after: "40",
  already_awarded: 1,
  games_played: 3,
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(GRANTED);
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("awardPoints", () => {
  it("names only the ticket — no amount, no override, no file (FR-097)", async () => {
    const result = await awardPoints("ticket-1");

    expect(result).toEqual({ status: "success", award: GRANTED });
    expect(adminFetch).toHaveBeenCalledWith("/game-master/award", {
      method: "POST",
      body: { ticket_id: "ticket-1" },
    });
    // The whole body, asserted as a whole: an added `points` or `amount` field
    // would be an operator deciding what a visitor is worth.
    expect(Object.keys(adminFetch.mock.calls[0][1].body)).toEqual([
      "ticket_id",
    ]);
  });

  /**
   * FR-100. The message names the booth and the limit, and it must survive the
   * trip: `actionFailure` replaces the words of any code not in SPEAKABLE_CODES
   * with a generic line, which would leave an operator unable to explain the
   * refusal to the person in front of them.
   */
  it("passes a spent allowance through in the API's own words", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.awardLimitReached,
        "Ring Toss has already awarded this ticket. Each ticket may be awarded once here.",
      ),
    );

    const result = await awardPoints("ticket-1");

    expect(result.status).toBe("error");
    expect(result.code).toBe(409010);
    expect(result.message).toContain("Ring Toss");
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await awardPoints("ticket-1");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
