import { describe, expect, it } from "bun:test";

import {
  BOOTH_PERIODS,
  BOOTH_PERIOD_LABELS,
  overridesEventPoints,
} from "./booth";
import { AWARD_PERIODS, PERIOD_LABELS } from "./settings";

/**
 * The booth editor's own vocabulary and its override flag (spec 027 FR-124,
 * FR-187).
 *
 * Two things worth holding in place here, and neither is about the strings
 * themselves: that this map covers exactly the four STORED periods and invents
 * no fifth, and that it is a SEPARATE map from the point-settings form's — a
 * grep-and-rename that collapsed them would silently restyle a screen this
 * feature never touched.
 */

describe("BOOTH_PERIODS", () => {
  it("offers every stored period and invents none", () => {
    /*
      FR-187 fixes the set at the four the column accepts. A fifth would need a
      migration on two CHECK constraints and a new bucket in the claim table's
      period computation, so a dropdown quietly offering one would be refused by
      the database rather than by anything the admin can see.
    */
    expect([...BOOTH_PERIODS].sort()).toEqual([...AWARD_PERIODS].sort());
    expect(Object.keys(BOOTH_PERIOD_LABELS).sort()).toEqual(
      [...AWARD_PERIODS].sort(),
    );
  });

  it("keeps LIFETIME selectable, because it is what a booth inherits", () => {
    // The event-level default. A dropdown without it could not return a booth
    // to the setting it started with — which is the operation FR-187's switch
    // exists to make possible.
    expect(BOOTH_PERIODS).toContain("LIFETIME");
    expect(BOOTH_PERIOD_LABELS.LIFETIME).toBe("Unlimited (no reset)");
  });

  it("reads differently from the point-settings form's labels", () => {
    /*
      Deliberate, and asserted so nobody "deduplicates" the two maps.

      There the period is described on its own ("Per day"); here it sits beside
      a number and is read as one phrase ("5 / Daily"). One map serving both
      reads badly in at least one of them, and editing the shared one to suit
      this dialog changes a screen nobody was looking at.
    */
    expect(BOOTH_PERIOD_LABELS).not.toEqual(PERIOD_LABELS);
    expect(BOOTH_PERIOD_LABELS.DAY).toBe("Daily");
    expect(PERIOD_LABELS.DAY).toBe("Per day");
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
