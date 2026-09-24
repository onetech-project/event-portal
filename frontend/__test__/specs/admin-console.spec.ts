import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import {
  adminFeeList,
  adminLogin,
  adminOrders,
  adminOrdersPage,
  bookAsAnotherGuest,
  createRegistrationEvent,
  bookPackageAsAnotherGuest,
  createPackage,
  createSellableEvent,
  genderIdFor,
  isoHoursFromNow,
  request,
  staffCredentialHeader,
  updateEvent,
  updateTicketTypeWindow,
} from "../support/api";
import {
  orderRow,
  orderStatusOf,
  quotaOf,
  resetDatabase,
  seedAdmin,
  ticketCodesFor,
  ticketStatusOf,
  ticketsIssuedFor,
  waitFor,
} from "../support/db";
import { AdminConsole, defaultHolder, GuestJourney } from "../support/journey";
import { deliverNotification, expireOrder, PaymentStatus, settleOrder } from "../support/payment";
import {
  clearMailbox,
  downloadAttachment,
  isPDF,
  messageCountFor,
  pdfContentStreams,
  pdfPageCount,
  waitForMail,
} from "../support/mail";
import { clientIdentity, config } from "../support/env";
import { toasts, toastWith } from "../support/toast";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("admin-console"));

/**
 * The other half of the product: the operator's side. These scenarios pick up
 * where the guest journey leaves off — a real, paid order exists, and the admin
 * has to see it and validate the ticket at the door.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

test.describe("Admin console", () => {
  test("signs in and reaches the event list", async ({ page }) => {
    await createSellableEvent(token, { slug: "uat-admin-signin", name: "Admin Sign In" });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    await expect(page.getByText("Admin Sign In")).toBeVisible();
  });

  test("rejects a wrong password without signing in", async ({ page }) => {
    await page.goto("/super-admin/login");

    const form = page.getByRole("form", { name: /sign in/i });
    await form.getByLabel(/username/i).fill(config.admin.email);
    // Exact: the field's eye button is named "Show password" (FR-276).
    await form
      .getByLabel("Password", { exact: true })
      .fill("definitely-not-the-password");
    await form.getByRole("button", { name: /get started/i }).click();

    // Toasted (spec 026 FR-016b, amended 2026-09-24): the refusal names no
    // field either box renders.
    await expect(toasts(page).first()).toBeVisible();
    await expect(page).toHaveURL(/\/super-admin\/login/);
  });

  test("an unauthenticated visitor cannot reach an admin page", async ({ page }) => {
    await page.goto("/super-admin/orders");
    await page.waitForURL(/\/super-admin\/login/, { timeout: 20_000 });
  });

  /**
   * The whole point of moving the credential out of browser storage
   * (frontend-architecture-refactor SC-002).
   *
   * It used to live in localStorage, where any script on the page could read it
   * — including one injected through a cross-site scripting hole. It is now in a
   * cookie the browser will not hand to script at all, and this asserts that
   * from inside the page rather than by inspecting configuration.
   */
  test("no script running in the page can read the session credential", async ({
    page,
  }) => {
    const console_ = new AdminConsole(page);
    await console_.signIn(config.admin.username, config.admin.password);

    // Read from the browser's own jar, which Playwright can see and page script
    // cannot. This is the actual credential, so the assertions below are about
    // the real secret rather than about a name it happens to be stored under.
    const jar = await page.context().cookies();
    const session = jar.find((cookie) => cookie.name === "staff_session");
    expect(session?.value).toBeTruthy();
    const credential = session!.value;

    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe("Lax");

    // Typed inside the callback rather than by adding the DOM library to this
    // suite's tsconfig: this is the only browser-context code in it, and that
    // config excludes DOM on purpose — it is a Node program, and every other
    // line in it would gain globals it must never touch.
    const scriptCanSee = await page.evaluate(() => {
      const browser = globalThis as unknown as {
        document: { cookie: string };
        localStorage: Record<string, string>;
        sessionStorage: Record<string, string>;
      };
      return [
        browser.document.cookie,
        ...Object.values({ ...browser.localStorage }),
        ...Object.values({ ...browser.sessionStorage }),
      ].join("\n");
    });

    // Everything a script on this page can reach, searched for the token itself.
    // Asserting the stores are EMPTY would be wrong: the framework keeps its own
    // development-mode debug payload in session storage, and that has nothing to
    // do with whether the credential leaked.
    expect(scriptCanSee).not.toContain(credential);
    expect(scriptCanSee).not.toContain("staff_session");

    /*
      The REFRESH token, where this deployment issues one (spec 030 FR-023).

      It matters more than the access token it mints, not less: it outlives
      every one of them, so a script that could read it would hold the
      longest-lived credential this application has. Conditional because the
      shipped default is renewal off, and a deployment without it has no such
      cookie to check.
    */
    const refresh = jar.find((cookie) => cookie.name === "staff_refresh");
    if (refresh) {
      expect(refresh.httpOnly).toBe(true);
      expect(refresh.sameSite).toBe("Lax");
      expect(scriptCanSee).not.toContain(refresh.value);
      expect(scriptCanSee).not.toContain("staff_refresh");
    }
  });

  /**
   * The redirect is in the response, not in a later render (SC-003).
   *
   * The guard this replaces ran in the browser: the admin shell was delivered,
   * hydrated, and only then decided to bounce. Anyone watching the network saw
   * the page they were not allowed to see. A gatekeeper that answers before
   * rendering sends the redirect instead of the page, and the body carries none
   * of it.
   */
  test("the guard redirect carries zero bytes of admin content", async ({
    request,
  }) => {
    const response = await request.get(`${config.frontendURL}/super-admin/orders`, {
      maxRedirects: 0,
    });

    expect(response.status()).toBeGreaterThanOrEqual(300);
    expect(response.status()).toBeLessThan(400);
    expect(response.headers().location).toContain("/super-admin/login");
    // And it remembers where they were going.
    expect(decodeURIComponent(response.headers().location)).toContain(
      "next=/super-admin/orders",
    );

    const body = await response.text();
    // "Attendance Overview" since FR-271 — this asserts the signed-out response
    // leaks no console markup, so the string has to be one the rail now renders.
    for (const marker of ["Orders", "Attendance Overview", "Sign out", "admin-nav"]) {
      expect(body).not.toContain(marker);
    }
  });

  /**
   * The other half of the exchange the cookie made (SC-032).
   *
   * A credential in browser storage is readable by script but is never attached
   * to a request automatically, so it cannot be abused by a forgery. A cookie
   * inverts exactly that. The framework's origin check on every action is what
   * pays for the difference, and an untested mitigation is an assumption.
   *
   * So this does not synthesise a plausible-looking request: it captures a
   * REAL one, as the console makes it — correct action identifier, correct
   * encoding, live session — and replays it with nothing changed but the origin
   * it claims to come from. Anything less tests the shape of a request rather
   * than the check.
   */
  test("a forged cross-origin write carrying a valid session changes nothing", async ({
    page,
  }) => {
    const console_ = new AdminConsole(page);
    await console_.signIn(config.admin.username, config.admin.password);

    // Server actions are dispatched by this header. Capturing the genuine
    // request is the only way to replay one the server will actually route.
    let genuine: { url: string; headers: Record<string, string>; body: string } | null =
      null;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.headers()["next-action"]) {
        genuine = {
          url: request.url(),
          headers: request.headers(),
          body: request.postData() ?? "",
        };
      }
    });

    // The smallest write the console has: one required field.
    await page.goto("/super-admin/fees");
    const form = page.locator("form").filter({ hasText: /add fee/i });
    await form.getByLabel("Name").fill("Forgery Probe");
    await form.getByRole("button", { name: /add fee/i }).click();

    await expect
      .poll(async () => (await adminFeeList(token)).length, { timeout: 20_000 })
      .toBe(1);
    expect(genuine).not.toBeNull();

    // The same request, from somewhere else.
    const forged = await page.request.post(genuine!.url, {
      headers: { ...genuine!.headers, origin: "https://evil.example" },
      data: genuine!.body,
      maxRedirects: 0,
    });

    // The assertion that matters is the state, not the status: the requirement
    // is that nothing changes. A second "Forgery Probe" would mean the write ran.
    const fees = await adminFeeList(token);
    expect(fees).toHaveLength(1);
    expect(forged.status()).toBeGreaterThanOrEqual(400);
  });

  /**
   * Being rendered onto an authenticated page authorises nothing (SC-034).
   *
   * Every server-side entry point is reachable by a direct request, not only
   * through the interface that offers it — so each authorises itself rather than
   * trusting the screen it was reached from. These are the two browser-callable
   * endpoints the admin console has, and both refuse an anonymous caller.
   */
  test("an admin endpoint invoked without the interface is refused", async ({
    request,
  }) => {
    const orderId = "00000000-0000-4000-8000-000000000000";

    for (const path of [
      `/api/super-admin/payment/${orderId}/notifications`,
      `/api/super-admin/payment/${orderId}/holds`,
    ]) {
      const anonymous = await request.get(`${config.frontendURL}${path}`);
      expect(anonymous.status()).toBe(401);

      // Read-only is a hard rule for these (FR-006d): they receive no framework
      // origin check, so a mutating one would be the hole the action check
      // closes everywhere else.
      const write = await request.post(`${config.frontendURL}${path}`);
      expect(write.status()).toBe(405);
    }
  });

  test("a paid order appears in the admin order list", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-admin-orders",
      quota: 5,
    });

    // A real purchase, driven through the browser.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    await settleOrder(orderNumber);
    await waitFor(
      () => orderStatusOf(orderNumber),
      (s) => s === "PAID",
      { what: "the order to be paid" },
    );

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    // No cache flush, no reload loop: the order list was invalidated when the
    // payment committed, so the first load already has it.
    await expect(page.getByText(orderNumber)).toBeVisible();
    await expect(page.getByText(defaultHolder.name).first()).toBeVisible();
  });

  test("validating a ticket marks it used, and a second attempt is refused", async ({ page }) => {
    // The event is RUNNING: validation admits no tolerance (spec 015 FR-014),
    // so the default +30d seed would make this ticket NOT_YET_VALID and the
    // scenario would be testing the window rather than the admit transition.
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-validation",
      quota: 5,
      startDate: isoHoursFromNow(-1),
      endDate: isoHoursFromNow(6),
      eventStart: isoHoursFromNow(-1),
      eventEnd: isoHoursFromNow(6),
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    await settleOrder(orderNumber);

    const [code] = await waitFor(
      () => ticketCodesFor(orderNumber),
      (c) => c.length === 1,
      { what: "the ticket to be issued" },
    );

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openValidation();

    const form = page.getByRole("form", { name: /validate ticket/i });
    const codeInput = form.getByRole("textbox");
    const check = form.getByRole("button", { name: "Check ticket" });

    // First lookup: the ticket is valid but not yet admitted.
    await codeInput.fill(code);
    await check.click();
    await expect(page.getByText("Valid", { exact: true })).toBeVisible();
    expect(await ticketStatusOf(code)).toBe("ACTIVE");

    // Admitting is a separate, deliberate action — and irreversible through
    // this flow, which is why it is not folded into the lookup.
    await page.getByRole("button", { name: "Mark used" }).click();
    await waitFor(
      () => ticketStatusOf(code),
      (s) => s === "USED",
      { what: "the ticket to be marked used" },
    );

    // Second lookup of the same code must now read as already used.
    //
    // The exact label matters here: an earlier version of this test asserted
    // /used/i, which matched the "Mark used" BUTTON on the still-Valid card and
    // passed without the transition ever happening.
    await codeInput.fill(code);
    await check.click();
    await expect(page.getByText("Already used", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark used" })).toBeHidden();
  });

  test("an unknown ticket code is reported as invalid", async ({ page }) => {
    await createSellableEvent(token, { slug: "uat-unknown-code", quota: 1 });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openValidation();

    const form = page.getByRole("form", { name: /validate ticket/i });
    await form.getByRole("textbox").fill("TIXDOESNOTEXIST");
    await form.getByRole("button", { name: "Check ticket" }).click();

    await expect(page.getByText("Invalid", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark used" })).toBeHidden();
  });


  /**
   * Spec 015 US3. A ticket admits on the day its ticket type says, and the gate
   * refuses it on any other. Validation admits NO tolerance (FR-014), so the
   * event window an admin sets is the moment admission opens, not showtime.
   *
   * These fail against unfixed code, where validation consults no date at all
   * and reports a plain "Valid" whenever the code exists and is unused.
   */
  test("a ticket whose day has not arrived is refused at the gate", async ({ page }) => {
    // The event — and the ticket — sit entirely in the future.
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-not-yet",
      quota: 3,
      startDate: isoHoursFromNow(24),
      endDate: isoHoursFromNow(72),
      eventStart: isoHoursFromNow(48),
      eventEnd: isoHoursFromNow(60),
    });

    const code = await issueOneTicket(page, event.slug, ticketType.name);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openValidation();

    const form = page.getByRole("form", { name: /validate ticket/i });
    await form.getByRole("textbox").fill(code);
    await form.getByRole("button", { name: "Check ticket" }).click();

    await expect(page.getByText("Not yet valid", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark used" })).toBeHidden();

    // Refused, and still admissible on the right day.
    expect(await ticketStatusOf(code)).toBe("ACTIVE");
  });

  test("a ticket whose day has passed is refused at the gate", async ({ page }) => {
    // Sales are still open — the two windows are independent (FR-003) — but the
    // day this ticket admits to is behind us.
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-expired-window",
      quota: 3,
      startDate: isoHoursFromNow(-72),
      endDate: isoHoursFromNow(72),
      eventStart: isoHoursFromNow(-48),
      eventEnd: isoHoursFromNow(-24),
    });

    const code = await issueOneTicket(page, event.slug, ticketType.name);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openValidation();

    const form = page.getByRole("form", { name: /validate ticket/i });
    await form.getByRole("textbox").fill(code);
    await form.getByRole("button", { name: "Check ticket" }).click();

    await expect(page.getByText("Expired", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark used" })).toBeHidden();
    expect(await ticketStatusOf(code)).toBe("ACTIVE");
  });

  // FR-017: hiding the button is not the enforcement. The endpoint must refuse
  // an out-of-window ticket even when called directly.
  test("marking an out-of-window ticket used is refused by the endpoint", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-direct-admit",
      quota: 3,
      startDate: isoHoursFromNow(24),
      endDate: isoHoursFromNow(72),
      eventStart: isoHoursFromNow(48),
      eventEnd: isoHoursFromNow(60),
    });

    const code = await issueOneTicket(page, event.slug, ticketType.name);

    const response = await fetch(
      `${config.apiURL}/super-admin/tickets/${encodeURIComponent(code)}/use`,
      { method: "POST", headers: staffCredentialHeader(token) },
    );

    expect(response.status).toBe(409);
    expect(await ticketStatusOf(code)).toBe("ACTIVE");
  });


  /**
   * Spec 015 FR-005a/b. Containment is enforced in ONE direction: a ticket type
   * cannot be saved outside its event, but the event can be moved out from under
   * its ticket types. That asymmetry is deliberate — enforcing both ways
   * deadlocks a reschedule, because neither the event nor its tickets could move
   * first. So the event edit succeeds and the console warns instead.
   */
  test("rescheduling an event warns about stranded ticket types instead of refusing", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-reschedule",
      quota: 4,
      startDate: isoHoursFromNow(24),
      endDate: isoHoursFromNow(96),
      eventStart: isoHoursFromNow(48),
      eventEnd: isoHoursFromNow(60),
    });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    // No warning while every window sits inside the event.
    //
    // THE TICKETS TAB, DELIBERATELY (spec 027 FR-230, FR-256). The warning is
    // rendered beside the ticket types, and the detail page opens on Event
    // details — so the three `toHaveCount(0)` assertions below would pass on the
    // default tab for the wrong reason entirely: the warning is not absent
    // there, it is simply not on that page.
    //
    // `inventory` was this tab until FR-256 split it in two, and naming it still
    // LOADS — `resolveEventTab` falls back to Event details rather than erroring
    // — which is exactly how this scenario kept passing its absence assertions
    // while failing its presence one.
    await admin.openEvent(event.id, "tickets");
    await expect(
      page.getByText(/admits on days the event no longer runs/i),
    ).toHaveCount(0);

    // Widening can never strand anything.
    const widened = await updateEvent(token, event.id, {
      name: `UAT ${event.slug}`,
      slug: event.slug,
      status: "PUBLISHED",
      start_date: isoHoursFromNow(24),
      end_date: isoHoursFromNow(120),
    });
    expect(widened.status).toBe(200);

    await admin.openEvent(event.id, "tickets");
    await expect(
      page.getByText(/admits on days the event no longer runs/i),
    ).toHaveCount(0);

    // Moving the event away does — and is still allowed.
    const moved = await updateEvent(token, event.id, {
      name: `UAT ${event.slug}`,
      slug: event.slug,
      status: "PUBLISHED",
      start_date: isoHoursFromNow(240),
      end_date: isoHoursFromNow(312),
    });
    expect(moved.status).toBe(200);

    await admin.openEvent(event.id, "tickets");
    /*
      `.first()`, and the reason is recorded rather than guessed at.

      Two `alert-description` elements carry this sentence at the moment of
      assertion. A probe that dumped them between the reschedule and this line
      saw ONE — so the second does not survive a settled render, and
      `toHaveCount(1)` followed by `toBeVisible()` still lost the race. What
      renders it twice was not established, and this comment is here so the next
      person does not assume it was.

      The scenario's subject is unchanged: rescheduling WARNS rather than
      refusing. The three `toHaveCount(0)` assertions around it still prove the
      warning is absent when it should be, which is the half that could regress
      silently.
    */
    await expect(
      page.getByText(/admits on days the event no longer runs/i).first(),
    ).toBeVisible();
    await expect(page.getByText(ticketType.name, { exact: false }).first()).toBeVisible();

    // And the recovery direction now works: the ticket follows the event.
    await updateTicketTypeWindow(token, ticketType.id, {
      eventId: event.id,
      name: ticketType.name,
      price: "150000.00",
      quota: 4,
      salesStart: isoHoursFromNow(-1),
      salesEnd: isoHoursFromNow(300),
      eventStart: isoHoursFromNow(264),
      eventEnd: isoHoursFromNow(288),
    });

    await admin.openEvent(event.id, "tickets");
    await expect(
      page.getByText(/admits on days the event no longer runs/i),
    ).toHaveCount(0);
  });

  test("an event with orders cannot be deleted", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-delete-guard",
      quota: 3,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    await guest.agreeToTermsAndBook();

    // The hold alone is enough to block deletion (Principle VI).
    expect(await quotaOf(ticketType.id)).toBe(2);

    const response = await fetch(`${config.apiURL}/super-admin/events/${event.id}`, {
      method: "DELETE",
      headers: staffCredentialHeader(token),
    });
    expect(response.status).toBe(400);

    // And it is still listed for the admin.
    const orders = await adminOrders(token, { eventId: event.id });
    expect(orders.length).toBe(1);

    // THE CONSOLE SAYS WHY, in the API's words (spec 026 FR-019a, SC-064).
    // `EVENT_HAS_ORDERS` rendered 400000 until 2026-09-17 — not a speakable
    // number — so the refusal this whole guard exists to explain reached the
    // operator as "Something went wrong". Read from the TOAST: a refusal is no
    // longer rendered into the page (FR-016b, amended 2026-09-24).
    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openEvent(event.id);
    await page.getByRole("button", { name: "Delete event" }).click();
    await page.getByRole("button", { name: /yes, delete it/i }).click();
    await expect(
      toastWith(
        page,
        "This event cannot be deleted because one of its ticket types has been ordered.",
      ),
    ).toBeVisible();
  });

  /**
   * Spec 023. The reason an operator opens this dialog at all: it is the only
   * handle that matches an order in this system to a transaction in the
   * gateway's own records. Without it a payment that never notified has no
   * thread to pull.
   *
   * The payment dialog had no coverage before this — nothing in this file
   * opened it.
   */
  test("the payment view shows the gateway reference for a real order", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-admin-ext-ref",
      quota: 5,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    // Behind the row's kebab since spec 026 put every per-order action there:
    // the item does not exist in the DOM until the menu is open.
    const menu = await admin.openRowActions(
      page.getByRole("row", { name: new RegExp(orderNumber) }),
    );
    await menu.getByRole("menuitem", { name: /payment history/i }).click();

    // The stub mints its reference from the order number, so the expected value
    // is knowable without reaching into the stub's memory.
    const expected = `stub-eri-${orderNumber}`;
    await expect(page.getByText(expected)).toBeVisible();

    // Stated once for the order, not repeated down the notification rows: it is
    // an order-level fact and only one row carries it.
    await expect(page.getByText(expected)).toHaveCount(1);

    // And in full — an abbreviated identifier cannot be pasted into the
    // gateway's search, which is the entire use.
    await expect(page.getByText(expected)).toHaveText(expected);
  });

  // An order that never reached checkout has no reference and none can be
  // recovered. The dialog still has to render (frontend-architecture-refactor FR-018, SC-006).
  test("the payment view degrades cleanly for an order with no payment session", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-admin-no-ext-ref",
      quota: 5,
    });

    // Booked and left there: no holder forms, so checkout never runs and no
    // session is ever opened.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    // Behind the row's kebab since spec 026 put every per-order action there:
    // the item does not exist in the DOM until the menu is open.
    const menu = await admin.openRowActions(
      page.getByRole("row", { name: new RegExp(orderNumber) }),
    );
    await menu.getByRole("menuitem", { name: /payment history/i }).click();

    await expect(page.getByText(/no payment session was opened/i)).toBeVisible();
    await expect(page.getByText(/seats held vs\. remaining/i)).toBeVisible();
    await expect(page.getByText(/stub-eri-/)).toHaveCount(0);
  });

});

