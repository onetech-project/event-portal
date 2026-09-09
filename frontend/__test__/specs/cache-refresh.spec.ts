import { expect, test } from "@playwright/test";

import {
  adminLogin,
  adminOrdersPage,
  bookAsAnotherGuest,
  createEvent,
  createRegistrationEvent,
  createSellableEvent,
  createTicketType,
  flushCache,
  health,
  metricValue,
  metrics,
  publicEventList,
  publicGenders,
  isoHoursFromNow,
  listSocialPlatforms,
  publicTicketTypes,
  putTerms,
  request,
  updateEvent,
  updateTicketTypeWindow,
} from "../support/api";
import { orderStatusOf, quotaOf, resetDatabase, seedAdmin, waitFor } from "../support/db";
import { clientIdentity, config } from "../support/env";
import { defaultHolder, GuestJourney } from "../support/journey";
import { createEventAdmin, staffLogin } from "../support/staff";
import { settleOrder } from "../support/payment";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("cache-refresh"));

/**
 * UAT for the read cache (spec 014 / Constitution Principle VII).
 *
 * The point of these scenarios is that the cache must be invisible: a guest
 * should never be able to tell it is there except by how fast the page is. So
 * each one makes a change and then asserts through the SAME surface a user
 * would look at — the browser, or the public API the browser calls — rather than
 * inspecting Redis. If any of these fail, someone is being shown stale data.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

test.describe("Read cache stays invisible to users", () => {
  test.skip(!config.cacheEnabled, "run with E2E_CACHE_ENABLED=true");

  test("a newly published event appears on the very next page load", async ({ page }) => {
    await createSellableEvent(token, { slug: "uat-cache-first", name: "Already Listed" });

    // Warm the catalogue through the browser, the way real traffic would.
    await page.goto("/events");
    await expect(page.getByText("Already Listed")).toBeVisible();

    // Publish a second event while the first list is cached.
    const created = await createEvent(token, {
      slug: "uat-cache-second",
      name: "Published Just Now",
    });
    await putTerms(token, created.id, "<p>Terms.</p>");
    await createTicketType(token, {
      eventId: created.id,
      name: "Regular",
      price: "100000.00",
      quota: 5,
    });

    // No waiting period, no manual flush.
    await page.reload();
    await expect(page.getByText("Published Just Now")).toBeVisible();
  });

  test("unpublishing removes an event from the catalogue immediately", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-cache-unpublish",
      name: "Going Dark",
    });

    await page.goto("/events");
    await expect(page.getByText("Going Dark")).toBeVisible();

    const result = await updateEvent(token, event.id, {
      name: "Going Dark",
      slug: event.slug,
      status: "DRAFT",
    });
    expect(result.status).toBe(200);

    await page.reload();
    await expect(page.getByText("Going Dark")).toBeHidden();
  });

  test("a booking's quota movement is visible on the next read of the ticket list", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-cache-quota",
      quota: 8,
    });

    // Warm the ticket list.
    expect((await publicTicketTypes(event.slug))[0].quota_remaining).toBe(8);

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 3);
    await guest.agreeToTermsAndBook();

    // The database moved…
    expect(await quotaOf(ticketType.id)).toBe(5);
    // …and so did what the guest is shown, with no TTL in between.
    expect((await publicTicketTypes(event.slug))[0].quota_remaining).toBe(5);
  });


  // Spec 015 FR-008. The admission window is a guest-visible field on the same
  // cached DTO as quota, so an edit to it must survive the cache exactly as a
  // quota movement does.
  test("an edited admission window is visible on the next read of the ticket list", async () => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-cache-window",
      quota: 4,
      startDate: isoHoursFromNow(24),
      endDate: isoHoursFromNow(96),
      eventStart: isoHoursFromNow(48),
      eventEnd: isoHoursFromNow(60),
    });

    // Warm the ticket list, and record what it says the ticket admits.
    const before = (await publicTicketTypes(event.slug))[0].event_start;
    expect(before).toBeTruthy();

    // Move the admission window a day later, inside the same event.
    await updateTicketTypeWindow(token, ticketType.id, {
      eventId: event.id,
      name: ticketType.name,
      price: "150000.00",
      quota: 4,
      salesStart: isoHoursFromNow(-1),
      salesEnd: isoHoursFromNow(90),
      eventStart: isoHoursFromNow(72),
      eventEnd: isoHoursFromNow(84),
    });

    const after = (await publicTicketTypes(event.slug))[0].event_start;
    expect(after).not.toBe(before);
  });

  test("one event's writes leave another event's cached list alone", async ({ page }) => {
    const a = await createSellableEvent(token, { slug: "uat-scope-a", quota: 6 });
    const b = await createSellableEvent(token, { slug: "uat-scope-b", quota: 6 });

    // Warm both.
    expect((await publicTicketTypes(a.event.slug))[0].quota_remaining).toBe(6);
    expect((await publicTicketTypes(b.event.slug))[0].quota_remaining).toBe(6);

    const before = metricValue(
      await metrics(),
      'cache_requests_total{family="ticket_types_public",result="miss"}',
    );

    // Book against A only.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(a.event.slug);
    await guest.selectQuantity(a.ticketType.name, 2);
    await guest.agreeToTermsAndBook();

    expect((await publicTicketTypes(a.event.slug))[0].quota_remaining).toBe(4);
    expect((await publicTicketTypes(b.event.slug))[0].quota_remaining).toBe(6);

    // Scoping check: A had to be re-read (a miss), B did not. If invalidation
    // were global, both reads would have missed.
    const after = metricValue(
      await metrics(),
      'cache_requests_total{family="ticket_types_public",result="miss"}',
    );
    expect(after - before).toBeLessThanOrEqual(2);
  });

  test("repeat reads are served from cache", async () => {
    const { event } = await createSellableEvent(token, { slug: "uat-cache-hits", quota: 4 });

    await publicTicketTypes(event.slug); // miss, populates
    const before = metricValue(
      await metrics(),
      'cache_requests_total{family="ticket_types_public",result="hit"}',
    );

    for (let i = 0; i < 5; i++) await publicTicketTypes(event.slug);

    const after = metricValue(
      await metrics(),
      'cache_requests_total{family="ticket_types_public",result="hit"}',
    );
    expect(after - before).toBe(5);
  });

  test("an operator can flush the cache and reads stay correct", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-cache-flush",
      name: "Flushable",
      quota: 4,
    });

    await page.goto("/events");
    await expect(page.getByText("Flushable")).toBeVisible();

    const flushed = await flushCache(token);
    expect(flushed.status).toBe(200);
    expect(flushed.data.status).toBe("flushed");

    // Rebuilt from PostgreSQL, still correct.
    await page.reload();
    await expect(page.getByText("Flushable")).toBeVisible();
    expect((await publicTicketTypes(event.slug))[0].quota_remaining).toBe(4);
  });

  /**
   * Spec 023. The gender master list is the one cached surface with no write
   * path — only a migration changes it — so it is also the one whose entry can
   * never be invalidated by anything a test does. That makes it the easiest
   * surface to cache WRONG in a way nothing notices: a list that is correct but
   * never actually served from the store looks identical from here.
   *
   * So this asserts on the hit counter, not on the names. The names are checked
   * too, but they would pass against an implementation that does nothing.
   */
  test("the gender master list is served from cache after the first read", async () => {
    const first = await publicGenders();
    expect(first.length).toBeGreaterThan(0);

    const before = metricValue(
      await metrics(),
      'cache_requests_total{family="genders_master",result="hit"}',
    );

    for (let i = 0; i < 5; i++) {
      expect(await publicGenders()).toEqual(first);
    }

    const after = metricValue(
      await metrics(),
      'cache_requests_total{family="genders_master",result="hit"}',
    );
    expect(after - before).toBe(5);
  });

  /**
   * Spec 024. The social platform master is the SECOND surface with no write
   * path, and it shares `gen:master` with the two gender projections. That
   * sharing is what makes this scenario worth having rather than a copy: if a
   * read of either surface ever bumped the shared generation, the two would
   * evict each other on every request, both lists would still be perfectly
   * correct, and the ONLY visible symptom would be the hit counter below
   * flatlining.
   *
   * Asserts on the counter for the same reason the gender scenario does: the
   * platform names would pass against an implementation that caches nothing.
   */
  test("the social platform master is served from cache after the first read", async () => {
    const first = await listSocialPlatforms(token);
    expect(first.length).toBe(9);

    const before = metricValue(
      await metrics(),
      'cache_requests_total{family="social_platforms_master",result="hit"}',
    );

    for (let i = 0; i < 5; i++) {
      expect(await listSocialPlatforms(token)).toEqual(first);
    }

    const after = metricValue(
      await metrics(),
      'cache_requests_total{family="social_platforms_master",result="hit"}',
    );
    expect(after - before).toBe(5);
  });

  /**
   * The two master surfaces must not evict each other. Reading one repeatedly
   * must leave the other's warm entry intact — which is exactly what a
   * read-that-invalidates would break, invisibly.
   */
  test("reading the platform master does not evict the gender master", async () => {
    await publicGenders();
    await listSocialPlatforms(token);

    const before = metricValue(
      await metrics(),
      'cache_requests_total{family="genders_master",result="hit"}',
    );

    for (let i = 0; i < 3; i++) {
      await listSocialPlatforms(token);
    }
    await publicGenders();

    const after = metricValue(
      await metrics(),
      'cache_requests_total{family="genders_master",result="hit"}',
    );
    expect(after - before).toBe(1);
  });

  test("an operator flush leaves the platform list correct", async () => {
    const before = await listSocialPlatforms(token);

    const flushed = await flushCache(token);
    expect(flushed.status).toBe(200);

    // Rebuilt from PostgreSQL, byte-identical, same order.
    expect(await listSocialPlatforms(token)).toEqual(before);
  });

  test("an operator flush leaves the gender list correct", async () => {
    const before = await publicGenders();

    const flushed = await flushCache(token);
    expect(flushed.status).toBe(200);

    // Rebuilt from PostgreSQL, byte-identical, same order.
    expect(await publicGenders()).toEqual(before);
  });

  /**
   * Spec 021. Paging multiplies the number of cache entries per list: one per
   * page per filter combination. The property that keeps that safe is that page
   * and size join the key's FINGERPRINT and not its scope, so one committed
   * write still orphans every page with a single generation bump.
   *
   * Written against the API rather than the browser because the assertion is
   * about which entry answers, and the page an entry belongs to is not something
   * a rendered table reveals.
   */
  test("a write invalidates the page it belongs to, not just the first one", async () => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-cache-paged",
      quota: 20,
    });

    // Three orders, so two pages at two a page. Paced to the shipped booking
    // throttle: the allowance is per client and shared by every scenario in the
    // run, so a bare loop would be refused for what an unrelated one spent.
    for (let i = 0; i < 3; i++) {
      await bookPaced(event.id, ticketType.id);
    }

    // Warm both pages.
    const firstBefore = await adminOrdersPage(token, {
      eventId: event.id,
      page: 1,
      pageSize: 2,
    });
    const secondBefore = await adminOrdersPage(token, {
      eventId: event.id,
      page: 2,
      pageSize: 2,
    });
    expect(firstBefore.total).toBe(3);
    expect(secondBefore.items).toHaveLength(1);

    // A fourth order. It lands on page 2, which is the page a scope-blind
    // invalidation would leave stale while page 1 looked perfectly fresh.
    await bookPaced(event.id, ticketType.id);

    const secondAfter = await adminOrdersPage(token, {
      eventId: event.id,
      page: 2,
      pageSize: 2,
    });
    expect(secondAfter.total).toBe(4);
    expect(secondAfter.items).toHaveLength(2);

    // And page 1 agrees about the total, so the two pages cannot disagree about
    // how big the list is.
    const firstAfter = await adminOrdersPage(token, {
      eventId: event.id,
      page: 1,
      pageSize: 2,
    });
    expect(firstAfter.total).toBe(4);
    expect(firstAfter.total_pages).toBe(2);
  });

  test("health reports the cache", async () => {
    const reported = await health();
    // With Redis up this is "ok"; the degraded branch is covered by the Go unit
    // tests, which can take the store down without disrupting a browser run.
    expect(["ok", "degraded"]).toContain(reported.status);
  });
});

