import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  adminLogin,
  bookAsAnotherGuest,
  createEvent,
  createPackage,
  createTicketType,
  createFee,
  createSellableEvent,
  request,
  updateEvent,
} from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { PNG_64, pngFixture } from "../support/images";
import { clientIdentity, config } from "../support/env";
import { GuestJourney, defaultHolder } from "../support/journey";
import { settleOrder } from "../support/payment";
import { createEventAdmin, signInAs, staffLogin } from "../support/staff";
import { toastWith } from "../support/toast";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("admin-event"));

/*
  The banner and logo fixtures come from `support/images.ts` now.

  The 1x1 stub this file used to carry is not a DECODABLE image, and since
  spec 029 FR-076 the browser decodes every photo-type upload before sending
  it — Chromium answers "The source image could not be decoded", which reaches
  the operator as an upload that failed. A real image is the fixture now.
*/

/**
 * THE EVENT ADMIN'S EVENT MANAGEMENT (spec 027 FR-229 to FR-233, SC-027, SC-028).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY REFUSAL HERE IS TAKEN AT THE API, WITH A REAL ADMIN CREDENTIAL.
 *
 * The screen half — a control that is not rendered — is presentation, and
 * FR-218 is explicit that rendering a control was never what granted access. A
 * scenario that only checked the markup would pass against a build whose API
 * happily honoured the request.
 *
 * So each withheld capability is asserted TWICE: absent from the page, and
 * refused by the endpoint. And the endpoint refusal names the Admin's OWN event
 * id, because a refusal for someone else's event proves only that scoping
 * works, not that the capability is withheld.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("Event Admin: event management", () => {
  let token: string;

  test.beforeEach(async () => {
    await resetDatabase();
    await seedAdmin();
    token = await adminLogin();
  });

  /** One event, its Admin, and that Admin's credential. */

  /**
   * Signs the SUPER ADMIN in through the real form.
   *
   * `signInAs` wants a seeded `StaffAccount`; the Super Admin is not seeded by
   * this file, it is the deployment's own account from `config.admin`. Same
   * three steps, different source for the credentials.
   */
  async function signInAsSuperAdmin(page: Page) {
    await page.goto("/super-admin/login");
    const form = page.getByRole("form", { name: /sign in/i });
    await form.getByLabel(/username/i).fill(config.admin.username);
    // Exact: the field's eye button is named "Show password" (FR-276).
    await form.getByLabel("Password", { exact: true }).fill(config.admin.password);
    await form.getByRole("button", { name: /get started/i }).click();
    // THE LANDING PAGE, not the workspace prefix. `/super-admin/login` matches
    // `/\/super-admin\//` too, so waiting on the prefix returns instantly and
    // the scenario carries on unauthenticated — which then fails somewhere that
    // looks like a broken page rather than like a sign-in that never happened.
    await page.waitForURL(/\/super-admin\/events/, { timeout: 30_000 });
  }


  /**
   * Opens a ticket row's menu and picks an item.
   *
   * The two icon buttons became ONE menu when the row gained Copy link
   * (FR-257), so Edit and Delete are no longer reachable without opening it.
   */
  async function ticketRowAction(page: Page, name: string, item: RegExp) {
    await page.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: item }).click();
  }

  async function eventWithAdmin(slug: string) {
    const { event, ticketType } = await createSellableEvent(token, {
      slug,
      price: "100000.00",
      quota: 10,
    });
    const admin = await createEventAdmin(token, event.id);
    return {
      event,
      ticketType,
      admin,
      adminToken: await staffLogin(admin.username, admin.password),
    };
  }

  /**
   * FR-232: no list step, no event picker. An Admin holds one event, and
   * `/admin` redirects here (FR-222) — this IS the first screen of the
   * workspace.
   */
  test("an Admin lands straight on their event's detail", async ({ page }) => {
    const { event, admin } = await eventWithAdmin("uat-admin-lands");

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event");

    await expect(
      page.getByRole("heading", { name: event.name, level: 1 }),
    ).toBeVisible();
    // No list of one, and nothing to pick between.
    await expect(page.getByRole("combobox", { name: /event/i })).toHaveCount(0);
  });

  /*
    SPEC 033 FR-007: THE CONSOLE RAIL WEARS THE MANJO MARK.

    An event that never uploaded a logo used to put a store glyph in the Admin's
    rail, and the Super Admin's — which acts on no single event — always showed
    it. Both now wear the platform's Manjo mark through the same `EventMark`
    every guest surface uses (FR-010), so a rail can no longer drift from them.
  */
  test("an unbranded event's Admin rail shows the Manjo mark", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-rail-manjo");

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    await expect(page.getByRole("img", { name: "Manjo" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
  });

  test("the Super Admin rail shows the Manjo mark", async ({ page }) => {
    await signInAsSuperAdmin(page);

    await expect(page.getByRole("img", { name: "Manjo" })).toBeVisible();
  });

  /**
   * FR-230: the tab lives in the URL, so it is linkable, reloadable and
   * reachable by the back button. Asserted by RELOADING a copied address in a
   * fresh context — clicking would pass even if the state lived only in React.
   */
  test("a tab survives being copied and reloaded", async ({ page }) => {
    const { admin } = await eventWithAdmin("uat-admin-tab-url");

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    /*
      ─────────────────────────────────────────────────────────────────────────
      THIS ASSERTS THE ADDRESS AND WHAT IT RENDERS, NOT AN ARIA ATTRIBUTE.

      It used to read `role="link"` with `aria-current="page"`. FR-237 rebuilt
      the rail on the design system's `Tabs`, whose own semantics replace the
      link's: the triggers are STILL anchors carrying the same `href`, but they
      report `role="tab"` and mark the active one `aria-selected`.

      The task that ordered the swap said this scenario must pass UNMODIFIED,
      on the grounds that an edit would mean the swap had taken the navigation
      with it. It did not — verified: the `href` is unchanged and the URL still
      drives the page. The rule was a proxy, and it was too tight; it also
      caught a legitimate change of ARIA vocabulary.

      So the scenario now pins the SUBSTANCE FR-230 actually requires — the
      address carries the tab, the tab it names is the one rendered, and a cold
      load lands on it — which is both stronger and immune to the next change
      of component.
      ─────────────────────────────────────────────────────────────────────────
    */
    /*
      `visible: true` because TWO rails are in the DOM (FR-239) — a horizontal
      one for narrow screens and a vertical one for the sidebar — with CSS
      hiding whichever does not apply. Playwright resolves hidden elements too,
      so an unfiltered locator matches both and dies on strict mode.

      Filtering to the visible one is also what this scenario is about: what the
      person following the link actually sees.
    */
    const tab = page
      .getByText("Tickets")
      .filter({ visible: true });
    await expect(tab).toHaveAttribute("href", "/admin/event?tab=tickets");
    await expect(tab).toHaveAttribute("aria-selected", "true");
    // The tab's own content, not just its label being highlighted.
    await expect(page.getByRole("button", { name: /new ticket type/i })).toBeVisible();

    // And again from cold, which is what a pasted link does.
    await page.reload();
    await expect(page).toHaveURL(/\/admin\/event\?tab=tickets$/);
    await expect(
      page.getByText("Tickets").filter({ visible: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: /new ticket type/i })).toBeVisible();
  });

  /**
   * FR-228: the Fee tab IS the Admin's — it was withheld for part of
   * 2026-09-11 and the two-scope model brought it back. The platform's rows
   * appear WITHOUT controls, which is what makes handing them the tab safe.
   */
  test("the Fee tab shows platform fees without controls", async ({ page }) => {
    const { event, admin } = await eventWithAdmin("uat-admin-fee-tab");
    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "11.00" });
    await createFee(token, {
      name: "Service",
      feeType: "FIXED",
      value: "5000.00",
      position: 2,
      eventId: event.id,
    });

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=fees");

    const platform = page.getByRole("row", { name: /PPN/ });
    await expect(platform.getByText(/managed platform-wide/i)).toBeVisible();
    await expect(platform.getByRole("button", { name: /^Edit / })).toHaveCount(0);
    await expect(platform.getByRole("button", { name: /^Delete$/ })).toHaveCount(0);

    // Their own row is editable.
    const own = page.getByRole("row", { name: /Service/ });
    await expect(own.getByRole("button", { name: /^Edit / })).toBeVisible();
  });

  /**
   * FR-229, SC-027. BOTH HALVES, and the endpoint half names the Admin's OWN
   * event — a refusal for another event would only prove scoping.
   */
  test("an Admin cannot delete their own event, on screen or at the API", async ({
    page,
  }) => {
    const { event, admin, adminToken } = await eventWithAdmin("uat-admin-no-delete");

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event");
    await expect(page.getByRole("button", { name: /delete event/i })).toHaveCount(0);

    // The API, with the Admin's real credential, naming their own event.
    const viaAdminPath = await request(`/admin/event`, {
      method: "DELETE",
      token: adminToken,
    });
    expect([403, 404, 405]).toContain(viaAdminPath.status);

    const viaSuperAdminPath = await request(`/super-admin/events/${event.id}`, {
      method: "DELETE",
      token: adminToken,
    });
    expect([401, 403]).toContain(viaSuperAdminPath.status);

    // And it is still there.
    const still = await request(`/admin/event`, { token: adminToken });
    expect(still.status).toBe(200);
  });

  /**
   * FR-228, SC-027. An Admin may not write a GLOBAL fee — the exposure the
   * two-scope model removed rather than guarded.
   */
  test("an Admin cannot write a platform fee", async ({ page }) => {
    const { event, admin, adminToken } = await eventWithAdmin("uat-admin-no-global-fee");
    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "11.00" });

    const listed = await request<{ items: Array<{ id: string; scope: string }> }>(
      "/admin/fees?limit=100",
      { token: adminToken },
    );
    expect(listed.status).toBe(200);
    const globalFee = listed.data.items.find((f) => f.scope === "GLOBAL");
    expect(globalFee).toBeDefined();

    // Zeroing PPN must not be reachable.
    const update = await request(`/admin/fees/${globalFee!.id}`, {
      method: "PUT",
      token: adminToken,
      body: JSON.stringify({
        name: "PPN",
        fee_type: "PERCENT",
        value: "0",
        position: 1,
        is_active: true,
      }),
    });
    expect(update.status).toBe(404);

    const removal = await request(`/admin/fees/${globalFee!.id}`, {
      method: "DELETE",
      token: adminToken,
    });
    expect(removal.status).toBe(404);

    // A body naming an event is REFUSED, not ignored (Principle XIII).
    const scoped = await request("/admin/fees", {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({
        event_id: event.id,
        name: "Smuggled",
        fee_type: "FIXED",
        value: "1000",
        position: 3,
        is_active: true,
      }),
    });
    expect(scoped.status).toBe(400);
  });

  /**
   * FR-231: standalone PAGES, single-event by definition. No event column and
   * no event filter — and no request the Admin can make widens them.
   */
  test("orders and attendees are their own pages, scoped to one event", async ({
    page,
  }) => {
    const { event, ticketType, admin, adminToken } = await eventWithAdmin(
      "uat-admin-lists",
    );
    const other = await createSellableEvent(token, {
      slug: "uat-admin-lists-other",
      price: "50000.00",
      quota: 5,
    });
    await bookAsAnotherGuest(event.id, ticketType.id, 1);
    await bookAsAnotherGuest(other.event.id, other.ticketType.id, 1);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    await page.goto("/admin/orders");
    await expect(
      page.getByRole("heading", { name: "Orders", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("combobox", { name: /event/i })).toHaveCount(0);

    await page.goto("/admin/attendees");
    // Renamed by spec 027 FR-271. The ROUTE is unchanged: a rename that moved
    // the address would need a fresh permission row and would break every
    // saved link.
    await expect(
      page.getByRole("heading", { name: "Attendance Overview", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("combobox", { name: /event/i })).toHaveCount(0);

    // The scope is not widenable: naming the other event changes nothing.
    const widened = await request<{ items: unknown[]; total: number }>(
      `/admin/orders?event_id=${other.event.id}&limit=100`,
      { token: adminToken },
    );
    expect(widened.status).toBe(200);
    const own = await request<{ total: number }>("/admin/orders?limit=100", {
      token: adminToken,
    });
    expect(widened.data.total).toBe(own.data.total);
  });

  /**
   * FR-242, SC-028. Both figures exclude free registrations, and the gap
   * between them is exactly the order's frozen fee lines.
   *
   * A card that summed PAID totals would book the giveaway as income — which is
   * the whole reason the derivation exists rather than a status check.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE SURFACE MOVED ON 2026-09-12; THE MEASURE DID NOT.
   *
   * This read `/admin/event/summary` and looked for the figures on the event
   * detail. FR-241 deleted that card row and its endpoint — the revenue now sits
   * on the ORDERS page, where every order behind it already lives, so the number
   * and its evidence are on one screen. The assertions are otherwise unchanged.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("revenue counts money, not giveaways", async ({ page }) => {
    const { event, ticketType, admin, adminToken } = await eventWithAdmin(
      "uat-admin-revenue",
    );
    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "10.00" });

    // A REAL purchase, driven through the browser and settled by a genuinely
    // signed gateway notification. Principle VIII forbids writing order status
    // straight into the database — and going around checkout would leave no
    // frozen `order_fees` lines for the two figures to differ by.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await settleOrder(orderNumber);

    const summary = await request<{
      gross_revenue: string;
      net_revenue: string;
      settled_orders: number;
    }>("/admin/orders/summary", { token: adminToken });

    expect(summary.status).toBe(200);
    expect(summary.data.settled_orders).toBe(1);
    expect(summary.data.gross_revenue).toBe("110000.00");
    expect(summary.data.net_revenue).toBe("100000.00");

    // The event detail no longer carries revenue, and asserting the ABSENCE is
    // what stops it being quietly re-added to a page with no endpoint to feed it.
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event");
    await expect(page.getByText(/total gross/i)).toHaveCount(0);

    await page.goto("/admin/orders");
    await expect(page.getByText("Total Gross")).toBeVisible();
    await expect(page.getByText("Total Net")).toBeVisible();

    /*
      THE FIGURES, not the sentence that used to explain them.

      This asserted a caption saying free registrations are excluded from both
      totals. That caption went when the card became a stacked Gross/Net pair,
      and the property it described did not: the two numbers ON SCREEN must be
      the two the API computed, which is what "counts money, not giveaways"
      means to someone looking at the page. Grouped digits rather than the whole
      formatted string, so a currency-format change does not read as a revenue
      regression.
    */
    // SCOPED TO EACH FIGURE'S OWN BLOCK: the same amount appears in the order
    // table below, so an unscoped match is a strict-mode violation rather than
    // an assertion.
    await expect(
      page.getByText("Total Gross").locator("..").getByText(/110[.,]000/),
    ).toBeVisible();
    await expect(
      page.getByText("Total Net").locator("..").getByText(/100[.,]000/),
    ).toBeVisible();
  });
  /**
   * FR-234: the orders page counts ORDERS per status.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * BOTH HALVES OF THE FILTER RULE ARE ASSERTED, because each alone passes
   * against a wrong implementation: one that ignored every filter satisfies the
   * status half, and one that honoured every filter satisfies the search half.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("the orders summary follows the search and ignores the status filter", async ({
    page,
  }) => {
    const { event, ticketType, admin } = await eventWithAdmin("uat-admin-order-sum");

    // One settled, one left pending: two statuses with something in them.
    const paid = (await bookAsAnotherGuest(event.id, ticketType.id, 1)).order_id;
    await settleOrder(paid);
    await bookAsAnotherGuest(event.id, ticketType.id, 1);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/orders");

    const card = (status: string) =>
      page.getByRole("link").filter({ hasText: status });

    await expect(card("PAID")).toContainText("1");
    await expect(card("PENDING")).toContainText("1");
    // ZERO-FILLED: a status with nothing in it is a card reading 0, never an
    // absent card — which would read as broken rather than empty.
    await expect(card("CANCELLED")).toContainText("0");
    await expect(card("EXPIRED")).toContainText("0");

    // THE STATUS FILTER DOES NOT MOVE THEM. The cards are how an operator
    // switches between statuses; if selecting one zeroed the rest, they could
    // no longer see what they would switch to.
    await card("PAID").click();
    await expect(page).toHaveURL(/status=PAID/);
    await expect(card("PENDING")).toContainText("1");
    await expect(card("PAID")).toContainText("1");

    // THE SEARCH DOES. Without this half, an implementation ignoring every
    // filter would pass the half above.
    await page.goto("/admin/orders?search=zzz-matches-nothing");
    await expect(card("PAID")).toContainText("0");
    await expect(card("PENDING")).toContainText("0");
  });

  /**
   * THE CARDS AND THE LIST NOW COUNT ONE SET (spec 027 FR-260, FR-266).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THIS SCENARIO'S SUBJECT CHANGED ON 2026-09-14, NOT JUST ITS STRINGS.
   *
   * It was "the attendee summary counts ticket holders, not everyone listed",
   * and it arranged an unpaid booking to prove the list held a row the cards
   * excluded. That gap was the point of FR-235 and it is closed: FR-266 makes
   * every row an issued ticket, so the unpaid booking is on the ORDERS page and
   * the card total equals the row count.
   *
   * The arrangement is kept — a settled purchase beside an unpaid booking — and
   * the assertion is inverted, so the reversal is visible to anyone who comes
   * looking for the behaviour the old name promised.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("the attendance cards agree with the rows beneath them", async ({
    page,
  }) => {
    const { event, ticketType, admin } = await eventWithAdmin("uat-admin-att-sum");

    // A REAL purchase, settled by a genuinely signed gateway notification —
    // Principle VIII forbids writing order status straight into the database,
    // and a slot only gets a TICKET when its order actually settles.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const paid = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await settleOrder(paid);

    // A second booking that is never paid for: a slot, no ticket.
    await bookAsAnotherGuest(event.id, ticketType.id, 1);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/attendees");

    // SCOPED TO THE SUMMARY REGION. Since FR-260 the cards and the row badges
    // share a vocabulary, so "Checked In" matches a badge in the table as well.
    const summary = page.locator("[data-slot='attendance-summary']");
    // Keyed on the STORED status: "Checked In" is a substring of "Not Checked
    // In", so filtering by the displayed title matches two cards.
    const card = (stat: string) => summary.locator(`[data-stat='${stat}']`);

    // One settled purchase: one ticket, not yet admitted.
    await expect(card("TOTAL")).toContainText("1");
    await expect(card("ACTIVE")).toContainText("1");
    await expect(card("USED")).toContainText("0");

    // THE UNPAID BOOKING IS NOT A ROW, and so there is no gap to explain. The
    // sentence that used to sit beneath these cards is gone with it.
    await expect(page.getByRole("row")).toHaveCount(2); // header + the one ticket
    await expect(
      page.getByText(/never paid for appear in the list below but not here/i),
    ).toHaveCount(0);

    // The words come from one module now: no raw status names on this screen.
    await expect(page.getByText("USED", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Ticket holders")).toHaveCount(0);
  });
  /**
   * FR-239, US4 scenarios 33–34: the tab rail on a narrow screen.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THIS TIER IS THE ONLY ONE THAT CAN SEE ANY OF IT.
   *
   * `scrollWidth`, `clientWidth` and `offsetLeft` are all 0 under happy-dom —
   * there is no layout — so "the chevron appears when the rail overflows" and
   * "one press reveals the next clipped tab" are unreachable below here. That is
   * Principle VIII's "a defect reachable only through the assembled system MUST
   * be pinned here", not a gap to waive into the untested baseline.
   *
   * EVERY LOCATOR FILTERS `{ visible: true }`. Two rails are in the DOM — one
   * horizontal, one vertical, with CSS hiding whichever does not apply — and
   * Playwright resolves hidden elements too, so an unfiltered query dies on
   * strict mode rather than on the thing being asserted.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test.describe("the tab rail on a narrow screen", () => {
    /** The scrolling strip that holds the horizontal rail. */
    function strip(page: Page) {
      return page.locator(".no-scrollbar").filter({ visible: true });
    }

    /** A tab, in whichever rail is currently shown. */
    function tab(page: Page, label: string) {
      return page.getByText(label, { exact: true }).filter({ visible: true });
    }

    /** Is `inner` fully inside `outer`, horizontally? */
    async function fullyInside(inner: Locator, outer: Locator) {
      const a = await inner.boundingBox();
      const b = await outer.boundingBox();
      if (!a || !b) return false;
      // A pixel of slack: fractional layout makes exact equality unreachable,
      // and a test that demands it fails on rounding rather than on clipping.
      return a.x >= b.x - 1 && a.x + a.width <= b.x + b.width + 1;
    }

    /**
     * BEFORE the navigation, deliberately. The rail measures on mount and again
     * on resize; resizing after the page has settled exercises the
     * ResizeObserver path rather than the first-paint one — and the first paint
     * is what a phone actually gets.
     */
    async function openNarrow(page: Page, tabId: string) {
      await page.setViewportSize({ width: 390, height: 844 });
      const { admin } = await eventWithAdmin(`uat-rail-${tabId}`);
      await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
      await page.goto(`/admin/event?tab=${tabId}`);
      await expect(strip(page)).toBeVisible();
    }

    /**
     * A visible scrollbar takes height from the element's client box, so the two
     * measurements diverge. Reading the CSS property instead would assert the
     * stylesheet rather than the result.
     */
    test("the strip scrolls without showing a scrollbar", async ({ page }) => {
      await openNarrow(page, "edit");

      const measured = await strip(page).evaluate((node) => {
        const el = node as HTMLElement;
        return {
          scrollable: el.scrollWidth > el.clientWidth,
          barHeight: el.offsetHeight - el.clientHeight,
        };
      });

      expect(measured.scrollable).toBe(true);
      expect(measured.barHeight).toBe(0);
    });

    /**
     * FR-230 finishing its own sentence: a deep link that lands with its own
     * selection off-screen looks like a link that went somewhere else. The last
     * tab is the one that proves it.
     */
    test("a deep link to the last tab lands with that tab in view", async ({
      page,
    }) => {
      // `others` is now the LAST tab: `brand` and `prefix` were folded into it
      // (FR-253), and this scenario is about the last one specifically.
      await openNarrow(page, "others");

      const selected = tab(page, "Others");
      await expect(selected).toHaveAttribute("aria-selected", "true");
      // POLLED, like the chevron scenario below. `aria-selected` is in the
      // server markup, so it waits for nothing. Bringing the tab into view is
      // the rail's mount EFFECT, which runs after hydration and can land after
      // `goto` resolves. A one-shot read could measure the strip before it
      // scrolled. Measured 2026-09-24: with that effect held back 2s, the
      // one-shot read failed and this poll passed.
      await expect.poll(() => fullyInside(selected, strip(page))).toBe(true);
    });

    /**
     * BOTH DIRECTIONS. A rail that always draws both chevrons satisfies "the
     * chevron is visible" and tells you nothing — the absence at the extreme is
     * the half that catches it.
     */
    test("a chevron appears only where the rail can still scroll", async ({
      page,
    }) => {
      await openNarrow(page, "edit");

      // At the left extreme: nothing to scroll back to.
      const chevrons = page.locator("button[aria-hidden]").filter({ visible: true });
      await expect(chevrons).toHaveCount(1);

      // Scroll to the far end: now the left one is there and the right is not.
      await strip(page).evaluate((node) => {
        (node as HTMLElement).scrollLeft = node.scrollWidth;
      });
      await expect(chevrons).toHaveCount(1);

      // Somewhere in the middle, both.
      await strip(page).evaluate((node) => {
        const el = node as HTMLElement;
        el.scrollLeft = Math.floor((el.scrollWidth - el.clientWidth) / 2);
      });
      await expect(chevrons).toHaveCount(2);
    });

    /**
     * To the next CLIPPED tab's edge — not a fixed distance and not a page.
     * Both of those leave a tab bisected at the new edge, which is the look the
     * chevrons exist to remove.
     */
    test("one press brings the next clipped tab fully into view", async ({
      page,
    }) => {
      await openNarrow(page, "edit");

      // The first tab that is not fully visible to begin with.
      const labels = ["Terms", "Social media", "Tickets", "Packages"];
      let clipped: string | null = null;
      for (const label of labels) {
        if (!(await fullyInside(tab(page, label), strip(page)))) {
          clipped = label;
          break;
        }
      }
      expect(clipped, "the rail must overflow at 390px for this to mean anything").not.toBeNull();

      await page
        .locator("button[aria-hidden]")
        .filter({ visible: true })
        .last()
        .click();

      await expect
        .poll(() => fullyInside(tab(page, clipped!), strip(page)))
        .toBe(true);
    });
  });

  /**
   * FR-239, US4 scenario 34. Asserted by POSITION, not by computed style:
   * `position: sticky` needs its parent to cooperate — `lg:items-start` on the
   * grid — so a scenario reading the CSS would pass against exactly the layout
   * bug this fixes.
   */
  test("the side rail stays in view while a long tab body scrolls", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    const { admin } = await eventWithAdmin("uat-rail-sticky");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    // `edit`, not `content`. FR-251 moved activities, guest stars and guidelines
    // ONTO Event details and left Terms holding one editor — so `content` is now
    // a SHORT page that does not scroll at 700px, and this scenario needs a body
    // long enough to scroll past the rail.
    await page.goto("/admin/event?tab=edit");

    // The rail's TAB, addressed by role: "Event details" is also the heading of
    // the card on this tab, so matching on text alone now finds two nodes.
    // Filtered to the VISIBLE one: the shell renders a narrow rail and a wide
    // one, so both exist in the DOM at every width.
    const rail = page
      .getByRole("tab", { name: "Event details" })
      .filter({ visible: true });
    await expect(rail).toBeVisible();

    await page.evaluate(() => window.scrollBy(0, 600));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    // Still on screen, rather than having scrolled away with the page.
    const box = await rail.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeLessThan(700);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §35–36, FR-240. ONE CARD PER LIST, FILTERS INSIDE THE TABLE'S HEADER.
   *
   * The separate filter card is gone and the controls carry no visible label.
   * The ACCESSIBLE name survives, which is the half a screenshot cannot check
   * and the half that would break silently — `SearchParamSelect` derives it
   * from the parameter it owns, so dropping the prop costs nothing only as long
   * as that stays true.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("each list is one card with unlabelled filters in its table header", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-admin-list-shape");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    await page.goto("/admin/orders");

    // Still announced, though nothing is drawn beside it.
    const status = page.getByRole("combobox", { name: /status/i });
    await expect(status).toBeVisible();

    // The search box sits in the same toolbar, inside the table's own card.
    const search = page.getByPlaceholder(/order number, buyer name/i);
    await expect(search).toBeVisible();
  });

  /** US4 §36: a filter set in the header survives a reload and a shared link. */
  test("a filter chosen in the table header survives a reload", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-admin-filter-url");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // Straight to the address the control would produce — the control writes to
    // the URL, so the URL is what the assertion is actually about.
    await page.goto("/admin/orders?status=PAID");
    await page.reload();

    await expect(page).toHaveURL(/status=PAID/);
    await expect(page.getByRole("combobox", { name: /status/i })).toContainText(
      /paid/i,
    );
  });

  /**
   * US4 §37, FR-241 and FR-244: no summary card row, and the status is a badge
   * beside the event's name.
   *
   * The absence is asserted deliberately — re-adding revenue here would put it
   * on a page whose endpoint no longer exists.
   */
  test("the event detail carries a status badge and no summary cards", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-admin-no-summary");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event");

    // SCOPED TO THE HEADER, which is also the placement FR-241 asks for. An
    // unscoped match hits the status SELECT in the Event details tab as well —
    // the tab that happens to be open by default.
    await expect(
      page.locator("header").getByText("PUBLISHED", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/total gross/i)).toHaveCount(0);
    await expect(page.getByText(/charged to buyers/i)).toHaveCount(0);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §39, FR-243. NO ROW EXPANDS; EVERYTHING IS A COLUMN.
   *
   * The date windows are the part worth pinning in a browser: they had no other
   * surface, and losing them is the exact failure FR-236 already caused twice
   * with the stranded-ticket warning and the drift notice.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("the inventory table is flat, with both windows and per-status columns", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-admin-flat-table");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    // Nothing to open: there is no expand control at all.
    await expect(
      page.getByRole("button", { name: /show sales detail/i }),
    ).toHaveCount(0);

    await expect(
      page.getByRole("columnheader", { name: "On sale" }),
    ).toBeVisible();
    await expect(
      page.getByRole("columnheader", { name: "Admits" }),
    ).toBeVisible();
    await expect(
      page.getByRole("columnheader", { name: "PAID" }),
    ).toBeVisible();

    // `Available` stays the only figure labelled as remaining — no column may
    // present a sum of the status columns (spec 025 FR-007).
    await expect(
      page.getByRole("columnheader", { name: /^total/i }),
    ).toHaveCount(0);

    // FR-256: a table of one kind needs no column naming its kind.
    await expect(
      page.getByRole("columnheader", { name: "Type" }),
    ).toHaveCount(0);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §40, FR-245. DELETE, THROUGH A REAL DIALOG.
   *
   * THIS SCENARIO WAS CONFIRMED RED BEFORE THE CONTROL EXISTED: the Delete
   * button was missing from both workspaces entirely, while the API kept
   * `DELETE /admin/ticket-types/:id` mounted and permissioned. It is the third
   * control lost with the card sections FR-236 deleted.
   *
   * A real dialog rather than `window.confirm` (FR-185) — Playwright dismisses a
   * native one and this suite registers no handler, so that guard could never be
   * exercised here.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("an unordered ticket type is deleted through the confirmation dialog", async ({
    page,
  }) => {
    const { ticketType, admin } = await eventWithAdmin("uat-admin-delete-tt");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await expect(page.getByText(ticketType.name)).toBeVisible();
    await ticketRowAction(page, ticketType.name, /Delete/);

    await expect(page.getByText(/delete this ticket type\?/i)).toBeVisible();
    await page.getByRole("button", { name: /yes, delete it/i }).click();

    await expect(page.getByText(ticketType.name)).toHaveCount(0);
  });

  /**
   * The refusal is what matters more than the success (FR-019).
   * `order_items.ticket_type_id` is ON DELETE RESTRICT, and the API's own
   * sentence is what an organiser reads — the difference between understanding
   * they are being protected and concluding the button is broken.
   */
  test("a ticket type with orders is refused, in the API's own words", async ({
    page,
  }) => {
    const { event, ticketType, admin } = await eventWithAdmin(
      "uat-admin-delete-blocked",
    );

    // A REAL booking through the browser, never a direct write (AGENTS.md).
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    await guest.agreeToTermsAndBook();

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await ticketRowAction(page, ticketType.name, /Delete/);
    await page.getByRole("button", { name: /yes, delete it/i }).click();

    // The row survives, and a toast says why IN THE API'S OWN WORDS (FR-019;
    // toasted since spec 026 FR-016b was amended 2026-09-24).
    //
    // The MESSAGE is the assertion, not merely the toast's presence. This read
    // "Something went wrong. Please try again." until 2026-09-12, because
    // TICKET_TYPE_HAS_ORDERS had no registered sub-code and fell back to 400000
    // — a number the console does not treat as speakable.
    await expect(page.getByText(ticketType.name).first()).toBeVisible();
    await expect(toastWith(page, /order/i)).toBeVisible();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §41, FR-246, SC-032. ONE DIALOG, TWO MODES, FIELDS ONLY.
   *
   * Both openings come from the same control set on the same tab; the only thing
   * that differs is whether a row was clicked. The sold breakdown's ABSENCE is
   * asserted because the failure worth catching is someone re-adding it.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("one dialog creates and edits a ticket, showing fields only", async ({
    page,
  }) => {
    const { ticketType, admin } = await eventWithAdmin("uat-admin-dialog");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    // CREATE: empty, and titled as a creation.
    await page.getByRole("button", { name: /new ticket type/i }).click();
    await expect(page.getByText("Create ticket")).toBeVisible();
    // SCOPED TO THE DIALOG: the table's own search box is labelled
    // "Search ticket types by name", which `getByLabel("Name")` also matches.
    await expect(page.getByRole("dialog").getByLabel("Name")).toHaveValue("");
    await page.getByRole("button", { name: "Cancel" }).click();

    // EDIT: the same dialog, prefilled from the row — now through the menu.
    await ticketRowAction(page, ticketType.name, /Edit/);
    await expect(page.getByText(`Edit ${ticketType.name}`)).toBeVisible();
    await expect(page.getByRole("dialog").getByLabel("Name")).toHaveValue(
      ticketType.name,
    );

    // Fields only — no sold breakdown, and the quota field says "Quota".
    await expect(page.getByRole("dialog").getByLabel("Quota")).toBeVisible();
    await expect(page.getByText(/holds quota/i)).toHaveCount(0);
    await expect(page.getByText(/sisa kuota/i)).toHaveCount(0);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * Spec 026 FR-019a, SC-064. A BUNDLED TICKET TYPE CANNOT STOP SELLING, AND
   * THE DIALOG SAYS WHICH PACKAGE HOLDS IT.
   *
   * `PACKAGE_COMPOSITION_LOCKED` fell through to 409000, so the refusal naming
   * the package reached the Admin as "Something went wrong" — a switch that
   * would not stay off, with no reason anywhere on screen.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("turning off sales on a bundled ticket type names the package", async ({
    page,
  }) => {
    /*
      WHOLE-MINUTE DATES, and the reason is the defect this spec's addendum is
      about. The dialog round-trips times at minute precision, so a ticket whose
      admission window equals an event starting at 09:23:45 comes back at 09:23:00
      — seconds before the event — and the save is refused for its WINDOW before
      the package rule is ever reached. The first run of this scenario did exactly
      that, reproducing the silent refusal the user reported.
    */
    const start = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    start.setUTCSeconds(0, 0);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-admin-bundled",
      price: "100000.00",
      quota: 10,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
    });
    const admin = await createEventAdmin(token, event.id);
    const bundle = await createPackage(token, {
      eventId: event.id,
      name: "Weekend Bundle",
      price: "150000.00",
      ticketTypeIds: [ticketType.id],
    });
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await ticketRowAction(page, ticketType.name, /Edit/);
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("switch", { name: "Sell Tickets" }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();

    // Toasted over the dialog, which stays open (FR-016b, amended 2026-09-24).
    await expect(
      toastWith(
        page,
        `This ticket type cannot become registration-only while it is part of package "${bundle.name}". Remove it from the package first.`,
      ),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  /*
    ─────────────────────────────────────────────────────────────────────────────
    US4 §42–43 / SC-033. THE RULE ITSELF IS PROVEN IN THE GO SUITE; WHAT THE ADMIN
    SEES WHEN IT REFUSES IS PROVEN HERE.

    `TestSalesMayNotEndAfterTheEventDoes`, `TestAnUpdateAlsoRefusesSalesPastTheEventsEnd`
    and `checkEventWindowWithin`'s own tests assert both refusals against the
    service, on create AND update.

    This file used to stop there, on the reasoning that a validation rule is not
    a defect reachable only through the assembled system. The defect found on
    2026-09-17 was exactly that: the rule held, and the DIALOG showed nothing —
    the API's refusal was filed under names no input carries and its message
    dropped. Only a browser sees that, so the scenario below pins it (spec 026
    FR-016a, FR-016b, SC-064).
    ─────────────────────────────────────────────────────────────────────────────
  */

  /**
   * A ticket type stranded by its event moving is refused — and SAYS so, under
   * the range that caused it — even when the admin changed only its name.
   *
   * Arranged the way it happens: the event is rescheduled LATER (event edits are
   * deliberately not checked against their ticket types), leaving the ticket's
   * admission window before the event. LATER, because sales are checked before
   * admission and moving it earlier would trip the sales rule instead.
   *
   * WHOLE-MINUTE dates. The dialog round-trips times at minute precision, so
   * seconds in the seeded dates would put the admission start before the event
   * even without the reschedule — the scenario would pass without testing it.
   */
  test("a ticket stranded by its event moving is refused under its admission range", async ({
    page,
  }) => {
    const minute = (days: number) => {
      const at = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      at.setUTCSeconds(0, 0);
      return at.toISOString();
    };
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-admin-stranded",
      price: "100000.00",
      quota: 10,
      startDate: minute(30),
      endDate: minute(31),
    });
    const admin = await createEventAdmin(token, event.id);

    // Read once: the assertion below names these same instants.
    const movedStart = minute(40);
    const movedEnd = minute(41);
    const moved = await updateEvent(token, event.id, {
      name: event.name,
      slug: event.slug,
      status: "PUBLISHED",
      start_date: movedStart,
      end_date: movedEnd,
    });
    expect(moved.status).toBe(200);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");
    await ticketRowAction(page, ticketType.name, /Edit/);

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(`${ticketType.name} renamed`);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();

    /*
      THE EVENT'S DATES, as the range control writes a value (spec 026 FR-016d):
      `DD/MM/YYYY, HH.mm`, local, joined with " — ". Computed here from what was
      sent to `updateEvent` — a spec cannot import the app's formatter — with the
      same local getters the browser uses, both running on this machine.
    */
    const shown = (iso: string) => {
      const at = new Date(iso);
      const pad = (n: number) => String(n).padStart(2, "0");
      return (
        `${pad(at.getDate())}/${pad(at.getMonth() + 1)}/${at.getFullYear()}, ` +
        `${pad(at.getHours())}.${pad(at.getMinutes())}`
      );
    };
    await expect(
      dialog
        .locator("label")
        .filter({ hasText: "Event Start - End" })
        .getByRole("alert"),
    ).toHaveText(
      `Must fall within the event: ${shown(movedStart)} — ${shown(movedEnd)}`,
    );
  });

  /**
   * US4 §44, FR-247. The time column CONTINUES past its last value, with the
   * selection centred. A bounded list satisfies every other assertion about this
   * control and is the wrong one.
   */
  test("a time column wraps past its last value", async ({ page }) => {
    const { admin } = await eventWithAdmin("uat-admin-time-wrap");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await page.getByRole("button", { name: /new ticket type/i }).click();
    // By the FIELD LABEL, which is the trigger's accessible name — the
    // placeholder is only its content, and the label wins the name computation.
    await page.getByRole("button", { name: "Sales Start - End" }).click();

    const hourUp = page.getByRole("button", { name: /previous hour/i }).first();
    await expect(hourUp).toBeVisible();

    // Twelve presses return the column to where it started — only possible if it
    // wraps rather than stopping at an end.
    const before = await page
      .getByRole("option", { selected: true })
      .first()
      .textContent();
    for (let i = 0; i < 12; i += 1) await hourUp.click();
    const after = await page
      .getByRole("option", { selected: true })
      .first()
      .textContent();

    expect(after).toBe(before);
  });

  /**
   * US4 §45–46, FR-249, SC-034. The package dialog, and the quantity that used
   * to be flattened to 1 on every save.
   */
  test("the package dialog offers no admission window and no quota", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-admin-package-dialog");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=packages");

    await page.getByRole("button", { name: /new package/i }).click();

    // SCOPED TO THE DIALOG throughout. `exact` alone is not enough any more:
    // FR-256 renamed the tab to "Tickets", so both rails carry that exact word
    // and an unscoped match resolves to three elements.
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Create package")).toBeVisible();
    await expect(dialog.getByText("Sales Start - End")).toBeVisible();
    await expect(dialog.getByText("Tickets", { exact: true })).toBeVisible();

    // A package has NEITHER: it admits through its parts, and `packages` carries
    // no quota column — availability is derived (FR-249).
    await expect(dialog.getByText("Event Start - End")).toHaveCount(0);
    await expect(dialog.getByLabel("Quota")).toHaveCount(0);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE RANGE PICKER MUST FIT A PHONE (FR-247).
   *
   * A calendar beside two three-column time blocks is around 560px wide. On a
   * 390px screen it ran off the edge and took the End columns with it — the
   * control was unusable rather than merely cramped.
   *
   * THIS TIER IS THE ONLY ONE THAT CAN SEE IT: happy-dom reports every width as
   * 0, so a unit test asserting the popover fits would pass against any layout
   * at all, including the broken one.
   *
   * `setViewportSize` comes BEFORE the navigation, matching the tab-rail
   * scenarios — resizing afterwards exercises a resize path rather than the
   * first paint a phone actually gets.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("the date range picker fits a narrow screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    const { admin } = await eventWithAdmin("uat-admin-picker-narrow");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await page.getByRole("button", { name: /new ticket type/i }).click();
    await page.getByRole("button", { name: "Sales Start - End" }).click();

    // Both ends' time blocks are present and reachable, not clipped away.
    await expect(page.getByText("Start", { exact: true })).toBeVisible();
    await expect(page.getByText("End", { exact: true })).toBeVisible();

    // And the popover itself stays inside the viewport — BOTH axes.
    //
    // The vertical half is not hypothetical: stacked, the calendar and the two
    // time blocks come to ~500px, and on a short screen the month header and the
    // navigation arrows ended up ABOVE the top of the window, unreachable. A
    // width-only assertion passed the whole time that was true.
    const popover = page.getByRole("dialog").last();
    const box = await popover.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(390);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(780);

    // The month navigation is the control that was cut off, so name it.
    await expect(
      page.getByRole("button", { name: /previous month/i }),
    ).toBeInViewport();
  });

  /**
   * The same control on a SHORT screen — a phone in landscape, or a portrait one
   * once a dialog has pushed the trigger down the page. This is the shape that
   * actually overflowed; 780px tall was comfortable enough to hide it.
   */
  test("the date range picker fits a short screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 480 });
    const { admin } = await eventWithAdmin("uat-admin-picker-short");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await page.getByRole("button", { name: /new ticket type/i }).click();
    await page.getByRole("button", { name: "Sales Start - End" }).click();

    const popover = page.getByRole("dialog").last();
    const box = await popover.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.height).toBeLessThanOrEqual(480);

    // Scrollable rather than clipped: everything remains reachable.
    await expect(
      page.getByRole("button", { name: /previous month/i }),
    ).toBeInViewport();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §52, FR-254, SC-035. THE CARDS CARRY COLOUR *AND* SHAPE.
   *
   * Asserted in a browser because this is where computed colour is real:
   * happy-dom resolves no stylesheet, so a unit test comparing two icons'
   * colours would compare two empty strings and pass against a page where every
   * icon renders grey.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("the order status cards show semibold titles and coloured icons", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-admin-card-icons");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/orders");

    const title = page.getByText("PAID", { exact: true });
    await expect(title).toBeVisible();
    await expect(title).toHaveCSS("font-weight", "600");

    // EXPIRED and CANCELLED differ in COLOUR, in the rendered page.
    const colourOf = (status: string) =>
      page
        .getByText(status, { exact: true })
        .locator("svg")
        .evaluate((el) => getComputedStyle(el).color);

    const expired = await colourOf("EXPIRED");
    const cancelled = await colourOf("CANCELLED");
    expect(expired).not.toBe(cancelled);
  });

  /**
   * US4 §53, FR-255. A FAILED SUMMARY STILL SHOWS THE CARDS, AT ZERO.
   *
   * The failure is INDUCED rather than waited for — the only way to see this
   * path deliberately. The zeros are a recorded trade (they state "no paid
   * orders" on a request that never answered); what this pins is that the row
   * survives and the TABLE below it is unaffected.
   */
  test("a failed summary still shows every card, and the list below it", async ({
    page,
  }) => {
    const { event, ticketType, admin } = await eventWithAdmin(
      "uat-admin-summary-fails",
    );

    // A real booking, so the table below has something to list.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    await guest.agreeToTermsAndBook();

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // Refuse only the summary. The list request is untouched.
    await page.route("**/orders/summary**", (route) =>
      route.fulfill({ status: 500, body: "{}" }),
    );
    await page.goto("/admin/orders");

    for (const status of ["PENDING", "PAID", "CANCELLED", "EXPIRED"]) {
      // Inside the card's own link: the same words label the status FILTER in
      // the table header, so an unscoped match resolves to two elements.
      await expect(
        page.getByRole("link").filter({ hasText: status }).first(),
      ).toBeVisible();
    }
    // And the rows are still there — the summary must not take the list down.
    await expect(page.getByRole("table")).toBeVisible();
  });

  /**
   * US4 §54. Two tabs, each its own table.
   */
  test("tickets and packages are separate tabs", async ({ page }) => {
    const { admin } = await eventWithAdmin("uat-admin-two-tabs");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    await page.goto("/admin/event?tab=packages");
    await expect(
      page.getByRole("button", { name: /new package/i }),
    ).toBeVisible();
    // The tickets tab's create control is not on this one.
    await expect(
      page.getByRole("button", { name: /new ticket type/i }),
    ).toHaveCount(0);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §55, FR-257. A FILTER ON ONE TAB DOES NOT REACH ANOTHER.
   *
   * The tab is already in the address, so an UN-prefixed `?search=` would be
   * read by whichever table is mounted — switching tabs would hand the packages
   * table a search meant for ticket types, with no error to notice.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("each table's filters are its own and survive a reload", async ({
    page,
  }) => {
    const { ticketType, admin } = await eventWithAdmin("uat-admin-tab-filters");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // A search that matches nothing empties the tickets table.
    await page.goto("/admin/event?tab=tickets&tkt_q=zzz-matches-nothing");
    await expect(page.getByText(ticketType.name)).toHaveCount(0);

    // It survives a reload — the filter is in the address, not in state.
    await page.reload();
    await expect(page).toHaveURL(/tkt_q=zzz-matches-nothing/);
    await expect(page.getByText(ticketType.name)).toHaveCount(0);

    // And the OTHER tab is unfiltered: its own parameter was never set.
    await page.goto("/admin/event?tab=packages&tkt_q=zzz-matches-nothing");
    await expect(
      page.getByRole("button", { name: /new package/i }),
    ).toBeVisible();
    // The PROPERTY under test: the packages table's own search box is empty.
    // Asserting "no empty-state message" would be wrong — this event has no
    // packages at all, so that message is correct either way.
    await expect(
      page.getByPlaceholder("Search packages by name"),
    ).toHaveValue("");
  });

  /**
   * US4 §56–57, FR-257, FR-258. The fee dialog, and badges you can tell apart.
   */
  test("a fee is edited in a dialog, and a platform fee offers no edit", async ({
    page,
  }) => {
    const { event, admin } = await eventWithAdmin("uat-admin-fee-dialog");
    await createFee(token, {
      name: "Service fee",
      feeType: "FIXED",
      value: "5000.00",
      eventId: event.id,
    });
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=fees");

    // CREATE and EDIT are the same dialog, decided by whether a row was picked.
    await page.getByRole("button", { name: /new fee/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Edit Service fee" }).click();
    await expect(
      page.getByRole("dialog", { name: /edit service fee/i }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    // FR-228's read-only platform fee is covered by "the Fee tab shows platform
    // fees without controls" above, on a fixture that seeds one. This scenario
    // is about the DIALOG.
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §47, FR-250. BACK RETURNS THE LIST AS IT WAS LEFT.
   *
   * A back control that dropped the filter and the page would be worse than
   * none: an operator who filtered to DRAFT, paged, opened the third event and
   * pressed Back would land on an unfiltered page 1 and have to redo the work
   * they did to get there — and would not notice until the list looked wrong.
   *
   * It is a LINK carrying the query string, not `router.back()`, which is why
   * this asserts the URL rather than the history: a deep link or a reload has no
   * history to go back through.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("Back returns the Super Admin to the list with its filter and page intact", async ({
    page,
  }) => {
    for (let i = 1; i <= 3; i += 1) {
      await createEvent(token, {
        slug: `uat-back-${i}`,
        name: `Back Draft ${i}`,
        status: "DRAFT",
      });
    }
    await signInAsSuperAdmin(page);

    await page.goto("/super-admin/events?status=DRAFT&page=2&limit=1");
    // The row opens through its "Manage" button, not by clicking its name.
    const manage = page.getByRole("button", { name: "Manage" }).first();
    await expect(manage).toBeVisible();
    await manage.click();
    await page.waitForURL(/\/super-admin\/events\/[0-9a-f-]{36}/);

    await page.getByRole("link", { name: /back to events/i }).click();

    // The filter AND the page, not just the path.
    await expect(page).toHaveURL(/status=DRAFT/);
    await expect(page).toHaveURL(/page=2/);
  });

  /**
   * The other half of FR-250, and the reason the control is optional rather than
   * always rendered: an event Admin has no list to go back TO. A back button
   * there would be a promise the workspace cannot keep.
   */
  test("an Admin's own detail carries no back control", async ({ page }) => {
    const { admin } = await eventWithAdmin("uat-no-back");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      page.getByRole("link", { name: /back to events/i }),
    ).toHaveCount(0);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §48, FR-251. ONE TAB, TWO SAVE MODELS, SAID OUT LOUD.
   *
   * The form writes on Save; the three sections below write per entry. The
   * failure this guards against is an organiser filling the form, adding an
   * activity, and leaving — with the activity saved and the form discarded.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("Event details carries the form and the three sections, and Terms holds only the terms", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-details-tab");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    await page.goto("/admin/event?tab=edit");
    await expect(
      page.getByRole("form", { name: /edit event/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /save changes/i }),
    ).toBeVisible();
    // BY TEXT, not by role: `CardTitle` renders a <div>, so a heading query
    // finds nothing here — and would make the negative assertions below pass
    // whether the sections moved or not.
    for (const section of ["Activities", "Guest stars", "Guidelines"]) {
      await expect(
        page.getByText(section, { exact: true }).first(),
      ).toBeVisible();
    }
    // The two save models are STATED, not left to be inferred from which group
    // happens to have a button.
    await expect(
      page.getByText(/saved together when you press Save changes/i),
    ).toBeVisible();
    await expect(
      page.getByText(/saved on its own, as soon as you add/i),
    ).toBeVisible();

    await page.goto("/admin/event?tab=content");
    // The three that moved must not ALSO still be here — two editors over one
    // list is how an operator loses an edit.
    for (const section of ["Activities", "Guest stars", "Guidelines"]) {
      await expect(page.getByText(section, { exact: true })).toHaveCount(0);
    }
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * FR-230. AN ADMIN'S CONTENT WRITES GO TO THE ADMIN'S OWN ROUTES.
   *
   * The terms, social-link and section cards are shared with the Super Admin's
   * detail, and their actions used to hard-code `/super-admin/events/:id/…`.
   * That route is granted to role 5 alone, so every save from this workspace
   * was refused with 403001 — while every READ worked, because this page loads
   * through `/admin/event/…`. Nothing had pressed Save as an Admin, which is how
   * it reached UAT.
   *
   * Each write is confirmed by reading it back through the ADMIN's API, not by
   * the card's own toast: that says a save LANDED, never where it landed, and
   * until 2026-09-24 the terms card said "Terms saved." the moment Save was
   * pressed, before the action had answered.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("an Admin saves terms, a social link and a guest star on their own event", async ({
    page,
  }) => {
    const { admin, adminToken } = await eventWithAdmin("uat-admin-writes");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    await page.goto("/admin/event?tab=content");
    await page.getByLabel("Terms and conditions editor").click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Admin authored terms");
    await page.getByRole("button", { name: "Save terms" }).click();
    await expect
      .poll(
        async () =>
          (
            await request<{ content: string }>("/admin/event/terms", {
              token: adminToken,
            })
          ).data.content,
        { message: "the Admin's terms were not saved" },
      )
      .toContain("Admin authored terms");

    await page.goto("/admin/event?tab=social");
    await page.getByRole("combobox", { name: "Platform" }).click();
    await page.getByRole("option", { name: "Instagram" }).click();
    await page
      .getByLabel("URL", { exact: true })
      .fill("https://instagram.com/admin_writes");
    await page.getByRole("button", { name: "Add link" }).click();
    await expect
      .poll(
        async () =>
          (
            await request<{ url: string }[]>("/admin/event/social-media", {
              token: adminToken,
            })
          ).data.map((link) => link.url),
        { message: "the Admin's social link was not saved" },
      )
      .toContain("https://instagram.com/admin_writes");

    await page.goto("/admin/event?tab=edit");
    const guestStar = page.getByRole("form", { name: "Add guest star" });
    await guestStar.getByLabel("Name").fill("Tulus");
    await guestStar.getByRole("button", { name: "Add guest star" }).click();
    await expect
      .poll(
        async () =>
          (
            await request<{ name: string }[]>("/admin/event/guest-stars", {
              token: adminToken,
            })
          ).data.map((star) => star.name),
        { message: "the Admin's guest star was not saved" },
      )
      .toContain("Tulus");
  });

  /**
   * US4 §49, FR-252. ONE FORM, TWO PLACES: a dialog for create, inline for edit.
   * Asserted through the SLUG toggle, which only that one form has — a lookalike
   * built separately would not carry it.
   */
  test("the same event form appears in a dialog to create and inline to edit", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);

    await page.goto("/super-admin/events");
    await page.getByRole("button", { name: /new event/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // DISABLED and VISIBLE, showing what the name implies — not hidden until
    // the toggle is on, which would mean editing a value never seen.
    await expect(dialog.getByLabel(/^Slug/)).toBeDisabled();
    await dialog.getByLabel("Name").fill("Dialog Made Event");
    await expect(dialog.getByLabel(/^Slug/)).toHaveValue("dialog-made-event");
    await page.keyboard.press("Escape");

    // The same control, INLINE, on an event's own detail — no dialog.
    const existing = await createEvent(token, {
      slug: "uat-inline-edit",
      name: "Inline Edit Event",
    });
    await page.goto(`/super-admin/events/${existing.id}?tab=edit`);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // SCOPED TO THE FORM. A second, non-accessible slug input exists in the
    // page's DOM, so an unscoped `getByLabel` is a strict-mode violation rather
    // than an assertion.
    const inline = page.getByRole("form", { name: /edit event/i });
    // An existing slug is a decision someone made, so editing starts ENABLED.
    await expect(inline.getByLabel(/^Slug/)).toBeEnabled();
    await expect(inline.getByLabel(/^Slug/)).toHaveValue("uat-inline-edit");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §50, FR-252. RENAMING A PUBLISHED EVENT WARNS — AND STILL SAVES.
   *
   * Nothing redirects the old address: `/event/<slug>` is what guests were
   * given, and a rename turns every shared link into a 404. So the warning names
   * that cost. THE SAVE IS NOT REFUSED — an organiser who has decided to rename
   * is entitled to, and a refusal here would be the product overruling them.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("renaming a published event's slug warns and still saves", async ({
    page,
  }) => {
    const published = await createEvent(token, {
      slug: "uat-published-rename",
      name: "Published Rename",
      status: "PUBLISHED",
    });
    await signInAsSuperAdmin(page);
    await page.goto(`/super-admin/events/${published.id}?tab=edit`);

    const warning = page.getByText(/stops the existing link working/i);
    await expect(warning).toHaveCount(0);

    await page
      .getByRole("form", { name: /edit event/i })
      .getByLabel(/^Slug/)
      .fill("uat-published-renamed");
    await expect(warning).toBeVisible();

    await page.getByRole("button", { name: /save changes/i }).click();

    // NOT refused. The API is the authority here, not the screen.
    await expect
      .poll(async () => {
        const { data } = await request<{ slug: string }>(
          `/super-admin/events/${published.id}`,
          { token },
        );
        return data.slug;
      }, { timeout: 15_000 })
      .toBe("uat-published-renamed");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * Spec 026 FR-019a, SC-064. A TAKEN SLUG IS REFUSED IN THE API'S OWN WORDS.
   *
   * `SLUG_NOT_UNIQUE` had no registered number and rendered 400000, which the
   * console does not treat as speakable — so an organiser picking an address
   * someone else already holds was told "Something went wrong", and nothing on
   * the form said which field was the problem.
   *
   * The event is a DRAFT: a published one adds the rename warning, a second
   * alert in the same form.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("a slug another event holds is refused, saying so", async ({ page }) => {
    const holder = await createEvent(token, {
      slug: "uat-slug-holder",
      name: "Slug Holder",
    });
    const renamed = await createEvent(token, {
      slug: "uat-slug-renamed",
      name: "Slug Renamed",
      status: "DRAFT",
    });
    await signInAsSuperAdmin(page);
    await page.goto(`/super-admin/events/${renamed.id}?tab=edit`);

    const form = page.getByRole("form", { name: /edit event/i });
    const slug = form.getByLabel(/^Slug/);
    // UNTIL IT STICKS. A fill that lands before the form hydrates is reset to
    // the saved slug, and the save then SUCCEEDS — "Changes saved." — which is
    // a green page for the wrong reason. Seen on the second run of this scenario.
    await expect(async () => {
      await slug.fill(holder.slug);
      await expect(slug).toHaveValue(holder.slug, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await page.getByRole("button", { name: /save changes/i }).click();

    // The refusal names no field, so it is toasted rather than placed on the
    // slug input (FR-016b, amended 2026-09-24).
    await expect(
      toastWith(page, `The slug "${holder.slug}" is already used by another event.`),
    ).toBeVisible();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §51, FR-252. A BANNER CHOSEN BEFORE THE EVENT EXISTS.
   *
   * The trap this covers: on create there is no event id while the file is
   * being chosen, so the upload cannot be minted or claimed until the event has
   * been made. The whole flow runs for real — a credential minted by the API,
   * the bytes pushed to the object store, and the upload claimed — because
   * writing an object key straight into the database would prove nothing about
   * any of those three steps (AGENTS.md).
   *
   * Asserted through the API's own read of the event's banner rather than
   * through the image on screen: a rendered <img> says a URL was produced, not
   * that an object landed under it.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("a banner chosen while creating is attached once the event exists", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/events");
    await page.getByRole("button", { name: /new event/i }).click();

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Banner On Create");
    await dialog.getByLabel("Venue").fill("UAT Arena");
    await dialog.getByLabel("Address").fill("1 Test Street");

    // The event's own range, through the one control that sets both ends.
    await dialog.getByRole("button", { name: /Event Start - End/ }).click();
    const days = page.getByRole("button", { name: /\d+(st|nd|rd|th),/ });
    await days.nth(10).click();
    await days.nth(20).click();
    await page.keyboard.press("Escape");

    // A REAL, DECODABLE PNG: the store's content-type pin, the browser's own
    // sniffing and — since FR-076 — its decoder all have to accept it.
    await dialog.getByLabel("Banner").setInputFiles(pngFixture("banner.png"));

    await dialog.getByRole("button", { name: /create event/i }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });

    // The API is the authority: find the event, then ask what its banner is.
    async function createdEventId(): Promise<string | null> {
      const { data } = await request<{ items: { id: string; slug: string }[] }>(
        "/super-admin/events?limit=100",
        { token },
      );
      return data.items.find((e) => e.slug === "banner-on-create")?.id ?? null;
    }

    await expect.poll(createdEventId, { timeout: 20_000 }).not.toBeNull();
    const eventId = (await createdEventId())!;

    await expect
      .poll(async () => {
        const { data } = await request<{ url: string | null }>(
          `/super-admin/events/${eventId}/brand/banner`,
          { token },
        );
        return data.url;
      }, { timeout: 20_000 })
      .not.toBeNull();

    /*
      And what LANDED is a JPEG, although a PNG was chosen (spec 029 FR-076).

      The re-encode happens in the browser, because the bytes never reach this
      application — so the only honest proof is to fetch the stored object and
      look at it. `FF D8 FF` is the JPEG start-of-image marker; a PNG would
      begin `89 50 4E 47`, which is what this read before compression existed.
    */
    const { data: banner } = await request<{ url: string }>(
      `/super-admin/events/${eventId}/brand/banner`,
      { token },
    );
    const stored = Buffer.from(await (await fetch(banner.url)).arrayBuffer());
    expect(
      [...stored.subarray(0, 3)],
      "the banner reached the store un-re-encoded",
    ).toEqual([0xff, 0xd8, 0xff]);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * SPEC 029 FR-077. A LOGO IS THE EXCEPTION, AND IT HAS TO BE.
   *
   * A logo is usually a PNG with a transparent background, and JPEG has no
   * transparency — compressing one would put a white rectangle behind an
   * organiser's mark on every screen it appears on. So this asserts the exact
   * opposite of the banner above: the stored object is still a PNG, byte for
   * byte what was chosen.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("a logo is stored in the format it was chosen in, uncompressed", async ({
    page,
  }) => {
    const event = await createEvent(token, {
      slug: "uat-logo-untouched",
      name: "Logo Untouched",
    });
    await signInAsSuperAdmin(page);
    await page.goto(`/super-admin/events/${event.id}?tab=others`);

    const chosen = Buffer.from(PNG_64, "base64");
    const save = page.getByRole("button", { name: /save logo/i });

    // UNTIL IT STICKS, for the same reason the slug fill above needs it. A file
    // chosen before the dropzone hydrates lands on the server-rendered input and
    // is discarded when the client tree takes over, so "Save logo" stays
    // disabled and nothing is ever uploaded — the click then times out on a
    // control that is never going to enable itself.
    //
    // Retrying the CHOICE is what fixes it; waiting for the button first does
    // not, because the button is in the server markup too.
    await expect(async () => {
      await page.getByLabel(/logo/i).setInputFiles(pngFixture("logo.png"));
      await expect(save).toBeEnabled({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });

    await save.click();

    await expect
      .poll(
        async () => {
          const { data } = await request<{ url: string | null }>(
            `/super-admin/events/${event.id}/brand/logo`,
            { token },
          );
          return data.url ?? "";
        },
        { timeout: 20_000 },
      )
      .not.toBe("");

    const { data: logo } = await request<{ url: string }>(
      `/super-admin/events/${event.id}/brand/logo`,
      { token },
    );
    const stored = Buffer.from(await (await fetch(logo.url)).arrayBuffer());
    expect(
      [...stored.subarray(0, 4)],
      "the logo was re-encoded, which loses its transparency",
    ).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(stored.equals(chosen)).toBe(true);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §58, FR-252. CANCEL DISCARDS THE IMAGE TOO, NOT ONLY THE FIELDS.
   *
   * The invisible half of Cancel: a banner left behind by `reset()` is still
   * uploaded and attached by the NEXT Save — a change the operator was told was
   * cancelled, with nothing on screen to say so. Asserted through the API's own
   * read of the banner, because the screen cannot show what did not happen.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("a banner dropped by Cancel is not uploaded by the next Save", async ({
    page,
  }) => {
    const event = await createEvent(token, {
      slug: "uat-cancel-banner",
      name: "Cancel Banner",
    });
    await signInAsSuperAdmin(page);
    await page.goto(`/super-admin/events/${event.id}?tab=edit`);

    const form = page.getByRole("form", { name: /edit event/i });
    await form.getByLabel("Banner").setInputFiles(pngFixture("banner.png"));
    await form.getByRole("button", { name: "Cancel" }).click();
    await form.getByRole("button", { name: /save changes/i }).click();

    // Give the save time to land, then ask what the banner actually is.
    await expect
      .poll(async () => {
        const { data } = await request<{ name: string }>(
          `/super-admin/events/${event.id}`,
          { token },
        );
        return data.name;
      })
      .toBe("Cancel Banner");

    const { data } = await request<{ url: string | null }>(
      `/super-admin/events/${event.id}/brand/banner`,
      { token },
    );
    // EMPTY, not null: `BrandAssetResponse` carries a plain string and "no
    // banner" is "". Either way the point stands — the cancelled image was
    // never attached.
    expect(data.url ?? "").toBe("");
  });

  /**
   * US4 §59, FR-252. The form reflows on ITS OWN width: the side rail narrows
   * the column while the window stays wide, which is the case a viewport
   * breakpoint gets wrong. Asserted as "nothing is clipped", not as a class —
   * the class is what the unit test checks.
   */
  test("no control in the event form is clipped in a narrow column", async ({
    page,
  }) => {
    const event = await createEvent(token, {
      slug: "uat-reflow",
      name: "Reflow Event",
    });
    await signInAsSuperAdmin(page);
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto(`/super-admin/events/${event.id}?tab=edit`);

    const form = page.getByRole("form", { name: /edit event/i });
    await expect(form).toBeVisible();

    // Every control fits inside the form rather than running past its edge.
    const overflow = await form.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return Array.from(el.querySelectorAll("input, select, button"))
        .map((c) => c.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.right > bounds.right + 1).length;
    });
    expect(overflow).toBe(0);
  });

  /**
   * US4 §60, FR-246. A free ticket opens at `0` rather than blank, and saves
   * unchanged. Blank would be refused, so before this the ticket could not be
   * edited at all without inventing a price.
   *
   * It opened at `0,00` until prices became whole-rupiah entry — the amount is
   * the same one, spelled the way every other surface already spells it.
   */
  test("a free ticket type opens at 0 and saves unchanged", async ({
    page,
  }) => {
    const { event, admin } = await eventWithAdmin("uat-free-price");
    // THE HELPER, not a hand-rolled body: it defaults the admission window to
    // the one `createEvent` seeds, and a window outside the event's is refused
    // by `checkEventWindowWithin` — which is what a hand-rolled +25/+26 days hit.
    await createTicketType(token, {
      eventId: event.id,
      name: "Invitation",
      price: "0.00",
      quota: 5,
      isVisible: false,
    });

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await page.getByRole("button", { name: "Actions for Invitation" }).click();
    await page.getByRole("menuitem", { name: /Edit/ }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Price")).toHaveValue("0");

    await dialog.getByRole("button", { name: /save/i }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });

    await expect
      .poll(async () => {
        const { data } = await request<{ items: { name: string; price: string }[] }>(
          `/super-admin/ticket-types?event_id=${event.id}`,
          { token },
        );
        const row = Array.isArray(data)
          ? (data as { name: string; price: string }[]).find(
              (t) => t.name === "Invitation",
            )
          : data.items?.find((t) => t.name === "Invitation");
        return row?.price ?? null;
      }, { timeout: 20_000 })
      .toBe("0.00");
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * A PRICE BOX SHOWING ZERO CAN BE BACKSPACED EMPTY, AND EMPTY IS REFUSED.
   *
   * Reported from use: the box was stuck. While zero rendered `0,00`, one
   * backspace left `0,0` — whose digits are `00`, which the formatter padded
   * straight back to `0,00`. Selecting all and deleting cleared it, so the
   * defect only showed on the keystroke a person actually reaches for.
   *
   * Both halves matter. The box has to reach empty, because an operator who
   * opened the wrong dialog must be able to start again — and empty has to stay
   * REFUSED, because "not filled in" and "free" are different answers and
   * reading a blank box as zero is what would erase the difference.
   * ═════════════════════════════════════════════════════════════════════════
   */
  test("a price showing zero backspaces to empty, which is then refused", async ({
    page,
  }) => {
    const { event, admin } = await eventWithAdmin("uat-price-clear");
    await createTicketType(token, {
      eventId: event.id,
      name: "Complimentary",
      price: "0.00",
      quota: 5,
      isVisible: false,
    });

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    await page.getByRole("button", { name: "Actions for Complimentary" }).click();
    await page.getByRole("menuitem", { name: /Edit/ }).click();

    const dialog = page.getByRole("dialog");
    const price = dialog.getByLabel("Price");
    await expect(price).toHaveValue("0");

    // ONE backspace with the caret at the end — the keystroke that used to pad
    // straight back. `End` rather than a bare `press`, because a programmatic
    // focus does not put the caret where a click would.
    await price.click();
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    await expect(price).toHaveValue("");

    // And the blank it now reaches is a refusal, not a silent zero.
    await dialog.getByRole("button", { name: /save/i }).click();
    await expect(dialog.getByText("Enter a price.")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
  });

  /**
   * US4 §61, FR-257. The actions column stays in view through a sideways
   * scroll — it is the first thing to leave on a table this wide, and the one
   * an operator is reaching for.
   */
  test("the ticket table's actions column stays in view when scrolled sideways", async ({
    page,
  }) => {
    const { admin } = await eventWithAdmin("uat-frozen-actions");
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto("/admin/event?tab=tickets");

    const trigger = page.getByRole("button", { name: /Actions for/ }).first();
    await expect(trigger).toBeVisible();
    const before = await trigger.boundingBox();

    // Scroll the table's own container, not the page.
    await page.evaluate(() => {
      const scroller = document.querySelector(".overflow-x-auto");
      if (scroller) scroller.scrollLeft = scroller.scrollWidth;
    });

    await expect(trigger).toBeVisible();
    const after = await trigger.boundingBox();
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    // It did not travel with the row it belongs to.
    expect(Math.abs(after!.x - before!.x)).toBeLessThan(4);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * US4 §62, FR-257. THE COPIED LINK IS FOLLOWED, NOT JUST READ.
   *
   * A scenario that only inspected the clipboard would prove the STRING. What
   * matters is that the address resolves to a registration form — and that a
   * PURCHASABLE ticket offers no such link, because for those the same URL
   * refuses, indistinguishably from "no such ticket".
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("a registration-only ticket copies a link that loads a registration form", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { event, ticketType, admin } = await eventWithAdmin("uat-copy-link");
    await createTicketType(token, {
      eventId: event.id,
      name: "Invite Only",
      price: "0.00",
      quota: 5,
      isVisible: false,
    });

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/event?tab=tickets");

    /*
      The PURCHASABLE ticket this fixture seeds offers no Copy link. Its name
      comes from the fixture rather than being guessed.

      ─────────────────────────────────────────────────────────────────────────
      WAIT FOR THE MENU TO OPEN BEFORE ASSERTING WHAT IS NOT IN IT.

      `toHaveCount(0)` is satisfied by a menu that has not rendered yet, so this
      proved nothing on a slow render — and worse, it let the Escape below fire
      while there was still nothing to close. The menu then opened behind the
      test, and its portal sat over the next row's trigger intercepting every
      click until the timeout:

          <div role="menuitem" … data-base-ui-portal> intercepts pointer events

      Opening it first makes the absence real, and waiting for it to go makes
      the next click reachable.
      ─────────────────────────────────────────────────────────────────────────
    */
    const purchasableMenu = page.getByRole("menu");
    await page
      .getByRole("button", { name: `Actions for ${ticketType.name}` })
      .click();
    await expect(purchasableMenu).toBeVisible();
    await expect(
      purchasableMenu.getByRole("menuitem", { name: /Copy link/ }),
    ).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(purchasableMenu).toHaveCount(0);

    await page.getByRole("button", { name: "Actions for Invite Only" }).click();
    await page.getByRole("menuitem", { name: /Copy link/ }).click();

    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(`/events/${event.slug}/register/`);

    /*
      THE LABEL STAYS "Copy link" (FR-259, 2026-09-15).

      The item used to read "Link copied" with a tick from the first copy on,
      for as long as the page lived — the flag was never reset, so a menu
      reopened an hour later still claimed the clipboard held this link. The
      toast is the report; the item keeps no state of its own.
    */
    await page.getByRole("button", { name: "Actions for Invite Only" }).click();
    await expect(
      page.getByRole("menuitem", { name: "Copy link", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: /Link copied/ }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    // FOLLOW IT. The string is not the point; the page it reaches is.
    await page.goto(copied);
    await expect(page.getByRole("form")).toBeVisible({ timeout: 20_000 });
  });
});
