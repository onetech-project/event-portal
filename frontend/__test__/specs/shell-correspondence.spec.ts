/// <reference lib="dom" />
// The two `evaluate` calls below run in the browser, where DOM globals exist;
// the suite's tsconfig targets Node, so the lib is pulled in for this file only.

import { expect, test, type Page } from "@playwright/test";

import { adminLogin, createSellableEvent } from "../support/api";
import { holdEventReads, resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity } from "../support/env";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("shell-correspondence"));

/**
 * A shell must correspond to its page, not merely stand in for it
 * (frontend-architecture-refactor FR-024a, FR-024d; SC-005a, SC-005d).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * What this measures, and why it is measured this way.
 *
 * The defect these guard against is not "no loading state" — every route had
 * one. It is the frame MOVING when the real content lands: the listing's shell
 * painted three full-width stacked cards for a page that renders a multi-column
 * card grid, so the content column reflowed the instant the grid arrived.
 *
 * So the assertion is on the geometry of the content column across the swap,
 * not on the markup inside it. A card's interior can be restyled freely; what
 * may not change is where the column is and how wide it is.
 *
 * The shell is caught by navigating with `waitUntil: "commit"` — the shell is in
 * the first streamed chunk, so it is on screen before the awaited data resolves.
 * If it is NOT caught, the test fails rather than passing quietly: a
 * correspondence check that silently skips when it cannot see the shell is worse
 * than none, because it reads as coverage.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// Two navigations per scenario, one of them deliberately slowed, against a
// development server that compiles on demand.
test.describe.configure({ timeout: 240_000 });

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/**
 * Slows the document download so the streamed shell is observable.
 *
 * Without this the whole response — shell chunk and content chunk — arrives
 * inside one frame on a loopback connection, and the shell is never painted for
 * long enough to measure. Throttling the transport does not change WHAT the
 * server sends, only how fast the browser receives it, so the two chunks land
 * apart exactly as they would for the visitor on a slow connection this
 * requirement exists for (US4).
 */
async function throttle(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 100,
    downloadThroughput: (200 * 1024) / 8,
    uploadThroughput: (200 * 1024) / 8,
  });
}

/** The container properties FR-024a names, read off a live element. */
/**
 * The declared geometry FR-024a names. Margins are deliberately absent: `mx-auto`
 * computes to a *used* value that depends on when layout ran, so it reads "auto"
 * on a still-streaming shell and a pixel figure on the settled page — a
 * difference in timing, not in design. Centring is checked per state instead.
 */
const CONTAINER = ["maxWidth", "paddingLeft", "paddingRight"] as const;

async function containerOf(page: Page, selector: string) {
  return page.locator(selector).evaluate((node) => {
    const style = window.getComputedStyle(node);
    return {
      maxWidth: style.maxWidth,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      marginLeft: style.marginLeft,
      marginRight: style.marginRight,
    };
  });
}

/**
 * The shell's container, then the settled page's, for the same route.
 *
 * Computed style rather than a bounding box, and that is a deliberate second
 * attempt. Measuring the rendered box of a streamed element is racy: the shell
 * is transient, layout settles asynchronously, and a scrollbar appearing between
 * the two samples moves the column by itself — which produced an intermittent
 * 48px difference that had nothing to do with the shell being wrong.
 *
 * Computed style asks the browser the same question FR-024a asks — what width,
 * padding and centring does this column have — and answers it identically every
 * run.
 */
async function containersAcrossSwap(page: Page, path: string, settled: string) {
  // Warm first, unthrottled. The development server compiles a route on its
  // first request, and a cold compile inside a deliberately slow download is
  // minutes of waiting that measures the bundler rather than the shell.
  await page.goto(path, { timeout: 120_000 });

  await throttle(page);
  await page.goto(path, { waitUntil: "commit", timeout: 90_000 });

  /**
   * The INNERMOST shell, and that qualifier is load-bearing.
   *
   * Ancestor boundaries paint while their descendants are still streaming, so a
   * cold load of a route that has its own shell shows the group's fallback above
   * it for a moment. The one FR-024a governs is the one standing in for THIS
   * page — the deepest.
   */
  const shell = page.locator("main[aria-busy='true']").last();
  await shell.waitFor({ state: "visible", timeout: 90_000 });
  const before = await containerOf(page, "main[aria-busy='true'] >> nth=-1");

  await expect(page.locator(settled)).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("main[aria-busy='true']")).toHaveCount(0);
  const after = await containerOf(page, "main");

  return { before, after };
}

