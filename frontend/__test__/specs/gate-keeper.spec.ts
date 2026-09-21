import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

import { adminLogin, request } from "../support/api";
import { resetDatabase, seedAdmin, ticketStatusOf } from "../support/db";
import { clientIdentity, config } from "../support/env";
import { browserSeeing, closeBrowser } from "../support/qr-video";
import {
  admitAtGate,
  createEventAdmin,
  createGateKeeper,
  eventWithIssuedTicket,
  signInAs,
  staffLogin,
  staffLoginAttempt,
} from "../support/staff";

test.use(clientIdentity("gate-keeper"));

/**
 * The gate keeper admits ticket holders (spec 027 US8, FR-140 to FR-144).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS AT ALL.
 *
 * FR-140 removed the public ticket page and the unauthenticated lookup behind
 * it, which left the gate keeper as the ONLY party who can validate a ticket.
 * Before that change this role signed in and saw a landing page; an event
 * shipping without these scenarios can sell, brand and score, and cannot let
 * anybody in.
 *
 * The happy path is one guarded UPDATE and has been covered in Go for specs.
 * What needs a real browser and a real API is the set of refusals, because each
 * fails differently and only the assembled system can tell them apart.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

/** What the gate's read returns (FR-151, spec 028 research Decision 29). */
type GateRead = {
  status: string;
  admissible: boolean;
  refusal: string | null;
  admits_from: string;
  admits_until: string;
};

/**
 * A gate keeper on a fresh event holding one issued ticket.
 *
 * `admittingNow: false` issues a ticket whose admission window opens in a month
 * — the not-yet-valid case, arranged without touching the database.
 */
async function gateFor(slug: string, { admittingNow = true } = {}) {
  const { event, ticketCode } = await eventWithIssuedTicket(
    token,
    slug,
    undefined,
    { admittingNow },
  );
  const admin = await createEventAdmin(token, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  const keeper = await createGateKeeper(adminToken);
  const keeperToken = await staffLogin(keeper.username, keeper.password);
  return { ticketCode, keeper, keeperToken };
}

/**
 * Opens the camera from the gate's home.
 *
 * The press, as FR-146 requires since 2026-09-14. Tolerant of a camera that is
 * already open, so a scenario run against the build BEFORE that change still
 * reaches the refusal it is about and fails for THAT reason, rather than for a
 * button it could not find — a red that names the wrong defect proves nothing.
 */
async function openScanner(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: /scan ticket now/i });
  // Or already past it: on a build whose gate resumes the camera by itself, a
  // decode can land on the ticket screen before this helper even looks.
  await expect(
    button
      .or(page.getByLabel("Camera viewfinder"))
      .or(page.getByRole("heading", { name: "Admit Visitor" })),
  ).toBeVisible();
  if (await button.isVisible()) {
    await button.click({ timeout: 2_000 }).catch(() => undefined);
  }
}

/** A visible toast whose text includes `text`. Dismissed ones linger in the DOM. */
function toastWith(page: Page, text: string | RegExp) {
  return page
    .locator('[data-sonner-toast]:not([data-removed="true"])')
    .filter({ hasText: text });
}

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

