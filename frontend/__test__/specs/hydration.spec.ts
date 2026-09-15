import { expect, test, type Page, type Request } from "@playwright/test";

import {
  adminLogin,
  bookAsAnotherGuest,
  createSellableEvent,
  isoDaysFromNow,
  publicTicketTypes,
  updateTicketTypeWindow,
} from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity, config } from "../support/env";
import { AdminConsole, GuestJourney } from "../support/journey";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("hydration"));

/**
 * The server pays for the first read; the browser pays for none of it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Spec 023 FR-005r moves the visitor's live reads into the server's fetch and
 * dehydrates them into the query cache the page ships with. Two things have to
 * be true for that to be worth doing, and neither is visible by reading the
 * code:
 *
 *   1. A cold load issues NO browser request for data the server just rendered
 *      (SC-048). Get the freshness window wrong — leave `staleTime` at zero —
 *      and every hydrated query is stale on arrival, the browser re-requests it
 *      on mount, and the cold load quietly fetches everything twice. Nothing
 *      fails; it just costs double.
 *
 *   2. The renewal that replaces it goes to THIS application, never to the
 *      ticketing API (SC-001 stays at zero).
 *
 * Both are counted here from the browser's own network activity rather than
 * inferred from configuration.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/** Every request the page makes, from the moment recording starts. */
function recordRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request: Request) => seen.push(request.url()));
  return seen;
}

const apiOrigin = new URL(config.apiRootURL).origin;

test.describe("Hydrated reads arrive with the page", () => {
  test("a cold event listing issues no browser request for the rows", async ({
    page,
  }) => {
    await createSellableEvent(token, {
      slug: "uat-hydration-listing",
      name: "Hydrated Listing",
    });

    const requests = recordRequests(page);
    await page.goto("/events");
    await expect(page.getByText("Hydrated Listing")).toBeVisible();

    // The rows are in the dehydrated cache the page shipped with. A request to
    // our own /api/events on first paint means the entry was stale on arrival.
    expect(requests.filter((url) => url.includes("/api/events"))).toEqual([]);
    // And FR-001 holds, as it must on every route.
    expect(requests.filter((url) => url.startsWith(apiOrigin))).toEqual([]);
  });

  test("a cold ticket selection issues no browser request for quota", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-hydration-tickets",
      ticketName: "Regular",
      quota: 5,
    });

    const requests = recordRequests(page);
    await page.goto(`/events/${event.slug}/tickets`);
    // The row itself is the evidence the ticket types hydrated: it is built
    // from them. The remaining-quota line shows only once a row is unavailable,
    // so asserting it here would assert the opposite of what this seeds.
    await expect(page.getByRole("heading", { name: "Regular" })).toBeVisible();
    await expect(page.getByRole("button", { name: /add regular/i })).toBeEnabled();

    const own = requests.filter(
      (url) =>
        url.includes("/api/events/") &&
        (url.includes("/ticket-types") || url.includes("/packages")),
    );
    expect(own).toEqual([]);
    expect(requests.filter((url) => url.startsWith(apiOrigin))).toEqual([]);
  });

  /**
   * The gender master list, which is the one read that does NOT arrive with the
   * page (frontend-architecture-refactor FR-005a-ii).
   *
   * It is fetched by the browser once and held for the session: seeding it
   * would pay a server round trip on every navigation that renders a form, for
   * a list that cannot have changed since the last one. The cost is a loading
   * state the first time, and this asserts both halves — one request, and never
   * a second.
   */
  test("the gender list is fetched once per session and then never again", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-hydration-genders",
      ticketName: "Regular",
      quota: 5,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);

    // Recording starts once the selection is made, so what is counted is the
    // holder-forms load alone. The order is created through the real journey,
    // never written into the database (Constitution Principle VIII).
    const requests = recordRequests(page);
    await guest.agreeToTermsAndBook();

    const select = page.getByRole("combobox").first();
    await expect(select).toBeVisible();
    // The list has arrived: the trigger is no longer showing its loading state.
    await expect(select).not.toHaveAttribute("data-loading", "");

    // Exactly one request, and to this application rather than the API.
    const forGenders = requests.filter((url) =>
      url.includes("/api/ticket/genders"),
    );
    expect(forGenders).toHaveLength(1);
    expect(requests.filter((url) => url.startsWith(apiOrigin))).toEqual([]);

    // Leaving the screen and coming back costs nothing: the entry is master
    // data and does not go stale within a session (FR-005t). Both hops are
    // client-side, which is the case a guest actually makes — a full reload
    // starts a new document and a new cache, and would prove nothing here.
    //
    // History navigation rather than a link. This used to click the JIVE logo,
    // which stopped being a link on 2026-09-03; there is now no client-side
    // link to the listing anywhere inside a booking journey, since SiteNav
    // hides itself here. Back/forward is what a guest actually presses anyway.
    const formsUrl = page.url();
    // A sentinel on the window, so "client-side" is PROVEN rather than assumed.
    // The old version took it on faith that a <Link> was soft-navigating; if
    // either hop started a new document this value would be gone, and the whole
    // scenario would be measuring a cold cache and calling it a warm one.
    await page.evaluate(() => {
      (window as unknown as { __sameDocument?: boolean }).__sameDocument = true;
    });

    await page.goBack();
    await page.waitForURL(/\/tickets$/);
    await page.goForward();
    await page.waitForURL(formsUrl);

    expect(
      await page.evaluate(
        () => (window as unknown as { __sameDocument?: boolean }).__sameDocument,
      ),
      "both hops must be client-side; a new document invalidates this scenario",
    ).toBe(true);

    await expect(page.getByRole("combobox").first()).toBeVisible();
    expect(
      requests.filter((url) => url.includes("/api/ticket/genders")),
    ).toHaveLength(1);
  });
});

