import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { EVENT_TABS } from "@/lib/event-detail/tabs";

import { EventTabNav } from "./event-tab-nav";

afterEach(cleanup);

/**
 * TWO RAILS ARE IN THE DOM, one hidden by CSS at any width (FR-239), so every
 * query here is scoped to one of them.
 *
 * In the browser `display: none` also removes the hidden rail from the
 * accessibility tree, which is what keeps a screen reader from announcing seven
 * tabs twice. In this renderer no stylesheet applies, so both are present and an
 * unscoped `getByText` would resolve to two elements — the same strict-mode
 * failure a scenario would hit.
 */
function rails(container: HTMLElement) {
  const [horizontal, vertical] = Array.from(
    container.querySelectorAll("[data-slot=tabs]"),
  ).map((el) => el.closest("div")!.parentElement as HTMLElement);
  return { horizontal, vertical };
}

function tabLink(scope: HTMLElement, label: string): HTMLAnchorElement {
  const el = within(scope).getByText(label).closest("a");
  if (!el) throw new Error(`no anchor for tab "${label}"`);
  return el as HTMLAnchorElement;
}

/**
 * The event detail's tab rail (spec 027 FR-230, FR-237, FR-239).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THESE ASSERT `href`, NOT WHICH PANEL IS VISIBLE, AND THAT IS THE POINT.
 *
 * The rail is built from the design system's `Tabs` (FR-237), whose obvious
 * reading is "switch panels on click". That would satisfy the design and BREAK
 * FR-230 — `/admin` redirects to this page (FR-222), so a tab held only in
 * React state puts an Admin's whole workspace behind one unaddressable screen,
 * and it would look correct in every screenshot.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("EventTabNav", () => {
  it("renders both rails, so the first paint is right at either width", () => {
    const { container } = render(
      <EventTabNav basePath="/admin/event" active="edit" isAdmin />,
    );
    const { horizontal, vertical } = rails(container);

    expect(horizontal).toBeTruthy();
    expect(vertical).toBeTruthy();
  });

  it("renders every tab as an anchor carrying the tab in the address", () => {
    const { container } = render(
      <EventTabNav basePath="/admin/event" active="edit" isAdmin />,
    );
    const { vertical } = rails(container);

    for (const tab of EVENT_TABS) {
      expect(tabLink(vertical, tab.label)).toHaveAttribute(
        "href",
        `/admin/event?tab=${tab.id}`,
      );
    }
  });

  it("uses the workspace's own base path", () => {
    const { container } = render(
      <EventTabNav
        basePath="/super-admin/events/abc-123"
        active="fees"
        isAdmin={false}
      />,
    );

    expect(tabLink(rails(container).vertical, "Fees")).toHaveAttribute(
      "href",
      "/super-admin/events/abc-123?tab=fees",
    );
  });

  /** Assistive tech needs to know which one is open, not just which is styled. */
  it("marks the active tab as selected in both rails", () => {
    const { container } = render(
      <EventTabNav basePath="/admin/event" active="social" isAdmin />,
    );
    const { horizontal, vertical } = rails(container);

    for (const scope of [horizontal, vertical]) {
      expect(tabLink(scope, "Social media")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(tabLink(scope, "Event details")).toHaveAttribute(
        "aria-selected",
        "false",
      );
    }
  });

  /**
   * Orientation is a JavaScript prop — it decides the indicator's edge and the
   * arrow-key direction — so it cannot be switched by a media query. Rendering
   * both is what makes the first paint correct at either width instead of
   * flipping once a hook's effect runs.
   */
  it("gives each rail its own orientation", () => {
    const { container } = render(
      <EventTabNav basePath="/admin/event" active="edit" isAdmin />,
    );
    const { horizontal, vertical } = rails(container);

    expect(tabLink(horizontal, "Fees")).toHaveAttribute(
      "data-orientation",
      "horizontal",
    );
    expect(tabLink(vertical, "Fees")).toHaveAttribute(
      "data-orientation",
      "vertical",
    );
  });

  /**
   * FR-239: the chevrons appear only while the strip can scroll that way. In
   * this renderer nothing has a width, so nothing is scrollable and neither
   * should be drawn — a chevron that is present is one that does something.
   */
  it("draws no edge control when the strip cannot scroll", () => {
    const { container } = render(
      <EventTabNav basePath="/admin/event" active="edit" isAdmin />,
    );

    expect(container.querySelectorAll("button[aria-hidden]")).toHaveLength(0);
  });
});
