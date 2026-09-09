/**
 * What an event's point configuration may be, decided in one place.
 *
 * The rules are FR-073's, and they are NOT the same rule repeated. Only the
 * step amount must be positive; points-per-step, the minimum and the booth
 * award may all be zero, and a null award limit is unlimited. A validator that
 * demanded "greater than zero" everywhere would refuse three configurations the
 * specification explicitly permits.
 *
 * The API validates all of this again and is the enforcement (FR-080's shape,
 * applied to configuration). What is here exists so the admin sees which box is
 * wrong before submitting, not instead of the server saying so.
 */

import type { AwardPeriod } from "@/types/points/admin";

export const AWARD_PERIODS: readonly AwardPeriod[] = [
  "LIFETIME",
  "DAY",
  "WEEK",
  "MONTH",
] as const;

/** How a period reads to an admin choosing one. */
export const PERIOD_LABELS: Record<AwardPeriod, string> = {
  LIFETIME: "Once, for the whole event",
  DAY: "Per day",
  WEEK: "Per week",
  MONTH: "Per month",
};

/** A whole-number field's problem, or null. */
export function wholeNumberProblem(
  raw: string,
  { min = 0, label }: { min?: number; label: string },
): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return `Enter the ${label}.`;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed))
    return `Enter the ${label} as a number.`;
  if (Number(trimmed) < min) {
    return min === 0
      ? `The ${label} cannot be negative.`
      : `The ${label} must be at least ${min}.`;
  }
  return null;
}

/**
 * Why this configuration cannot be saved, keyed by field, or an empty object.
 *
 * Keyed by field rather than returned as one message so the screen can put each
 * objection against the input that caused it — a banner naming none of them
 * leaves the admin hunting.
 */
export function settingsProblems(values: {
  stepAmount: string;
  pointsPerStep: string;
  minTransactionAmount: string;
  defaultBoothAward: string;
  defaultAwardLimit: string;
  unlimited: boolean;
  usernamePrefix: string;
}): Record<string, string> {
  const problems: Record<string, string> = {};

  /*
   * The handle prefix, and EMPTY is valid (spec 027).
   *
   * It is the one field a blank form must not refuse: an organiser with no
   * opinion about visitor handles should not have to invent one, and the
   * column's own DEFAULT (`user`) already says what happens then.
   *
   * The pattern is the column's CHECK, repeated here so the message arrives
   * beside the box rather than as a constraint violation from the database.
   */
  if (
    values.usernamePrefix !== "" &&
    !/^[A-Za-z0-9_-]{1,20}$/.test(values.usernamePrefix)
  ) {
    problems.username_prefix =
      "Use up to 20 letters, digits, hyphens or underscores.";
  }

  // The ONE field that must be positive: PointsFor divides by it.
  const step = wholeNumberProblem(values.stepAmount, {
    min: 0,
    label: "step amount",
  });
  if (step) problems.step_amount = step;
  else if (Number(values.stepAmount) <= 0) {
    problems.step_amount = "The step amount must be greater than zero.";
  }

  // The three that may legitimately be zero.
  const perStep = wholeNumberProblem(values.pointsPerStep, {
    label: "points per step",
  });
  if (perStep) problems.points_per_step = perStep;

  const minimum = wholeNumberProblem(values.minTransactionAmount, {
    label: "minimum transaction",
  });
  if (minimum) problems.min_transaction_amount = minimum;

  const award = wholeNumberProblem(values.defaultBoothAward, {
    label: "booth award",
  });
  if (award) problems.default_booth_award = award;

  // Unlimited is a real setting, so the number is only checked when it applies.
  if (!values.unlimited) {
    const limit = wholeNumberProblem(values.defaultAwardLimit, {
      min: 1,
      label: "award limit",
    });
    if (limit) problems.default_award_limit = limit;
  }

  return problems;
}
