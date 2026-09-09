import { expect, test } from "@playwright/test";

import { adminLogin } from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity } from "../support/env";
import { chromium } from "@playwright/test";

import { config } from "../support/env";
import { browserSeeing } from "../support/qr-video";
import {
  admitHolder,
  createEventAdmin,
  createTenant,
  createTenantUser,
  eventWithIssuedTicket,
  setPointSettings,
  signInAs,
  staffLogin,
} from "../support/staff";

test.use(clientIdentity("operator-scan"));

/**
 * The camera is the only way in (spec 027 FR-146, FR-147).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS IS THE SCENARIO THAT KEEPS FR-147 HONEST.
 *
 * Manual code entry was removed to match the design, and the accepted cost is
 * that an operator with no working camera cannot work at all. The other side of
 * that bargain is that the camera path has to be PROVEN, not assumed — so this
 * drives a real Chromium camera fed a real QR video, decoded by the real zxing
 * reader, navigating for real.
 *
 * Nothing about the application is substituted. Only the lens is.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Signs a cashier in and returns them on the scan screen.
 *
 * The wait is `/\/tenant$/` and NOT `/\/tenant/`, which also matches
 * `/tenant/login?next=…`. A scenario using the loose pattern returns the moment
 * the login page renders, never signs in, and then quietly asserts against a
 * login screen — which is exactly how a diagnostic here reported "no video
 * element" three times running.
 */
async function cashierAtTheScanner(token: string, slug: string) {
  const { event, ticketCode } = await eventWithIssuedTicket(token, slug);
  const admin = await createEventAdmin(token, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  await setPointSettings(adminToken, {
    stepAmount: "10000",
    pointsPerStep: "10",
    minTransactionAmount: "10000",
    defaultBoothAward: "10",
  });
  // Through the gate, because the decode lands on the ticket page and that page
  // now refuses a holder who has not checked in (spec 027, FR-170).
  await admitHolder(adminToken, ticketCode);
  const tenant = await createTenant(adminToken);
  return {
    ticketCode,
    cashier: await createTenantUser(adminToken, tenant.id),
  };
}

test.describe("The viewfinder actually shows the camera", () => {
  test("paints frames into the page's own video element", async () => {
    /*
     * ───────────────────────────────────────────────────────────────────────
     * THE REGRESSION THIS EXISTS FOR.
     *
     * zxing's `decodeFromVideoDevice` falls back to a video element it creates
     * ITSELF when handed a falsy one — 200×200, never appended to the document
     * (`BrowserCodeReader.createVideoElement`). The camera opens, frames
     * decode, navigation works, every other assertion in this file passes, and
     * the operator sees a black rectangle.
     *
     * "The viewfinder is visible" cannot catch that: Playwright's visibility
     * means a non-empty box, which a black video has. Only the element's own
     * playback state can. Hence `readyState`, `videoWidth` and `paused`.
     * ───────────────────────────────────────────────────────────────────────
     */
    await resetDatabase();
    await seedAdmin();
    const token = await adminLogin();
    const { cashier } = await cashierAtTheScanner(token, "uat-viewfinder");

    // A camera with NO QR in it, so the page stays put long enough to inspect.
    const browser = await chromium.launch({
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
    try {
      const context = await browser.newContext({
        baseURL: config.frontendURL,
        permissions: ["camera"],
      });
      const page = await context.newPage();

      await signInAs(page, cashier, "/tenant", /\/tenant$/);
      await page.goto("/tenant/scan");
      await page.waitForSelector("video", { timeout: 15_000 });

      const painting = await page.waitForFunction(
        () => {
          const v = document.querySelector<HTMLVideoElement>(
            'video[aria-label="Camera viewfinder"]',
          );
          return Boolean(
            v && v.srcObject && v.readyState >= 2 && v.videoWidth > 0 && !v.paused,
          );
        },
        undefined,
        { timeout: 15_000 },
      );
      expect(painting).toBeTruthy();

      // And exactly ONE video: a second would mean zxing built its own after
      // all, and the operator would be watching the wrong one.
      expect(await page.locator("video").count()).toBe(1);
    } finally {
      await browser.close();
    }
  });
});

test.describe("A cashier scans a ticket with the camera", () => {
  test("opens the camera on arrival and lands on the ticket", async () => {
    await resetDatabase();
    await seedAdmin();
    const token = await adminLogin();

    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-camera-scan",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    await setPointSettings(adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      minTransactionAmount: "10000",
      defaultBoothAward: "10",
    });
    await admitHolder(adminToken, ticketCode);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    // A browser whose camera plays this ticket's QR. Launched here rather than
    // configured up front, because the code is baked into the video and the
    // server only issued it a moment ago.
    const { browser, page } = await browserSeeing(ticketCode);

    try {
      await signInAs(page, cashier, "/tenant", /\/tenant$/);

      // The home names the precondition and offers the one control.
      await expect(
        page.getByRole("heading", { name: "QRIS Manjo Required" }),
      ).toBeVisible();
      await page.getByRole("link", { name: /scan ticket now/i }).click();

      // FR-146: the camera is live on arrival — no button to press here.
      await expect(page.getByLabel("Camera viewfinder")).toBeVisible();

      // FR-147: and there is nothing to type into.
      await expect(page.getByLabel(/ticket code/i)).toHaveCount(0);

      // The decode navigates to the ticket, by CODE in the path (FR-145).
      await page.waitForURL(new RegExp(`/tenant/${ticketCode}`), {
        timeout: 30_000,
      });
      await expect(
        page.getByRole("heading", { name: "Complete Transaction" }),
      ).toBeVisible();
      await expect(page.getByText("Budi Santoso").first()).toBeVisible();

      // FR-149, and the assertion that keeps it honest.
      //
      // The operator tokens are declared on `body:has(.staff-theme)` so they
      // reach overlays portalled out of the tree. A selector like that fails
      // SILENTLY — a renamed class, a wrapper that stopped rendering, or the
      // rule landing outside `@layer base` all leave a page that still works
      // and is simply the wrong colour. Only a computed value catches it.
      const ground = await page.evaluate(
        () => getComputedStyle(document.body).backgroundColor,
      );
      // `#0B0D14`, the staff dark ground (globals.css). Updated 2026-09-07 from
      // `rgb(10, 14, 23)` (`#0a0e17`) when the palette moved — the FIGURE
      // follows the design, and what this assertion is FOR does not change.
      //
      // Keep it a HEX colour there. Authored as `oklch()` the same colour
      // computes to `lab(...)` here and this comparison fails on a page that is
      // the right colour, which is a false alarm rather than the silent-failure
      // this exists to catch.
      expect(ground, "the staff dark surface is not applied").toBe(
        "rgb(11, 13, 20)",
      );
    } finally {
      await browser.close();
    }
  });
});