test.describe("A shell corresponds to the page it stands in for", () => {
  test("the listing's column does not move when the grid arrives", async ({
    page,
  }) => {
    /**
     * Six events, matching the shell's six placeholder cells.
     *
     * Not decoration: the shell is tall enough to show a vertical scrollbar, and
     * a one-event grid is not. The scrollbar takes width from the viewport, so
     * comparing a scrolling shell against a non-scrolling page measures the
     * scrollbar appearing rather than the frame moving — which showed up as an
     * intermittent 48px difference before this seeding was added.
     */
    for (let index = 0; index < 6; index += 1) {
      await createSellableEvent(token, {
        slug: `uat-shell-listing-${index}`,
        name: `Shell Listing Event ${index}`,
      });
    }

    const { before, after } = await containersAcrossSwap(
      page,
      "/events",
      "text=Shell Listing Event 0",
    );

    // The listing is the case that opened this: a stacked list standing in for a
    // grid reflowed the column the moment the real cards arrived.
    for (const property of CONTAINER) {
      expect(before[property], property).toBe(after[property]);
    }

    // Both centred, asserted within each state rather than across the swap.
    expect(before.marginLeft).toBe(before.marginRight);
    expect(after.marginLeft).toBe(after.marginRight);

    // And the arrangement, not just the box: a grid that becomes a stack is the
    // other half of what FR-024a forbids.
    const columns = await page
      .locator("main section > div, main > div")
      .first()
      .evaluate((node) => window.getComputedStyle(node).gridTemplateColumns);
    expect(columns).not.toBe("none");
  });

  /*
   * `/tickets` had a note here explaining why it was excluded: it fetched
   * nothing, so it never suspended and never streamed a shell on a direct load.
   * Spec 027 FR-140 deleted the page, so the exclusion no longer needs
   * defending — but the reasoning still applies to any future form-only route,
   * which is why the shape of it is left recorded rather than the note simply
   * dropped.
   */

  test("a cold-loaded event URL is framed by the event chrome, not the listing grid", async ({
    page,
  }) => {
    const event = await createSellableEvent(token, {
      slug: "uat-shell-journey",
      name: "Shell Journey Event",
    });
    expect(event).toBeTruthy();

    // Loaded DIRECTLY rather than navigated to, which is the whole point: the
    // journey layout fetches its event, and it only suspends when it is not
    // already mounted. Navigating in from the listing would never exercise this
    // (FR-024c, SC-005d).
    await page.goto("/events/uat-shell-journey", { timeout: 120_000 });

    // The layout's event read is HELD, not throttled — see holdEventReads for
    // the 2026-09-17 failure. Throttling the download could not make this
    // deterministic: the event read answered in milliseconds, and when it beat
    // the server's first flush the document carried no shell to catch.
    let label: string | null;
    const release = await holdEventReads();
    try {
      await page.goto("/events/uat-shell-journey", {
        waitUntil: "commit",
        timeout: 90_000,
      });

      const shell = page.locator("main[aria-busy='true']").last();
      await shell.waitFor({ state: "visible", timeout: 90_000 });

      // The event chrome's shell is a banner above a narrower sheet; the listing's
      // is a full-width grid. Telling them apart by the sheet's width is enough —
      // and it is what a visitor perceives as the frame jumping.
      label = await shell.getAttribute("aria-label");
    } finally {
      await release();
    }
    expect(
      label,
      "a cold event URL must paint the event shell, not the listing's",
    ).toBe("Loading event…");

    await expect(page.getByText("Shell Journey Event").first()).toBeVisible({
      timeout: 90_000,
    });
  });
});
