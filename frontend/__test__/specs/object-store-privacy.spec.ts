import { expect, test, type Page } from "@playwright/test";

import {
  adminLogin,
  attachEventBanner,
  attachEventLogo,
  createGuideline,
  createSellableEvent,
  objectAddress,
  request,
  signedLinkTo,
} from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { PNG_64 } from "../support/images";
import { clientIdentity, config } from "../support/env";
import { createEventAdmin, signInAs } from "../support/staff";

// This file's own client identity, so its requests never draw on another spec
// file's throttle allowance.
test.use(clientIdentity("object-store-privacy"));

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * A PRIVATE OBJECT STORE (spec 032).
 *
 * Every image a browser shows comes through a SIGNED link the API makes, and the
 * bucket answers no one who does not hold one. Nothing here reads the store with a
 * credential of its own: every read is the one a guest's browser would make, with
 * the address the API handed out — which is the only thing that proves a guest can
 * see the image and a stranger cannot.
 *
 * NO `test.skip(!config.cacheEnabled)` HERE, except on the one scenario whose
 * whole subject is the cache (link reuse). Every other scenario must pass with
 * E2E_CACHE_ENABLED both true and false: with it off each read signs afresh, so
 * assertions compare the OBJECT a link names (`signedLinkTo`), never the whole
 * URL.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/** The public detail read, as the guest pages make it. */
async function eventDetail(
  slug: string,
): Promise<{ logo_url: string | null; banner_url: string | null }> {
  const { status, data } = await request<{
    logo_url: string | null;
    banner_url: string | null;
  }>(`/event/${slug}`);
  expect(status).toBe(200);
  return data;
}

/** Every <img> on the page showing a signed link to the object `link` names. */
function imagesOf(page: Page, link: string) {
  return page.locator(`img[src^="${objectAddress(link)}?"]`);
}

test.describe("A signed link, and nothing without one", () => {
  /*
    FR-001, FR-005, FR-010, FR-025, SC-001.

    SEEN RED FIRST: the last assertion — the LEGACY brand/ folder answering 403
    rather than 404 — fails against a rig whose bucket still carries the old
    anonymous grant, because that grant lived on brand/*. The uploaded logo
    itself lands under event/, which never had a grant, so its own stripped
    address is refused either way; that part proves SC-001 for the object a guest
    was actually shown, not the red-first point.
  */
  test("an unsigned request for a brand object is refused", async () => {
    const { event } = await createSellableEvent(token, { slug: "osp-logo" });
    await attachEventLogo(event.id, token);

    const { logo_url } = await eventDetail(event.slug);
    expect(logo_url).not.toBeNull();
    const link = new URL(logo_url!);

    // FR-025: the flat layout — event/<event>/<UTC date>/<fresh uuid>.png.
    expect(link.pathname).toMatch(
      new RegExp(
        `^/[^/]+/event/${event.id}/\\d{4}-\\d{2}-\\d{2}/[0-9a-f-]{36}\\.png$`,
      ),
    );
    // FR-010: signed, for seven days.
    expect(link.searchParams.get("X-Amz-Signature")).toBeTruthy();
    expect(link.searchParams.get("X-Amz-Expires")).toBe("604800");

    // The link a guest was handed opens, and serves exactly what was uploaded.
    const signed = await fetch(link);
    expect(signed.status).toBe(200);
    expect(Buffer.from(await signed.arrayBuffer())).toEqual(
      Buffer.from(PNG_64, "base64"),
    );

    // SC-001: the same object with its signature stripped is refused.
    expect((await fetch(objectAddress(link.href))).status).toBe(403);

    // FR-001, FR-002: and no anonymous grant survives on the legacy folder.
    // 404 would mean the store checked for the key — i.e. it is still granted.
    const bucket = link.pathname.split("/")[1];
    const legacy = await fetch(`${link.origin}/${bucket}/brand/does-not-exist.png`);
    expect(legacy.status).toBe(403);
  });
});