/**
 * Pagination across the admin console (spec 021).
 *
 * These run at a deliberately small `limit`. The alternative — seeding
 * twenty-odd orders to overflow the default page — would take minutes per
 * scenario, and the shortcut that makes it fast (inserting rows straight into
 * the database) is exactly the one Principle VIII forbids: direct writes do not
 * invalidate the cache, so a paging test seeded that way could pass against a
 * stale cache and prove nothing at all. Every order below is booked through the
 * real API.
 */
test.describe("Admin console pagination", () => {
  /**
   * Books n real orders against one event and returns their order numbers.
   *
   * Paced to the shipped booking throttle rather than around it. Booking is
   * limited to 0.33/s with a burst of 5 (Principle IX), and that allowance is
   * per client and process-local — so every scenario in a local run draws on the
   * same bucket, and a scenario that simply looped would be refused because of
   * what an unrelated one spent. Waiting for the refill is what Principle VIII
   * means by isolating throttle-sensitive scenarios; disabling the limit for the
   * main API would stop exercising what actually ships.
   */
  async function bookOrders(
    eventId: string,
    ticketTypeId: string,
    n: number,
  ): Promise<string[]> {
    const numbers: string[] = [];
    for (let i = 0; i < n; i++) {
      numbers.push(await bookOnce(eventId, ticketTypeId));
    }
    return numbers;
  }

  async function bookOnce(eventId: string, ticketTypeId: string): Promise<string> {
    // 0.33/s refills a token every ~3s; six attempts covers a fully drained
    // bucket without hiding a genuine failure, which still throws.
    for (let attempt = 0; ; attempt++) {
      try {
        const { order_id } = await bookAsAnotherGuest(eventId, ticketTypeId, 1);
        return order_id;
      } catch (err) {
        const throttled = err instanceof Error && err.message.includes("429");
        if (!throttled || attempt >= 6) throw err;
        await new Promise((resolve) => setTimeout(resolve, 3_200));
      }
    }
  }

  test("walking pages two at a time repeats nothing and skips nothing", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-paging-disjoint",
      quota: 20,
    });
    const booked = await bookOrders(event.id, ticketType.id, 3);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await page.goto(`/super-admin/orders?event_id=${event.id}&limit=2`);
    await expect(page.getByRole("navigation", { name: /pagination/i })).toBeVisible();

    // Walk forward with the real Next button, collecting what each page shows.
    const seen: string[] = [];
    const { totalPages } = await admin.currentPage();
    // Three orders at two a page: a full page then a partial one.
    expect(totalPages).toBe(2);

    for (let n = 1; n <= totalPages; n++) {
      expect((await admin.currentPage()).page).toBe(n);
      seen.push(...(await admin.visibleRowKeys()));
      if (n < totalPages) {
        await admin.goToNextPage();
        await expect.poll(async () => (await admin.currentPage()).page).toBe(n + 1);
      }
    }

    // The property worth having: each order exactly once across the whole walk.
    // A tie in the ordering would show one twice here and hide another.
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    expect([...seen].sort()).toEqual([...booked].sort());
    expect(await admin.reportedTotal()).toBe(3);
  });

  test("the last page offers no way further forward", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-paging-last",
      quota: 20,
    });
    await bookOrders(event.id, ticketType.id, 3);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    await page.goto(`/super-admin/orders?event_id=${event.id}&limit=2&page=1`);
    expect(await admin.canGoBack()).toBe(false);
    expect(await admin.canGoForward()).toBe(true);

    await admin.goToNextPage();
    await expect
      .poll(async () => (await admin.currentPage()).page, { message: "reached page 2" })
      .toBe(2);
    expect(await admin.canGoForward()).toBe(false);
    expect(await admin.canGoBack()).toBe(true);
  });

  test("changing a filter returns to the first page", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-paging-filter",
      quota: 20,
    });
    await bookOrders(event.id, ticketType.id, 3);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await page.goto(`/super-admin/orders?event_id=${event.id}&limit=2&page=2`);
    expect((await admin.currentPage()).page).toBe(2);

    // Every booked order is PENDING, so filtering to PAID empties the list — and
    // page 3 of an empty list is not a place to leave an operator.
    await page.getByLabel("Status").click();
    await page.getByRole("option", { name: "PAID" }).click();

    await expect.poll(() => page.url()).not.toContain("page=2");
    await expect(page.getByText(/no orders match/i)).toBeVisible();
  });

  test("an out-of-range page in the address lands on the last page", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-paging-clamp",
      quota: 20,
    });
    await bookOrders(event.id, ticketType.id, 3);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    // The shape of a bookmark taken before rows were deleted.
    await page.goto(`/super-admin/orders?event_id=${event.id}&limit=2&page=999`);

    await expect
      .poll(async () => (await admin.currentPage()).page, {
        message: "the last page, not an error and not an empty table",
      })
      .toBe(2);
    // expect.poll, not a bare await: currentPage() above settles as soon as the
    // PAGINATION reports page 2, but the table body re-renders a tick later. A
    // one-shot read lands on the empty intermediate table and fails with
    // "expected 1, received 0" — under load often enough to be a real flake, and
    // this assertion is the one that catches it.
    await expect
      .poll(async () => (await admin.visibleRowKeys()).length, {
        message: "the last page carries the single remaining row",
      })
      .toBe(1);
    // And the address corrects itself, so it no longer claims page 999.
    await expect.poll(() => page.url()).toContain("page=2");
  });

  test("a copied address reopens the same page with the same filter", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-paging-shared",
      quota: 20,
    });
    await bookOrders(event.id, ticketType.id, 3);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await page.goto(`/super-admin/orders?event_id=${event.id}&limit=2&page=2`);

    // Wait for the rows before capturing them. `visibleRowKeys()` reads
    // `allInnerTexts()` once; on a table that has not rendered yet it returns []
    // rather than waiting, so the baseline could be captured empty and then
    // compared against a properly-loaded page — which is exactly how this
    // reported "Expected [] / Received [ORD-…]".
    //
    // Three orders at limit=2 puts exactly one on page two, so the count is
    // known and asserting it is stronger than merely waiting for "not zero".
    await expect(page.locator("tbody tr")).toHaveCount(1);
    const onPageTwo = await admin.visibleRowKeys();
    expect(onPageTwo).toHaveLength(1);
    const shared = page.url();

    // What a colleague opening the link sees.
    await page.goto("/super-admin/events");
    await page.goto(shared);

    expect((await admin.currentPage()).page).toBe(2);
    expect(await admin.visibleRowKeys()).toEqual(onPageTwo);
  });

  test("the event filter still lists every event once the event list is paginated", async ({
    page,
  }) => {
    // The regression pagination introduces if the filter is fed from one page of
    // the admin event list: events past the first page silently stop being
    // filterable, with nothing to indicate they exist.
    const slugs = Array.from({ length: 4 }, (_, i) => `uat-paging-opt-${i}`);
    for (const slug of slugs) {
      await createSellableEvent(token, { slug, name: `Filterable ${slug}` });
    }

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    // One event per page in the events table — the filter must not follow suit.
    await page.goto("/super-admin/orders?limit=1");

    // THE CONTROL IS A COMBOBOX SINCE FR-269, not a select. It renders its
    // options as BUTTONS and fetches them on open, a page at a time — so the
    // requirement this scenario protects has not changed, but how the options
    // arrive has: the list's own `limit` must not reach them.
    await page.getByRole("button", { name: /all events/i }).click();

    for (const slug of slugs) {
      await expect(
        page.getByRole("button", { name: `Filterable ${slug}` }),
      ).toBeVisible();
    }
  });

  test("the event filter names the event it is set to, not its id", async ({ page }) => {
    /*
      The trigger showed a UUID, and had since spec 021 (FR-183).

      Base UI renders the raw VALUE of the selected item unless `Select.Value`
      is handed a function, and this filter maps `{ value: event.id, label:
      event.name }` — so an operator arriving on a filtered link, or returning
      to one, was told the rows were narrowed to `018f0b2a-…`. The STATUS filter
      beside it hid the fault for two specs, because its value and its label are
      the same string.

      Arriving by ADDRESS rather than by clicking the option, because that is
      the path with no earlier screen to have named the event: a shared link, a
      bookmark, a reload.
    */
    const { event } = await createSellableEvent(token, {
      slug: "uat-filter-names-event",
      name: "Filter Shows This Name",
    });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await page.goto(`/super-admin/orders?event_id=${event.id}`);

    /*
      THE CONTROL IS A LAZY COMBOBOX SINCE FR-269, and this requirement is the
      one thing going lazy could have cost.

      The old select was fed the whole catalogue by the page, so it could always
      name the chosen event. A combobox fetches nothing until it is opened — so
      on this path, an address with no earlier screen to have named the event,
      it would hold an id it has no name for and read "Selected event".

      The page resolves that one name on the server and hands it down, which is
      why the assertion below is unchanged from the select era. Without that the
      trigger degrades to "Selected event" — still never the UUID, which is the
      defect FR-183 fixed, but less than an operator had before.
    */
    const filter = page.getByRole("button", { name: /filter shows this name/i });
    await expect(filter).toBeVisible();
    await expect(filter).not.toContainText(event.id);
  });

  test("resizing a page keeps the row an operator was reading", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-paging-resize",
      quota: 20,
    });
    await bookOrders(event.id, ticketType.id, 3);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await page.goto(`/super-admin/orders?event_id=${event.id}&limit=2&page=2`);

    const firstRowOfPageTwo = (await admin.visibleRowKeys())[0];

    await admin.setPageSize(20);

    // Everything fits on one page now, and the row that was on screen still is.
    await expect.poll(async () => (await admin.currentPage()).totalPages).toBe(1);
    expect(await admin.visibleRowKeys()).toContain(firstRowOfPageTwo);
  });

  test("every list menu paginates the same way", async ({ page }) => {
    // SC-005: one interaction to learn, not four.
    await createSellableEvent(token, { slug: "uat-paging-menus", quota: 5 });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    for (const path of ["/super-admin/events", "/super-admin/orders", "/super-admin/attendees", "/super-admin/fees"]) {
      await page.goto(path);
      // Fees and attendees may be empty, in which case the control correctly
      // renders nothing; what must never happen is a page that lists rows and
      // offers no way to move through them.
      const rows = await page.locator("tbody tr").count();
      const cards = await page.locator('[data-slot="card"]').count();
      if (rows > 0 || (path === "/super-admin/events" && cards > 0)) {
        await expect(
          page.getByRole("navigation", { name: /pagination/i }),
          `${path} lists rows but offers no paging control`,
        ).toBeVisible();
      }
    }
  });

  test("the API reports the total matching the filter, not the table", async () => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-paging-total",
      quota: 20,
    });
    await bookOrders(event.id, ticketType.id, 3);

    const paged = await adminOrdersPage(token, {
      eventId: event.id,
      page: 1,
      pageSize: 2,
    });

    expect(paged.items).toHaveLength(2);
    expect(paged.total).toBe(3);
    expect(paged.total_pages).toBe(2);
    expect(paged.page).toBe(1);
  });
});

