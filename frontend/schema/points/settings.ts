/**
 * What an event's point configuration may be, decided in one place.
 *
 * The rules are FR-073's and FR-214's, and they are NOT the same rule repeated.
 * Only the MULTIPLY amount must be positive; the multiply point, a condition's
 * two values, the booth award and both social settings may all be zero, and a
 * null award limit is unlimited. A validator that demanded "greater than zero"
 * everywhere would refuse configurations the specification explicitly permits.
 *
 * An EMPTY condition list is valid and prices every sale at zero. Refusing it
 * would strand an organiser with rules they cannot remove.
 *
 * The API validates all of this again and is the enforcement. What is here
 * exists so the admin sees which box is wrong before submitting, not instead of
 * the server saying so — and it keys its messages by the API's field names so a
 * server refusal and a local one land in the same place.
 */

import type {
  AwardPeriod,
  TenantRule,
  TenantRuleOperator,
} from "@/types/points/admin";

export const AWARD_PERIODS: readonly AwardPeriod[] = [
  "LIFETIME",
  "DAY",
  "WEEK",
  "MONTH",
] as const;

/**
 * How a period reads to an admin choosing one — the design's own wording
 * (node 2082-4517).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE MAP, SERVING BOTH SCREENS (2026-09-10).
 *
 * The booth editor kept a second map because the two screens read a period
 * differently: here it used to be described on its own ("Per day"), there it sat
 * beside a number and was read as one phrase ("5 / Daily"). Point Management now
 * puts the period beside a number too — `5 Visit` next to `Unlimited (no reset)`
 * (FR-217) — so the divergence has no reason left and `BOOTH_PERIOD_LABELS` is
 * gone. This map took ITS wording, not the reverse.
 *
 * `LIFETIME` reads "Unlimited (no reset)", which puts a SECOND "unlimited" on a
 * row that also carries the unlimited-COUNT switch (FR-071). The collision is
 * accepted rather than unnoticed, and the parenthetical is what separates them:
 * this one speaks about RESETTING, the switch about the CEILING. They are
 * independent — "5 per day" and "unlimited, never resets" are both real
 * configurations. Do not rename either without reading the other; a reader sees
 * both at once.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const PERIOD_LABELS: Record<AwardPeriod, string> = {
  LIFETIME: "Unlimited (no reset)",
  DAY: "Daily",
  WEEK: "Weekly",
  MONTH: "Monthly",
};

/** The closed operator set, in the order the design lists them (FR-213). */
export const TENANT_RULE_OPERATORS: readonly TenantRuleOperator[] = [
  ">",
  "<",
  ">=",
  "<=",
  "=",
] as const;

/**
 * How each operator reads, and how it is DRAWN.
 *
 * `glyph` is the only place `≥` and `≤` exist. The stored and transmitted value
 * is always the ASCII symbol — a Unicode look-alike inside an operator is
 * invisible in a diff and matches nothing on the server, so the two forms are
 * kept apart here rather than at each call site.
 */
export const OPERATOR_LABELS: Record<
  TenantRuleOperator,
  { glyph: string; label: string }
> = {
  ">": { glyph: ">", label: "Greater Than" },
  "<": { glyph: "<", label: "Less Than" },
  ">=": { glyph: "≥", label: "Greater or Equal" },
  "<=": { glyph: "≤", label: "Less or Equal" },
  "=": { glyph: "=", label: "Equal To" },
};

/**
 * Indonesian thousands grouping for a rule threshold, and its inverse (FR-220).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THESE EXIST SO A DOT NEVER REACHES THE WIRE.
 *
 * Node `2157-3121` draws a `CONDITIONS` threshold as `Rp20.000`, and the
 * grouping applies to what an admin TYPES as well as what they read — a field
 * that reformats on blur but refuses a dotted keystroke fights the person using
 * it. So the dot is legal all the way through the browser and is removed at one
 * boundary: the field's own `onChange`.
 *
 * It has to stop there. `TenantRuleCondition.Amount` is a `decimal.Decimal`
 * with a plain `json:"amount"` tag, so `json.Unmarshal` routes the stored string
 * through `decimal.NewFromString`, WHERE A DOT IS A DECIMAL POINT. A document
 * holding `"20.000"` prices as twenty rupiah — every rule matching almost every
 * sale, awarding 1000× low, with nothing raising an error.
 *
 * This is FR-213's `≥`/`≤` decision applied to numbers: presentation is kept out
 * of the stored value, because a locale's separator inside a stored amount is
 * invisible in a diff and in a log.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * NOT `formatPriceEntry` from `lib/format/rupiah.ts`, although the two now
 * agree on the display form — the till stopped entering cents and joined it.
 * They are kept apart because this one is paired with `ungroupRupiah` and must
 * not touch digits at all: `Add Rule` seeds a threshold of `0`, and the price
 * formatter's leading-zero handling is tuned for a box an operator clears
 * rather than for a value a form seeds.
 */