/**
 * The other half of the bargain (frontend-architecture-refactor SC-049).
 *
 * Hydration removes the browser's first request; the window-focus refresh is
 * what stops that becoming a page frozen at the moment it loaded. Both halves
 * are one setting — TanStack refetches on focus only when the entry is already
 * stale — so this is also the test that would catch someone "tidying"
 * `staleTime` to `Infinity` and silently switching the refresh off.
 */
test.describe("A refreshed page catches up without a navigation", () => {
  test("returning to a backgrounded tab refreshes quota, and says when it is gone", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-focus-refetch",
      ticketName: "Regular",
      quota: 2,
    });

    await page.goto(`/events/${event.slug}/tickets`);
    const add = page.getByRole("button", { name: /add regular/i });
    await expect(add).toBeEnabled();

    // The seats go, through the real API — which is also what invalidates the
    // cache, so arranging it any other way would make the setup lie
    // (Constitution Principle VIII).
    //
    // An admin selling them down rather than another guest booking them, and
    // the reason is this suite's own configuration: `BOOKING_HOLD` is 30
    // seconds here, which is SHORTER than the freshness window this test has to
    // outlast. A hold would expire during the wait, the seats would come back,
    // and the failure would read as a broken refetch. `quota` is remaining
    // quota, so zero is sold out.
    await updateTicketTypeWindow(token, ticketType.id, {
      eventId: event.id,
      name: ticketType.name,
      price: "150000.00",
      quota: 0,
      salesStart: isoDaysFromNow(-1),
      salesEnd: isoDaysFromNow(29),
    });

    // The arrangement itself, asserted before the thing it sets up: if the
    // seats were not actually taken, the refresh below has nothing to notice
    // and the failure would read as a broken refetch.
    const [afterBooking] = await publicTicketTypes(event.slug);
    expect(afterBooking.quota_remaining).toBe(0);

    const requests = recordRequests(page);

    // Past the freshness window. Waited rather than mocked: the window and the
    // focus refetch are the same setting, and a test that skipped the wait
    // would pass with the refresh switched off.
    await page.waitForTimeout(31_000);

    // What backgrounding and returning to a tab looks like to the browser.
    //
    // Three details, each of which silently produces no refetch if missed:
    // the library refetches on the TRANSITION back to visible, so the page has
    // to go hidden first; `visibilityState` is read-only, hence the
    // redefinition; and the listener sits on WINDOW, so an event dispatched at
    // `document` without `bubbles` never reaches it.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
      window.dispatchEvent(new Event("visibilitychange"));
    });

    // The refresh happened at all, and through this application's own handler
    // rather than the API. Asserted first: if it did not fire, the screen
    // assertion below would blame the rendering for a request that never went.
    const refresh = await page.waitForResponse(
      (response) => response.url().includes("/ticket-types"),
      { timeout: 15_000 },
    );
    expect(
      refresh.status(),
      `refetch answered ${refresh.status()}: ${await refresh.text()}`,
    ).toBe(200);
    expect(requests.filter((url) => url.startsWith(apiOrigin))).toEqual([]);

    // The figure catches up, and the screen SAYS so rather than leaving a
    // button that would be refused (FR-005u).
    await expect(page.getByText(/sold out/i)).toBeVisible({ timeout: 15_000 });
    await expect(add).toBeDisabled();
  });
});