test.describe("A gate keeper admits a ticket holder", () => {
  test("signs in and lands on the scan prompt, with the camera closed", async ({
    page,
  }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-gate-signin");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);

    await signInAs(page, keeper, "/gate-keeper", /\/gate-keeper/);

    /*
     * FR-146 as revised 2026-09-14: NO workspace reopens the camera on arrival,
     * the gate included.
     *
     * The gate used to be the exception — it resumed an already-granted camera
     * with no press, because its only way home was a press on "SCAN THE NEXT
     * TICKET". That button is gone: admitting now ends in the same
     * self-dismissing success dialog the till and the booth end on, and a
     * dialog that closes by itself must not drop anyone into a viewfinder.
     *
     * The ABSENCE is what is asserted, so it is asserted after the moment the
     * old resume would have fired: the permission query resolves within a few
     * hundred milliseconds, and headless Chromium answers it "granted". An
     * absence checked before that proves nothing about the resume.
     */
    await expect(
      page.getByRole("button", { name: /scan ticket now/i }),
    ).toBeVisible();
    await page.waitForTimeout(2_000);
    await expect(page.getByLabel("Camera viewfinder")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /scan ticket now/i }),
    ).toBeVisible();

    // FR-147: and nothing to type into, here or on the scanner.
    await expect(page.getByLabel(/ticket code/i)).toHaveCount(0);
  });

  /*
   * Three scenarios here used to type a ticket code: the valid scan, the
   * second scan, and another event's ticket. FR-147 removed the box, so they
   * are driven through the API below — which is where their rules live anyway.
   *
   * The camera path itself is proved in `operator-scan.spec.ts`, once, with a
   * real Chromium camera and a real decode. Repeating it per scenario would be
   * a browser launch each time to re-prove the same hop.
   */

  test("admits a valid ticket, and refuses the second scan with the time", async () => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-gate-admit",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    // The status screen READS first and admits nobody (FR-151).
    const before = await request<GateRead>(
      `/gate-keeper/tickets/${encodeURIComponent(ticketCode)}`,
      { token: keeperToken },
    );
    expect(before.status).toBe(200);
    expect(before.data.status).toBe("ACTIVE");
    expect(before.data.admissible).toBe(true);
    // Spec 028 FR-151: the read names its refusal, and always carries the
    // ticket type's admission window so a refusal can be worded from it.
    expect(before.data.refusal).toBeNull();
    expect(before.data.admits_from).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(before.data.admits_until).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(await ticketStatusOf(ticketCode)).toBe("ACTIVE");

    const admitted = await admitAtGate(keeperToken, ticketCode);
    expect(admitted.status).toBe(200);
    expect(await ticketStatusOf(ticketCode)).toBe("USED");

    // FR-143: the second scan is refused, and the refusal names WHEN.
    const again = await admitAtGate(keeperToken, ticketCode);
    expect(again.status).toBe(409);
    expect(String(again.data.message ?? "")).toMatch(/already been used/i);
    expect(String(again.data.message ?? "")).toMatch(/\d{4}-\d{2}-\d{2}T/);

    // And the status screen now says so too, with no admit offered.
    const after = await request<GateRead>(
      `/gate-keeper/tickets/${encodeURIComponent(ticketCode)}`,
      { token: keeperToken },
    );
    expect(after.data.status).toBe("USED");
    expect(after.data.admissible).toBe(false);
    expect(after.data.refusal).toBe("ALREADY_USED");
  });

  test("refuses a ticket from another event as simply not found", async () => {
    // FR-142. Not a 403 and no mention of another event: confirming the code is
    // real somewhere is exactly what whoever presented it must not learn — and
    // the READ must not be a way around the write's scoping either.
    const mine = await eventWithIssuedTicket(token, "uat-gate-mine");
    const theirs = await eventWithIssuedTicket(token, "uat-gate-theirs");

    const admin = await createEventAdmin(token, mine.event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    const read = await request(
      `/gate-keeper/tickets/${encodeURIComponent(theirs.ticketCode)}`,
      { token: keeperToken },
    );
    expect(read.status).toBe(404);

    const admitted = await admitAtGate(keeperToken, theirs.ticketCode);
    expect(admitted.status).toBe(404);
    expect(await ticketStatusOf(theirs.ticketCode)).toBe("ACTIVE");
  });

  /*
    Spec 026 FR-019b, SC-064. A READ REFUSED FOR ANY REASON BUT AN UNKNOWN TICKET
    IS NOT CALLED AN UNKNOWN TICKET.

    The ticket page caught every failed read and redirected home with "Ticket not
    recognised" — so a gate keeper whose session had been ended was told a
    perfectly good ticket was not one, and would turn its holder away.

    ───────────────────────────────────────────────────────────────────────────
    WHERE THEY LAND CHANGED WITH SPEC 030, and the reason the old answer existed
    is what went away.

    This used to assert the workspace HOME with `?refused=signed_out`, and its
    note said why: "the browser still holds the cookie, and the gatekeeper sends
    anyone holding one away from a sign-in screen, so a redirect there would
    bounce straight back." That constraint is gone. `proxy.ts` now resolves the
    credential on the navigation itself and CLEARS it when the API says the
    session has ended, so the sign-in screen is reachable — and US2's acceptance
    scenario 4 requires it: "they are sent to the sign-in screen and not shown an
    error page."

    It is also the better answer for the person holding the queue up. The old
    screen told them to "sign out and sign in again"; they now arrive at their
    own workspace's sign-in with the ticket they were scanning remembered in
    `next`, so signing in puts them back on it.

    THE `signed_out` WORDING IS NOT DEAD and must not be deleted: the check
    answers `unknown` during an API outage, and a session can still end between
    the check and the page's own read. Both land on that branch, which is now a
    narrow race-guard rather than the ordinary path.
    ───────────────────────────────────────────────────────────────────────────

    What this case has always really protected is unchanged: a refused read is
    never presented as an unknown ticket.
  */
  test("a keeper whose session ended is told so, not that the ticket is unknown", async ({
    page,
  }) => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-gate-session-ended",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    await signInAs(page, keeper, "/gate-keeper", /\/gate-keeper/);

    const deactivated = await request(`/admin/users/${keeper.id}/deactivate`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({ is_active: false }),
    });
    expect(deactivated.status).toBe(200);

    await page.goto(`/gate-keeper/${ticketCode}`);

    /*
      THEIR OWN workspace's sign-in screen, not the Super Admin's, and carrying
      the ticket they were scanning so signing in returns them to it.
    */
    await expect(page).toHaveURL(
      new RegExp(`/gate-keeper/login\\?next=%2Fgate-keeper%2F${ticketCode}`),
    );

    // The credentials went with them. Without that the next navigation would
    // bounce off the sign-in screen and back into the workspace that refused
    // them.
    const jar = await page.context().cookies();
    expect(jar.find((c) => c.name === "staff_session")).toBeUndefined();

    // NOT an expiry: an administrator ended it, and telling someone to wait for
    // a session that is never coming back sends them to the wrong remedy.
    expect(page.url()).not.toContain("reason=expired");

    // The point of the case, unchanged: a perfectly good ticket is never called
    // an unknown one.
    await expect(page.getByText("Ticket not recognised")).toHaveCount(0);
  });

  test("refuses a deactivated gate keeper on their next request", async () => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-gate-revoked",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    // Deactivation ends their sessions in the same transaction, so the refusal
    // is immediate rather than waiting for a sweeper or an expiry.
    const deactivated = await request(`/admin/users/${keeper.id}/deactivate`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({ is_active: false }),
    });
    expect(deactivated.status).toBe(200);

    const refused = await admitAtGate(keeperToken, ticketCode);
    expect(refused.status).toBe(401);
    expect(await ticketStatusOf(ticketCode)).toBe("ACTIVE");

    // And they cannot sign back in to get a fresh one.
    expect(await staffLoginAttempt(keeper.username, keeper.password)).toBe(401);
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A TICKET THE GATE CANNOT ADMIT NEVER OPENS THE TICKET SCREEN (spec 028 FR-151).
 *
 * THE DEFECT, 2026-09-14: `/gate-keeper/[code]` redirected home only when its
 * read THREW. A real ticket on the wrong day, or one already used, reads back a
 * 200 with `admissible: false` — so the screen rendered its status panel, and
 * every scan navigated to it whatever its answer. The till and the booth have
 * always refused at the scan; the gate now does too.
 *
 * Driven with a real camera and a real decode, because the redirect happens in
 * the page's server render and the toast on the home it lands on — a unit test
 * of either half cannot see the hop between them.
 *
 * A REVOKED ticket is not arranged here, deliberately: the product has no path
 * that revokes one (see `attendance-overview.spec.ts`), and writing the status
 * into the database is exactly the back door Principle VIII forbids. Its
 * refusal is pinned in Go (`gate_test.go`) and its wording in the unit tier.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("A refused scan stays on the scanner (FR-151)", () => {
  test("a ticket whose window has not opened stays home, and says when it is valid", async () => {
    const { ticketCode, keeper, keeperToken } = await gateFor("uat-gate-early", {
      admittingNow: false,
    });

    const { browser, page } = await browserSeeing(ticketCode, "gate-keeper");
    try {
      await signInAs(page, keeper, "/gate-keeper", /\/gate-keeper/);
      await openScanner(page);

      // THE ASSERTION THE DEFECT FAILS: back home, with the reason in the
      // address. Before the fix the decode stayed on `/gate-keeper/<code>`.
      await page.waitForURL(
        new RegExp(`/gate-keeper\\?refused=not_yet_valid&code=${ticketCode}(&|$)`),
        { timeout: 30_000 },
      );

      const toast = toastWith(page, "Ticket not valid yet");
      await expect(toast).toBeVisible();
      await expect(toast).toContainText(ticketCode);
      // Names the window, both ends (FR-151). The exact rendering is the
      // device's locale and zone; the SHAPE is the requirement.
      await expect(toast).toContainText(/valid from .+ to .+/);

      await expect(
        page.getByRole("button", { name: /admit visitor/i }),
      ).toHaveCount(0);
      expect(await ticketStatusOf(ticketCode)).toBe("ACTIVE");
    } finally {
      await closeBrowser(browser);
    }

    // And the read names why. Asserted AFTER the browser half, so a run against
    // a build without the field still shows the redirect defect first.
    const read = await request<GateRead>(
      `/gate-keeper/tickets/${encodeURIComponent(ticketCode)}`,
      { token: keeperToken },
    );
    expect(read.data.refusal).toBe("NOT_YET_VALID");
  });

  test("an already-used ticket stays home, and says when it was used", async () => {
    const { ticketCode, keeper, keeperToken } = await gateFor("uat-gate-reused");
    expect((await admitAtGate(keeperToken, ticketCode)).status).toBe(200);

    const { browser, page } = await browserSeeing(ticketCode, "gate-keeper");
    try {
      await signInAs(page, keeper, "/gate-keeper", /\/gate-keeper/);
      await openScanner(page);

      await page.waitForURL(
        new RegExp(`/gate-keeper\\?refused=used&code=${ticketCode}(&|$)`),
        { timeout: 30_000 },
      );

      // FR-143: a ticket passed back over a fence is caught, and WHEN is named.
      const toast = toastWith(page, "Already checked in");
      await expect(toast).toBeVisible();
      await expect(toast).toContainText(ticketCode);
      await expect(toast).toContainText(/was used at .+/);
      await expect(
        page.getByRole("button", { name: /admit visitor/i }),
      ).toHaveCount(0);
    } finally {
      await closeBrowser(browser);
    }
  });
});