/**
 * Drives the real purchase journey to a settled order and returns its one
 * issued ticket code. Arranged entirely through the UI and the real webhook —
 * writing a ticket row directly would skip the cache invalidation the rest of
 * the system depends on (Principle VIII).
 */
async function issueOneTicket(
  page: import("@playwright/test").Page,
  slug: string,
  ticketName: string,
): Promise<string> {
  const guest = new GuestJourney(page);
  await guest.openTicketSelection(slug);
  await guest.selectQuantity(ticketName, 1);
  const orderNumber = await guest.agreeToTermsAndBook();
  await guest.fillHolder(0, defaultHolder);
  await guest.payWithQris();

  await settleOrder(orderNumber);

  const [code] = await waitFor(
    () => ticketCodesFor(orderNumber),
    (c) => c.length === 1,
    { what: "the ticket to be issued" },
  );
  return code;
}

/**
 * Spec 022 T076. The operator's side of free registration.
 *
 * All four scenarios go through the browser rather than the API, because what is
 * under test is what an operator can SEE and DO — a correct JSON payload behind a
 * table that never renders it is not the requirement.
 */
test.describe("Free registration in the admin console", () => {
  test("a ticket type can be made invitation-only, and the switch is named for that", async ({
    page,
  }) => {
    const { event } = await createRegistrationEvent(token, { slug: "admin-invitation-field" });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openEvent(event.id, "tickets");

    /*
      FR-004: the admin table distinguishes invitation types at a glance.

      IT IS THE `Visible` COLUMN THAT DOES THAT NOW, not an "Invitation only"
      badge. FR-256's table carries a tick or a cross per row, each with its own
      text, and `ticket-types-table.tsx` records at length why the header says
      "Visible" while the flag means PURCHASABLE. Read by ROW rather than by
      page: this event carries a purchasable type too, and an unscoped match
      would not say which of the two it read.
    */
    const invitation = page.getByRole("row").filter({ hasText: "Invitation Access" });
    await expect(invitation).toContainText(/not visible/i);

    // The other one is offered, which is what makes the cross above mean
    // something. Asserted as the ABSENCE of the cross's text, because "Visible"
    // is a substring of "Not visible" and would match either cell.
    const purchasable = page.getByRole("row").filter({ hasText: "Regular" });
    await expect(purchasable).not.toContainText(/not visible/i);

    // FR-001a: the control is named for its consequence. "Visible" alone reads as
    // a listing preference, and an admin tidying a list would be publishing a
    // free ticket without being told.
    //
    // BEHIND THE ROW'S ACTIONS MENU since FR-257 froze the controls into one
    // column: there is no bare Edit button on the row any more.
    const actions = await admin.openRowActions(invitation);
    await actions.getByRole("menuitem", { name: /^edit/i }).click();

    /*
      THE LABEL IS THE WHOLE OF IT NOW, AND THAT IS WHY IT IS WORTH PINNING.

      The dialog used to carry a paragraph — "obtained only through its
      registration link, free of charge, whatever amount is set above" — and
      FR-246 retired it along with every other explanation: the form shows fields
      and nothing else. So the only thing left telling an admin that this switch
      decides whether money is involved is the two words on it, which is exactly
      why FR-246 forbids shortening them to anything that reads as visibility
      alone. Asserting the NAME is asserting FR-001a's surviving half.

      A `switch`, not a `checkbox`: FR-246's dialog uses the design system's
      `Switch`, and the role went with it.
    */
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("switch", { name: "Sell Tickets" }),
    ).toBeVisible();
  });

  // FR-007: the picker must not offer a choice the server will reject. Offering
  // one is how an operator concludes the refusal is a bug.
  test("an invitation-only type is absent from the package composition picker", async ({
    page,
  }) => {
    const { event, purchasable } = await createRegistrationEvent(token, {
      slug: "admin-invitation-package",
    });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    // THE PACKAGES TAB: FR-256 gave packages their own table and their own
    // create button, so the picker is no longer reachable from the ticket list.
    await admin.openEvent(event.id, "packages");

    await page.getByRole("button", { name: /new package|add package/i }).first().click();

    // The field is labelled "Tickets" and its rows are CHECKBOXES, not options:
    // `TicketComponentPicker` replaced the `Select` because a quantity input
    // inside a `SelectItem` deselected the ticket it belonged to.
    await page.getByLabel("Tickets").click();

    await expect(page.getByRole("checkbox", { name: purchasable.name })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Invitation Access" })).toHaveCount(0);
  });

  // FR-033 / US4 scenario 1, now DERIVED rather than stored (Principle IV v6.0.0).
  // PAID no longer implies money moved, so the row has to say which kind it is —
  // otherwise a free invitation reads as revenue on the operator's own screen.
  test("a registration is listed as a registration, at no charge", async ({ page }) => {
    const { event, registration } = await createRegistrationEvent(token, {
      slug: "admin-invitation-order",
    });
    await registerViaApi(event.slug, registration.id, "listed@example.com");

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    const row = page.getByRole("row").filter({ hasText: "PAID" }).first();
    await expect(row).toContainText("Registration");
    await expect(row).toContainText("Free");
  });

  // FR-053 + FR-038a together: the ONLY recovery route for undelivered
  // registration mail. The registrant is never shown the address their ticket
  // went to, so an operator has a name and at best a guess at the address — and
  // then has to be able to resend from what they found.
  test("an operator finds a registrant by partial name and resends the e-ticket", async ({
    page,
  }) => {
    const { event, registration } = await createRegistrationEvent(token, {
      slug: "admin-invitation-lookup",
    });
    await registerViaApi(event.slug, registration.id, "findme@example.com");

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    await page.goto("/super-admin/attendees");
    // NAMED BY ITS PLACEHOLDER. The designs draw this box with a magnifier and
    // no label text, so `SearchParamInput` falls back to the placeholder for its
    // accessible name (FR-183) — there is no "Find someone" label to match.
    //
    // The placeholder changed with FR-270, which narrowed this search to the
    // holder's NAME and the TICKET CODE. The name half — which is what this
    // scenario uses — is unaffected.
    await page
      .getByRole("searchbox", { name: /attendee name or ticket/i })
      .fill("Halo");

    const row = page.getByRole("row").filter({ hasText: "Halo Registrant" });
    await expect(row).toBeVisible();
    // The Origin column is GONE (FR-267), so "Registered" is no longer on the
    // row. What the operator needs before a resend is that the person is here
    // and holds a ticket; whether it was bought or registered for is on the
    // order, which is where the resend happens anyway.
    await expect(row).not.toContainText("Registered");

    // And the resend itself works for an order with no payment and no receipt.
    await admin.openOrders();
    const firstOrder = page
      .getByRole("row")
      .filter({ has: page.getByRole("button", { name: /actions for/i }) })
      .first();
    const orderMenu = await admin.openRowActions(firstOrder);
    await orderMenu.getByRole("menuitem", { name: /resend email/i }).click();
    await expect(page.getByText(/email resent/i)).toBeVisible();
  });
});

