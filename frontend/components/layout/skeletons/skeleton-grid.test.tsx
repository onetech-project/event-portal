import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { SkeletonGrid } from "./skeleton-grid";

/**
 * Covers the non-exported `SkeletonGridCard` too, for the same reason
 * `skeleton-list.test.tsx` covers its card (frontend-architecture-refactor FR-025).
 */
describe("SkeletonGrid", () => {
  it("renders with no text at all", () => {
    const { container } = render(<SkeletonGrid cells={6} />);

    expect(container.textContent?.trim()).toBe("");
  });
});