test.describe("Admitting ends the way a sale does (FR-151, FR-146)", () => {
  test("asks first, admits on confirmation, and returns home with the camera closed", async () => {
    const { ticketCode, keeper, keeperToken } = await gateFor("uat-gate-confirm");

    const { browser, page } = await browserSeeing(ticketCode, "gate-keeper");
    try {
      await signInAs(page, keeper, "/gate-keeper", /\/gate-keeper/);
      await openScanner(page);
      await page.waitForURL(new RegExp(`/gate-keeper/${ticketCode}$`), {
        timeout: 30_000,
      });

      const admit = page.getByRole("button", { name: /admit visitor/i });

      // "Not anymore" admits nobody.
      await admit.click();
      const confirm = page.getByRole("dialog");
      await expect(confirm).toContainText("Budi Santoso");
      await confirm.getByRole("button", { name: "Not anymore" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await ticketStatusOf(ticketCode)).toBe("ACTIVE");
      const unchanged = await request<GateRead>(
        `/gate-keeper/tickets/${encodeURIComponent(ticketCode)}`,
        { token: keeperToken },
      );
      expect(unchanged.data.refusal).toBeNull();

      // Confirming admits, and the success dialog says so.
      await admit.click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /sure, let's go/i })
        .click();
      await expect(
        page.getByRole("dialog").getByText("Success!"),
      ).toBeVisible();
      expect(await ticketStatusOf(ticketCode)).toBe("USED");

      // It leaves by itself, to the home — no control was pressed.
      await page.waitForURL(/\/gate-keeper$/, { timeout: 10_000 });
      await expect(
        page.getByRole("button", { name: /scan ticket now/i }),
      ).toBeVisible();

      // With the camera CLOSED, asserted after the old resume would have fired.
      // Open, it would read the admitted QR still in frame straight back as
      // "already used" (FR-146, 2026-09-14).
      await page.waitForTimeout(2_000);
      await expect(page.getByLabel("Camera viewfinder")).toHaveCount(0);
    } finally {
      await closeBrowser(browser);
    }
  });
});

test.describe("The public ticket lookup is gone (FR-140)", () => {
  test("an unauthenticated lookup of a KNOWN-GOOD code is refused", async () => {
    // The code must be real, and that is the whole point of the scenario. A
    // made-up code would 404 against an endpoint that still existed, so the
    // assertion would pass without proving anything was removed.
    const { ticketCode } = await eventWithIssuedTicket(token, "uat-gate-gone");

    const response = await fetch(
      `${config.apiURL}/tickets/${encodeURIComponent(ticketCode)}`,
    );
    const body = await response.text();

    // 401, not 404, and the difference is Echo's rather than ours: a Group
    // registers a catch-all for its prefix so the group's middleware still runs
    // on unmatched paths, and `/api/v1` is the staff group. An anonymous caller
    // is therefore told to sign in for a route that exists for NOBODY.
    //
    // Slightly misleading, and deliberately not asserted as 404: the
    // requirement is that no unauthenticated caller can read a ticket, and
    // pinning the number would couple this to a framework detail while proving
    // less. What matters is below.
    expect(response.status).not.toBe(200);

    // Nothing about the ticket comes back — not its code, not its status, not
    // the holder. This is the assertion that would fail if the endpoint were
    // restored, whatever status it chose to answer with.
    expect(body).not.toContain(ticketCode);
    expect(body).not.toMatch(/ACTIVE|USED|REVOKED|attendee/i);
  });

  test("the public ticket page is gone too", async ({ page }) => {
    const { ticketCode } = await eventWithIssuedTicket(token, "uat-gate-page");

    const response = await page.goto(
      `/tickets/${encodeURIComponent(ticketCode)}`,
    );

    expect(response?.status()).toBe(404);
  });
});
