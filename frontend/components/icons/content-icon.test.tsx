import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { ContentIcon } from "@/components/icons/content-icon";

describe("ContentIcon", () => {
  it("renders a known catalog key (including non-legacy ones) as an svg", async () => {
    const { container } = render(
      <ContentIcon name="anchor" className="size-4" />,
    );
    // DynamicIcon resolves the per-icon chunk asynchronously.
    await waitFor(() =>
      expect(container.querySelector("svg")).toBeInTheDocument(),
    );
  });

  it("falls back to the Info glyph, statically, for a stale key", () => {
    const { container } = render(<ContentIcon name="definitely-not-real" />);
    expect(container.querySelector("svg.lucide-info")).toBeInTheDocument();
  });

  it("renders nothing for null or empty names", () => {
    const { container: withNull } = render(<ContentIcon name={null} />);
    expect(withNull).toBeEmptyDOMElement();

    const { container: withEmpty } = render(<ContentIcon name="" />);
    expect(withEmpty).toBeEmptyDOMElement();
  });

  // --- spec 024: two catalogs ------------------------------------------------

  // THE BACKWARD-COMPATIBILITY ASSERTION. Every icon value stored before spec
  // 024 is a bare key. If this fails, shipping the two-catalog change blanks
  // every activity and guideline icon already in the database (SC-011).
  it("still treats a BARE key as lucide, with no prefix required", async () => {
    const { container } = render(<ContentIcon name="music" />);
    await waitFor(() =>
      expect(container.querySelector("svg")).toBeInTheDocument(),
    );
    expect(container.querySelector("svg.lucide-info")).not.toBeInTheDocument();
  });

  it("renders a qualified lucide value", async () => {
    const { container } = render(<ContentIcon name="lucide:link" />);
    await waitFor(() =>
      expect(container.querySelector("svg")).toBeInTheDocument(),
    );
  });

  // Brand marks render SYNCHRONOUSLY — they are static imports, not lazy chunks.
  it("renders a brand value from the static map", () => {
    const { container } = render(<ContentIcon name="brand:whatsapp" />);
    const svg = container.querySelector("svg");
    expect(svg).toBeInTheDocument();
    expect(container.querySelector("svg.lucide-info")).not.toBeInTheDocument();
  });

  // FR-010: an unresolvable value must still occupy a visible, clickable target
  // rather than collapsing the link it sits inside.
  it("falls back to Info for an unknown brand key", () => {
    const { container } = render(
      <ContentIcon name="brand:definitely-not-real" />,
    );
    expect(container.querySelector("svg.lucide-info")).toBeInTheDocument();
  });

  it("falls back to Info for an unrecognized catalog prefix", () => {
    const { container } = render(<ContentIcon name="simple:whatsapp" />);
    expect(container.querySelector("svg.lucide-info")).toBeInTheDocument();
  });

  // The catalogs must not leak: a brand name is not a lucide key, and a bare
  // brand name must NOT quietly resolve through the brand map.
  it("does not resolve a bare brand name through the brand catalog", () => {
    const { container } = render(<ContentIcon name="whatsapp" />);
    expect(container.querySelector("svg.lucide-info")).toBeInTheDocument();
  });
});
