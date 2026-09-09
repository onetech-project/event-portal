import type { AwardPeriod, BoothRow } from "@/types/points/admin";

/**
 * What the booth editor calls things (spec 027 FR-187).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS NOT `PERIOD_LABELS` FROM `settings.ts`.
 *
 * That map reads "Once, for the whole event / Per day / Per week / Per month"
 * and is rendered by the EVENT's point-settings form, where a period is being
 * described on its own. Here it sits beside a number and is read as one phrase
 * — "5 / Daily" — so the wording differs.
 *
 * Editing the shared map to suit this dialog would silently restyle a screen
 * this change never touched. Two maps over the same four values is the cheaper
 * mistake than one map wrong on one of two screens.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * All FOUR stored periods are offered and no fifth is invented. `LIFETIME` is
 * the event-level default every booth inherits, so a dropdown without it could
 * not return a booth to what it started with.
 *
 * `LIFETIME` reads "Unlimited (no reset)", which is the design's own wording and
 * puts a SECOND "unlimited" on the row — an empty Limit number already means
 * unlimited awards (FR-187). The collision is accepted rather than unnoticed:
 * the parenthetical is what separates them, because it speaks about RESETTING
 * and not about the cap. Do not "fix" it by renaming one of the two without
 * checking the other; they are one row and a reader sees both at once.
 */
export const BOOTH_PERIOD_LABELS: Record<AwardPeriod, string> = {
  LIFETIME: "Unlimited (no reset)",
  DAY: "Daily",
  WEEK: "Weekly",
  MONTH: "Monthly",
};

/** The order they are offered in: never resets first, then shortest to longest. */
export const BOOTH_PERIODS: readonly AwardPeriod[] = [
  "LIFETIME",
  "DAY",
  "WEEK",
  "MONTH",
];

/**
 * Whether this booth sets its own points rather than following the event.
 *
 * The detail header shows the FACT of an override and never its value (FR-124):
 * "10, inherited" and "10, set here" are the two states that must be
 * distinguishable, and a flag distinguishes them. Printing the resolved number
 * would put a second copy of a setting on a screen that cannot edit it — and a
 * stale one the moment the event's default moves.
 *
 * It reads `award_override`, and that is enough BECAUSE of the single switch.
 * Switching it on requires a Point value, and switching it off clears all three
 * columns together (FR-187) — so an override always leaves a non-null
 * `award_override` behind and inheriting always leaves a null one.
 *
 * `award_period` is deliberately not consulted: the API returns the value IN
 * FORCE rather than the booth's own, so it is never null on the wire and could
 * not tell inherited from set here even if it were read.
 */
export function overridesEventPoints(
  booth: Pick<BoothRow, "award_override" | "award_limit_mode">,
): boolean {
  return booth.award_override !== null || booth.award_limit_mode !== "INHERIT";
}
