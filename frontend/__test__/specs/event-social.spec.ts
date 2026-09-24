import { expect, test } from "@playwright/test";

import {
  adminLogin,
  createEventSocialLink,
  createEventSocialLinkRaw,
  createSellableEvent,
  createSocialPlatform,
  createSocialPlatformRaw,
  deleteEventSocialLink,
  INSTAGRAM_PLATFORM_ID,
  listEventSocialLinks,
  listSocialPlatforms,
  request,
  setSocialPlatformActive,
  updateSocialPlatform,
  WHATSAPP_PLATFORM_ID,
  YOUTUBE_PLATFORM_ID,
} from "../support/api";
import { resetDatabase, restoreSocialPlatforms, seedAdmin } from "../support/db";
import { AdminConsole, GuestJourney } from "../support/journey";
import { clientIdentity, config } from "../support/env";
import { toastWith } from "../support/toast";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("event-social"));

/**
 * UAT for event social media (spec 024).
 *
 * NOTE WHAT IS DELIBERATELY ABSENT: there is no `test.skip(!config.cacheEnabled)`
 * anywhere in this file. Constitution Principle VIII only lets a scenario skip
 * when the accelerator IS its entire subject, and nothing here is about the
 * cache — FR-020 through FR-023 are what a guest sees. Every scenario below must
 * pass with E2E_CACHE_ENABLED both true and false, which is also how the kill
 * switch is actually verified rather than merely asserted.
 *
 * The operator's fallback WhatsApp is not duplicated as a literal here: the
 * scenarios assert that the Help href is NOT the event's WhatsApp and that it is
 * a wa.me address, so the source constant can change without silently leaving a
 * stale copy asserting nothing.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

test.describe("The platform master ships seeded", () => {
  // FR-002: usable on first deployment with no manual setup. This also proves
  // resetDatabase() does NOT truncate the master — if it did, every other
  // scenario in this file would fail looking like a feature bug.
  test("nine platforms are available with WhatsApp at the contract id", async () => {
    const platforms = await listSocialPlatforms(token);

    expect(platforms).toHaveLength(9);
    expect(platforms.find((p) => p.id === WHATSAPP_PLATFORM_ID)?.name).toBe("WhatsApp");
    expect(platforms.at(-1)?.name).toBe("Other");
    expect(platforms.at(-1)?.icon).toBe("lucide:link-2");
  });
});

test.describe("An event's social links reach its guests", () => {
  // FR-021: the marks render on the event page, each opening its own URL.
  test("each configured link renders in the footer and points at its URL", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-social-links",
      name: "Social Event",
    });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/uat-social",
    });
    await createEventSocialLink(token, event.id, {
      platformId: YOUTUBE_PLATFORM_ID,
      url: "https://youtube.com/@uat-social",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    // Exact accessible name AND exact href. Either alone would pass against a
    // footer rendering the wrong mark or a dead one.
    await expect(guest.socialMark("Instagram")).toHaveAttribute(
      "href",
      "https://instagram.com/uat-social",
    );
    await expect(guest.socialMark("YouTube")).toHaveAttribute(
      "href",
      "https://youtube.com/@uat-social",
    );
    await expect(guest.socialMark("Instagram")).toHaveAttribute("target", "_blank");
  });

  // FR-021a / SC-008b. WhatsApp is the header's Help destination on an event
  // page, so it must appear EXACTLY ONCE — showing it in the footer as well
  // would put one channel on screen twice and demote Help from the support
  // route to one option among several.
  test("WhatsApp appears in the header only, never in the footer", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-social-wa-once",
      name: "WA Once",
    });
    await createEventSocialLink(token, event.id, {
      platformId: WHATSAPP_PLATFORM_ID,
      url: "https://wa.me/628999000111",
    });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/wa-once",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    // The footer carries the other channel and NOT WhatsApp...
    await expect(guest.socialMark("Instagram")).toBeVisible();
    await expect(guest.socialMark("WhatsApp")).toHaveCount(0);
    await expect(guest.socialMarks()).toHaveCount(1);

    // ...while the header still routes Help to that event's WhatsApp.
    await expect(guest.helpLink()).toHaveAttribute("href", "https://wa.me/628999000111");
  });

  // The event HAS a link and the footer is still empty. Its own scenario
  // because it reads like a bug to anyone who has not seen FR-021a.
  test("an event whose only channel is WhatsApp shows no footer row", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-social-wa-only",
      name: "WA Only",
    });
    await createEventSocialLink(token, event.id, {
      platformId: WHATSAPP_PLATFORM_ID,
      url: "https://wa.me/628222333444",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    await expect(page.getByRole("contentinfo")).toContainText(/all rights reserved/i);
    await expect(guest.socialMarks()).toHaveCount(0);
    await expect(guest.helpLink()).toHaveAttribute("href", "https://wa.me/628222333444");
  });

  // FR-021 again: ordered by the master list, not by save order. Saved Instagram
  // first, WhatsApp second; WhatsApp is platform 1 so it must render first.
  test("marks render in the platform list's order, not the order they were saved", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, { slug: "uat-social-order", name: "Ordered" });
    // Saved YouTube (platform 4) FIRST and Instagram (platform 2) second, so
    // save order and platform order disagree. Neither is WhatsApp, which the
    // footer omits (FR-021a).
    await createEventSocialLink(token, event.id, {
      platformId: YOUTUBE_PLATFORM_ID,
      url: "https://youtube.com/@first-saved",
    });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/second-saved",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    await expect(guest.socialMarks()).toHaveCount(2);
    await expect(guest.socialMarks().first()).toHaveAccessibleName("Instagram");
    await expect(guest.socialMarks().last()).toHaveAccessibleName("YouTube");
  });

  // FR-022: no row and no empty placeholder.
  test("an event with no links shows no social row at all", async ({ page }) => {
    const { event } = await createSellableEvent(token, { slug: "uat-social-none", name: "Bare Event" });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    // The copyright line proves the footer itself rendered, so a count of zero
    // means "no marks" rather than "the footer never appeared".
    await expect(page.getByRole("contentinfo")).toContainText(/all rights reserved/i);
    await expect(guest.socialMarks()).toHaveCount(0);
  });

  // The links follow the guest through the purchase journey, not just the
  // landing page — every page under the event slug is an event page.
  test("the marks stay on the ticket selection page", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-social-journey",
      name: "Journey Event",
    });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/journey",
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);

    await expect(guest.socialMark("Instagram")).toBeVisible();
  });

  // FR-019: a committed edit is visible on the next read. With the cache ON this
  // is the scenario that would catch a link surface wrongly served from a stale
  // entry — and it must pass with the cache off too, where it is trivially true.
  test("editing links is reflected on the very next page load", async ({ page }) => {
    const { event } = await createSellableEvent(token, { slug: "uat-social-edit", name: "Edited" });
    const link = await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/before",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);
    await expect(guest.socialMark("Instagram")).toBeVisible();

    await deleteEventSocialLink(token, event.id, link.id);

    await guest.openEvent(event.slug);
    await expect(guest.socialMarks()).toHaveCount(0);
  });
});

test.describe("Non-event pages advertise nothing", () => {
  // FR-023. The hardcoded operator row used to render here on every page.
  test("the homepage and the event list show no social marks", async ({ page }) => {
    const { event } = await createSellableEvent(token, { slug: "uat-social-off", name: "Listed" });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/listed",
    });

    const guest = new GuestJourney(page);

    await page.goto("/");
    await expect(page.getByRole("contentinfo")).toContainText(/all rights reserved/i);
    await expect(guest.socialMarks()).toHaveCount(0);

    await guest.openCatalogue();
    await expect(guest.socialMarks()).toHaveCount(0);
  });

  // The event LIST shares the /events prefix with every event page but
  // identifies no event. A prefix-matching implementation would leak one
  // event's marks onto the listing; this is the scenario that catches it.
  // Was `/tickets` until spec 027 FR-140 deleted that page. The homepage serves
  // the same purpose here and is arguably the better subject: it is the one
  // guest page furthest from any event, so a mark appearing on it means the
  // resolution leaked rather than merely over-matched a prefix.
  test("the homepage shows no social marks", async ({ page }) => {
    const guest = new GuestJourney(page);
    await page.goto("/");

    await expect(guest.socialMarks()).toHaveCount(0);
  });

  test("marks appear and disappear cleanly when navigating in and out of an event", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, { slug: "uat-social-nav", name: "Nav Event" });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/nav",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);
    await expect(guest.socialMark("Instagram")).toBeVisible();

    // Leaving the event must leave NO residue — the failure mode every rejected
    // context/portal design in research.md D3 would have produced.
    await guest.openCatalogue();
    await expect(guest.socialMarks()).toHaveCount(0);
  });
});

test.describe("The Help link always reaches somewhere", () => {
  // FR-020, destination 1 of 3.
  test("an event with WhatsApp routes Help to that event's number", async ({ page }) => {
    const { event } = await createSellableEvent(token, { slug: "uat-help-event", name: "Helpful" });
    await createEventSocialLink(token, event.id, {
      platformId: WHATSAPP_PLATFORM_ID,
      url: "https://wa.me/628777888999",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    await expect(guest.helpLink()).toHaveAttribute("href", "https://wa.me/628777888999");
  });

  // Destination 2 of 3: an event WITHOUT WhatsApp falls back, even though it has
  // other channels — the fallback keys on the platform, not on emptiness.
  test("an event without WhatsApp falls back to the operator's number", async ({ page }) => {
    const { event } = await createSellableEvent(token, { slug: "uat-help-fallback", name: "No WA" });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/no-wa",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    await expect(guest.socialMark("Instagram")).toBeVisible();
    await expect(guest.helpLink()).toHaveAttribute("href", /wa\.me\//);
    await expect(guest.helpLink()).not.toHaveAttribute("href", "https://instagram.com/no-wa");
  });

  // Destination 3 of 3.
  test("a non-event page routes Help to the operator's number", async ({ page }) => {
    const guest = new GuestJourney(page);

    await page.goto("/");
    await expect(guest.helpLink()).toHaveAttribute("href", /wa\.me\//);

    // Two different non-event pages, not one twice: the second was `/tickets`
    // until FR-140 removed it, and the listing is the remaining guest page that
    // carries no event context.
    await page.goto("/events");
    await expect(guest.helpLink()).toHaveAttribute("href", /wa\.me\//);
  });

  // FR-020's "never absent, never inert, never a dead link". An event that does
  // not resolve at all must still leave the header usable.
  test("an unknown event still renders a usable Help link", async ({ page }) => {
    const guest = new GuestJourney(page);
    await page.goto("/events/does-not-exist");

    await expect(guest.helpLink()).toHaveAttribute("href", /wa\.me\//);
  });
});

test.describe("Authoring refusals reach the admin", () => {
  // FR-014, through the real API rather than the database.
  test("a second link for the same platform is refused with 409008", async () => {
    const { event } = await createSellableEvent(token, { slug: "uat-social-dupe", name: "Dupe" });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/first",
    });

    const refused = await createEventSocialLinkRaw(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/second",
    });

    expect(refused.status).toBe(409);

    // And the first link is untouched — a refused save must not overwrite.
    const links = await listEventSocialLinks(token, event.id);
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe("https://instagram.com/first");
  });

  /*
    Spec 026 FR-019b, SC-064. A SECOND LEADERBOARD ACCOUNT NAMES ITS OWN REASON.

    The refusal borrowed SOCIAL_PLATFORM_ALREADY_LINKED (409008), and the card
    maps that number to "already has a link for that platform" — so an admin
    ticking the leaderboard on a YouTube link, when Instagram already held it,
    was told YouTube was taken. It was not; the leaderboard place was.
  */
  test("a second leaderboard account is refused for that reason, not as a duplicate platform", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-social-board",
      name: "Board",
    });
    const first = await request(`/super-admin/events/${event.id}/social-media`, {
      method: "POST",
      token,
      body: JSON.stringify({
        platform_id: INSTAGRAM_PLATFORM_ID,
        url: "https://instagram.com/board_first",
        username: "board_first",
        leaderboard: true,
      }),
    });
    expect(first.status).toBe(201);

    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await page.goto(`/super-admin/events/${event.id}?tab=social`);

    await page.getByRole("combobox", { name: "Platform" }).click();
    await page.getByRole("option", { name: "YouTube" }).click();
    await page.getByLabel("URL", { exact: true }).fill("https://youtube.com/@board_second");
    await page.getByLabel("Username", { exact: true }).fill("board_second");
    await page.getByRole("switch", { name: "Use for the leaderboard" }).click();
    await page.getByRole("button", { name: "Add link" }).click();

    // Toasted, not rendered above the card's list (FR-016b, amended 2026-09-24).
    await expect(
      toastWith(
        page,
        "Another account is already the one the leaderboard uses. Turn that one off first.",
      ),
    ).toBeVisible();
  });

  // FR-015.
  test("a malformed URL is refused and nothing is persisted", async () => {
    const { event } = await createSellableEvent(token, { slug: "uat-social-badurl", name: "Bad URL" });

    const refused = await createEventSocialLinkRaw(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "instagram.com/no-scheme",
    });

    expect(refused.status).toBe(400);
    expect(await listEventSocialLinks(token, event.id)).toHaveLength(0);
  });
});