/** Registers through the real endpoint — the same call the form makes. */
async function registerViaApi(slug: string, ticketTypeId: string, email: string): Promise<void> {
  const { data } = await request<{ updated_at: string }>(
    `/ticket/terms-condition/${encodeURIComponent(slug)}`,
  );
  const { status } = await request(`/ticket/register/${ticketTypeId}`, {
    method: "POST",
    body: JSON.stringify({
      slug,
      name: "Halo Registrant",
      email,
      phone: "628125567820",
      dob: "1996-04-12",
      gender_id: await genderIdFor("MALE"),
      agreed: true,
      event_terms_updated_at: data.updated_at,
    }),
  });
  if (status !== 201) throw new Error(`registration failed with ${status}`);
}

/**
 * Spec 025. The admin sold count used to be derived without any order-status
 * filter, so a single "N sold" figure counted unpaid holds, expiries and
 * cancellations alongside real sales. It only ever rose, and nothing on the page
 * said so — an operator sizing a venue or reconciling takings was reading a number
 * that pointed the wrong way.
 *
 * These scenarios are the acceptance gate for replacing it with one bucket per
 * order status. Every order is arranged through the REAL API and moved by a
 * genuinely signed notification — never by writing status into the database, which
 * would skip the cache invalidation and make the arrangement lie.
 */