export function groupRupiah(digits: string): string {
  // Only a well-formed run of digits is grouped. Anything else — an empty box,
  // a half-typed value, a paste the validator is about to refuse — is returned
  // untouched, so the field shows exactly what was typed and the REFUSAL is
  // what explains it. Silently rewriting a malformed entry hides the mistake.
  if (!/^\d+$/.test(digits)) return digits;
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * `20.000` back to `20000`.
 *
 * DOTS ONLY, and never digits. Stripping leading zeros here would make an
 * amount of `0` unreachable — and `0` is a legal threshold that Add Rule seeds,
 * so the box could never be returned to the value it started with.
 */
export function ungroupRupiah(entry: string): string {
  return entry.replace(/\./g, "");
}

/**
 * A non-negative figure's problem, or null.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO DECIMALS BY DEFAULT; `integer` FOR A COUNT (2026-09-17).
 *
 * Most figures here are decimals ON THE SERVER — the booth award, points per
 * upload and both multiply values are `decimal.Decimal` — so two places are
 * accepted and must stay accepted. The daily upload limit and the award limit
 * are COUNTS, integers on the server: "2.5" passed this check, failed to
 * decode, and the admin read "The request body could not be parsed." at the top
 * of a long form, nowhere near the box (FR-019b). Those two callers pass
 * `integer`, and nobody else may without the server's type changing first.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function wholeNumberProblem(
  raw: string,
  {
    min = 0,
    label,
    integer = false,
  }: { min?: number; label: string; integer?: boolean },
): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return `Enter the ${label}.`;
  if (integer && !/^\d+$/.test(trimmed))
    return `Enter the ${label} as a whole number.`;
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
  tenantRule: TenantRule;
  defaultBoothAward: string;
  defaultAwardLimit: string;
  unlimited: boolean;
  socialPointsPerUpload: string;
  socialUploadLimit: string;
}): Record<string, string> {
  const problems: Record<string, string> = {};

  /*
   * BOTH BRANCHES ARE CHECKED, whichever mode is active.
   *
   * Not over-validation: the inactive branch is retained and becomes active the
   * moment the admin flips the toggle (FR-211), so accepting a broken one now
   * only defers the failure to the least convenient moment.
   */

  // The ONE value that must be positive: the award divides by it.
  const multiplyAmount = wholeNumberProblem(values.tenantRule.multiply.amount, {
    min: 0,
    label: "multiply amount",
  });
  if (multiplyAmount) problems["tenant_rule.multiply.amount"] = multiplyAmount;
  else if (Number(values.tenantRule.multiply.amount) <= 0) {
    problems["tenant_rule.multiply.amount"] =
      "The multiply amount must be greater than zero.";
  }

  const multiplyPoint = wholeNumberProblem(values.tenantRule.multiply.point, {
    label: "multiply points",
  });
  if (multiplyPoint) problems["tenant_rule.multiply.point"] = multiplyPoint;

  /*
   * Keyed PER RULE, so the screen puts each objection on its own row.
   *
   * The key shape matches the API's exactly — `tenant_rule.conditions[1].amount`
   * — because a server refusal and a local one must land in the same place. A
   * refusal an admin cannot map to a row is one they have to bisect.
   */
  values.tenantRule.conditions.forEach((condition, index) => {
    const field = `tenant_rule.conditions[${index}]`;

    if (!TENANT_RULE_OPERATORS.includes(condition.operator)) {
      problems[`${field}.operator`] = "Choose a comparison.";
    }
    const amount = wholeNumberProblem(condition.amount, {
      label: "transaction value",
    });
    if (amount) problems[`${field}.amount`] = amount;

    const point = wholeNumberProblem(condition.point, {
      label: "reward points",
    });
    if (point) problems[`${field}.point`] = point;
  });

  // The rest, all of which may legitimately be zero.
  const award = wholeNumberProblem(values.defaultBoothAward, {
    label: "booth award",
  });
  if (award) problems.default_booth_award = award;

  const socialAward = wholeNumberProblem(values.socialPointsPerUpload, {
    label: "points per upload",
  });
  if (socialAward) problems.social_points_per_upload = socialAward;

  // Zero switches submissions OFF, which is a setting rather than an error.
  // There is deliberately no "unlimited" here, unlike the award limit below:
  // this cap is the only control on an unverified point source.
  const socialLimit = wholeNumberProblem(values.socialUploadLimit, {
    label: "daily upload limit",
    integer: true,
  });
  if (socialLimit) problems.social_upload_limit = socialLimit;

  // Unlimited is a real setting, so the number is only checked when it applies.
  if (!values.unlimited) {
    const limit = wholeNumberProblem(values.defaultAwardLimit, {
      min: 1,
      label: "award limit",
      integer: true,
    });
    if (limit) problems.default_award_limit = limit;
  }

  return problems;
}