test.describe("The uploaded banner reaches the guest pages", () => {
  /*
    FR-021 (spec 028 FR-063, never built until now), SC-009.

    SEEN RED against the unfixed code: before spec 032 the guest payloads carried
    only the `banner_url` TEXT column, so an uploaded banner appeared nowhere a
    guest looks and every assertion below fails on the seeded column instead.
  */
  test("the uploaded banner shows on the listing and the detail page", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "osp-banner",
      name: "Banner Fest",
    });
    // The venue guidelines card renders nothing without a guideline.
    await createGuideline(token, event.id);
    const banner = await attachEventBanner(event.id, token);

    await page.goto("/events");
    await expect(
      page.locator(`a[href="/events/${event.slug}"] img`),
    ).toHaveAttribute("src", signedLinkTo(banner));

    // The hero AND the venue guidelines card, both from the one payload.
    await page.goto(`/events/${event.slug}`);
    await expect(imagesOf(page, banner)).toHaveCount(2);
    await expect(
      page.getByRole("region", { name: "Event guidelines" }).getByRole("img"),
    ).toHaveAttribute("src", signedLinkTo(banner));
  });

  // FR-021's fallback order: nothing uploaded → the stored URL → the placeholder.
  test("a stored banner URL is shown when nothing was uploaded, and neither shows the placeholder", async ({
    page,
  }) => {
    const stored = "https://example.test/stored-banner.png";
    const { event: column } = await createSellableEvent(token, {
      slug: "osp-column",
      bannerUrl: stored,
    });
    const { event: neither } = await createSellableEvent(token, {
      slug: "osp-neither",
      bannerUrl: null,
    });

    await page.goto("/events");
    await expect(
      page.locator(`a[href="/events/${column.slug}"] img`),
    ).toHaveAttribute("src", stored);
    await expect(page.locator(`a[href="/events/${neither.slug}"] img`)).toHaveCount(0);

    await page.goto(`/events/${column.slug}`);
    await expect(page.locator(`img[src="${stored}"]`).first()).toBeVisible();

    expect((await eventDetail(neither.slug)).banner_url).toBeNull();
  });

  /*
    SC-007, spec 028 FR-064: a replacement is visible on the very next listing
    load. The listing is CACHED, and the cached entry carries the banner's object
    key — so this is the invalidation on brand writes doing its job, not a cache
    miss by luck: the first load below warms the entry.
  */
  test("a replaced banner shows on the listing's next load", async ({ page }) => {
    const { event } = await createSellableEvent(token, { slug: "osp-replace" });
    const first = await attachEventBanner(event.id, token);

    await page.goto("/events");
    const card = page.locator(`a[href="/events/${event.slug}"] img`);
    await expect(card).toHaveAttribute("src", signedLinkTo(first));

    const second = await attachEventBanner(event.id, token);
    expect(objectAddress(second)).not.toBe(objectAddress(first));

    await page.goto("/events");
    await expect(card).toHaveAttribute("src", signedLinkTo(second));
  });
});