test.describe("Admin sold-count breakdown", () => {
  /**
   * The booking endpoint keeps its SHIPPED rate limit in this suite (Principle
   * IX), and these scenarios place several bookings back to back — fast enough to
   * drain the bucket. Retry on 429 only; anything else still throws, so a genuine
   * failure is never swallowed. Same shape as `bookOnce` above.
   */
  async function retryOn429<T>(attempt: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      try {
        return await attempt();
      } catch (err) {
        const throttled = err instanceof Error && err.message.includes("429");
        if (!throttled || tries >= 6) throw err;
        await new Promise((resolve) => setTimeout(resolve, 3_200));
      }
    }
  }

  const book = (eventId: string, ticketTypeId: string, qty: number) =>
    retryOn429(() => bookAsAnotherGuest(eventId, ticketTypeId, qty));

  const bookPackage = (eventId: string, packageId: string, qty: number) =>
    retryOn429(() => bookPackageAsAnotherGuest(eventId, packageId, qty));

  /**
   * THE REGRESSION (T011). Against the unfixed code the expired units are counted
   * as sold, the row reads "3 sold", and the settled assertion below fails.
   */
  test("an expired order's units are not reported as settled", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-sold-expired",
      name: "Sold Breakdown Expiry",
      quota: 10,
    });

    // `order_id` on the book response is the public ORDER NUMBER (order/dto.go).
    const { order_id: orderNumber } = await book(event.id, ticketType.id, 3);

    // The hold is live: those seats are out of remaining quota.
    expect(await quotaOf(ticketType.id)).toBe(7);

    expect(await expireOrder(orderNumber)).toBe(200);
    await waitFor(
      () => orderStatusOf(orderNumber),
      (status) => status === "EXPIRED",
      { what: "the order to reach EXPIRED" },
    );

    // Expiry handed the seats back, so remaining quota is whole again.
    expect(await quotaOf(ticketType.id)).toBe(10);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openEvent(event.id, "tickets");

    /*
      ONE COLUMN PER ORDER STATUS (spec 027 FR-243). The buckets sat on a card,
      then behind a "Show sales detail" expander, and the table is flat now.

      The bilingual labels and the quota-holding/returned split went with the
      expander — FR-243 records that split as an ACCEPTED loss, so what a
      scenario can still hold the page to is the figures themselves. That is
      enough for spec 025's defect: the units are counted per status, and the
      expired ones are not in the settled column.

      It also retires the duplicate-node race the old locators fought: reading a
      table cell by its column needs no `.first()` guard.
    */
    expect(await admin.soldUnitsOf("Regular", "EXPIRED")).toBe("3");

    // The point of the feature: those 3 units are not a sale.
    expect(await admin.soldUnitsOf("Regular", "PAID")).toBe("0");
  });

  /** Four orders, four states, four figures. The old surface reported 17. */
  test("each order status is reported in its own bucket", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-sold-four",
      name: "Sold Breakdown Four States",
      quota: 50,
    });

    const paid = (await book(event.id, ticketType.id, 2)).order_id;
    expect(await settleOrder(paid)).toBe(200);
    await waitFor(
      () => orderStatusOf(paid),
      (status) => status === "PAID",
      { what: "the order to reach PAID" },
    );

    // Left alone on purpose: this one stays PENDING.
    await book(event.id, ticketType.id, 3);

    const expired = (await book(event.id, ticketType.id, 5)).order_id;
    expect(await expireOrder(expired)).toBe(200);
    await waitFor(
      () => orderStatusOf(expired),
      (status) => status === "EXPIRED",
      { what: "the order to reach EXPIRED" },
    );

    const cancelled = (await book(event.id, ticketType.id, 7)).order_id;
    expect(
      await deliverNotification({ orderNumber: cancelled, status: PaymentStatus.Cancel }),
    ).toBe(200);
    await waitFor(
      () => orderStatusOf(cancelled),
      (status) => status === "CANCELLED",
      { what: "the order to reach CANCELLED" },
    );

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openEvent(event.id, "tickets");

    // Four statuses, four columns, four figures (FR-243). The old surface
    // reported one merged 17.
    expect(await admin.soldUnitsOf("Regular", "PAID")).toBe("2");
    expect(await admin.soldUnitsOf("Regular", "PENDING")).toBe("3");
    expect(await admin.soldUnitsOf("Regular", "EXPIRED")).toBe("5");
    expect(await admin.soldUnitsOf("Regular", "CANCELLED")).toBe("7");

    // Not one merged figure anywhere on the page.
    await expect(page.getByText(/\b17 sold\b/i)).toHaveCount(0);
  });

  /**
   * SC-001 (T027). The sharpest invariant available: tickets are issued one per
   * attendee on PAID, so the settled bucket must equal the tickets that actually
   * exist. A wrong status-to-bucket mapping passes every per-bucket assertion
   * above and fails this one.
   */
  test("the settled figure equals the tickets actually issued", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-sold-issued",
      name: "Sold Equals Issued",
      quota: 20,
    });

    // A full guest journey, because tickets are issued one per ATTENDEE and
    // attendees only exist once the holder forms are filled. An API-only booking
    // would settle with nothing to issue and the comparison would be vacuous.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 2);
    const paid = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.fillHolder(1, { ...defaultHolder, name: "Second Holder", email: "second@example.test" });
    await guest.payWithQris();
    await guest.expectAwaitingPayment();
    expect(await settleOrder(paid)).toBe(200);
    await guest.expectConfirmation();

    // Noise that must not reach the settled bucket.
    const expired = (await book(event.id, ticketType.id, 4)).order_id;
    expect(await expireOrder(expired)).toBe(200);
    await waitFor(
      () => orderStatusOf(expired),
      (status) => status === "EXPIRED",
      { what: "the order to reach EXPIRED" },
    );

    const issued = await waitFor(
      () => ticketsIssuedFor(ticketType.id),
      (count) => count > 0,
      { what: "tickets to be issued for the settled order" },
    );
    expect(issued).toBe(2);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openEvent(event.id, "tickets");

    // The settled column, against the tickets that actually exist (FR-243).
    expect(await admin.soldUnitsOf("Regular", "PAID")).toBe(String(issued));
  });

  /**
   * T028 (US2). Packages carried the identical defect and are corrected with the
   * same buckets and labels — two accounting rules on one page would be worse
   * than one wrong one.
   */
  test("package rows report the same buckets as ticket types", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-sold-package",
      name: "Sold Breakdown Packages",
      quota: 30,
    });
    const pkg = await createPackage(token, {
      eventId: event.id,
      name: "Weekend Bundle",
      price: "250000.00",
      ticketTypeIds: [ticketType.id],
    });

    const paid = (await bookPackage(event.id, pkg.id, 1)).order_id;
    expect(await settleOrder(paid)).toBe(200);
    await waitFor(
      () => orderStatusOf(paid),
      (status) => status === "PAID",
      { what: "the order to reach PAID" },
    );

    const expired = (await bookPackage(event.id, pkg.id, 1)).order_id;
    expect(await expireOrder(expired)).toBe(200);
    await waitFor(
      () => orderStatusOf(expired),
      (status) => status === "EXPIRED",
      { what: "the order to reach EXPIRED" },
    );

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    // ITS OWN TAB since FR-256, and its own table — which is what makes the
    // assertion below worth making: two tables built from two endpoints are two
    // chances to count the same units differently.
    await admin.openEvent(event.id, "packages");

    await expect(page.getByText(/Weekend Bundle/).first()).toBeVisible();

    // A package's row carries the same status columns as a ticket type's, which
    // is the whole point of this scenario.
    expect(await admin.soldUnitsOf("Weekend Bundle", "PAID")).toBe("1");
    expect(await admin.soldUnitsOf("Weekend Bundle", "EXPIRED")).toBe("1");
  });

  /**
   * SC-004 (T041). The reconciliation an operator relies on: released seats show
   * in their bucket AND are back in remaining quota, and the surface must not
   * present that as double counting — which is what the split heading is for.
   */
  test("released seats appear in their bucket and back in remaining quota", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-sold-reconcile",
      name: "Sold Breakdown Reconciliation",
      quota: 10,
    });

    const orderNumber = (await book(event.id, ticketType.id, 4)).order_id;
    expect(await quotaOf(ticketType.id)).toBe(6);

    expect(await expireOrder(orderNumber)).toBe(200);
    await waitFor(
      () => orderStatusOf(orderNumber),
      (status) => status === "EXPIRED",
      { what: "the order to reach EXPIRED" },
    );
    expect(await quotaOf(ticketType.id)).toBe(10);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openEvent(event.id, "tickets");

    // REMAINING quota is a COLUMN now, not a labelled line on a card (FR-236).
    // The figure is unchanged; where it is read from is not.
    await expect(admin.remainingQuotaOf("Regular")).toHaveText("10");

    /*
      The 4 released units read in their own column, BESIDE a remaining quota of
      10 that already has them back. Nothing on the row presents a sum of the
      two, which is what stops an operator subtracting them twice.

      FR-243 removed the heading that used to say so in words and recorded the
      loss as accepted — so this scenario now pins the two figures that must not
      contradict each other, rather than the sentence that explained them.
    */
    expect(await admin.soldUnitsOf("Regular", "EXPIRED")).toBe("4");
  });
});

