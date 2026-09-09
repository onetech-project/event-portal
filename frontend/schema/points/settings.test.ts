import { describe, expect, it } from "bun:test";

import { settingsProblems, wholeNumberProblem } from "./settings";

describe("wholeNumberProblem", () => {
  it("accepts a number and refuses what is not one", () => {
    expect(wholeNumberProblem("10", { label: "step amount" })).toBeNull();
    expect(wholeNumberProblem("", { label: "step amount" })).toMatch(
      /Enter the/,
    );
    expect(wholeNumberProblem("ten", { label: "step amount" })).toMatch(
      /as a number/,
    );
    expect(wholeNumberProblem("-1", { label: "step amount" })).not.toBeNull();
  });

  it("applies a minimum only when one is given", () => {
    expect(wholeNumberProblem("0", { label: "award" })).toBeNull();
    expect(wholeNumberProblem("0", { min: 1, label: "limit" })).toMatch(
      /at least 1/,
    );
  });
});

describe("settingsProblems", () => {
  const valid = {
    stepAmount: "10000",
    pointsPerStep: "10",
    minTransactionAmount: "10000",
    defaultBoothAward: "10",
    defaultAwardLimit: "1",
    unlimited: false,
    // Empty is the shipped state: the column defaults to `user` and an
    // organiser who has expressed no preference must not be blocked by it.
    usernamePrefix: "",
  };

  it("accepts the shipped defaults", () => {
    expect(settingsProblems(valid)).toEqual({});
  });

  // The ONE field that must be positive: PointsFor divides by it.
  it("refuses a zero step amount", () => {
    expect(settingsProblems({ ...valid, stepAmount: "0" }).step_amount).toMatch(
      /greater than zero/,
    );
  });

  /**
   * FR-073 is five rules, not one rule five times.
   *
   * A validator demanding "greater than zero" everywhere would pass every
   * refusal test above while making three specification-permitted
   * configurations unsaveable. This is the test that would catch it.
   */
  it("permits zero where the specification permits it", () => {
    expect(settingsProblems({ ...valid, pointsPerStep: "0" })).toEqual({});
    expect(settingsProblems({ ...valid, minTransactionAmount: "0" })).toEqual(
      {},
    );
    expect(settingsProblems({ ...valid, defaultBoothAward: "0" })).toEqual({});
  });

  it("refuses a stated limit below 1", () => {
    expect(
      settingsProblems({ ...valid, defaultAwardLimit: "0" })
        .default_award_limit,
    ).toMatch(/at least 1/);
  });

  // Unlimited is a real setting, so the number beside it is not checked — and
  // must not be, or an admin could never choose unlimited with a stale number
  // still in the box.
  it("ignores the limit number when unlimited is chosen", () => {
    expect(
      settingsProblems({ ...valid, defaultAwardLimit: "0", unlimited: true }),
    ).toEqual({});
  });

  it("names every offending field at once", () => {
    const problems = settingsProblems({
      ...valid,
      stepAmount: "0",
      pointsPerStep: "-1",
    });
    expect(Object.keys(problems).sort()).toEqual([
      "points_per_step",
      "step_amount",
    ]);
  });

  /*
   * The handle prefix (spec 027), and EMPTY is the case that matters.
   *
   * It is the one field a blank form must not refuse. The pattern below is the
   * column's own CHECK, repeated in the browser so the message lands beside the
   * box instead of arriving as a constraint violation.
   */
  it("accepts an empty handle prefix, which means the default", () => {
    expect(settingsProblems({ ...valid, usernamePrefix: "" })).toEqual({});
  });

  it("accepts letters, digits, hyphens and underscores", () => {
    expect(
      settingsProblems({ ...valid, usernamePrefix: "jive-2026_x" }),
    ).toEqual({});
  });

  // A prefix appears in EVERY visitor handle at the event, so anything that
  // would not survive being pasted into one is named here.
  it("refuses a handle prefix the column would refuse", () => {
    for (const prefix of ["jive fest", "jive's", "jive/26", "a".repeat(21)]) {
      expect(
        settingsProblems({ ...valid, usernamePrefix: prefix }),
      ).toHaveProperty("username_prefix");
    }
  });
});
