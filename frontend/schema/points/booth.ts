import type { BoothRow } from "@/types/points/admin";

/*
 * `BOOTH_PERIOD_LABELS` AND `BOOTH_PERIODS` WERE HERE, AND ARE GONE (2026-09-10).
 *
 * They existed because the two screens read the period differently: the event's
 * point-settings form described it on its own ("Per day") while this dialog put
 * it beside a number and read the pair as one phrase ("5 / Daily"). Two maps over
 * the same four values was the cheaper mistake than one map wrong on one screen,
 * and a test asserted the divergence so nobody deduplicated them by accident.
 *
 * THAT REASON ENDED WITH THE DESIGN. Point Management now also puts the period
 * beside a number — `5 Visit` next to `Unlimited (no reset)` (FR-217, node
 * 2144-1396) — so both screens read it the same way and one map serves both.
 * The surviving map is `PERIOD_LABELS` in `settings.ts`, which took this map's
 * wording rather than the other way round.
 *
 * Use `AWARD_PERIODS` and `PERIOD_LABELS` from `@/schema/points/settings`.
 */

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