test.describe("Curating the shared platform list", () => {
  // The master list is migration-seeded and therefore NOT truncated between
  // specs. Every write here must be undone, or a created platform leaks into
  // the "nine platforms are available" scenario above and fails it there.
  test.afterEach(async () => {
    await restoreSocialPlatforms(token);
  });

  test("a new platform becomes linkable to an event immediately", async ({ page }) => {
    const platform = await createSocialPlatform(token, {
      name: "Discord",
      icon: "brand:discord",
    });
    expect(platform.id).toBeGreaterThan(9);

    const { event } = await createSellableEvent(token, {
      slug: "uat-platform-new",
      name: "New Platform",
    });
    await createEventSocialLink(token, event.id, {
      platformId: platform.id,
      url: "https://discord.gg/uat",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);

    await expect(guest.socialMark("Discord")).toHaveAttribute("href", "https://discord.gg/uat");
  });

  // THE INVALIDATION SCENARIO. The platform list is cached, and before the CRUD
  // landed it was refreshed only at service start — which was legitimate only
  // while nothing could write it. Now that something can, a rename must reach
  // the guest page on the very next read. With the cache on and no commit
  // invalidation, this is the test that goes red.
  test("renaming a platform reaches the guest page on the next load", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-platform-rename",
      name: "Renamed Platform",
    });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/renamed",
    });

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);
    await expect(guest.socialMark("Instagram")).toBeVisible();

    await updateSocialPlatform(token, INSTAGRAM_PLATFORM_ID, {
      name: "Instagram Reels",
      icon: "brand:instagram",
    });

    await guest.openEvent(event.slug);
    await expect(guest.socialMark("Instagram Reels")).toBeVisible();
    await expect(guest.socialMark("Instagram")).toHaveCount(0);
  });

  // FR-005 in both directions at once: withheld from new links, still rendering
  // on the ones already saved.
  test("a retired platform stops being offered but keeps rendering", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "uat-platform-retire",
      name: "Retired Platform",
    });
    await createEventSocialLink(token, event.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/retired",
    });

    await setSocialPlatformActive(token, INSTAGRAM_PLATFORM_ID, false);

    // Withheld from a NEW link.
    const { event: other } = await createSellableEvent(token, {
      slug: "uat-platform-retire-other",
      name: "Other Event",
    });
    const refused = await createEventSocialLinkRaw(token, other.id, {
      platformId: INSTAGRAM_PLATFORM_ID,
      url: "https://instagram.com/nope",
    });
    expect(refused.status).toBe(400);

    // Still rendering where it was already saved.
    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);
    await expect(guest.socialMark("Instagram")).toHaveAttribute(
      "href",
      "https://instagram.com/retired",
    );
  });

  test("a duplicate platform name is refused with 409009", async () => {
    const refused = await createSocialPlatformRaw(token, {
      name: "WhatsApp",
      icon: "brand:whatsapp",
    });

    expect(refused.status).toBe(409);
    expect(await listSocialPlatforms(token)).toHaveLength(9);
  });

  test("an icon outside both catalogs is refused", async () => {
    const refused = await createSocialPlatformRaw(token, {
      name: "Nonsense",
      icon: "definitely-not-real",
    });

    expect(refused.status).toBe(400);
    expect(await listSocialPlatforms(token)).toHaveLength(9);
  });
});
