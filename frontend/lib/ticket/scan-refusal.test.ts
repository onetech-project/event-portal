import { describe, expect, it } from "bun:test";

import {
  isLeaderboardWindowRefusal,
  isRefusalReason,
  REFUSAL_REASONS,
  refusalAddress,
  refusalCopy,
} from "./scan-refusal";

const noInstants = { at: null, from: null, until: null };

describe("refusalAddress", () => {
  it("carries the reason, the code and a change marker", () => {
    const address = refusalAddress(
      "/tenant",
      "not_found",
      "GHOST234AB",
      {},
      1757900000000,
    );

    expect(address).toBe(
      "/tenant?refused=not_found&code=GHOST234AB&t=1757900000000",
    );
  });

  /**
   * FR-274. Two refusals of the same code must be two addresses, or a screen
   * that is not remounted between them would see nothing change and never
   * re-arm its ignore interval for the second.
   */
  it("makes two refusals of one code two different addresses", () => {
    const first = refusalAddress("/tenant", "not_found", "GHOST234AB", {}, 1);
    const second = refusalAddress("/tenant", "not_found", "GHOST234AB", {}, 2);

    expect(first).not.toBe(second);
  });

  it("adds the instants a notice names, and leaves out the ones it lacks", () => {
    const address = refusalAddress(
      "/gate-keeper",
      "not_yet_valid",
      "TIX1",
      {
        from: "2026-10-15T09:00:00+07:00",
        until: "2026-10-15T21:00:00+07:00",
        at: null,
      },
      5,
    );
    const params = new URL(address, "http://x").searchParams;

    expect(params.get("from")).toBe("2026-10-15T09:00:00+07:00");
    expect(params.get("until")).toBe("2026-10-15T21:00:00+07:00");
    expect(params.has("at")).toBe(false);
  });

  it("escapes a code that would otherwise become URL syntax", () => {
    const address = refusalAddress("/tenant", "not_found", "AB&C=D#E", {}, 1);

    expect(new URL(address, "http://x").searchParams.get("code")).toBe(
      "AB&C=D#E",
    );
  });
});

describe("isLeaderboardWindowRefusal", () => {
  it("is exactly the two leaderboard-window codes", () => {
    expect(isLeaderboardWindowRefusal(409015)).toBe(true);
    expect(isLeaderboardWindowRefusal(409016)).toBe(true);
    // Neighbours that must NOT re-read the page: an unadmitted ticket, a spent
    // allowance, a missing ticket, and a result carrying no code at all.
    expect(isLeaderboardWindowRefusal(409012)).toBe(false);
    expect(isLeaderboardWindowRefusal(409010)).toBe(false);
    expect(isLeaderboardWindowRefusal(404001)).toBe(false);
    expect(isLeaderboardWindowRefusal(undefined)).toBe(false);
  });
});

describe("isRefusalReason", () => {
  it("accepts exactly the closed set", () => {
    for (const reason of REFUSAL_REASONS)
      expect(isRefusalReason(reason)).toBe(true);
    expect(isRefusalReason("invalid")).toBe(false);
    expect(isRefusalReason("")).toBe(false);
  });
});

describe("refusalCopy", () => {
  // Spec 026 FR-019b. The operator's session ended, so the ticket was never
  // read — the sentence must not blame the code, and must say what to do.
  it("tells a signed-out operator what happened and what to do, naming no ticket", () => {
    const copy = refusalCopy("signed_out", { code: "TIX1", ...noInstants });

    expect(copy.title).toBe("You have been signed out");
    expect(copy.description).toBe(
      "Your session has ended, so nothing was checked. Sign out and sign in again to keep scanning.",
    );
    expect(copy.description).not.toContain("TIX1");
  });

  // The two sentences that shipped before the address changed, word for word.
  it("keeps the not-recognised and not-checked-in sentences", () => {
    expect(refusalCopy("not_found", { code: "TIX1", ...noInstants })).toEqual({
      title: "Ticket not recognised",
      description: "TIX1 is not a ticket for this event. Try scanning again.",
    });
    expect(
      refusalCopy("not_admitted", { code: "TIX1", ...noInstants }),
    ).toEqual({
      title: "Not checked in yet",
      description:
        "TIX1 has not been scanned at the entrance. Send the visitor to the gate first.",
    });
  });

  it("names when a used ticket was used, and says so plainly when it cannot", () => {
    const timed = refusalCopy("used", {
      code: "TIX1",
      at: "2026-09-15T08:30:00+07:00",
      from: null,
      until: null,
    });
    expect(timed.title).toBe("Already checked in");
    expect(timed.description).toMatch(/^TIX1 was used at .+2026.+\.$/);

    // An admission from before the record existed has no time to name.
    expect(
      refusalCopy("used", { code: "TIX1", ...noInstants }).description,
    ).toBe("TIX1 has already been used.");
  });

  it("says which side of the admission window a ticket is on, and names the window", () => {
    const window = {
      at: null,
      from: "2026-10-15T09:00:00+07:00",
      until: "2026-10-15T21:00:00+07:00",
    };

    const early = refusalCopy("not_yet_valid", { code: "TIX1", ...window });
    expect(early.title).toBe("Ticket not valid yet");
    expect(early.description).toMatch(/^TIX1 is valid from .+ to .+\.$/);

    const late = refusalCopy("expired", { code: "TIX1", ...window });
    expect(late.title).toBe("Ticket expired");
    expect(late.description).toMatch(/^TIX1 was valid from .+ to .+\.$/);
  });

  it("names BOTH ends of a leaderboard window when both are set (FR-275)", () => {
    const closed = refusalCopy("leaderboard_closed", {
      code: "TIX1",
      at: null,
      from: "2026-09-15T07:00:00+07:00",
      until: "2026-09-15T16:00:00+07:00",
    });
    expect(closed.title).toBe("Points have closed");
    expect(closed.description).toMatch(
      /^Points could be earned from .+ to .+\.$/,
    );

    const opening = refusalCopy("leaderboard_not_open", {
      code: "TIX1",
      at: null,
      from: "2026-09-16T07:00:00+07:00",
      until: null,
    });
    expect(opening.title).toBe("Points not open yet");
    expect(opening.description).toMatch(/^Points can be earned from .+\.$/);
    expect(opening.description).not.toMatch(/ to /);
  });

  it("still reads when a window reason arrives with no instants at all", () => {
    expect(
      refusalCopy("leaderboard_closed", { code: "TIX1", ...noInstants })
        .description,
    ).toBe("Points can no longer be earned at this event.");
    expect(
      refusalCopy("not_yet_valid", { code: "TIX1", ...noInstants }).description,
    ).toBe("TIX1 is not valid yet.");
  });

  it("formats instants day-first, as every other date on staff screens is", () => {
    const { description } = refusalCopy("used", {
      code: "TIX1",
      at: "2026-09-15T01:30:00Z",
      from: null,
      until: null,
    });
    // en-GB medium: "15 Sept 2026" or "15 Sep 2026", depending on ICU data.
    expect(description).toMatch(/15 Sept? 2026/);
  });
});
