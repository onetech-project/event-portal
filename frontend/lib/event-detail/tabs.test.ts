import { describe, expect, it } from "bun:test";

import {
  DEFAULT_EVENT_TAB,
  EVENT_TABS,
  resolveEventTab,
  visibleEventTabs,
} from "./tabs";

/**
 * The event detail's tab set (spec 027 FR-230).
 *
 * The ORDER is the requirement, not a layout preference, so it is asserted
 * literally: a later "tidy" reordering changes the spec rather than the CSS.
 */
describe("event detail tabs", () => {
  it("holds FR-230's tabs in FR-230's order", () => {
    expect(EVENT_TABS.map((tab) => tab.id)).toEqual([
      "edit",
      "content",
      "social",
      "tickets",
      "packages",
      "fees",
      "others",
    ]);
  });

  /**
   * Orders and attendees are PAGES, not tabs (FR-231). They were tabs for part
   * of 2026-09-11 and the decision was reversed the same afternoon — this is
   * what stops them drifting back in.
   */
  it("has no orders or attendees tab", () => {
    const ids = EVENT_TABS.map((tab) => tab.id) as string[];
    expect(ids).not.toContain("orders");
    expect(ids).not.toContain("attendees");
  });

  /**
   * Every tab is held by both roles as it stands. What differs between the
   * workspaces is a HEADER CONTROL — deleting the event (FR-229) — not a tab.
   */
  it("shows an event Admin every tab", () => {
    expect(visibleEventTabs({ isAdmin: true })).toHaveLength(EVENT_TABS.length);
  });

  it("resolves a named tab", () => {
    expect(resolveEventTab("fees", { isAdmin: false })).toBe("fees");
    expect(resolveEventTab("others", { isAdmin: true })).toBe("others");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE RETIRED TAB IDS MUST FALL BACK, NOT 404 (FR-253, FR-256).
   *
   * `brand`, `prefix` and `inventory` were real addresses that operators
   * bookmarked and pasted to each other. The fallback in `resolveEventTab` has
   * always been there; THIS is the change that makes it load-bearing rather
   * than theoretical, so it is asserted by name for each id that was retired.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("lands a stale link to a retired tab on the default", () => {
    for (const retired of ["brand", "prefix", "inventory"]) {
      expect(resolveEventTab(retired, { isAdmin: false })).toBe(
        DEFAULT_EVENT_TAB,
      );
      expect(resolveEventTab(retired, { isAdmin: true })).toBe(
        DEFAULT_EVENT_TAB,
      );
    }
  });

  /**
   * A stale bookmark, or a link pasted by someone whose role differs, must land
   * somewhere usable rather than on a broken page.
   */
  it("falls back to the default for anything it does not know", () => {
    expect(resolveEventTab(undefined, { isAdmin: false })).toBe(
      DEFAULT_EVENT_TAB,
    );
    expect(resolveEventTab("nonsense", { isAdmin: false })).toBe(
      DEFAULT_EVENT_TAB,
    );
    expect(resolveEventTab("", { isAdmin: true })).toBe(DEFAULT_EVENT_TAB);
  });

  /** Next's searchParams hands back an array when a key repeats. */
  it("takes the first value when the parameter repeats", () => {
    expect(resolveEventTab(["social", "fees"], { isAdmin: false })).toBe(
      "social",
    );
  });
});
