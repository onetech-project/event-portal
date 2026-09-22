import { expect, test } from "@playwright/test";

import { adminLogin, request } from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity } from "../support/env";
import { chromium } from "@playwright/test";

import { config } from "../support/env";
import { pngFixture } from "../support/images";
import { browserSeeing, closeBrowser } from "../support/qr-video";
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
    defaultBoothAward: "10",
  });
  // Through the gate, because the decode lands on the ticket page and that page
  // now refuses a holder who has not checked in (spec 027, FR-170).
  await admitHolder(adminToken, ticketCode);
  const tenant = await createTenant(adminToken);
  return {
    ticketCode,
    adminToken,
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
      // The press, not a navigation. `/tenant/scan` no longer exists — the
      // viewfinder is a view of this same page, opened by this control.
      await page
        .getByRole("button", { name: /scan ticket now/i })
        .click();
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
      await closeBrowser(browser);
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
      defaultBoothAward: "10",
    });
    await admitHolder(adminToken, ticketCode);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    // A browser whose camera plays this ticket's QR. Launched here rather than
    // configured up front, because the code is baked into the video and the
    // server only issued it a moment ago.
    const { browser, page } = await browserSeeing(ticketCode, "operator-scan");

    try {
      await signInAs(page, cashier, "/tenant", /\/tenant$/);

      // The home names the precondition and offers the one control.
      await expect(
        page.getByRole("heading", { name: "QRIS Manjo Required" }),
      ).toBeVisible();
      await page.getByRole("button", { name: /scan ticket now/i }).click();

      // FR-146 as revised 2026-09-11: the camera opens from THIS press, on this
      // same page. It used to be a link to `/tenant/scan`, which opened the
      // camera on arrival — see the scenario below for why that mattered.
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
      await closeBrowser(browser);
    }
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ANDROID DEFECT OF 2026-09-11, AND THE SHAPE THAT PREVENTS IT.
 *
 * Reported as "the QR scanner always blocks the camera on Android". The device
 * showed NO permission prompt at all; the same build prompted normally on an
 * iPhone.
 *
 * Cause: Chrome persists a camera refusal per origin PERMANENTLY (Safari and
 * Firefox forget when the tab closes). "SCAN TICKET NOW" was a `<Link>` to
 * `/tenant/scan`, and that page opened the camera on arrival — so the prompt
 * landed on a screen the operator had not looked at yet, which is exactly the
 * prompt people dismiss by reflex. One dismissal, and scanning was dead on that
 * handset with no prompt ever offered again.
 *
 * The fix is structural: no `/scan` route, and the camera opens from the press.
 *
 * WHAT THIS ASSERTS, AND WHY EACH PART WOULD HAVE BEEN RED BEFORE THE FIX:
 *
 *   - the control is a BUTTON — it was a link, so `getByRole("button")` failed;
 *   - the URL does not change — it navigated to `/tenant/scan`;
 *   - the viewfinder appears anyway — proving the view switched in place.
 *
 * A permission prompt cannot be observed from Playwright (the browser is
 * launched with `--use-fake-ui-for-media-stream`, which answers it silently),
 * so the ROUTE SHAPE is what is pinned here. That is the thing that decides
 * whether the ask is attached to a gesture, and it is the thing a later
 * refactor could quietly undo.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("The camera is asked for by the press, not by an arriving page", () => {
  test("switches the view in place instead of navigating to a scanner route", async () => {
    await resetDatabase();
    await seedAdmin();
    const token = await adminLogin();
    const { cashier } = await cashierAtTheScanner(token, "uat-scan-in-place");

    const browser = await chromium.launch({
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    });
    try {
      const context = await browser.newContext({
        baseURL: config.frontendURL,
        permissions: ["camera"],
      });
      const page = await context.newPage();
      await signInAs(page, cashier, "/tenant", /\/tenant$/);

      // Nothing has been asked of the browser yet: the home is a card and a
      // control, and no video element exists to attach a stream to.
      await expect(page.locator("video")).toHaveCount(0);
      const before = page.url();

      // A BUTTON. A link here is the defect returning — it would mean the
      // camera is opened by whatever page the link lands on.
      await expect(
        page.getByRole("link", { name: /scan ticket now/i }),
      ).toHaveCount(0);
      await page.getByRole("button", { name: /scan ticket now/i }).click();

      await expect(page.getByLabel("Camera viewfinder")).toBeVisible();
      // Same address. `/tenant/scan` is gone, and a navigation appearing here
      // would put the camera back on an arriving page.
      expect(page.url()).toBe(before);
      expect(new URL(before).pathname).toBe("/tenant");

      // And closing it returns to the card WITHOUT leaving the page, which is
      // what releases the device now that nothing unmounts.
      await page.getByRole("button", { name: /close the scanner/i }).click();
      await expect(page.locator("video")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /scan ticket now/i }),
      ).toBeVisible();
      expect(page.url()).toBe(before);
    } finally {
      await closeBrowser(browser);
    }
  });

  /**
   * `/tenant/scan` and its two siblings are GONE, not merely unlinked.
   *
   * An operator's browser may have one bookmarked, and a route left behind
   * would keep opening a camera on arrival for whoever still had the address —
   * the very thing this change removed.
   *
   * It does NOT 404. `[code]` sits at the same level and now matches, so the
   * address is read as a ticket code called "scan", fails to resolve, and
   * bounces to the workspace with FR-078's notice. That is a fine landing — the
   * operator ends up somewhere they can work — and it is asserted rather than
   * assumed, because "the route is gone" and "the route renders a scanner" look
   * identical from the outside if nobody checks.
   */
  test("no longer serves the scanner as a route of its own", async () => {
    await resetDatabase();
    await seedAdmin();
    const token = await adminLogin();
    const { cashier } = await cashierAtTheScanner(token, "uat-scan-route-gone");

    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        baseURL: config.frontendURL,
      });
      const page = await context.newPage();
      await signInAs(page, cashier, "/tenant", /\/tenant$/);

      await page.goto("/tenant/scan");

      // The ADDRESS is the assertion. A scanner route of its own would have
      // rendered and stayed put; instead the segment is read as a ticket code,
      // fails to resolve, and FR-078 returns the operator to the workspace.
      //
      // One bounce address since 2026-09-14 (spec 028 research Decision 28):
      // the reason, the code, and `t` — a per-refusal change marker, so a
      // second refusal of the same code is a DIFFERENT address.
      await page.waitForURL(/\/tenant\?refused=not_found&code=scan&t=\d+$/);
      await expect(page.getByText("Tenant Cashier Area")).toBeVisible();

      /*
       * Which VIEW the workspace then shows is deliberately not asserted.
       *
       * A bounce-back means a scan was already under way, so the camera
       * resumes wherever the permission is granted — and headless Chromium
       * reports the camera as granted without being asked, which is how this
       * scenario first failed while the behaviour was correct. The routing
       * claim is what this test is for; the view is covered by the unit tests,
       * where the permission state can actually be controlled.
       */
    } finally {
      await closeBrowser(browser);
    }
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A REFUSED QR HELD UP TO THE CAMERA IS READ ONCE, NOT IN A LOOP (spec 028 FR-274).
 *
 * THE DEFECT, 2026-09-14: a refusal returns the operator to the workspace home,
 * and a bounce-back reopens the camera. The QR that was just refused is still in
 * front of the lens — the visitor is still holding it up — so it decoded again,
 * was refused again and toasted again, once per round trip, for as long as they
 * held it. The toasts stacked in the persistent layout's Toaster.
 *
 * ONLY A REAL CAMERA CAN REPRODUCE IT, which is why this is not a unit test: the
 * fake capture device loops one QR forever, exactly as a held-up phone does.
 *
 * WHAT IS ASSERTED, AND WHY BOTH HALVES:
 *
 *   - no more than ONE toast is ever visible — the flicker the report was about;
 *   - EXACTLY TWO lookups in 4.5 s, the second no sooner than 3 s after the first.
 *
 * The second lookup is not tolerance. A scanner that has stopped reading
 * altogether also makes one lookup and shows one toast, so "one of each" would
 * pass against a dead camera — and could pass against the unfixed build, on a
 * path where Next does not remount the screen and `leaving` blocks every later
 * decode. Two lookups spaced by the interval prove the scanner is alive AND that
 * the ignore ends (SC-044).
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("A refused code is read once, not in a loop (FR-274)", () => {
  test("ignores the same refused QR for three seconds, then reads it once more", async () => {
    await resetDatabase();
    await seedAdmin();
    const token = await adminLogin();
    const { cashier } = await cashierAtTheScanner(token, "uat-scan-held-up");

    const code = "NOTATICKET";
    const { browser, page } = await browserSeeing(code, "operator-scan");

    try {
      // Every lookup of that code is a navigation to its ticket route, which is
      // a request whose PATH is `/tenant/<code>` — the RSC fetch included.
      const lookups: number[] = [];
      page.on("request", (req) => {
        if (new URL(req.url()).pathname === `/tenant/${code}`) {
          lookups.push(Date.now());
        }
      });

      await signInAs(page, cashier, "/tenant", /\/tenant$/);
      await page.getByRole("button", { name: /scan ticket now/i }).click();

      // The first refusal, recognised by its TOAST rather than its address. The
      // address's shape is the scenario above's subject; this one is about what
      // happens next, and waiting on the address would stop a run against the
      // old `?invalid=` build before it ever showed the loop.
      const visible = page.locator(
        '[data-sonner-toast]:not([data-removed="true"])',
      );
      await expect(visible.filter({ hasText: code }).first()).toBeVisible({
        timeout: 30_000,
      });

      // Watch from the first lookup, sampling how many toasts are on screen.
      expect(lookups.length, "the first scan never looked the code up").toBeGreaterThan(0);
      const first = lookups[0];
      let mostToastsAtOnce = 0;
      while (Date.now() < first + 4_500) {
        mostToastsAtOnce = Math.max(mostToastsAtOnce, await visible.count());
        await page.waitForTimeout(100);
      }
      const inWindow = lookups.filter((at) => at <= first + 4_500);

      // Lookups first: their timings are the diagnosis — a remount re-reads
      // every round trip, a stuck `leaving` ref reads once and never again.
      expect(
        inWindow.length,
        `lookups in 4.5 s at +${inWindow.map((at) => at - first).join("ms, +")}ms; ` +
          `at most ${mostToastsAtOnce} toast(s) visible at once`,
      ).toBe(2);
      expect(mostToastsAtOnce, "refusal toasts stacked").toBeLessThanOrEqual(1);
      expect(
        inWindow[1] - first,
        "the same code was read again before its three seconds were up",
      ).toBeGreaterThanOrEqual(3_000);

      // And the camera stayed open throughout (FR-274).
      await expect(page.getByLabel("Camera viewfinder")).toBeVisible();
    } finally {
      await closeBrowser(browser);
    }
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * SPEC 029 FR-076. THE PROOF IS RE-ENCODED IN THE BROWSER, AND ONLY A BROWSER
 * CAN PROVE IT.
 *
 * The bytes go straight from the handset to the object store under a credential
 * minted for one object — they never pass through this application (Principle
 * X, FR-092) — so there is no server-side moment to assert about. What settles
 * it is the STORED OBJECT: a PNG is attached at the till, and what the admin's
 * proof link serves back begins `FF D8 FF`, which is JPEG.
 *
 * It rides the camera browser like every other scenario in this file: the sale
 * is only reachable through a scan.
 * ═══════════════════════════════════════════════════════════════════════════
 */
test.describe("A payment proof is compressed before it reaches the store", () => {
  test("stores a JPEG although the cashier attached a PNG", async () => {
    await resetDatabase();
    await seedAdmin();
    const token = await adminLogin();

    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-proof-jpeg",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    await setPointSettings(adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
    });
    await admitHolder(adminToken, ticketCode);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    const { browser, page } = await browserSeeing(ticketCode, "operator-scan");
    try {
      await signInAs(page, cashier, "/tenant", /\/tenant$/);
      await page.getByRole("button", { name: /scan ticket now/i }).click();
      await page.waitForURL(new RegExp(`/tenant/${ticketCode}`), {
        timeout: 30_000,
      });

      await page.getByLabel("Amount").fill("50000");
      await page.getByLabel("Select Document").setInputFiles(pngFixture("receipt.png"));
      await page.getByRole("button", { name: "SEND & GIVE POINTS" }).click();
      await page.getByRole("button", { name: "Sure, let's go!" }).click();

      // The sale landed; the proof is in the store.
      await expect(page.getByText("Success!")).toBeVisible({ timeout: 30_000 });
    } finally {
      await closeBrowser(browser);
    }

    // Ask the admin's own surface what the proof is, then fetch it.
    const ledger = await request<{ items: { id: string }[] }>("/admin/ledger", {
      token: adminToken,
    });
    expect(ledger.status, JSON.stringify(ledger.data)).toBe(200);
    const entryId = ledger.data.items[0]?.id;
    expect(entryId, "the sale left no ledger entry to read a proof from").toBeTruthy();

    const proofs = await request<Array<{ url: string; content_type: string }>>(
      `/admin/ledger/${entryId}/proofs`,
      { token: adminToken },
    );
    expect(proofs.status, JSON.stringify(proofs.data)).toBe(200);
    expect(proofs.data).toHaveLength(1);
    expect(proofs.data[0].content_type).toBe("image/jpeg");

    const stored = Buffer.from(
      await (await fetch(proofs.data[0].url)).arrayBuffer(),
    );
    expect(
      [...stored.subarray(0, 3)],
      "the proof reached the store un-re-encoded",
    ).toEqual([0xff, 0xd8, 0xff]);
  });
});


test.describe("The till enters whole rupiah", () => {
  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE REGRESSION THIS EXISTS FOR: A `,00` NOBODY TYPED.
   *
   * The amount box used to format cents-first, card-terminal style — every
   * digit shifted in from the right, so a cashier typing `10000` was looking at
   * `100,00` and submitting ONE HUNDRED RUPIAH. The confirmation dialog agreed
   * with the box rather than with the operator, so the last chance to catch it
   * said `Rp100` and read as correct. Nothing else in the product entered money
   * that way: `formatCurrency` has displayed amounts without cents since spec
   * 015 and the price boxes since spec 027.
   *
   * Three assertions, because each one is a different way the old behaviour
   * could survive a partial fix: what the BOX shows, what the DIALOG says, and
   * what the sale is actually WORTH. Under the old formatter the box reads
   * `100,00`, the dialog reads `Rp100`, and a hundred rupiah over a ten-thousand
   * step is zero points — a sale recorded, a visitor credited nothing.
   *
   * It drives the real camera like everything else in this file: the till is
   * only reachable through a scan, and a scenario that navigated straight to
   * the ticket page would be testing a route no operator uses.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("submits the figure as typed, not shifted in as cents", async () => {
    await resetDatabase();
    await seedAdmin();
    const token = await adminLogin();
    const { ticketCode, adminToken, cashier } = await cashierAtTheScanner(
      token,
      "uat-whole-rupiah",
    );

    const { browser, page } = await browserSeeing(ticketCode, "operator-scan");
    try {
      await signInAs(page, cashier, "/tenant", /\/tenant$/);
      await page.getByRole("button", { name: /scan ticket now/i }).click();
      await page.waitForURL(new RegExp(`/tenant/${ticketCode}`), {
        timeout: 30_000,
      });

      // Typed a keystroke at a time, the way a cashier produces it. A single
      // `fill` would not exercise the reformat-on-every-keystroke path, which
      // is where the cents were being invented.
      const amount = page.getByLabel("Amount");
      await amount.pressSequentially("10000", { delay: 20 });

      await expect(
        amount,
        "the amount box invented cents the cashier did not type",
      ).toHaveValue("10.000");

      await page
        .getByLabel("Select Document")
        .setInputFiles(pngFixture("receipt.png"));
      await page.getByRole("button", { name: "SEND & GIVE POINTS" }).click();

      // The last place a mistyped figure can be caught has to name the figure
      // the operator believes they entered.
      await expect(page.getByText(/Confirm sale of/)).toContainText("Rp10.000");

      await page.getByRole("button", { name: "Sure, let's go!" }).click();
      await expect(page.getByText("Success!")).toBeVisible({ timeout: 30_000 });
    } finally {
      await closeBrowser(browser);
    }

    /*
     * What the sale was WORTH, which is the half no amount of on-screen text
     * can stand in for. The settings are 10.000 per step at 10 points, so a
     * Rp10.000 sale is exactly one step. Cents-first entry would have sent
     * Rp100 — zero whole steps, zero points, and a success screen either way.
     */
    const entries = await request<{
      items: Array<{ delta: string; balance_after: string }>;
    }>("/admin/ledger?page=1&limit=10", { token: adminToken });
    expect(entries.status, JSON.stringify(entries.data)).toBe(200);
    expect(
      entries.data.items,
      "the sale left no ledger entry to read the award from",
    ).toHaveLength(1);
    expect(
      Number(entries.data.items[0].delta),
      "the sale was recorded at a hundredth of the amount typed",
    ).toBe(10);
    expect(Number(entries.data.items[0].balance_after)).toBe(10);
  });
});