/**
 * The admin half, added 2026-08-27 with `main`'s per-status sold breakdown.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The event-detail screen is the first ADMIN screen to hydrate, and the first
 * anywhere where hydration meets an open form (FR-005r-ii). Its inventory moves
 * because *guests* act, so it must renew without a navigation; its editable
 * record moves only because this admin acts, so it stays a prop and no refetch
 * can land on top of what they are typing.
 *
 * The second scenario is the one that could not exist before: the quota field is
 * written ABSOLUTELY — it replaces remaining quota rather than being decremented
 * by sales — so an admin who reads a figure, computes a new allocation from it
 * and submits after guests have taken seats writes a number derived from a value
 * that moved. FR-005u's "state it when the new value invalidates the screen"
 * was written for guests; FR-005u-i extends it to exactly this case.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("The admin event detail hydrates its inventory", () => {
  test("a cold event detail issues no browser request for its rows", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-hydration-admin-detail",
      name: "Admin Detail Hydration",
      quota: 20,
    });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);

    const requests = recordRequests(page);
    // THE TICKETS TAB, explicitly. The detail page is tabs since FR-230 and
    // opens on Event details; the table this scenario is about is not rendered
    // there at all, and a retired tab id (`inventory`, split in two by FR-256)
    // lands there silently rather than erroring.
    await admin.openEvent(event.id, "tickets");

    // The rows are there in the first paint — the server prefetched both lists
    // and dehydrated them into the page (FR-005r-ii).
    //
    // The sold buckets are NO LONGER part of that assertion: FR-236 moved them
    // into the row's expanded detail, which renders on demand. What proves
    // hydration is that the ROW arrived with its figures, and the request log
    // below is what proves nothing was fetched twice.
    await expect(page.getByRole("row").filter({ hasText: "Regular" })).toBeVisible();
    await expect(admin.remainingQuotaOf("Regular")).toHaveText(/\d+/);

    // Nothing was fetched twice, and nothing went to the ticketing API. The
    // 30-second window (FR-005t) is what makes the first of these true: at
    // `staleTime: 0` every hydrated query is stale on arrival.
    expect(
      requests.filter((url) => url.includes("/api/super-admin/events/")),
      "the browser re-requested data the server had just rendered",
    ).toEqual([]);
    expect(requests.filter((url) => url.startsWith(apiOrigin))).toEqual([]);
  });

  test("each inventory handler refuses a caller with no session", async ({
    request,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-hydration-admin-401",
      quota: 5,
    });

    // Both, not one: hydration must not become a way to read admin data without
    // a session, and a handler that was missed is a handler that leaks
    // (FR-005r-i).
    for (const list of ["ticket-types", "packages"]) {
      const response = await request.get(
        `${config.frontendURL}/api/super-admin/events/${event.id}/${list}`,
      );
      expect(response.status(), `/api/super-admin/events/[id]/${list}`).toBe(401);
      expect(await response.text()).not.toContain("sold_by_status");
    }
  });
});

test.describe("A figure that moves under an open form says so", () => {
  test("a refetch states the change on the row and keeps the typed input", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-open-form-refetch",
      name: "Open Form Refetch",
      quota: 40,
    });

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    // THE TICKETS TAB, explicitly: the detail page opens on Event details since
    // FR-230, and the row this scenario edits is not rendered there. FR-256
    // retired `inventory`, which used to name this tab.
    await admin.openEvent(event.id, "tickets");

    // Open that row's editor and type a new allocation, computed from the 40
    // showing on screen. Deliberately NOT submitted — this scenario is about
    // what happens to a draft, not about the write.
    //
    // The editor is a DIALOG since FR-236, rather than a card expanding in
    // place. The draft it holds is the same draft. Opening it goes through the
    // row's actions MENU, which is where FR-257 froze the row's controls.
    const rowActions = await admin.openRowActions(
      page.getByRole("row").filter({ hasText: "Regular" }),
    );
    await rowActions.getByRole("menuitem", { name: /^edit/i }).click();
    const quota = page.getByLabel(/quota/i).first();
    await quota.fill("50");

    // Guests take seats while the form sits open. Through the real API, which
    // is also what invalidates the cached admin lists — writing status into the
    // database would skip that and make the arrangement lie.
    await bookAsAnotherGuest(event.id, ticketType.id, 8);

    // Asserted before the thing it sets up: if the seats were not taken, the
    // refresh below has nothing to notice and the failure would read as a
    // broken refetch rather than a broken arrangement.
    const [afterBooking] = await publicTicketTypes(event.slug);
    expect(afterBooking.quota_remaining).toBe(32);

    // Past the freshness window, then backgrounded and returned to. Same three
    // details as the guest scenario above: hidden first, `visibilityState`
    // redefined, event dispatched at WINDOW.
    await page.waitForTimeout(31_000);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
      window.dispatchEvent(new Event("visibilitychange"));
    });

    // THE REGRESSION. Against the unfixed code the row refreshes in silence:
    // the figure slides from 40 to 32 with nothing said, and the 50 in the box
    // is now an absolute write computed from a number that no longer exists.
    await expect(
      page.getByText(/berubah|changed|updated/i).first(),
      "the row refreshed without saying the quota had moved (FR-005u-i)",
    ).toBeVisible({ timeout: 20_000 });

    // The draft survives the refresh. The query owns the displayed figures, the
    // form owns the input, and a refetch discards neither.
    await expect(quota).toHaveValue("50");
  });
});
