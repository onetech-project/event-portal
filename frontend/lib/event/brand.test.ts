import { describe, expect, it } from "bun:test";

import { brandStyleSheet } from "./brand";

describe("brandStyleSheet", () => {
  it("returns nothing at all when the event has no brand colour", () => {
    // Not an edge case — it is how the Super Admin console renders, since a
    // Super Admin acts on no single event. Empty means no <style> element,
    // which means the design system's own palette. One code path, not two.
    expect(brandStyleSheet(null)).toBe("");
    expect(brandStyleSheet(undefined)).toBe("");
    expect(brandStyleSheet("")).toBe("");
  });

  it("declares on body, not on a wrapper", () => {
    // Base UI portals dialogs, popovers, tooltips, selects and the mobile nav
    // sheet out to <body>. A wrapper's custom properties never reach them, so
    // every confirmation dialog would render unbranded over a branded page.
    expect(brandStyleSheet("#3b82f6")).toStartWith("body{");
  });

  it("sets every token branding is allowed to touch, and no others", () => {
    const css = brandStyleSheet("#3b82f6");

    for (const token of [
      "--primary:",
      "--primary-foreground:",
      "--ring:",
      "--sidebar-primary:",
      "--sidebar-primary-foreground:",
      "--sidebar-ring:",
    ]) {
      expect(css).toContain(token);
    }

    // Touching these would be shipping a theme rather than a brand colour, and
    // the spec scopes branding to one colour.
    expect(css).not.toContain("--background");
    expect(css).not.toContain("--foreground:");
    expect(css).not.toContain("--muted");
  });
});

describe("the computed foreground", () => {
  // The three awkward inputs research decision 5 names by hand. Each one is a
  // case a naive brightness test gets wrong.
  const foregroundOf = (hex: string) =>
    /--primary-foreground:(#[0-9a-f]{6})/.exec(brandStyleSheet(hex))?.[1];

  it("puts BLACK text on yellow", () => {
    // The case that kills a naive average: #ffff00 averages to 170/255, which
    // reads as "dark enough for white" — and white on yellow is unreadable.
    // WCAG luminance weights green at 0.7152 and gets it right.
    expect(foregroundOf("#ffff00")).toBe("#000000");
  });

  it("puts WHITE text on navy", () => {
    expect(foregroundOf("#000080")).toBe("#ffffff");
  });

  it("puts BLACK text on mid grey", () => {
    // #808080 sits almost exactly on the perceptual midpoint, so it is the
    // input most sensitive to getting the linearisation wrong. Its relative
    // luminance is ~0.216 — above the 0.179 crossover, so black wins on
    // contrast... which is precisely why the threshold is 0.179 and not 0.5.
    expect(foregroundOf("#808080")).toBe("#000000");
  });

  it("puts white on black and black on white", () => {
    expect(foregroundOf("#000000")).toBe("#ffffff");
    expect(foregroundOf("#ffffff")).toBe("#000000");
  });
});

describe("validation before interpolation", () => {
  // This is a security boundary, not a tidiness check: the value is
  // interpolated into a stylesheet, so anything permitting ";" or "}" would let
  // a stored colour close the declaration and open rules of its own.
  it.each([
    ["a bare word", "red"],
    ["no hash", "3b82f6"],
    ["three-digit shorthand", "#f00"],
    ["four-digit shorthand", "#f00a"],
    ["five digits", "#3b82f"],
    ["seven digits", "#3b82f6a"],
    ["a css function", "rgb(59,130,246)"],
    ["a declaration break", "#3b82f6;color:red"],
    ["a rule break", "#3b82f6}body{display:none"],
    ["a comment escape", "#3b82f6/*"],
    ["whitespace", " #3b82f6 "],
    ["a non-hex digit", "#3b82fg"],
  ])("refuses %s", (_name, value) => {
    expect(brandStyleSheet(value)).toBe("");
  });

  it("accepts both the six- and eight-digit forms, in either case", () => {
    expect(brandStyleSheet("#3b82f6")).not.toBe("");
    expect(brandStyleSheet("#3B82F6")).not.toBe("");
    expect(brandStyleSheet("#3b82f6cc")).not.toBe("");
  });

  it("never emits a brace or semicolon it did not write itself", () => {
    // The structural version of the tests above: whatever the input, the
    // emitted string is one rule with the declarations this module chose.
    const css = brandStyleSheet("#3b82f6");
    expect(css.match(/\{/g)).toHaveLength(1);
    expect(css.match(/\}/g)).toHaveLength(1);
    expect(css.match(/;/g)).toHaveLength(5);
  });
});
