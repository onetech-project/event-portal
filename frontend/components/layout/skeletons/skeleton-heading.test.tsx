import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { SkeletonHeading } from "./skeleton-heading";

/**
 * A shell is rendered BEFORE the data it frames exists, so any text in one is
 * either invented or stale (frontend-architecture-refactor FR-025). This asserts
 * the only thing that matters about a placeholder: it says nothing.
 */
describe("SkeletonHeading", () => {
  it("renders with no text at all", () => {
    const { container } = render(<SkeletonHeading />);

    expect(container.textContent?.trim()).toBe("");
  });
});
