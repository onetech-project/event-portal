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
      )?.reason,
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

  // Spec 026 FR-019b. The operator is signed out; the ticket was never read.
  it("reads a refused session as signed out, not as an unknown ticket", () => {
    expect(
      refusalFromScanError(
        new ApiError(401, API_CODES.unauthorized, "Sign in to continue."),
      ),
    ).toEqual({ reason: "signed_out", from: null, until: null });
  });

  // The gap this closed (2026-09-17): every other failure used to read as "not
  // recognised". It is not a refusal, so the page rethrows it to the
  // workspace's error boundary.
  it.each([
    ["a server fault", new ApiError(500, API_CODES.internal, "boom")],
    ["a permission refusal", new ApiError(403, API_CODES.forbidden, "no")],
    ["a transport failure", new ApiError(0, API_CODES.network, "offline")],
    ["something that is not an ApiError", new Error("network")],
  ])("does not call %s a refusal", (_label, error) => {
    expect(refusalFromScanError(error)).toBeNull();
  });
});
