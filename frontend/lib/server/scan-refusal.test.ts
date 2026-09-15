import { describe, expect, it } from "bun:test";

import { API_CODES, ApiError } from "@/lib/server/api";

import { refusalFromScanError } from "./scan-refusal";

describe("refusalFromScanError", () => {
  it("reads an unknown code or another event's ticket as not recognised", () => {
    expect(
      refusalFromScanError(
        new ApiError(
          404,
          API_CODES.notFound,
          "That ticket was not recognised.",
        ),
      ),
    ).toEqual({ reason: "not_found", from: null, until: null });
  });

  it("sends a visitor who has not been through the gate to the entrance", () => {
    expect(
      refusalFromScanError(
        new ApiError(409, API_CODES.ticketNotAdmitted, "…entrance…"),
      ).reason,
    ).toBe("not_admitted");
  });

  it("carries a closed leaderboard window's bounds (FR-275)", () => {
    const error = new ApiError(409, API_CODES.leaderboardClosed, "closed", {
      from: "2026-09-15T00:00:00Z",
      to: "2026-09-15T09:00:00Z",
    });

    expect(refusalFromScanError(error)).toEqual({
      reason: "leaderboard_closed",
      from: "2026-09-15T00:00:00Z",
      until: "2026-09-15T09:00:00Z",
    });
  });

  it("tells a window that has not opened from one that has closed", () => {
    const error = new ApiError(409, API_CODES.leaderboardNotOpen, "not open", {
      from: "2026-09-16T00:00:00Z",
      to: null,
    });

    expect(refusalFromScanError(error)).toEqual({
      reason: "leaderboard_not_open",
      from: "2026-09-16T00:00:00Z",
      until: null,
    });
  });

  it("does not trust a window it cannot read", () => {
    const error = new ApiError(409, API_CODES.leaderboardClosed, "closed", {
      from: 42,
    });

    expect(refusalFromScanError(error)).toEqual({
      reason: "leaderboard_closed",
      from: null,
      until: null,
    });
  });

  // The known gap, pinned so that closing it is a visible change: see the note
  // on the function.
  it("still reads any other failure as not recognised", () => {
    expect(
      refusalFromScanError(new ApiError(500, API_CODES.internal, "boom"))
        .reason,
    ).toBe("not_found");
    expect(refusalFromScanError(new Error("network")).reason).toBe("not_found");
  });
});
