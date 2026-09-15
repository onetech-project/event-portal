import { describe, expect, it } from "bun:test";

import { slugify } from "./slugify";

const PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe("slugify", () => {
  it("lowercases and joins words with single hyphens", () => {
    expect(slugify("Jazz Night 2026")).toBe("jazz-night-2026");
  });

  it("collapses runs of punctuation and spaces to one hyphen", () => {
    expect(slugify("Jazz  —  Night!!")).toBe("jazz-night");
  });

  it("keeps the letter when stripping an accent", () => {
    expect(slugify("Café Sessions")).toBe("cafe-sessions");
  });

  it("trims leading and trailing hyphens", () => {
    expect(slugify("  -Jazz Night-  ")).toBe("jazz-night");
  });

  /**
   * The one case that must NOT produce something that looks fine: a lone "-"
   * would read as a slug and fail the pattern on submit.
   */
  it("yields the empty string rather than a bare hyphen", () => {
    expect(slugify("!!!")).toBe("");
    expect(slugify("")).toBe("");
  });

  it("produces something the form schema accepts, or nothing at all", () => {
    for (const name of [
      "Jazz Night 2026",
      "Café  —  Sessions!!",
      "  -Trailing- ",
      "ALL CAPS",
      "123",
    ]) {
      const slug = slugify(name);
      expect(slug === "" || PATTERN.test(slug)).toBe(true);
    }
  });
});