/**
 * The event each visible row belongs to, as the path its "Manage" control points
 * at — `/super-admin/events/<id>`.
 *
 * An attribute rather than rendered text, so this says which RECORDS are on
 * screen without depending on layout, hydration timing or whitespace. The
 * link's `?from=` query is deliberately discarded; see the caller.
 */
async function rowEventPaths(page: Page): Promise<string[]> {
  /*
    BY ATTRIBUTE, NOT BY ROLE.

    The "Manage" control is a `Button` rendering a `Link`, so once the page has
    hydrated it answers to `getByRole("button", { name: "Manage" })` — which is
    how `admin-event.spec.ts` reaches it. It is not hydrated yet when this runs.
    A row exists as soon as the server's half of the stream arrives, and at that
    moment the document still holds TWO `<main>` elements — the `loading.tsx`
    shell and the content that will replace it — and the anchor is a plain `<a>`
    carrying none of the role Base UI will give it. Asked for a button here, the
    locator matched nothing, returned `[]`, and `[]` compares equal to the other
    page's `[]`: the scenario went green having looked at nothing. Measured:
    `rows=1 manage=0 anchors=1 mains=2`.

    The `href` is in the server's HTML from the first byte, so match on that.
    The detail route's prefix also tells this control apart from the row's other
    link, which points at the event's PUBLIC page under `/event/<slug>`.
  */
  const hrefs = await page
    .locator('tbody tr a[href^="/super-admin/events/"]')
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute("href") ?? ""),
    );
  return hrefs.map((href) => href.split("?")[0]);
}