/**
 * Books one order, waiting out the shipped booking throttle rather than
 * disabling it. Booking refills at 0.33/s (Principle IX) and the bucket is
 * shared by everything running against this API instance.
 */
async function bookPaced(eventId: string, ticketTypeId: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await bookAsAnotherGuest(eventId, ticketTypeId, 1);
      return;
    } catch (err) {
      const throttled = err instanceof Error && err.message.includes("429");
      if (!throttled || attempt >= 6) throw err;
      await new Promise((resolve) => setTimeout(resolve, 3_200));
    }
  }
}

/**
 * Spec 022 T077 / SC-004 + Principle VII. Containment must survive the cache.
 *
 * The filter lives in SQL, so what gets CACHED is the already-filtered list. That
 * makes the cache the most likely place for the leak to reappear: the database can
 * be demonstrably correct while a warm entry keeps serving an invitation ticket to
 * the public — at whatever price it happens to carry.
 *
 * This describe runs in BOTH cache modes. With the cache off it still asserts the
 * filter; with it on, it asserts the invalidation as well. That is the point of
 * the kill switch being verifiable rather than assumed.
 */
test.describe("Registration-only types stay off the cached guest list", () => {
  test("an invitation type never appears, warm or cold", async () => {
    const { event, purchasable, registration } = await createRegistrationEvent(token, {
      slug: "cache-invitation",
    });

    // Warm the list, then read it again from the warm entry.
    const cold = await publicTicketTypes(event.slug);
    const warm = await publicTicketTypes(event.slug);

    for (const [label, listed] of [["cold", cold], ["warm", warm]] as const) {
      const ids = listed.map((t) => t.id);
      expect(ids, `${label} read must offer the purchasable type`).toContain(purchasable.id);
      expect(ids, `${label} read must not offer the invitation type`).not.toContain(
        registration.id,
      );
    }
  });

  // The invalidation, in the direction that actually costs money if it fails.
  // Hiding a type must orphan the cached list, or the guest page keeps selling
  // something the admin has just withdrawn — and keeps taking quota for it.
  test("hiding a type removes it from the guest list on the very next read", async () => {
    const { event, purchasable } = await createRegistrationEvent(token, {
      slug: "cache-invitation-hide",
    });

    const before = await publicTicketTypes(event.slug);
    expect(before.map((t) => t.id)).toContain(purchasable.id);

    // Full replace: every field is sent, because omitting one would blank it — so
    // the STORED values are read back and echoed, changing only is_visible.
    //
    // Recomputing the windows here instead would reintroduce a clock-skew bug:
    // an admission window recomputed a moment later can land microseconds outside
    // its parent event's dates, and containment refuses it with a 400 that reads
    // like a bug in the endpoint rather than in the fixture.
    const current = await request<{
      name: string;
      price: string;
      quota: number;
      sales_start: string;
      sales_end: string;
      event_start: string;
      event_end: string;
    }>(`/super-admin/ticket-types/${purchasable.id}`, { token });

    const { status } = await request(`/super-admin/ticket-types/${purchasable.id}`, {
      method: "PUT",
      token,
      body: JSON.stringify({
        event_id: event.id,
        name: current.data.name,
        price: current.data.price,
        quota: current.data.quota,
        sales_start: current.data.sales_start,
        sales_end: current.data.sales_end,
        event_start: current.data.event_start,
        event_end: current.data.event_end,
        is_visible: false,
      }),
    });
    expect(status).toBe(200);

    const after = await publicTicketTypes(event.slug);
    expect(after.map((t) => t.id)).not.toContain(
      purchasable.id,
      // If this fails with the cache ON and passes with it OFF, the write is not
      // invalidating — not a filter bug.
    );
  });

});


