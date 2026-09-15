import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import {
  StatusBadge,
  feeScopeVariant,
  feeTypeVariant,
  statusVisual,
} from "./status-badge";

afterEach(cleanup);

/**
 * The mapping is asserted by its CONSEQUENCES, not by reading the table back.
 *
 * A test that checked `VARIANTS.PAID === "success"` would restate the source and
 * pass for any mapping at all. What matters is that two statuses an operator
 * acts on differently cannot look the same.
 */
function variantOf(status: string): string | null {
  render(<StatusBadge status={status} />);
  return screen.getByText(status).getAttribute("data-variant");
}

describe("StatusBadge", () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // THE ASSERTION THE WHOLE FILE EXISTS FOR (FR-244, SC-030).
  //
  // One lapsed on a timer and is recoverable by asking the buyer to rebook; the
  // other was somebody's decision. An operator working a list of failed orders
  // acts differently on each. A tidy-up that folds "the two failure states" into
  // one variant fails here.
  // ═══════════════════════════════════════════════════════════════════════════
  it("gives EXPIRED and CANCELLED different colours", () => {
    const expired = variantOf("EXPIRED");
    cleanup();
    const cancelled = variantOf("CANCELLED");

    expect(expired).not.toBeNull();
    expect(expired).not.toBe(cancelled);
  });

  it("gives every status on one surface a distinct colour", () => {
    // Four order statuses, four variants. Written as a set so the failure says
    // "two of these collide" rather than naming one arbitrary pair.
    const variants = ["PENDING", "PAID", "CANCELLED", "EXPIRED"].map((s) => {
      const v = variantOf(s);
      cleanup();
      return v;
    });

    expect(new Set(variants).size).toBe(4);
  });

  it("keeps the word, so colour is never the only carrier", () => {
    render(<StatusBadge status="PAID" />);
    expect(screen.getByText("PAID")).toBeDefined();
  });

  it("renders an unknown status neutrally rather than throwing", () => {
    // Statuses come from seeded master tables, so a new one reaches the database
    // before it reaches this module. Guessing a colour would be a lie and a
    // crash would take the whole list down over a chip.
    expect(() => render(<StatusBadge status="SOMETHING_NEW" />)).not.toThrow();
    expect(screen.getByText("SOMETHING_NEW")).toBeDefined();
  });

  it("says there is no ticket rather than leaving an empty cell", () => {
    // An attendee whose order never settled holds no ticket (FR-235). An empty
    // cell reads as missing data; a defaulted status name would present a lapsed
    // booking as an expected guest.
    render(<StatusBadge status={null} emptyLabel="No ticket yet" />);
    expect(screen.getByText("No ticket yet")).toBeDefined();
  });

  it("renders nothing when absence has no agreed wording", () => {
    const { container } = render(<StatusBadge status={null} />);
    expect(container.textContent).toBe("");
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * THE LOOKUP IS WHAT STOPS A SECOND SURFACE RESTATING THE MAPPING (FR-254).
 *
 * The orders summary cards colour an ICON from this, so the colour the card
 * shows and the colour the list's badge shows come from one place. Asserted
 * through the function rather than by rendering, because that is how the cards
 * consume it.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
describe("statusVisual", () => {
  it("gives EXPIRED and CANCELLED different colours AND different shapes", () => {
    const expired = statusVisual("EXPIRED");
    const cancelled = statusVisual("CANCELLED");

    expect(expired.variant).not.toBe(cancelled.variant);
    // The SHAPE matters independently: a reader who cannot separate grey from
    // red still has to tell a lapsed order from a cancelled one.
    expect(expired.Icon).not.toBe(cancelled.Icon);
  });

  it("gives every order status its own icon", () => {
    const icons = ["PENDING", "PAID", "CANCELLED", "EXPIRED"].map(
      (s) => statusVisual(s).Icon,
    );
    expect(new Set(icons).size).toBe(4);
  });

  it("answers neutrally for a status it has never heard of", () => {
    const unknown = statusVisual("SOMETHING_NEW");
    expect(unknown.variant).toBe("secondary");
    expect(unknown.Icon).toBeDefined();
  });

  it("answers neutrally for an absent status rather than throwing", () => {
    expect(() => statusVisual(null)).not.toThrow();
    expect(statusVisual(null).variant).toBe("secondary");
  });

  it("agrees with what the badge renders", () => {
    // One owner: the badge must not resolve its colour some other way.
    render(<StatusBadge status="PAID" />);
    expect(screen.getByText("PAID").getAttribute("data-variant")).toBe(
      statusVisual("PAID").variant,
    );
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FEE BADGES ARE DISTINCT, AND THEY DO NOT BORROW A STATUS COLOUR (FR-258).
 *
 * They were invisible before: scope rendered `secondary` against `outline` — two
 * greys — and both fee types rendered `outline`, the same chip twice. The scope
 * distinction is what FR-228's two-scope model rests on.
 *
 * The second assertion is the one that matters beyond "they differ": a fee is a
 * CLASSIFICATION, not a state, so a green GLOBAL would say it is the good one.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
describe("fee badge colours", () => {
  it("distinguishes GLOBAL from EVENT", () => {
    expect(feeScopeVariant("GLOBAL")).not.toBe(feeScopeVariant("EVENT"));
  });

  it("distinguishes PERCENT from FIXED", () => {
    expect(feeTypeVariant("PERCENT")).not.toBe(feeTypeVariant("FIXED"));
  });

  it("borrows no colour that means something about a status", () => {
    const semantic = ["success", "warning", "destructive", "info"];
    for (const variant of [
      feeScopeVariant("GLOBAL"),
      feeScopeVariant("EVENT"),
      feeTypeVariant("PERCENT"),
      feeTypeVariant("FIXED"),
    ]) {
      expect(semantic).not.toContain(variant);
    }
  });

  it("falls back neutrally for a value it does not know", () => {
    expect(feeScopeVariant("WHATEVER")).toBe("secondary");
    expect(feeTypeVariant("WHATEVER")).toBe("secondary");
  });
});