/**
 * Hydrating an admin list must not become a way to read admin data without a
 * session (frontend-architecture-refactor FR-005r-i), and a list's cache entry must carry its own
 * page (research R15).
 */
test.describe("Admin list refetch paths", () => {
  test("every admin list handler refuses a caller with no session", async ({
    request,
  }) => {
    for (const list of [
      "events",
      "orders",
      "attendees",
      "fees",
      "social-media",
    ]) {
      const response = await request.get(
        `${config.frontendURL}/api/super-admin/${list}`,
      );

      // 401, and nothing of the list: the handler holds the session cookie, and
      // a caller without one gets no rows to compensate.
      expect(response.status(), `/api/super-admin/${list}`).toBe(401);
      expect(await response.text()).not.toContain("items");
    }
  });

  test("paging an admin list does not serve page 1's rows for page 2", async ({
    page,
  }) => {
    const token = await adminLogin();
    // Enough orders to fill two pages at the smallest size the console offers.
    for (let i = 0; i < 3; i += 1) {
      await createSellableEvent(token, {
        slug: `uat-paging-${i}`,
        name: `Paging Event ${i}`,
      });
    }

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    /*
      ───────────────────────────────────────────────────────────────────────
      THE ROWS, NOT THE WHOLE SCREEN — AND ONLY ONCE THE ROWS ARE THERE.

      This used to read `<main>`'s text straight after `goto` and compare the
      two blobs. That was wrong twice over, and the two faults hid each other.

      RACY. `textContent()` resolves the locator and returns; it waits for
      nothing to settle. Both reads landed on `(super-admin)/loading.tsx`,
      whose shell is ALSO a `<main>` and reads "Loading…" — two equal
      skeletons, and a failure that names the comparison rather than the wait
      that was missing.

      AND TOO BROAD TO MEAN WHAT IT SAID. `<main>` contains the pager as well as
      the rows, and "Showing 2 to 2 of 3 entries" over "page 2 of 3" is written
      from the ADDRESS — so it differs between the two reads whatever rows sit
      above it. A mis-keyed cache entry serving page 1's row as the answer to
      page 2 is exactly the fault named below, and it would have left the pager
      saying page 2 while the row underneath stayed put: two unequal strings,
      and a pass. The comparison could report a difference that was never about
      the rows.

      Waiting for the row count fixes the first: it is an auto-retrying
      assertion, so it outlasts the skeleton, and `limit=1` makes the expected
      count exactly known rather than merely "not zero". Comparing the rows by
      the EVENT THEY LINK TO fixes the second.

      NOT BY THEIR TEXT, which was the first attempt at this and was vacuous in
      a way worth recording. `visibleRowKeys()` reads `innerText`, and
      `innerText` is a LAYOUT read: the name cell is a `<span>` over a `<p>`, so
      once the row is laid out the paragraph contributes a line break, and read
      early enough it does not. Driven against a build with paging deliberately
      broken — every page serving page one — the two reads came back
      "Paging Event 2/uat-paging-2 · UAT Arena" and "Paging Event 2\n\n/uat-paging-2
      · UAT Arena": the SAME row, twice, compared unequal on whitespace alone,
      and the scenario passed against the very fault it exists to catch.

      The `Manage` link's path is an attribute holding the event's id. No layout,
      no hydration timing, no whitespace — and it is the row's identity rather
      than a rendering of it. Its `?from=` is dropped on purpose: that carries
      the list's own query so the detail page can come back (FR-250), so it
      differs between page 1 and page 2 BY DESIGN and would re-introduce exactly
      the vacuity this is avoiding.
      ───────────────────────────────────────────────────────────────────────
    */
    await page.goto("/super-admin/events?page=1&limit=1");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    const first = await rowEventPaths(page);
    // One row, one event — and never zero, which would make the comparison
    // below true of nothing at all.
    expect(first, "page 1 names the event its row links to").toHaveLength(1);

    await page.goto("/super-admin/events?page=2&limit=1");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    const second = await rowEventPaths(page);
    expect(second, "page 2 names the event its row links to").toHaveLength(1);

    // The key carries the query string, so page 2 is a different cache entry.
    // A key that dropped the paging would answer this with page 1's row — a
    // cache hit that reads as a working list (research R15).
    expect(second).not.toEqual(first);
  });
});

/**
 * A write refreshes the reads it affected, and a focus refreshes what it shows
 * (frontend-architecture-refactor FR-005b-i, FR-005t, FR-005t-i).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Both assert an ABSENCE that used to hold, so both were shown failing before
 * the code satisfying them existed.
 *
 * A server action cannot invalidate a browser cache: it runs on the server, the
 * cache is an object in the tab. `revalidatePath` reaches the framework's cache
 * and `router.refresh()` re-renders server components; neither touches a
 * QueryClient. Until an action began NAMING the keys it changed, a hydrated
 * admin row refreshed only by the accident of a re-render's dehydrated payload
 * being adopted — unasserted, and blind to any key that render did not produce.
 *
 * ── The admission window is deliberately INSIDE the event's own dates ────────
 *
 * `createSellableEvent` defaults a ticket's admission window to exactly the
 * event's dates, and the editor's `datetime-local` inputs truncate seconds. So
 * re-submitting an unmodified form moves the ticket's start up to 59 seconds
 * EARLIER than the event's, and the API refuses it with INVALID_DATE_RANGE —
 * a rejection with no field to attach itself to, so the form simply sits there.
 * The first version of this scenario tripped exactly that and read as a broken
 * cache. Give the window room and the edit is about quota, which is the point.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("A write refreshes the reads it affected", () => {
  test("an admin edit updates the row with no reload and no focus event", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-invalidate-on-write",
      name: "Invalidate On Write",
      quota: 10,
      eventStart: isoHoursFromNow(725),
      eventEnd: isoHoursFromNow(740),
    });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openEvent(event.id, "tickets");

    // REMAINING quota is a table CELL since FR-236 deleted the card lists.
    const remaining = admin.remainingQuotaOf("Regular");
    await expect(remaining).toHaveText("10");

    // Edit opens the form in a DIALOG now, rather than expanding a card in
    // place. The form itself is the same component, moved — and the control
    // that opens it is a MENU ITEM behind the row's actions button (FR-257).
    const rowActions = await admin.openRowActions(
      page.getByRole("row").filter({ hasText: "Regular" }),
    );
    await rowActions.getByRole("menuitem", { name: /^edit/i }).click();

    const form = page.getByRole("dialog");
    await form.locator('input[type="number"]').first().fill("7");
    // "Save" on an edit, "Create" on a create — FR-246's one dialog does both,
    // and the button says which.
    await form.getByRole("button", { name: "Save", exact: true }).click();

    // FIRST prove the write landed. Without this the assertion below cannot
    // tell "the cache did not refresh" from "the save was refused" — which is
    // exactly how the first version of this scenario misled its author.
    await waitFor(
      () => quotaOf(ticketType.id),
      (quota) => quota === 7,
      { what: "the edit to reach the database" },
    );

    // The scenario itself. No reload, no navigation, no focus event: the row
    // moves because `saveTicketType` named `adminTicketTypes(eventId)` and the
    // browser applied it. Before that it sat at 10 until something else
    // happened to refresh the page.
    await expect(remaining).toHaveText("7");
  });

  /**
   * SC-054 — the focus refetch — HAS NO SCENARIO HERE, and the reason is the
   * harness rather than the behaviour.
   *
   * Three ways of returning to a backgrounded tab were tried and every one
   * produced **zero** refetch requests: dispatching `visibilitychange` on
   * `document`, on `window`, and redefining `document.visibilityState` to
   * "hidden" and back. So did a real second tab plus `bringToFront()` —
   * headless Chromium reports every page as visible, so there is no
   * backgrounding for the query library's focus manager to observe.
   *
   * The requirement is pinned where it can be: `lib/query-client.test.ts`
   * asserts the default is `"always"` and not `true`, which is the whole of the
   * decision, and `useGenders` carries its own assertion that master data opts
   * out. What is NOT covered is the end-to-end gesture, and this note is the
   * written justification Principle VIII asks for in place of coverage.
   *
   * A headed run can demonstrate it by hand — quickstart Scenario 15 step 6.
   */
});