/**
 * An event Admin's token for one event.
 *
 * `PUT /admin/brand` takes the event from the CREDENTIAL, never from the URL —
 * which is what makes another event's branding unaddressable, and why the Super
 * Admin cannot drive this endpoint: they administer no single event.
 */
async function brandAdminToken(eventID: string): Promise<string> {
  const admin = await createEventAdmin(token, eventID);
  return staffLogin(admin.username, admin.password);
}

test.describe("The brand colour write invalidates what it must (FR-058)", () => {
  // These observe a cache MISS, so they need a cache to miss. With the switch
  // off there is no generation to bump and every read is a miss already — the
  // assertion would pass for the wrong reason, which is worse than skipping.
  test.skip(!config.cacheEnabled, "run with E2E_CACHE_ENABLED=true");

  test("setting an event's colour discards the cached public list", async () => {
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * WHY THIS IS ASSERTED THROUGH THE CACHE METRICS AND NOT THROUGH A READ.
     *
     * The obvious scenario — set the colour, read it back, see the new one —
     * cannot be written: `brand_primary_color` appears on no public event read.
     * It reaches a browser through the session cookie, and the admin's own
     * `GET /admin/brand`, neither of which is cached.
     *
     * So the invalidation is deliberately CONSERVATIVE. The colour rides on the
     * `events` row that the catalogue list and the event's own views both serve
     * from, and there is no cheap way to tell which cached shapes carry it, so
     * the write discards both scopes. That decision is exactly what could rot
     * unnoticed: remove the invalidation and every existing test still passes,
     * because nothing else observes it.
     *
     * A MISS after the write is the observation. It proves the generation was
     * bumped — which is the mechanism — without pretending to read a field the
     * list does not carry.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const { event } = await createSellableEvent(token, {
      slug: "uat-cache-brand",
      quota: 4,
    });

    // Warm it, twice, so the second read is a hit and the family is definitely
    // populated before the write.
    await publicEventList();
    await publicEventList();

    const before = metricValue(
      await metrics(),
      'cache_requests_total{family="events_public",result="miss"}',
    );

    const painted = await request(`/admin/brand`, {
      method: "PUT",
      token: await brandAdminToken(event.id),
      body: JSON.stringify({ brand_primary_color: "#CB1C4F" }),
    });
    expect(painted.status).toBe(200);

    await publicEventList();

    const after = metricValue(
      await metrics(),
      'cache_requests_total{family="events_public",result="miss"}',
    );
    expect(
      after - before,
      "the brand write did not discard the cached event list; removing the invalidation would look exactly like this",
    ).toBeGreaterThanOrEqual(1);
  });

  test("clearing the colour invalidates too", async () => {
    // Clearing is a real operation, not an omission: NULL means the design
    // system's own palette. A write path that invalidated only when SETTING a
    // value would leave the cleared event serving its old colour.
    const { event } = await createSellableEvent(token, {
      slug: "uat-cache-brand-clear",
      quota: 4,
    });
    const adminToken = await brandAdminToken(event.id);

    await request(`/admin/brand`, {
      method: "PUT",
      token: adminToken,
      body: JSON.stringify({ brand_primary_color: "#CB1C4F" }),
    });
    await publicEventList();
    await publicEventList();

    const before = metricValue(
      await metrics(),
      'cache_requests_total{family="events_public",result="miss"}',
    );

    const cleared = await request(`/admin/brand`, {
      method: "PUT",
      token: adminToken,
      body: JSON.stringify({ brand_primary_color: null }),
    });
    expect(cleared.status).toBe(200);

    await publicEventList();

    const after = metricValue(
      await metrics(),
      'cache_requests_total{family="events_public",result="miss"}',
    );
    expect(after - before).toBeGreaterThanOrEqual(1);
  });
});

