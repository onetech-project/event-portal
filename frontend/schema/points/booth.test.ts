import { describe, expect, it } from "bun:test";

import { overridesEventPoints } from "./booth";
import { AWARD_PERIODS, PERIOD_LABELS } from "./settings";

/**
 * The period vocabulary, and the booth's override flag (spec 027 FR-124, FR-187).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `BOOTH_PERIODS` AND `BOOTH_PERIOD_LABELS` ARE GONE (2026-09-10), AND THE TEST
 * THAT DEFENDED THEM WAS WRONG RATHER THAN STALE.
 *
 * It asserted the two maps must READ DIFFERENTLY, and gave a reason:
 *
 *   "There the period is described on its own ('Per day'); here it sits beside
 *    a number and is read as one phrase ('5 / Daily')."
 *
 * That reason ended with the design. Point Management now also puts the period
 * beside a number — `5 Visit` next to `Unlimited (no reset)` (FR-217, node
 * 2144-1396) — so both screens read it the same way, one map serves both, and
 * `PERIOD_LABELS` took the booth map's wording rather than the reverse.
 *
 * The assertion is not deleted quietly: a test that enshrines a divergence is
 * worth replacing with one that enshrines the convergence, or the next reader
 * finds two maps' worth of history and no record of why there is now one.
 * ─────────────────────────────────────────────────────────────────────────────
 */

describe("the period vocabulary", () => {
  it("offers every stored period and invents none", () => {
    /*
      FR-187 fixes the set at the four the column accepts. A fifth would need a
      migration on two CHECK constraints and a new bucket in the claim table's
      period computation, so a dropdown quietly offering one would be refused by
      the database rather than by anything the admin can see.
    */
    expect(Object.keys(PERIOD_LABELS).sort()).toEqual(
      [...AWARD_PERIODS].sort(),
    );
  });

  it("keeps LIFETIME selectable, because it is what a booth inherits", () => {
    // The event-level default. A dropdown without it could not return a booth
    // to the setting it started with — which is the operation FR-187's switch
    // exists to make possible.
    expect(AWARD_PERIODS).toContain("LIFETIME");
  });

  it("reads in the design's words", () => {
    // Node 2082-4517. These are the strings both screens show; changing one
    // now changes both, which is the point of there being one map.
    expect(PERIOD_LABELS).toEqual({
      LIFETIME: "Unlimited (no reset)",
      DAY: "Daily",
      WEEK: "Weekly",
      MONTH: "Monthly",
    });
  });

  it("says 'Unlimited' about the RESET, beside a switch that says it about the CAP", () => {
    /*
      The one collision on that row, asserted so it stays deliberate.

      `LIFETIME` reads "Unlimited (no reset)" — the allowance never refills. The
      switch next to it lifts the CEILING on how many times. They are
      independent: "5 per day" and "unlimited, never resets" are both real
      configurations, and an admin sees both controls at once.

      The parenthetical is what separates them. If either is ever reworded, the
      other has to be read at the same time — hence this test rather than a
      comment.
    */
    expect(PERIOD_LABELS.LIFETIME).toContain("no reset");
  });
});

describe("overridesEventPoints", () => {
  const inheriting = {
    award_override: null,
    award_limit_mode: "INHERIT" as const,
  };

  it("is false for a booth that follows the event", () => {
    expect(overridesEventPoints(inheriting)).toBe(false);
  });

  it("is true once the booth sets its own award", () => {
    expect(overridesEventPoints({ ...inheriting, award_override: "250" })).toBe(
      true,
    );
  });

  it("is true for a limit set here, even with no award override", () => {
    /*
      The state a single-column check would miss. The switch writes all three
      columns together, so in practice an override always leaves an award behind
      — but a booth edited through the API directly can carry a FIXED limit and
      a null award, and the header must still say it overrides.
    */
    expect(
      overridesEventPoints({ ...inheriting, award_limit_mode: "FIXED" }),
    ).toBe(true);
    expect(
      overridesEventPoints({ ...inheriting, award_limit_mode: "UNLIMITED" }),
    ).toBe(true);
  });

  it("reads the booth's OWN value, never the one in force", () => {
    /*
      FR-124's distinction, and the reason the flag exists at all: "10,
      inherited" and "10, set here" are the same figure meaning different
      things. A booth overriding the event with the SAME number it would have
      inherited still overrides it, and the header must say so — otherwise
      clearing the override looks like a no-op right up until the event's
      default moves.
    */
    expect(overridesEventPoints({ ...inheriting, award_override: "10" })).toBe(
      true,
    );
  });
});