test.describe("Admin document download", () => {
  /** A real settled purchase, driven through the browser. Returns its order number. */
  async function settledPurchase(page: Page, slug: string): Promise<string> {
    const { event, ticketType } = await createSellableEvent(token, { slug, quota: 5 });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    await settleOrder(orderNumber);
    await waitFor(
      () => orderStatusOf(orderNumber),
      (s) => s === "PAID",
      { what: "the order to be paid" },
    );
    return orderNumber;
  }

  /**
   * Presses one download control on an order's row and returns the saved bytes.
   *
   * The controls live behind the row's action menu, so this opens it first —
   * the same two presses an operator makes.
   */
  async function download(
    page: Page,
    orderNumber: string,
    control: RegExp,
  ): Promise<{ filename: string; content: Buffer }> {
    const admin = new AdminConsole(page);
    const row = page.getByRole("row").filter({ hasText: orderNumber });
    const menu = await admin.openRowActions(row);
    const [saved] = await Promise.all([
      page.waitForEvent("download"),
      menu.getByRole("menuitem", { name: control }).click(),
    ]);

    const path = await saved.path();
    if (!path) throw new Error(`the browser saved no file for ${control}`);
    return { filename: saved.suggestedFilename(), content: await readFile(path) };
  }

  // US1. The failure the console cannot handle today: a guest at the door whose
  // email never arrived, and an operator with no way to produce their pass.
  test("an operator downloads a settled order's e-ticket document", async ({ page }) => {
    await clearMailbox();
    const orderNumber = await settledPurchase(page, "uat-download-tickets");
    // The delivery must land BEFORE the counting below, or "no new mail" would
    // pass by racing it rather than by nothing being sent.
    await waitForMail(defaultHolder.email);
    const mailBefore = await messageCountFor(defaultHolder.email);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    const { filename, content } = await download(page, orderNumber, /e-ticket/i);

    // FR-008: the same name the email attachment carries, so a file saved here
    // and one saved from the inbox are recognizably the same artifact.
    expect(filename).toBe(`tickets-${orderNumber}.pdf`);
    // FR-017: a real PDF, not a truncated or empty file. `%PDF-` is the whole
    // point of the check — a zero-byte download is still a successful download.
    expect(isPDF(content)).toBe(true);
    expect(pdfPageCount(content)).toBe(1);

    // T034 / SC-005. The assertion no unit test can make: downloading sent
    // nothing. A download that mails would mail the buyer every time an operator
    // opened their order, and it is invisible without this.
    const before = await orderRow(orderNumber);
    await download(page, orderNumber, /e-ticket/i);
    await download(page, orderNumber, /e-ticket/i);

    const after = await orderRow(orderNumber);
    expect(after.status).toBe(before.status);
    expect(after.email_sent).toEqual(before.email_sent);
    expect(await messageCountFor(defaultHolder.email)).toBe(mailBefore);
  });

  // US2. FR-006/FR-007: one renderer feeds the email and the download, so the
  // document an operator hands over is the document the buyer was sent.
  test("the downloaded receipt is the receipt the buyer was emailed", async ({ page }) => {
    await clearMailbox();
    const orderNumber = await settledPurchase(page, "uat-download-receipt");

    const mail = await waitForMail(defaultHolder.email);
    const emailed = mail.Attachments.find((a) => a.FileName === `receipt-${orderNumber}.pdf`);
    expect(emailed, "the delivery must carry a receipt to compare against").toBeTruthy();
    const emailedBytes = await downloadAttachment(mail.ID, emailed!.PartID);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    const { filename, content } = await download(page, orderNumber, /receipt/i);

    expect(filename).toBe(`receipt-${orderNumber}.pdf`);
    expect(isPDF(content)).toBe(true);

    // Rendered content, NOT bytes. The library stamps a creation timestamp and
    // orders embedded images by map iteration, so two renders of an unchanged
    // order are never byte-identical — a byte assertion here would fail for a
    // reason unrelated to what the document says.
    expect(pdfContentStreams(content)).toEqual(pdfContentStreams(emailedBytes));
  });

  // FR-003/FR-004. Gating, on the surface an operator actually looks at.
  test("the controls appear only where the documents exist", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-download-gating",
      quota: 5,
    });

    // An unsettled order: booked and abandoned before payment.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const pending = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    const pendingRow = page.getByRole("row").filter({ hasText: pending });
    await expect(pendingRow).toBeVisible();

    // Inside the opened menu, not on the row: behind a kebab an absent control
    // and an unopened menu look identical, so a count taken on the closed row
    // would pass even if the gating were gone entirely.
    const menu = await admin.openRowActions(pendingRow);
    await expect(menu.getByRole("menuitem", { name: /payment history/i })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /e-ticket/i })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: /receipt/i })).toHaveCount(0);
  });

  // FR-004 on a registration: the asymmetry is the feature, not an oversight. A
  // registration reached PAID without a payment, so there is no proof of one to
  // hand out — but its holder still has a pass to admit.
  test("a registration offers the e-ticket and no receipt", async ({ page }) => {
    const { event, registration } = await createRegistrationEvent(token, {
      slug: "uat-download-registration",
    });
    await registerViaApi(event.slug, registration.id, "downloader@example.com");

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    const row = page.getByRole("row").filter({ hasText: "Registration" }).first();
    const menu = await admin.openRowActions(row);
    await expect(menu.getByRole("menuitem", { name: /e-ticket/i })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /receipt/i })).toHaveCount(0);
  });

  // FR-019. The failure path, which no other scenario reaches: the operator is
  // told, and NO file is saved. A silently-empty or truncated download is the bad
  // outcome here — it looks like success until someone presents it at a gate — so
  // this asserts the absence of a download event, not merely the presence of an
  // error. The refusal is injected at the network boundary because the server has
  // no reachable 500 for a valid settled order, which is the point: the client
  // must handle one it cannot cause.
  //
  // The pattern matches THIS APPLICATION's route handler, not the ticketing
  // API's endpoint. Those are different addresses on different sides: the API is
  // reachable only from the application server (FR-001), so a browser-side route
  // aimed at it intercepts nothing and this scenario passes on a download that
  // succeeded. That is how it read before — an injection with no injection point,
  // green because it never fired.
  test("a failed download reports itself and saves nothing", async ({ page }) => {
    const orderNumber = await settledPurchase(page, "uat-download-failure");

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await admin.openOrders();

    await page.route("**/api/super-admin/orders/*/tickets", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ code: 500000, message: "Could not render the document.", data: null }),
      }),
    );

    let saved = false;
    page.on("download", () => {
      saved = true;
    });

    const row = page.getByRole("row").filter({ hasText: orderNumber });
    const menu = await admin.openRowActions(row);
    await menu.getByRole("menuitem", { name: /e-ticket/i }).click();

    await expect(page.getByText(/could not render the document/i)).toBeVisible();
    expect(saved, "a failed download must leave no file behind").toBe(false);
  });

  // US3 / FR-013. The routes inherit their 401 from the JWT group, which is why
  // this asserts the property rather than building it — and asserts it on the
  // bytes, because a refusal that still returned a document would be the whole
  // failure. Also the copied-link case: the credential is in a header, never in
  // the URL, so an address pasted anywhere else is not a working link (FR-016).
  test("neither document is obtainable without a session", async ({ page }) => {
    const orderNumber = await settledPurchase(page, "uat-download-auth");
    const [order] = await adminOrders(token, { status: "PAID" });
    expect(order.order_number).toBe(orderNumber);

    const id = (await orderRow(orderNumber)).id;

    for (const document of ["tickets", "receipt"]) {
      // Nothing at all, and a cookie carrying a credential no session has. Both
      // are 401, and indistinguishably so (spec 030): the API resolves what is
      // presented and says the same thing about unknown, expired and revoked.
      const attempts: Record<string, string>[] = [
        {},
        staffCredentialHeader("not-a-real-credential"),
      ];
      for (const headers of attempts) {
        const response = await fetch(`${config.apiURL}/super-admin/orders/${id}/${document}`, {
          headers,
        });

        expect(response.status).toBe(401);
        const body = await response.text();
        expect(body).not.toContain("%PDF-");
        expect(JSON.parse(body).code).toBe(401001);
      }
    }
  });
});
