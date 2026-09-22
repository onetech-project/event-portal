import { describe, expect, it } from "vitest";

import {
  groupRupiah,
  settingsProblems,
  ungroupRupiah,
  wholeNumberProblem,
} from "./settings";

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

  // The default stays decimal: the booth award, points per upload and the
  // multiply values are decimals on the server, and refusing "2.5" there would
  // refuse a configuration the API accepts.
  it("accepts two decimal places unless told the figure is a count", () => {
    expect(wholeNumberProblem("2.5", { label: "booth award" })).toBeNull();
    expect(wholeNumberProblem("2.555", { label: "booth award" })).toBe(
      "Enter the booth award as a number.",
    );
  });

  it("refuses a decimal in a count, naming it", () => {
    expect(
      wholeNumberProblem("2.5", { label: "daily upload limit", integer: true }),
    ).toBe("Enter the daily upload limit as a whole number.");
    expect(
      wholeNumberProblem("2.0", { label: "award limit", integer: true }),
    ).toBe("Enter the award limit as a whole number.");
    expect(
      wholeNumberProblem("3", { label: "award limit", integer: true, min: 1 }),
    ).toBeNull();
    expect(
      wholeNumberProblem("0", { label: "award limit", integer: true, min: 1 }),
    ).toMatch(/at least 1/);
  });
});

describe("settingsProblems", () => {
  const valid = {
    tenantRule: {
      mode: "MULTIPLY" as const,
      multiply: { amount: "10000", point: "10" },
      conditions: [],
    },
    defaultBoothAward: "10",
    defaultAwardLimit: "1",
    unlimited: false,
    socialPointsPerUpload: "10",
    socialUploadLimit: "1",
  };

  const withConditions = (
    conditions: { operator: string; amount: string; point: string }[],
  ) => ({
    ...valid,
    tenantRule: {
      ...valid.tenantRule,
      mode: "CONDITIONS" as const,
      conditions: conditions as typeof valid.tenantRule.conditions,
    },
  });

  it("accepts the shipped defaults", () => {
    expect(settingsProblems(valid)).toEqual({});
  });

  /*
    THE TWO COUNTS ARE WHOLE; EVERY OTHER FIGURE KEEPS ITS DECIMALS.

    The daily upload limit and the award limit are integers on the server, so a
    decimal there failed to DECODE and reached the admin as "The request body
    could not be parsed." at the top of the form (FR-019b, 2026-09-17).
  */
  it("refuses a decimal in the two limits and only there", () => {
    expect(
      settingsProblems({
        ...valid,
        socialUploadLimit: "2.5",
        defaultAwardLimit: "1.5",
      }),
    ).toEqual({
      social_upload_limit: "Enter the daily upload limit as a whole number.",
      default_award_limit: "Enter the award limit as a whole number.",
    });
    expect(
      settingsProblems({
        ...valid,
        defaultBoothAward: "2.5",
        socialPointsPerUpload: "1.25",
        tenantRule: {
          ...valid.tenantRule,
          multiply: { amount: "10000.50", point: "2.5" },
        },
      }),
    ).toEqual({});
  });

  // The ONE value that must be positive: the award divides by it.
  it("refuses a zero multiply amount", () => {
    const problems = settingsProblems({
      ...valid,
      tenantRule: {
        ...valid.tenantRule,
        multiply: { amount: "0", point: "10" },
      },
    });
    expect(problems["tenant_rule.multiply.amount"]).toMatch(
      /greater than zero/,
    );
  });

  /**
   * FR-073 and FR-214 are several rules, not one rule several times.
   *
   * A validator demanding "greater than zero" everywhere would pass every
   * refusal test above while making specification-permitted configurations
   * unsaveable. This is the test that would catch it.
   */
  it("permits zero where the specification permits it", () => {
    expect(
      settingsProblems({
        ...valid,
        tenantRule: {
          ...valid.tenantRule,
          multiply: { amount: "10000", point: "0" },
        },
      }),
    ).toEqual({});
    expect(settingsProblems({ ...valid, defaultBoothAward: "0" })).toEqual({});
    expect(settingsProblems({ ...valid, socialPointsPerUpload: "0" })).toEqual(
      {},
    );
    // Zero here switches submissions OFF — a setting, and the only way to turn
    // the source off at all.
    expect(settingsProblems({ ...valid, socialUploadLimit: "0" })).toEqual({});
  });

  // FR-214 says so explicitly: an organiser clearing the list must not be
  // refused, or they are stranded with rules they cannot remove.
  it("permits an empty condition list", () => {
    expect(settingsProblems(withConditions([]))).toEqual({});
  });

  /*
   * FR-214 requires a refusal to name WHICH rule was wrong, and the key shape
   * must match the API's exactly — a server refusal and a local one have to land
   * on the same row, or one of them renders nowhere.
   */
  it("names the offending rule by index", () => {
    const problems = settingsProblems(
      withConditions([
        { operator: ">", amount: "10000", point: "10" },
        { operator: ">", amount: "", point: "20" },
      ]),
    );
    expect(Object.keys(problems)).toEqual(["tenant_rule.conditions[1].amount"]);
  });

  it("refuses an operator outside the closed set", () => {
    // `≥` is what the SCREEN draws for `>=`. If a glyph ever reaches the value
    // instead of the label, this is what catches it.
    const problems = settingsProblems(
      withConditions([{ operator: "≥", amount: "10000", point: "10" }]),
    );
    expect(Object.keys(problems)).toContain(
      "tenant_rule.conditions[0].operator",
    );
  });

  // BOTH branches are validated, whichever mode is active: the inactive one
  // becomes active the moment the toggle is flipped (FR-211), so accepting a
  // broken one only defers the failure.
  it("validates the inactive branch too", () => {
    const problems = settingsProblems({
      ...withConditions([]),
      tenantRule: {
        mode: "CONDITIONS" as const,
        multiply: { amount: "0", point: "10" },
        conditions: [],
      },
    });
    expect(Object.keys(problems)).toContain("tenant_rule.multiply.amount");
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
      tenantRule: {
        ...valid.tenantRule,
        multiply: { amount: "0", point: "-1" },
      },
      defaultBoothAward: "-1",
    });
    expect(Object.keys(problems).sort()).toEqual([
      "default_booth_award",
      "tenant_rule.multiply.amount",
      "tenant_rule.multiply.point",
    ]);
  });

  /*
   * THE HANDLE PREFIX IS NOT VALIDATED HERE ANY MORE, and its three tests are
   * gone rather than moved.
   *
   * It left this payload with its column (migration 000039): it is an event's
   * own setting, not a point rule, and the API no longer stores, validates or
   * serves it. FR-219 removed its editor too, so nothing can write it and the
   * column's DEFAULT and CHECK are the whole enforcement. The pattern comes
   * back, beside the event form, when Event Management gains one.
   */
});

