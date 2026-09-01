import { describe, expect, it } from "bun:test";

import { cn } from "./utils";

/**
 * The class-name joiner every component uses. Two behaviours, and the second is
 * the reason this is not just `clsx`: a later Tailwind class must WIN over an
 * earlier one that sets the same property, or every `className` override passed
 * into a component would be a coin flip decided by stylesheet order.
 */
describe("cn", () => {
  it("joins names and drops falsy ones", () => {
    expect(cn("a", false && "b", undefined, "c")).toBe("a c");
  });

  it("lets a later Tailwind class override an earlier one for the same property", () => {
    // Plain concatenation would keep both and leave the outcome to the
    // stylesheet; the whole point of the merge is that the caller's class wins.
    expect(cn("px-2", "px-4")).toBe("px-4");
    expect(cn("text-sm text-red-500", "text-lg")).toBe("text-red-500 text-lg");
  });

  it("keeps classes that do not conflict", () => {
    expect(cn("px-2", "py-4")).toBe("px-2 py-4");
  });
});