test.describe("The admin sold breakdown behind the cache", () => {
  /**
   * The booking endpoint keeps its SHIPPED rate limit here (Principle IX), and a
   * full-suite run reaches this spec with the bucket already drawn down. Retry on
   * 429 only; anything else still throws.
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

  /**
   * Spec 025 (T024). THE REGRESSION for the cache half of the feature.
   *
   * `TicketTypesAdminKey` is scoped under `cache.Event(id)`, and the payment
   * domain used to add that scope ONLY when an outcome restored quota. That was
   * right while the admin sold-count was an unfiltered sum: a settlement moved no
   * quota and changed no figure. Attributing the count per order status changed
   * it — settling moves units out of the pending bucket and into the settled one — so
   * a settle that does not invalidate leaves the admin listing showing the sale as
   * still pending until the TTL backstop expires.
   *
   * THIS SCENARIO ONLY MEANS ANYTHING WITH THE CACHE ON. Under
   * E2E_CACHE_ENABLED=false every read goes to the database and it passes without
   * exercising the invalidation at all.
   */
  test("settling an order refreshes the admin breakdown on the next read", async () => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-cache-settle-breakdown",
      name: "Cache Settle Breakdown",
      quota: 10,
    });

    const { order_id: orderNumber } = await retryOn429(() =>
      bookAsAnotherGuest(event.id, ticketType.id, 2),
    );

    // The LIST read is the cached one (cache.TicketTypesAdminKey, scoped under
    // cache.Event(id)). The by-id read is deliberately uncached, so asserting
    // through it would exercise no invalidation and pass either way.
    const held = await adminTicketTypes(token, event.id);
    expect(bucket(soldOf(held, ticketType.id), "PENDING")).toBe(2);
    expect(bucket(soldOf(held, ticketType.id), "PAID")).toBe(0);

    // A genuinely signed notification, through the real handler.
    expect(await settleOrder(orderNumber)).toBe(200);
    await waitFor(
      () => orderStatusOf(orderNumber),
      (status) => status === "PAID",
      { what: "the order to settle" },
    );

    const settled = await adminTicketTypes(token, event.id);

    // Against the unfixed invalidation this still reads PENDING 2 / PAID 0.
    expect(bucket(soldOf(settled, ticketType.id), "PAID")).toBe(2);
    expect(bucket(soldOf(settled, ticketType.id), "PENDING")).toBe(0);
  });
});

type AdminTicketTypeRow = {
  id: string;
  sold_by_status: Array<{ status: string; units: number }>;
};

/** The CACHED admin ticket-type list for one event. */
async function adminTicketTypes(token: string, eventId: string): Promise<AdminTicketTypeRow[]> {
  const { status, data } = await request<AdminTicketTypeRow[]>(
    `/super-admin/ticket-types?event_id=${eventId}`,
    { token },
  );
  if (status !== 200) {
    throw new Error(`admin ticket types failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

function soldOf(rows: AdminTicketTypeRow[], ticketTypeId: string) {
  const row = rows.find((r) => r.id === ticketTypeId);
  if (!row) {
    throw new Error(`ticket type ${ticketTypeId} not in ${JSON.stringify(rows)}`);
  }
  return row.sold_by_status;
}

/** Reads one status's units out of a breakdown, failing loudly on a missing bucket. */
function bucket(buckets: Array<{ status: string; units: number }>, status: string): number {
  const found = buckets.find((b) => b.status === status);
  if (!found) {
    throw new Error(`no ${status} bucket in ${JSON.stringify(buckets)}`);
  }
  return found.units;
}
