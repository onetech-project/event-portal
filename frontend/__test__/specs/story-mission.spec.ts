import { expect, test, type Page } from "@playwright/test";

import {
  adminLogin,
  attachEventLogo,
  createRegistrationEvent,
  currentTermsUpdatedAt,
  request,
  signedLinkTo,
  type SeededEvent,
} from "../support/api";
import {
  db,
  resetDatabase,
  seedAdmin,
  ticketCodesForEmail,
  waitFor,
} from "../support/db";
import { clientIdentity, config } from "../support/env";
import { pngFixture } from "../support/images";
import {
  identifyVisitor,
  submitStoryViaApi,
  visitorApiToken,
} from "../support/points";
import {
  admitHolder,
  createEventAdmin,
  createTenant,
  createTenantUser,
  setLeaderboardWindow,
  setPointSettings,
  signInAs,
  staffLogin,
  type StaffAccount,
} from "../support/staff";

test.use(clientIdentity("story-mission"));

/**
 * The Instagram Story mission and Story Management (spec 029 US3, US4).
 *
 * Three proofs compressed in the browser and sent straight to the object
 * store, a daily allowance and a duplicate-link rule enforced by the database,
 * the configured award credited through the ledger's visitor source — and the
 * staff reversal that is the only remedy for a source granted on trust.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

type Mission = {
  event: SeededEvent;
  adminToken: string;
  email: string;
  ticketCode: string;
};

/**
 * An event running now, a visitor holding a ticket on it, and the mission
 * configured. `admitted` is the difference between a visitor who may claim and
 * one the gate has not seen — which is a REFUSAL the mission has to explain
 * rather than a fixture detail (FR-047).
 */
async function mission(
  slug: string,
  { admitted = true, award = "100", limit = 5 } = {},
): Promise<Mission> {
  const { event, registration } = await createRegistrationEvent(token, {
    slug,
    admittingNow: true,
  });
  const admin = await createEventAdmin(token, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);

  await setPointSettings(adminToken, {
    stepAmount: "10000",
    pointsPerStep: "10",
    defaultBoothAward: "20",
    socialPointsPerUpload: award,
    socialUploadLimit: limit,
  });

  const email = `claimant-${slug}@example.com`;
  const registered = await request(`/ticket/register/${registration.id}`, {
    method: "POST",
    body: JSON.stringify({
      slug: event.slug,
      name: "Budi Santoso",
      email,
      phone: "081234567890",
      dob: "1996-04-12",
      gender_id: 1,
      agreed: true,
      event_terms_updated_at: await currentTermsUpdatedAt(event.slug),
    }),
  });
  expect(registered.status, JSON.stringify(registered.data)).toBe(201);

  const [ticketCode] = await waitFor(
    () => ticketCodesForEmail(email),
    (codes) => codes.length >= 1,
    { what: `a ticket to be issued to ${email}` },
  );
  if (admitted) await admitHolder(adminToken, ticketCode);

  return { event, adminToken, email, ticketCode };
}

/** Opens the board, identifies the visitor, and walks to the mission. */
async function openMission(page: Page, at: Mission): Promise<void> {
  await page.goto(`/events/${at.event.slug}/leaderboard?view=board`);
  await identifyVisitor(page, at.email);
  await page.getByRole("link", { name: /UPLOAD YOUR EXCITING INSTAGRAM STORY!/ }).click();
  await expect(page.getByText("Claim Mission Instagram Story")).toBeVisible();
}

/** Attaches the three proofs the mission asks for. */
async function attachProofs(page: Page): Promise<void> {
  const inputs = page.locator('input[type="file"]');
  await expect(inputs).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await inputs.nth(i).setInputFiles(pngFixture(`proof-${i}.png`));
  }
  await expect(page.getByText("[ UPLOADED ]")).toHaveCount(3);
  await expect(page.getByText("[ PENDING ]")).toHaveCount(0);
}

