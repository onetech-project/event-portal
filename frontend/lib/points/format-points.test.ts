import { describe, expect, it } from "bun:test";

import { formatPoints } from "./format-points";

describe("formatPoints", () => {
  it("separates thousands and drops the wire's trailing zeros", () => {
    expect(formatPoints("24180.00")).toBe("24,180");
    expect(formatPoints("1000000")).toBe("1,000,000");
    expect(formatPoints("0.00")).toBe("0");
  });

  it("keeps a real fraction", () => {
    expect(formatPoints("10.50")).toBe("10.5");
  });

  it("returns what it cannot read unchanged, never NaN", () => {
    expect(formatPoints("")).toBe("");
    expect(formatPoints("lots")).toBe("lots");
  });
});
