import { expect, test } from "@playwright/test";

import { adminLogin, createSellableEvent } from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity, config } from "../support/env";
import { AdminConsole, GuestJourney } from "../support/journey";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("dead-ends"));

/**
 * The screens nobody plans to reach.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A dead end is where a visitor is most likely to leave, so it is the last
 * place a product can afford to look broken. Until these screens existed, a
 * mistyped address got the framework's built-in 404 — black text on white, no
 * header, no footer, no way back — which reads as a server with nothing on it
 * rather than as this site saying "not here".
 *
 * Each scenario asserts the two things that make a dead end survivable: the
 * visitor can still tell whose site they are on, and there is somewhere to go.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

test.describe("Dead ends keep their chrome and offer a way out", () => {
  test("an address matching no route answers 404 inside the site's chrome", async ({
    page,
  }) => {
    await createSellableEvent(token, {
      slug: "uat-404-listed",
      name: "Still On Sale",
    });

    const response = await page.goto("/definitely-not-a-page");

    // The status matters as much as the pixels: a 404 answered as 200 is a page
    // search engines will index and keep sending people to.
    expect(response?.status()).toBe(404);

    await expect(
      page.getByRole("heading", { name: /doesn't exist/i }),
    ).toBeVisible();

    /*
      NO site chrome here, as of 2026-09-03 — and the absence is the assertion.

      This page used to carry the header and footer so a mistyped URL still
      looked like this site. It is now the last resort for addresses belonging
      to NO area, staff paths included, and wrapping those in the guest site's
      chrome asserts they are part of the guest journey. Each area supplies its
      own instead.

      What a dead end still owes the visitor is a way OUT, which is asserted
      immediately below and is the part that must never regress.
    */
    await expect(page.getByRole("img", { name: "JIVE" })).toHaveCount(0);
    await expect(page.getByText(/All rights reserved/i)).toHaveCount(0);

    // And a way out that actually goes somewhere — straight there, without
    // bouncing through `/` (FR-026b, SC-005c).
    const browse = page.getByRole("link", { name: "Browse events" });
    await expect(browse).toHaveAttribute("href", "/events");
    await browse.click();
    await expect(page).toHaveURL(/\/events$/);
    await expect(page.getByText("Still On Sale")).toBeVisible();
  });

  test("every link meaning 'the event list' goes straight there, no redirect hop", async ({
    page,
  }) => {
    await createSellableEvent(token, {
      slug: "uat-listing-address",
      name: "Listed Event",
    });

    // `/` still works for a bookmark or a typed address...
    const root = await page.goto("/");
    await expect(page).toHaveURL(/\/events$/);
    await expect(page.getByText("Listed Event")).toBeVisible();

    // ...**temporarily**, so `/` stays reclaimable (FR-026b). This is assertable
    // only because the redirect is declared in next.config: a server-component
    // `redirect()` answers 200 with a client-side instruction — the mechanism
    // SC-039 records for the order-step redirects — and a 200 can express
    // neither 307 nor 308. A permanent redirect is cached by browsers and
    // crawlers for effectively ever, so the distinction is worth a real status.
    const hop = root?.request().redirectedFrom();
    expect(hop, "expected `/` to answer a real redirect").not.toBeNull();
    expect((await hop!.response())?.status()).toBe(307);

    // ...and nothing in the application routinely traverses it.
    //
    // The logo used to be checked here too, on the reasoning that it means
    // "home" and home is the listing. It is no longer a link at all
    // (2026-09-03), so the nav tab is the only thing left that means it.
    await expect(
      page.getByRole("link", { name: "Events" }).first(),
    ).toHaveAttribute("href", "/events");
  });

  test("an event that does not exist is a dead end, not an empty journey", async ({
    page,
  }) => {
    await createSellableEvent(token, {
      slug: "uat-404-real-event",
      name: "A Real Event",
    });

    // A generous navigation budget, and not because the page is slow: run this
    // spec alone and this is the first test to touch a `/events/[slug]` route,
    // so the development server compiles the whole journey subtree on this
    // request. Measured at ~36s cold on a developer machine, against a 30s
    // default. In a full-suite run an earlier spec has already warmed it.
    await page.goto("/events/no-such-event-anywhere", { timeout: 90_000 });

    await expect(
      page.getByRole("heading", { name: /couldn't find that event/i }),
    ).toBeVisible();

    // The purchase journey's chrome must NOT be drawn around an event that does
    // not exist: a progress rail implies there is something to progress through.
    await expect(
      page.getByRole("navigation", { name: "Checkout progress" }),
    ).toHaveCount(0);

    // Site chrome survives — it belongs to the site, not to the event.
    // The mark, not a link: the logo stopped being one on 2026-09-03. What this
    // scenario is about is unchanged — a dead end still says whose site it is —
    // and the way OUT is asserted separately, just below.
    await expect(page.getByRole("img", { name: "JIVE" })).toBeVisible();

    await page.getByRole("link", { name: "Browse events" }).click();
    await expect(page.getByText("A Real Event")).toBeVisible();
  });

  test("a console record that does not exist keeps the admin's navigation", async ({
    page,
  }) => {
    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    // Well-formed but absent: a malformed id is a different failure, and this
    // scenario is about the record being gone rather than the link being junk.
    await page.goto("/super-admin/events/00000000-0000-0000-0000-000000000000");

    await expect(
      page.getByRole("heading", { name: /couldn't find that record/i }),
    ).toBeVisible();

    // An admin who lands here is mid-task: the console navigation stays, so the
    // way back is one click rather than a return to the guest site.
    await expect(
      page.getByRole("navigation").getByRole("link", { name: "Orders" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Back to events" }).click();
    await expect(page).toHaveURL(/\/super-admin\/events$/);
  });

  /**
   * An order that does not exist (frontend-architecture-refactor FR-026c).
   *
   * Both order screens rendered an inline "we could not find an order with that
   * number" panel of their own. Now they raise, so the visitor gets the site's
   * one dead-end screen — inside the event's chrome, because the event is real
   * and only the order is not.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The **status stays 200 here, and that is a framework constraint rather than
   * an oversight.** By the time this page can know the order is missing, the
   * journey layout above it has already resolved and its shell has been
   * flushed, so nothing can still set a response code. Three ways of raising it
   * earlier were built and measured — from the page, from `generateMetadata`,
   * and with the route's own loading boundary removed — and all three answered
   * 200. A dead end raised by a LAYOUT still answers 404, which is why the
   * missing-event scenario above asserts one.
   *
   * So what is asserted here is what a visitor and a support agent actually
   * get: one screen, the right chrome, a way back. See spec FR-026c.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("an order that does not exist is a dead end inside the event's chrome", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-404-order",
      name: "Order Dead End",
    });

    await page.goto(`/events/${event.slug}/orders/ORD-20260101-DEADBEEF`, {
      timeout: 90_000,
    });

    await expect(
      page.getByRole("heading", { name: /couldn't find that order/i }),
    ).toBeVisible();

    // And none of the order screen it replaced: no forms, no summary panel.
    await expect(page.getByRole("form")).toHaveCount(0);

    // Raised from inside the journey, so the event's own chrome frames it and
    // the way out leads back to the event rather than to the site root.
    //
    // The header says WHOSE EVENT this is: the order is missing but the event
    // is real, so the header carries the event's mark (spec 031 FR-004), which
    // for an event with no logo is the icon beside its name (FR-007). The way
    // OUT is asserted separately, just below.
    //
    // This asserted the platform mark until 2026-09-24, and that only ever
    // passed by racing the header. The mark is resolved in the browser: the
    // platform mark is server-rendered and replaced once the brand read lands.
    // Asserted before the read landed, it passed; once the read got quicker,
    // it failed in a full run. Measured: after the read lands the platform mark
    // is gone every time, and it is visible only while the read is held back.
    // So assert the SETTLED header, which auto-retry waits for (guest-purchase's
    // "an event with no logo shows the icon mark and its name" asserts the same).
    const banner = page.getByRole("banner");
    await expect(banner.getByText(event.name)).toBeVisible();
    await expect(page.getByRole("img", { name: "JIVE" })).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /back to the event/i }),
    ).toHaveAttribute("href", `/events/${event.slug}`);
  });

  test("a confirmation for an order that does not exist is the same dead end", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-404-confirmation",
      name: "Confirmation Dead End",
    });

    // The second copy of the same mistake: the confirmation screen carried its
    // own `OrderUnavailable`, so fixing one page would have left the other
    // rendering a different screen for the same address shape.
    await page.goto(
      `/events/${event.slug}/orders/ORD-20260101-DEADBEEF/success`,
      { timeout: 90_000 },
    );

    await expect(
      page.getByRole("heading", { name: /couldn't find that order/i }),
    ).toBeVisible();
  });

  /**
   * An order opened under an event that does not own it (spec 007 FR-013).
   *
   * Still not forwarded to the event that does own it — forwarding would turn a
   * wrong address into a working one. What changes is that it is now *raised*
   * rather than rendered inline, so it answers 404 like every other dead end.
   */
  test("an order opened under the wrong event is raised, not rendered", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-404-wrong-event-owner",
      ticketName: "Regular",
      quota: 5,
    });
    const { event: other } = await createSellableEvent(token, {
      slug: "uat-404-wrong-event-other",
      name: "Somebody Else's Event",
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    await page.goto(`/events/${other.slug}/orders/${orderNumber}`, {
      timeout: 90_000,
    });

    await expect(
      page.getByRole("heading", { name: /couldn't find that order/i }),
    ).toBeVisible();
    // Nothing of the order leaks — the owning event's name least of all, which
    // alone would say which event it belongs to.
    await expect(page.getByText(orderNumber)).toHaveCount(0);
    // And it stays where it was told to go: no forward to the owning event.
    await expect(page).toHaveURL(new RegExp(`/events/${other.slug}/orders/`));
  });

  /**
   * The other half of FR-026c, and the one a careless fix breaks: a read that
   * FAILED is not a subject that is MISSING. Answering 404 for an outage tells
   * a crawler the page is permanently gone and tells the guest to stop trying.
   */
  test("a failed read is an error state, not a 404", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-order-read-failure",
      ticketName: "Regular",
      quota: 5,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    // The API answering 500 for this one order: an outage, not an absence.
    await page.route(`**/ticket/order/${orderNumber}`, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ code: 500000, message: "Upstream is down." }),
      }),
    );

    const response = await page.goto(
      `/events/${event.slug}/orders/${orderNumber}`,
      { timeout: 90_000 },
    );

    expect(response?.status()).not.toBe(404);
    await expect(
      page.getByRole("heading", { name: /couldn't find that order/i }),
    ).toHaveCount(0);
  });
});
