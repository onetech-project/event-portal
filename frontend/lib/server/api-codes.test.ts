import { describe, expect, it } from "bun:test";

import { API_CODES } from "./api-codes";

describe("API_CODES", () => {
  // Two names on one number would make a caller's branch fire for a refusal
  // it was never written for.
  it("gives every name its own number", () => {
    const numbers = Object.values(API_CODES);

    expect(new Set(numbers).size).toBe(numbers.length);
  });

  // The numbers are the contract with `apperr.Numeric`; a drifted one fails
  // silently in the browser, so the spec 029 additions are pinned here.
  it("matches the backend's numbers for the visitor leaderboard's refusals", () => {
    expect(API_CODES).toMatchObject({
      storyProofMissing: 400009,
      visitorTokenInvalid: 401002,
      visitorNotRegistered: 404003,
      usernameTaken: 409017,
      storySubmissionsOff: 409018,
      storyDailyLimitReached: 409019,
      storyAlreadySubmitted: 409020,
      submissionAlreadyReversed: 409021,
      visitorSurfaceUnavailable: 503002,
      objectStoreUnavailable: 503003,
    });
  });
});