/*
 * ───────────────────────────────────────────────────────────────────────────
 * THE PAIR THAT KEEPS A DOT OUT OF THE DATABASE (FR-220).
 *
 * A `CONDITIONS` threshold is displayed and TYPED as `20.000` and stored as
 * `20000`. The reason the second half matters more than it looks: the stored
 * string is unmarshalled into a Go `decimal.Decimal`, where a dot is a DECIMAL
 * POINT — so `"20.000"` prices as twenty rupiah, matches almost every sale, and
 * awards 1000× low without erroring anywhere.
 *
 * The round trip is asserted in both directions for that reason, not for
 * symmetry.
 * ───────────────────────────────────────────────────────────────────────────
 */
describe("groupRupiah", () => {
  it("groups by threes from the right", () => {
    expect(groupRupiah("20000")).toBe("20.000");
    expect(groupRupiah("100000")).toBe("100.000");
    expect(groupRupiah("1234567")).toBe("1.234.567");
  });

  it("leaves a short number alone", () => {
    expect(groupRupiah("0")).toBe("0");
    expect(groupRupiah("999")).toBe("999");
  });

  it("returns anything that is not a run of digits untouched", () => {
    // An empty box, a half-typed value and a paste the validator is about to
    // refuse must all show what was TYPED. Rewriting a malformed entry into
    // something plausible hides the mistake the refusal is about to name.
    expect(groupRupiah("")).toBe("");
    expect(groupRupiah("20.000")).toBe("20.000");
    expect(groupRupiah("12a")).toBe("12a");
  });
});

describe("ungroupRupiah", () => {
  it("strips the grouping", () => {
    expect(ungroupRupiah("20.000")).toBe("20000");
    expect(ungroupRupiah("1.234.567")).toBe("1234567");
  });

  it("leaves an ungrouped value alone", () => {
    expect(ungroupRupiah("20000")).toBe("20000");
    expect(ungroupRupiah("")).toBe("");
  });

  /*
   * ZERO SURVIVES, and this is the assertion that keeps it reachable.
   *
   * The entry formatters strip leading zeros, which is right in a box an
   * operator clears and wrong here: `Add Rule` seeds a threshold of `0`, so a
   * strip that also dropped zeros would make the seeded value impossible to
   * type back once it had been changed.
   */
  it("does not touch digits, so a zero threshold survives", () => {
    expect(ungroupRupiah("0")).toBe("0");
    expect(ungroupRupiah("000")).toBe("000");
  });

  it("round-trips whatever the admin typed back to plain digits", () => {
    for (const digits of ["0", "500", "20000", "1234567"]) {
      expect(ungroupRupiah(groupRupiah(digits))).toBe(digits);
    }
  });
});
