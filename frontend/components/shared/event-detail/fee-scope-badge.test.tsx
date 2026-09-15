import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { feeScopeVariant } from "@/components/shared/status-badge";

import { FeeScopeBadge } from "./fee-scope-badge";

afterEach(cleanup);

/**
 * The Fee tab lists two kinds of row in one table (spec 027 FR-228). Without a
 * marker, "PPN" and "Service fee" read as peers — when one of them cannot be
 * touched there and applies to every event in the product.
 */
describe("FeeScopeBadge", () => {
  it("names a global fee as the platform's", () => {
    render(<FeeScopeBadge scope="GLOBAL" />);
    expect(screen.getByText("Platform")).toBeInTheDocument();
  });

  it("names an event fee as this event's", () => {
    render(<FeeScopeBadge scope="EVENT" />);
    expect(screen.getByText("This event")).toBeInTheDocument();
  });

  /** The reach is the point, and a badge alone does not convey it. */
  it("says what each scope reaches", () => {
    const { container } = render(<FeeScopeBadge scope="GLOBAL" />);
    expect(container.querySelector("[title]")?.getAttribute("title")).toMatch(
      /every event/i,
    );
    cleanup();

    const own = render(<FeeScopeBadge scope="EVENT" />);
    expect(
      own.container.querySelector("[title]")?.getAttribute("title"),
    ).toMatch(/this event only/i);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE TWO SCOPES MUST LOOK DIFFERENT, NOT MERELY READ DIFFERENTLY (FR-258).
   *
   * They rendered `secondary` against `outline` — two greys — so the
   * distinction FR-228's entire two-scope model rests on was invisible in a
   * column an operator scans.
   *
   * Asserted on the rendered VARIANT rather than on a class name: a class
   * assertion passes while both render grey, which is exactly the state this
   * replaced.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("renders the two scopes in different colours", () => {
    render(<FeeScopeBadge scope="GLOBAL" />);
    const global = screen.getByText("Platform").getAttribute("data-variant");
    cleanup();

    render(<FeeScopeBadge scope="EVENT" />);
    const event = screen.getByText("This event").getAttribute("data-variant");

    expect(global).not.toBeNull();
    expect(global).not.toBe(event);
  });

  it("takes its colours from the shared mapping", () => {
    // One owner (FR-244): the badge must not resolve a colour some other way,
    // or the fee table and any future surface showing a scope could disagree.
    render(<FeeScopeBadge scope="GLOBAL" />);
    expect(screen.getByText("Platform").getAttribute("data-variant")).toBe(
      feeScopeVariant("GLOBAL"),
    );
  });

  /**
   * A fee's scope is a CLASSIFICATION, not a state. Borrowing `success` would
   * say the platform's fee is the good one; borrowing `warning` would say it is
   * waiting for something.
   */
  it("borrows no colour that means something about a status", () => {
    for (const scope of ["GLOBAL", "EVENT"]) {
      expect(["success", "warning", "destructive", "info"]).not.toContain(
        feeScopeVariant(scope),
      );
    }
  });
});
