import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { SkeletonList } from "./skeleton-list";

/**
 * Covers the non-exported `SkeletonCard` too: a list of three renders three of
 * them, so text leaking out of a card fails here. That is why the card needs no
 * export of its own (frontend-architecture-refactor FR-025).
 */
describe("SkeletonList", () => {
  it("renders with no text at all", () => {
    const { container } = render(<SkeletonList rows={3} />);

    expect(container.textContent?.trim()).toBe("");
  });
});
