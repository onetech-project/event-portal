import { describe, expect, it } from "vitest";

import { displayNameOf, initialsOf } from "./visitor-name";

/*
 * The whole point of this module is that a visitor HAS no name.
 *
 * The leaderboard design shows a username beside an avatar; a `Standing` is
 * `{rank, email, points, last_at}`. These derive both from the address, in one
 * place, so a real display name later changes this file and nothing else.
 */
describe("displayNameOf", () => {
  it("uses the part before the @", () => {
    expect(displayNameOf("budi.santoso@example.com")).toBe("budi.santoso");
  });

  /**
   * A plus-tag is a routing detail its owner added, not part of who they are —
   * and "manjo2026" appearing in half the leaderboard would read as a surname.
   */
  it("drops a plus-tag", () => {
    expect(displayNameOf("budi+manjo2026@example.com")).toBe("budi");
  });

  // Never renders empty. A blank cell in a ranked table reads as a bug.
  it("falls back to the whole address when there is no local part", () => {
    expect(displayNameOf("@example.com")).toBe("@example.com");
    expect(displayNameOf("nobody")).toBe("nobody");
  });
});

describe("initialsOf", () => {
  it("takes the first and last word of a separated address", () => {
    expect(initialsOf("budi.santoso@example.com")).toBe("BS");
    expect(initialsOf("budi_santoso@example.com")).toBe("BS");
    expect(initialsOf("budi-santoso@example.com")).toBe("BS");
  });

  /**
   * TWO characters for a single word, not one. A lone letter in a 72px circle
   * on the podium reads as a rendering fault rather than as an initial.
   */
  it("takes two characters from a single-word address", () => {
    expect(initialsOf("manjoster@example.com")).toBe("MA");
  });

  it("uppercases whatever it found", () => {
    expect(initialsOf("BUDI.santoso@example.com")).toBe("BS");
  });

  /**
   * The guarantee is that SOMETHING renders, not that a degenerate address
   * produces pretty initials. An address with no local part is not a real
   * visitor; an empty avatar circle on the podium is a visible fault.
   */
  it("never renders an empty avatar", () => {
    for (const address of ["@example.com", "", "  ", "..."]) {
      expect(initialsOf(address).length).toBeGreaterThan(0);
    }
    expect(initialsOf("")).toBe("?");
  });
});