test.describe("Staff see what guests see", () => {
  /** Signs the Super Admin in through the real form (the deployment's account). */
  async function signInAsSuperAdmin(page: Page) {
    await page.goto("/super-admin/login");
    const form = page.getByRole("form", { name: /sign in/i });
    await form.getByLabel(/username/i).fill(config.admin.username);
    await form.getByLabel("Password", { exact: true }).fill(config.admin.password);
    await form.getByRole("button", { name: /get started/i }).click();
    await page.waitForURL(/\/super-admin\/events/, { timeout: 30_000 });
  }

  /*
    FR-021b. SEEN RED against the unfixed code: the form's banner preview read
    `events.banner_url` — the text column — so an uploaded banner was invisible
    in the very control that uploaded it.

    The preview is display-only. That the form never SAVES it into the column is
    pinned at the unit level (event-form.test.tsx, "never saves the preview into
    the banner URL"), where the saved payload is observable; here the column is
    checked to be untouched by the upload itself.
  */
  test("the Super Admin form previews the uploaded banner, and the stored column is untouched", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, { slug: "osp-form" });
    const before = await request<{ banner_url: string | null }>(
      `/super-admin/events/${event.id}`,
      { token },
    );
    const banner = await attachEventBanner(event.id, token);

    await signInAsSuperAdmin(page);
    await page.goto(`/super-admin/events/${event.id}`);
    await expect(page.getByAltText("Current Banner")).toHaveAttribute(
      "src",
      signedLinkTo(banner),
    );

    const after = await request<{ banner_url: string | null }>(
      `/super-admin/events/${event.id}`,
      { token },
    );
    expect(after.data.banner_url).toBe(before.data.banner_url);
    expect(after.data.banner_url ?? "").not.toContain("X-Amz-Signature");
  });

  // FR-005, US2 scenarios 1 and 2: the Admin rail's logo is signed, and a
  // replacement shows on the next load.
  test("an event Admin's rail wears the signed logo, and a replacement on reload", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, { slug: "osp-rail" });
    const first = await attachEventLogo(event.id, token);
    const admin = await createEventAdmin(token, event.id);

    await signInAs(page, admin, "/admin", /\/admin\//);
    await expect(imagesOf(page, first).first()).toHaveAttribute(
      "src",
      signedLinkTo(first),
    );

    const second = await attachEventLogo(event.id, token);
    expect(objectAddress(second)).not.toBe(objectAddress(first));
    await page.reload();
    await expect(imagesOf(page, second).first()).toHaveAttribute(
      "src",
      signedLinkTo(second),
    );
  });
});

test.describe("An outage costs an image, never a page", () => {
  /*
    FR-018, US4. A store the browser cannot reach looks exactly like this: the
    page's own read succeeded, every image request fails. The scenario records
    what it aborted, so it cannot pass by aborting nothing.
  */
  test("the listing and the detail page render with every image request failing", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "osp-outage",
      name: "Store Outage Fest",
    });
    await attachEventBanner(event.id, token);
    await attachEventLogo(event.id, token);

    const aborted: string[] = [];
    await page.route("**/ticketing/event/**", (route) => {
      aborted.push(route.request().url());
      return route.abort();
    });

    await page.goto("/events");
    await expect(page.getByRole("heading", { name: "Store Outage Fest" })).toBeVisible();

    await page.goto(`/events/${event.slug}`);
    await expect(
      page.getByRole("heading", { name: "Store Outage Fest" }).first(),
    ).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();

    await expect.poll(() => aborted.length).toBeGreaterThan(0);
  });
});

test.describe("A returning visitor does not download an unchanged image again", () => {
  /*
    FR-012, SC-003. REUSE IS THE CACHE'S, so this one scenario skips itself with
    the cache off — the only one in the file allowed to. With it off every read
    signs afresh, which FR-014 permits: images still render, only reuse is lost.
  */
  test("two reads hand out the identical link", async ({ page }) => {
    test.skip(!config.cacheEnabled, "reuse is the cache's; with it off links are signed per read");

    const { event } = await createSellableEvent(token, { slug: "osp-reuse" });
    await attachEventLogo(event.id, token);
    await attachEventBanner(event.id, token);

    const first = await eventDetail(event.slug);
    const second = await eventDetail(event.slug);
    expect(second.logo_url).toBe(first.logo_url);
    expect(second.banner_url).toBe(first.banner_url);

    const card = page.locator(`a[href="/events/${event.slug}"] img`);
    await page.goto("/events");
    const one = await card.getAttribute("src");
    await page.goto("/events");
    expect(await card.getAttribute("src")).toBe(one);
  });

  /*
    FR-008, research R21: the browser is TOLD to keep the image. The header is
    set when the file is saved, so this holds in BOTH cache modes.
  */
  test("a brand image is served with a year-long, immutable Cache-Control", async () => {
    const { event } = await createSellableEvent(token, { slug: "osp-cache-header" });
    await attachEventLogo(event.id, token);

    const { logo_url } = await eventDetail(event.slug);
    const response = await fetch(logo_url!);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
  });
});