/** What the store was told each of a submission's proofs is. */
async function storedProofTypes(eventId: string): Promise<string[]> {
  const { rows } = await db().query<{ content_type: string }>(
    `SELECT u.content_type
       FROM uploads u
       JOIN story_submissions s ON s.id = u.ref_id
      WHERE s.event_id = $1
      ORDER BY u.type_id`,
    [eventId],
  );
  return rows.map((row) => row.content_type);
}

test.describe("US3: a visitor claims the Instagram Story mission", () => {
  test("uploads three proofs, is credited, and is returned to the board", async ({
    page,
  }) => {
    const at = await mission("sm-credited");

    await openMission(page, at);
    await attachProofs(page);
    // The link is one of the four things a claim is made of (FR-045, tightened
    // 2026-09-22). This scenario submitted three proofs and nothing else while
    // it was optional.
    await page
      .getByPlaceholder("https://instagram.com/stories/...")
      .fill("https://instagram.com/stories/manjo.expo/credited");
    await page.getByRole("button", { name: "SUBMIT YOUR DATA" }).click();

    // FR-048: a confirmation with nothing to press, then the board.
    const done = page.getByRole("dialog");
    await expect(done.getByText("Mission Completed!")).toBeVisible({ timeout: 30_000 });
    // Scoped to the dialog: the instruction above says "+100 Points" too.
    await expect(done.getByText("+100 Points", { exact: true })).toBeVisible();
    await expect(done.getByRole("button")).toHaveCount(0);

    // The BOARD, not the mission: `/leaderboard/mission` contains "/leaderboard"
    // too, and a looser pattern passes while the visitor is still on the form.
    await expect(page).toHaveURL(/\/leaderboard(\?|$)/, { timeout: 15_000 });
    // Back on the board WITHOUT replaying the arrival, and the points are there.
    await expect(page.getByText("Welcome to Millions Vault")).toHaveCount(0);
    await expect(page.getByLabel("Your standing").getByText("100")).toBeVisible({
      timeout: 10_000,
    });

    /*
      The browser re-encoded before uploading (FR-076), so what the store was
      told it holds is JPEG although PNGs were attached. This asserts the
      DECLARED type; the stored BYTES are read back through the staff proof link
      in US4.
    */
    expect(await storedProofTypes(at.event.id)).toEqual([
      "image/jpeg",
      "image/jpeg",
      "image/jpeg",
    ]);
  });

  test("names the event's own account, and Manjo's from the environment", async ({
    page,
  }) => {
    /*
      Spec 029 FR-080. Both accounts were LITERALS in the page until 2026-09-16
      — "@jive.expo" and "@manjoindonesia" written into a component, on a
      product sold to more than one event. The event's half is now one of the
      social accounts its organiser already lists, marked for the leaderboard;
      Manjo's comes from the API's environment.

      Arranged through the REAL admin route, so the row is written the way an
      organiser writes it — constraints, refusals and all.
    */
    const at = await mission("sm-accounts");
    const listed = await request(
      `/super-admin/events/${at.event.id}/social-media`,
      {
        method: "POST",
        token,
        body: JSON.stringify({
          platform_id: 2,
          url: "https://instagram.com/uat.expo",
          username: "@uat.expo",
          leaderboard: true,
        }),
      },
    );
    expect(listed.status, JSON.stringify(listed.data)).toBe(201);

    await openMission(page, at);

    // The '@' is the page's; the row stores the handle without it.
    await expect(
      page.getByText("1. Proof of Following @uat.expo"),
    ).toBeVisible();
    await expect(
      page.getByText("Screenshot showing you have followed Instagram @uat.expo."),
    ).toBeVisible();
    // Manjo's half is the environment's default and names a different account —
    // a mission that asked for the same follow twice would waste a proof.
    await expect(
      page.getByText("2. Proof of Following @manjoindonesia"),
    ).toBeVisible();
    // "Must tag {event} and {platform}" — the event NAMES ITSELF.
    await expect(
      page.getByText(new RegExp(`Must tag ${at.event.name} and Manjo`)).first(),
    ).toBeVisible();
  });

  test("asks for OUR Instagram when the event has marked no account", async ({
    page,
  }) => {
    // The ordinary state of a new event (clarified 2026-09-16): three proofs
    // still, and no account invented for the one nobody chose.
    const at = await mission("sm-no-account");

    await openMission(page, at);

    await expect(
      page.getByText("1. Proof of Following our Instagram"),
    ).toBeVisible();
    await expect(page.locator('input[type="file"]')).toHaveCount(3);
  });

  test("refuses text that is not a link, and takes one on any host", async ({
    page,
  }) => {
    /*
      RELAXED 2026-09-16 (FR-045). This scenario used to paste
      `https://example.com/stories/manjo/1` and assert a REFUSAL — the rule was
      "an Instagram Story address". A visitor pastes what their share sheet
      gives them, and nothing is verified from the link (FR-050), so what is
      checked now is only that it is a link.
    */
    const at = await mission("sm-bad-link");
    const submit = page.getByRole("button", { name: "SUBMIT YOUR DATA" });
    const field = page.getByPlaceholder("https://instagram.com/stories/...");

    await openMission(page, at);
    await attachProofs(page);

    await field.fill("not a link");
    // Refused at the field: nothing is uploaded over a venue's signal first.
    await expect(submit).toBeDisabled();

    await field.fill("https://example.com/stories/manjo/1");
    await expect(submit).toBeEnabled();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE LINK IS REQUIRED (FR-045, tightened 2026-09-22).
   *
   * It was optional until then, and the duplicate rule is what could not
   * survive that: one story may be claimed once (FR-062), and the rule compares
   * a key derived from the link — so a claim naming no story collided with
   * nothing. A visitor could post once and spend a whole day's allowance on it
   * by leaving this box empty, which is the hole the scenario below closes.
   *
   * BOTH HALVES, because either alone would pass over the bug. The form's dead
   * button proves nothing about a request sent around it, and the API's refusal
   * proves nothing about what a visitor sees — and a browser that let three
   * photographs upload before the refusal has already spent a venue's signal on
   * a claim that could not succeed.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("refuses a claim that names no story, at the field and at the API", async ({
    page,
  }) => {
    const at = await mission("sm-link-required");
    const submit = page.getByRole("button", { name: "SUBMIT YOUR DATA" });
    const field = page.getByPlaceholder("https://instagram.com/stories/...");

    await openMission(page, at);
    await attachProofs(page);

    // Three proofs attached and the link box untouched: the state a visitor
    // reaches by working down the screen and stopping at the last field.
    await expect(
      submit,
      "a claim naming no story could be submitted",
    ).toBeDisabled();

    // Typed and then cleared SAYS WHY, rather than only going dead — a visitor
    // facing an unpressable button has no other way to learn what is missing.
    await field.fill("https://instagram.com/stories/manjo.expo/7");
    await field.fill("");
    await expect(page.getByText("Please enter your story link.")).toBeVisible();
    await expect(submit).toBeDisabled();

    // And the API refuses it on its own, which is the enforcement: the button
    // is a courtesy, and a claim can reach the server without pressing it.
    const token = await visitorApiToken(at.event.id, at.email);
    const refused = await request<Record<string, unknown>>(
      `/leaderboard/${at.event.id}/story`,
      {
        method: "POST",
        headers: { "X-Visitor-Token": token },
        body: JSON.stringify({ story_link: "", proofs: [] }),
      },
    );

    expect(refused.status, JSON.stringify(refused.data)).toBe(400);
    expect(
      (refused.data as Record<string, string>).story_link,
      "the refusal did not land under the link box",
    ).toBe("Please enter your story link.");
  });

  test("refuses a story somebody has already claimed", async ({ page }) => {
    const at = await mission("sm-duplicate");
    const link = "https://instagram.com/stories/manjo.expo/9001";
    // Arranged through the API: the browser half is proved by the scenario
    // above, and driving it twice would cost a minute to prove it again.
    await submitStoryViaApi(await visitorApiToken(at.event.id, at.email), at.event.id, {
      link,
    });

    await openMission(page, at);
    await attachProofs(page);
    await page.getByPlaceholder("https://instagram.com/stories/...").fill(link);
    await page.getByRole("button", { name: "SUBMIT YOUR DATA" }).click();

    await expect(
      page.getByText("This Instagram Story has already been submitted."),
    ).toBeVisible({ timeout: 30_000 });
  });

  test("refuses the claim after the day's allowance is spent", async ({ page }) => {
    const at = await mission("sm-limit", { limit: 2 });
    const visitorToken = await visitorApiToken(at.event.id, at.email);
    await submitStoryViaApi(visitorToken, at.event.id);
    await submitStoryViaApi(visitorToken, at.event.id);

    await openMission(page, at);

    // R25: the visitor is told BEFORE uploading three photographs.
    await expect(
      page.getByText("Daily submission limit reached. You can submit again tomorrow."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "SUBMIT YOUR DATA" })).toBeDisabled();
  });

  test("tells a visitor the gate has not seen to check in first", async ({ page }) => {
    const at = await mission("sm-not-admitted", { admitted: false });

    await openMission(page, at);

    await expect(
      page.getByText("This mission opens once your ticket has been scanned at the entrance."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "SUBMIT YOUR DATA" })).toBeDisabled();
  });

  test("hides the mission and says it has ended once the window closes", async ({
    page,
  }) => {
    const at = await mission("sm-window-closed");
    const started = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const ended = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await setLeaderboardWindow(at.adminToken, started, ended);

    await page.goto(`/events/${at.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, at.email);

    // FR-046: no way in from the board once nothing can be earned.
    await expect(
      page.getByRole("link", { name: /UPLOAD YOUR EXCITING INSTAGRAM STORY!/ }),
    ).toHaveCount(0);

    await page.goto(`/events/${at.event.slug}/leaderboard/mission`);
    await expect(
      page.getByText("The challenge has ended. Submissions are closed."),
    ).toBeVisible();
  });

  test("sends a visitor this device does not know back to identify themselves", async ({
    page,
  }) => {
    const at = await mission("sm-unidentified");

    await page.goto(`/events/${at.event.slug}/leaderboard/mission`);

    // FR-042: the board asks the question, rather than a second page asking it.
    await expect(page).toHaveURL(/\/leaderboard/);
    await expect(page.getByText("Welcome to the Manjo Challenge!")).toBeVisible();
  });
});

test.describe("US4: staff review and remove story submissions", () => {
  /** An event with two credited claims, and the Admin who can act on them. */
  async function twoClaims(slug: string) {
    const at = await mission(slug);
    const admin = await request<{ id: string }>("/admin/leaderboard", {
      token: at.adminToken,
    });
    expect(admin.status).toBe(200);

    const visitorToken = await visitorApiToken(at.event.id, at.email);
    await submitStoryViaApi(visitorToken, at.event.id, {
      link: "https://instagram.com/stories/manjo.expo/1",
    });
    await submitStoryViaApi(visitorToken, at.event.id, {
      link: "https://instagram.com/stories/manjo.expo/2",
    });
    return at;
  }

  /** Signs the event Admin in and opens Story Management. */
  async function atStoryManagement(page: Page, admin: StaffAccount) {
    await signInAs(page, admin, "/admin", /\/admin\//);
    await page.goto("/admin/story-management");
    await expect(page.getByText("Visitor Submissions")).toBeVisible();
  }

  test("lists the claims, searches them, and opens a proof that is a JPEG", async ({
    page,
  }) => {
    const at = await twoClaims("sm-review");
    const admin = await createEventAdmin(token, at.event.id);
    await staffLogin(admin.username, admin.password);

    await atStoryManagement(page, admin);

    await expect(page.getByRole("row")).toHaveCount(3); // header plus two claims
    await expect(page.getByText("Manage Instagram story proofs and validate visitor points.")).toBeVisible();

    // The search narrows by email — one of the three names staff are given.
    await page.getByPlaceholder("Search by name, username or email").fill("nobody@example.com");
    // The header plus the table's own empty row, which NAMES why it is empty
    // rather than leaving a blank panel.
    await expect(
      page.getByText("No story submissions yet. They appear here as visitors claim the mission."),
    ).toBeVisible({ timeout: 15_000 });
    await page.getByPlaceholder("Search by name, username or email").fill(at.email);
    await expect(page.getByRole("row")).toHaveCount(3, { timeout: 15_000 });

    // The proof opens, and what the store serves is the RE-ENCODED image.
    const proofs = page.waitForResponse((r) => /story-submissions\/[^/]+\/proofs$/.test(r.url()));
    // ONE button for the set since 2026-09-16 (node 1244-5376), opening the
    // shared carousel rather than three chips opening the same dialog.
    await page.getByRole("button", { name: /View the proofs from/ }).first().click();
    const body = (await (await proofs).json()) as {
      proofs: Array<{ role: string; url: string }>;
    };
    expect(body.proofs).toHaveLength(3);

    const stored = Buffer.from(await (await fetch(body.proofs[0].url)).arrayBuffer());
    expect(
      [...stored.subarray(0, 3)],
      "a story proof reached the store un-re-encoded",
    ).toEqual([0xff, 0xd8, 0xff]);

    // Spec 032: EVIDENCE keeps its five-minute link, minted per read and never
    // reused (FR-016); it lives under visitor/ (FR-025); and it is signed for the
    // same browser-facing host as a brand link (FR-009).
    const proof = new URL(body.proofs[0].url);
    expect(proof.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(proof.pathname).toMatch(/^\/[^/]+\/visitor\//);
    const brand = new URL(await attachEventLogo(at.event.id, token));
    expect(proof.host).toBe(brand.host);
  });

  test("removes a claim, takes its points back, and leaves both entries in the history", async ({
    page,
  }) => {
    const at = await twoClaims("sm-remove");
    const admin = await createEventAdmin(token, at.event.id);
    await staffLogin(admin.username, admin.password);

    await atStoryManagement(page, admin);
    await page.getByRole("button", { name: /^Delete the submission from/ }).first().click();

    // The exact confirmation copy (contracts/frontend.md §7).
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Delete Point?")).toBeVisible();
    await expect(dialog.getByText(/This will deduct 100 points from .* total score and cannot be undone\./)).toBeVisible();
    await dialog.getByRole("button", { name: "Delete" }).click();

    // One claim left.
    await expect(page.getByRole("row")).toHaveCount(2, { timeout: 15_000 });

    // Visitor History carries the credit AND the reversal — nothing was erased.
    await page.goto("/admin/ledger");
    await expect(page.getByRole("cell", { name: "Story" }).first()).toBeVisible();
    await expect(page.getByRole("cell", { name: /Adjustment/ }).first()).toBeVisible();
    await expect(page.getByText("-100").first()).toBeVisible();
  });

  test("shows an open board the new total within five seconds", async ({ page }) => {
    const at = await twoClaims("sm-remove-live");
    const admin = await createEventAdmin(token, at.event.id);
    await staffLogin(admin.username, admin.password);

    // A visitor watching their own standing: 200 points from two claims.
    await page.goto(`/events/${at.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, at.email);
    await expect(page.getByLabel("Your standing").getByText("200")).toBeVisible();

    // Removed from the API, as the console would.
    const submissions = await request<{ items: Array<{ id: string }> }>(
      "/admin/story-submissions",
      { token: at.adminToken },
    );
    expect(submissions.status).toBe(200);
    const removed = await request(
      `/admin/story-submissions/${submissions.data.items[0].id}/reverse`,
      { method: "POST", token: at.adminToken },
    );
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);

    // FR-011: the board a visitor is looking at follows, with no reload.
    await expect(page.getByLabel("Your standing").getByText("100")).toBeVisible({
      timeout: 5_000,
    });
  });

  test("lets a Super Admin narrow to the event and remove a claim", async ({ page }) => {
    const at = await twoClaims("sm-super-admin");

    await page.goto("/super-admin/login");
    const form = page.getByRole("form", { name: /sign in/i });
    await form.getByLabel(/username/i).fill(config.admin.username);
    await form.getByLabel("Password", { exact: true }).fill(config.admin.password);
    await form.getByRole("button", { name: /get started/i }).click();
    await page.waitForURL(/\/super-admin\/events/, { timeout: 30_000 });

    await page.goto(`/super-admin/story-management?event_id=${at.event.id}`);

    await expect(page.getByText("Visitor Submissions")).toBeVisible();
    await expect(page.getByRole("row")).toHaveCount(3);

    await page.getByRole("button", { name: /^Delete the submission from/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();

    await expect(page.getByRole("row")).toHaveCount(2, { timeout: 15_000 });
  });

  test("refuses a tenant both consoles", async ({ page }) => {
    const at = await twoClaims("sm-tenant-refused");
    const tenant = await createTenant(at.adminToken, "Kopi Kita");
    const cashier = await createTenantUser(at.adminToken, tenant.id);

    await signInAs(page, cashier, "/tenant", /\/tenant$/);

    // Refused BEFORE any of the workspace's markup is transmitted (proxy.ts),
    // so the visitor never sees a console they cannot use.
    await page.goto("/admin/story-management");
    await expect(page).not.toHaveURL(/\/admin\/story-management/);

    await page.goto("/super-admin/story-management");
    await expect(page).not.toHaveURL(/\/super-admin\/story-management/);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * THE MISSION SAYS WHOSE EVENT IT IS (spec 031 FR-006).
 *
 * It had no header at all. A visitor arriving here — or returning to a tab they
 * backgrounded — saw a claim form belonging to nothing in particular, on a page
 * whose only other landmark is a back arrow.
 *
 * Server-rendered from the event this page ALREADY reads, so there is no second
 * fetch and no swap after hydration (SC-006).
 * ═══════════════════════════════════════════════════════════════════════════
 */
test.describe("the event's mark on the mission", () => {  /*
    `page.locator("header")`, NOT `getByRole("banner")`. A <header> nested inside
    <main> carries no implicit banner role — which is the same rule that keeps
    the guest surface down to exactly one banner, and it applies here because the
    leaderboard draws its own chrome inside its main region rather than inheriting
    the site header.
  */

  test("the mission page wears the event's logo", async ({ page }) => {
    const at = await mission("sm-logo");
    const logoURL = await attachEventLogo(at.event.id, token);

    await page.goto(`/events/${at.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, at.email);
    await page.goto(`/events/${at.event.slug}/leaderboard/mission`);

    await expect(
      page.locator("header").getByRole("img").first(),
    ).toHaveAttribute("src", signedLinkTo(logoURL));
  });

  // Spec 033 FR-006: the Manjo mark ALONE, as on the board.
  test("an event with no logo gets the Manjo mark alone", async ({ page }) => {
    const at = await mission("sm-logo-absent");

    await page.goto(`/events/${at.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, at.email);
    await page.goto(`/events/${at.event.slug}/leaderboard/mission`);

    const header = page.locator("header");
    const mark = header.getByRole("img", { name: "Manjo" });
    await expect(mark).toBeVisible();
    await expect(mark).toHaveAttribute("src", "/brand/manjo.png");
    await expect(header.getByText(at.event.name)).toHaveCount(0);
  });
});
