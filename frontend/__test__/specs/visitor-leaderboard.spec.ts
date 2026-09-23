import { expect, test, type Page } from "@playwright/test";

import {
  adminLogin,
  attachEventLogo,
  createRegistrationEvent,
  currentTermsUpdatedAt,
  isoHoursFromNow,
  request,
  type SeededEvent,
} from "../support/api";
import {
  resetDatabase,
  seedAdmin,
  ticketCodesForEmail,
  ticketIdFor,
  waitFor,
} from "../support/db";
import { clientIdentity } from "../support/env";
import {
  adjustPoints,
  identifyVisitor,
  submitStoryViaApi,
  visitorApiToken,
} from "../support/points";
import {
  admitHolder,
  awardAtBooth,
  boardRows,
  createBooth,
  createBoothUser,
  createEventAdmin,
  createTenant,
  createTenantUser,
  eventWithIssuedTicket,
  leaderboard,
  recordSale,
  setLeaderboardWindow,
  setPointSettings,
  signInAs,
  staffLogin,
} from "../support/staff";

test.use(clientIdentity("visitor-leaderboard"));

/**
 * The visitor leaderboard (spec 029 US1, US2, US5, US6, US7).
 *
 * A public, live Top 20 per event; an email-only visitor identification that
 * shows a personal standing without ever revealing a rank outside the Top 20;
 * chosen usernames; and a prefix change that re-issues default names.
 *
 * The visitor identity is an ASSERTION, not an account (Constitution Principle
 * XII). Scenarios below say "identify", never "log in".
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/** A scored board: one event, `count` ticket holders, distinct descending totals. */
type ScoredBoard = {
  event: SeededEvent;
  adminToken: string;
  /** Rank order: `emails[0]` holds the most points. */
  emails: string[];
  /** The registration ticket type, for scenarios that add a holder later. */
  registrationId: string;
};

/**
 * Registers `count` holders onto ONE event and gives each a distinct total.
 *
 * One event, because an adjustment is refused for an address holding no ticket
 * HERE (spec 028 FR-114). Adjusted rather than sold or awarded: US1 is about
 * the board, not the source, and an adjustment needs no tills, booths or gate.
 * Every point still moves through the real ledger — which is what refreshes the
 * ranking and wakes the public stream.
 */
async function scoredBoard(
  slug: string,
  count: number,
  totals: (index: number) => number = (index) => (count - index) * 100,
  options: { admittingNow?: boolean; spare?: number } = {},
): Promise<ScoredBoard> {
  const { event, registration } = await createRegistrationEvent(token, {
    slug,
    // Spares beyond the scorers (one by default): a scenario that registers a
    // LATER holder — to see what prefix their handle is stamped with, or to
    // admit them — needs a slot left, and an exhausted quota answers "this
    // registration is not available", which reads as a broken fixture rather
    // than a spent one.
    registrationQuota: Math.max(count, 1) + (options.spare ?? 1),
    admittingNow: options.admittingNow,
  });
  const admin = await createEventAdmin(token, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);

  const emails: string[] = [];
  for (let index = 0; index < count; index++) {
    const email = `player${index}-${slug}@example.com`;
    const registered = await request(`/ticket/register/${registration.id}`, {
      method: "POST",
      body: JSON.stringify({
        slug: event.slug,
        name: `Player ${index}`,
        email,
        phone: "081234567890",
        dob: "1996-04-12",
        gender_id: 1,
        agreed: true,
        event_terms_updated_at: await currentTermsUpdatedAt(event.slug),
      }),
    });
    expect(registered.status, JSON.stringify(registered.data)).toBe(201);
    // Issuance runs off the request path; an adjustment before the ticket
    // exists is refused as "no ticket at this event".
    await waitFor(
      () => ticketCodesForEmail(email),
      (codes) => codes.length >= 1,
      { what: `a ticket to be issued to ${email}` },
    );
    await adjustPoints(adminToken, email, String(totals(index)));
    emails.push(email);
  }

  return { event, adminToken, emails, registrationId: registration.id };
}

/**
 * Registers one more holder onto a scored board's event and waits for the
 * ticket, returning its code — for a scenario that walks them through the gate.
 */
async function registerHolder(board: ScoredBoard, name: string, email: string): Promise<string> {
  const registered = await request(`/ticket/register/${board.registrationId}`, {
    method: "POST",
    body: JSON.stringify({
      slug: board.event.slug,
      name,
      email,
      phone: "081234567890",
      dob: "1996-04-12",
      gender_id: 1,
      agreed: true,
      event_terms_updated_at: await currentTermsUpdatedAt(board.event.slug),
    }),
  });
  expect(registered.status, JSON.stringify(registered.data)).toBe(201);
  const [code] = await waitFor(
    () => ticketCodesForEmail(email),
    (codes) => codes.length >= 1,
    { what: `a ticket to be issued to ${email}` },
  );
  return code;
}

/**
 * Every visitor's display name, by email, as STAFF see it.
 *
 * The public board never carries an email, so the only way a scenario can say
 * "this name belongs to the 21st scorer" is to ask the admin board, which does.
 */
async function usernamesByEmail(adminToken: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (let page = 1; ; page++) {
    const { status, data } = await leaderboard(adminToken, `?page=${page}&limit=10`);
    expect(status, JSON.stringify(data)).toBe(200);
    const rows = [
      ...(page === 1 ? ((data.podium ?? []) as Array<Record<string, unknown>>) : []),
      ...((data.standings ?? []) as Array<Record<string, unknown>>),
    ];
    for (const row of rows) names.set(String(row.email), String(row.username));
    if (page >= Number(data.total_pages ?? 1)) break;
  }
  return names;
}

function podium(page: Page) {
  return page.getByRole("list", { name: /top three/i }).getByRole("listitem");
}

/** The list's body rows — ranks 4 to 20. */
function standings(page: Page) {
  return page.getByRole("table", { name: "Standings" }).locator("tbody tr");
}

test.describe("US1: anyone watches the Top 20", () => {
  test("opens on the intro, hands over to the onboarding, and shows the board", async ({
    page,
  }) => {
    const board = await scoredBoard("lb-arrival", 3);

    await page.goto(`/events/${board.event.slug}/leaderboard`);

    const title = page.getByRole("heading", { name: "Welcome to Millions Vault" });
    await expect(title).toBeVisible();
    // FR-078: the title wears Overlock, the board's display face — and both
    // faces are served by this origin, so the family is next/font's local name.
    await expect(title).toHaveCSS("font-family", /Overlock/);
    // FR-003: within three seconds, with no press.
    await expect(
      page.getByRole("heading", { name: "How to Earn Points" }),
    ).toBeVisible({ timeout: 3_500 });
    await expect(page.getByText(/^Treat Yourself:/)).toBeVisible();
    await expect(page.getByText(/^Do it for the Story:/)).toBeVisible();
    await expect(page.getByText(/^Game On:/)).toBeVisible();

    await page.getByRole("button", { name: "View the Leaderboard" }).click();

    const heading = page.getByRole("heading", { name: "LEADERBOARD", exact: true });
    await expect(heading).toBeVisible();
    // FR-078: everything but that one title is Outfit, the staff console's
    // Inter nowhere in sight.
    await expect(heading).toHaveCSS("font-family", /Outfit/);
    await expect(page.getByText("Earn the most points to win the grand prize!")).toBeVisible();
    await expect(podium(page)).toHaveCount(3);
  });

  test("names exactly twenty participants and no email, anywhere it reaches the page", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const board = await scoredBoard("lb-top-twenty", 25);
    const names = await usernamesByEmail(board.adminToken);
    const ranked = board.emails.map((email) => names.get(email)!);
    expect(new Set(ranked).size, "the arranged names are not distinct").toBe(25);

    // Everything readable the page receives. The live stream is read
    // separately below: its body never ends, so it cannot be awaited here.
    const bodies: Promise<string>[] = [];
    page.on("response", (response) => {
      const type = response.headers()["content-type"] ?? "";
      if (type.includes("text/event-stream")) return;
      // Not scripts: a bundle is the same for every event and carries no data.
      if (/json|html|x-component|text\/plain/.test(type)) {
        bodies.push(response.text().catch(() => ""));
      }
    });

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await expect(podium(page)).toHaveCount(3);
    await expect(standings(page)).toHaveCount(17);

    for (let rank = 1; rank <= 3; rank++) {
      await expect(podium(page).nth(rank - 1)).toContainText(ranked[rank - 1]);
    }
    for (let rank = 4; rank <= 20; rank++) {
      await expect(standings(page).nth(rank - 4)).toContainText(ranked[rank - 1]);
    }
    // FR-007: nobody below twentieth, by name.
    for (let rank = 21; rank <= 25; rank++) {
      await expect(page.getByText(ranked[rank - 1], { exact: true })).toHaveCount(0);
    }

    // The read route and the first live frame, fetched from the page's own
    // origin exactly as the browser would.
    const read = await page.request.get(`/api/leaderboard/${board.event.id}`);
    expect(read.status()).toBe(200);
    const readBody = await read.text();
    expect(readBody).not.toContain(ranked[20]);

    const firstFrame = await page.evaluate(async (url) => {
      const response = await fetch(url);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let text = "";
      while (!text.includes("\n\n")) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      await reader.cancel();
      return text;
    }, `/api/leaderboard/${board.event.id}/stream`);
    expect(firstFrame).toContain(ranked[0]);
    expect(firstFrame).not.toContain(ranked[20]);

    // FR-005: no seeded email in the DOM, the read, the frame, or anything else
    // the page was sent.
    const seen = [await page.content(), readBody, firstFrame, ...(await Promise.all(bodies))];
    for (const email of board.emails) {
      for (const body of seen) expect(body).not.toContain(email);
    }
    // And no field that could carry one, in the two public payloads.
    for (const body of [readBody, firstFrame]) expect(body).not.toMatch(/"email"\s*:/);
  });

  test("puts the earlier of two equal scorers first", async ({ page }) => {
    // Both reach 100; the first adjustment lands first (FR-009).
    const board = await scoredBoard("lb-tie-break", 2, () => 100);
    const names = await usernamesByEmail(board.adminToken);

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);

    await expect(podium(page)).toHaveCount(2);
    await expect(podium(page).nth(0)).toContainText(names.get(board.emails[0])!);
    await expect(podium(page).nth(1)).toContainText(names.get(board.emails[1])!);
  });

  test("swaps two places live when points move, with no reload", async ({ page }) => {
    // 500, 400, 300, 200, 100.
    const board = await scoredBoard("lb-live-swap", 5);
    const names = await usernamesByEmail(board.adminToken);
    const fourth = names.get(board.emails[3])!;
    const fifth = names.get(board.emails[4])!;

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await expect(standings(page).nth(0)).toContainText(fourth);
    await expect(standings(page).nth(1)).toContainText(fifth);

    // Mark the document: a reload would replace it and lose the mark.
    await page.evaluate(() => {
      (window as unknown as { __notReloaded: boolean }).__notReloaded = true;
    });

    // #5 climbs to 250: past #4's 200, and short of #3's 300 — so the swap
    // happens inside the list rather than onto the podium.
    await adjustPoints(board.adminToken, board.emails[4], "150");

    // FR-011: within five seconds.
    await expect(standings(page).nth(0)).toContainText(fifth, { timeout: 5_000 });
    await expect(standings(page).nth(1)).toContainText(fourth);
    await expect(standings(page).nth(0)).toContainText("250");
    expect(
      await page.evaluate(
        () => (window as unknown as { __notReloaded?: boolean }).__notReloaded,
      ),
    ).toBe(true);
  });

  test("says the board is empty when nobody has scored", async ({ page }) => {
    const board = await scoredBoard("lb-empty", 0);

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);

    await expect(page.getByRole("status")).toContainText("No points on the board yet");
    await expect(page.getByRole("list", { name: /top three/i })).toHaveCount(0);
  });
});

test.describe("US1: there is no bare /leaderboard address", () => {
  /*
    It forwarded to whichever event was running until 2026-09-16, and the
    forwarding was withdrawn: choosing an event for a visitor is guesswork
    whenever zero or several are running, and a poster's QR code answers the
    question by naming its event. The route is simply not there now (FR-001).
  */
  test("answers /leaderboard as an address that does not exist", async ({ page }) => {
    // An event IS running, so this cannot pass by there being nothing to find.
    const running = await scoredBoard("lb-no-forwarder", 0, undefined, {
      admittingNow: true,
    });

    const response = await page.goto("/leaderboard");

    expect(response?.status()).toBe(404);
    // And the event's own board is still exactly where it was.
    await page.goto(`/events/${running.event.slug}/leaderboard?view=board`);
    await expect(page.getByRole("heading", { name: "LEADERBOARD" })).toBeVisible();
  });
});

test.describe("US2: a ticket holder checks where they stand", () => {
  const NOT_REGISTERED =
    "Email address not registered. Please contact the organizing committee if you're already registered.";

  test("refuses an address this event does not know, and recognises one it does", async ({
    page,
  }) => {
    const board = await scoredBoard("lb-identify", 3);
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);

    await page.getByRole("button", { name: "COME JOIN US!" }).click();
    await expect(page.getByText("Welcome to the JIVE Challenge!")).toBeVisible();
    // Nothing to send yet, so nothing to press.
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();

    const box = page.getByPlaceholder("name@email.com");
    await box.fill("stranger@example.com");
    await page.getByRole("button", { name: "Continue" }).click();

    // FR-017: the exact sentence, the dialog still open, the address still there.
    await expect(page.getByText(NOT_REGISTERED)).toBeVisible();
    await expect(box).toHaveValue("stranger@example.com");

    await box.fill(board.emails[0]);
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByText("YOUR TOTAL POINTS")).toBeVisible();
    await expect(page.getByRole("button", { name: "COME JOIN US!" })).toHaveCount(0);
  });

  test("leaves the board exactly as it was when the dialog is cancelled", async ({
    page,
  }) => {
    const board = await scoredBoard("lb-identify-cancel", 3);
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);

    await page.getByRole("button", { name: "COME JOIN US!" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();

    await expect(page.getByText("Welcome to the JIVE Challenge!")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "COME JOIN US!" })).toBeVisible();
    await expect(page.getByText("YOUR TOTAL POINTS")).toHaveCount(0);
  });

  test("tells the leader to keep it up, and keeps them recognised across a reload", async ({
    page,
  }) => {
    const board = await scoredBoard("lb-standing-first", 3);
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[0]);

    // Node 1524-30067's words since 2026-09-17 (FR-024).
    await expect(
      page.getByText("🏆 You're in 1st place! Keep it up!"),
    ).toBeVisible();
    await expect(page.getByText("Rank 1")).toBeVisible();

    await page.reload();

    /*
      A reload is opening the board afresh, so the INTRO plays again (FR-002) —
      but a device that already has a visitor is not taught how to earn points
      a second time (FR-003, changed 2026-09-21). Nothing is pressed here: no
      "View the Leaderboard" exists to press, and the standing arrives on the
      far side of the hold by itself.

      And the board still knows them through it: the assertion is held in a
      cookie, not in the page.
    */
    await expect(page.getByText("YOUR TOTAL POINTS")).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByRole("heading", { name: "How to Earn Points" }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "COME JOIN US!" })).toHaveCount(0);
    await expect(page.getByText("Rank 1")).toBeVisible();
  });

  test("forgets this device, and offers to start again", async ({ page }) => {
    /*
      FR-081. Phones get handed around at a venue, and the person holding one
      should be able to stop the board calling them somebody else.

      NOT A SIGN-OUT: identification is an assertion, so there is no session to
      end, and Principle XII forbids the words. What this asserts is the
      BEHAVIOUR — the cookie goes, the board offers "COME JOIN US!" again — and
      that it asked first.
    */
    const board = await scoredBoard("lb-forget", 3);
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[0]);
    await expect(page.getByText("YOUR TOTAL POINTS")).toBeVisible();

    await page.getByRole("button", { name: "Forget this device" }).click();
    const asking = page.getByRole("dialog");
    await expect(asking.getByText("Forget this device?")).toBeVisible();
    await asking.getByRole("button", { name: /yes, forget it/i }).click();

    // Anonymous again, without a reload — and the arrival does not replay.
    await expect(
      page.getByRole("button", { name: "COME JOIN US!" }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("YOUR TOTAL POINTS")).toHaveCount(0);
    await expect(page.getByText("Welcome to Millions Vault")).toHaveCount(0);

    // And it is the DEVICE that forgot: reloading still offers to start again.
    await page.reload();
    await page.getByRole("button", { name: "View the Leaderboard" }).click();
    await expect(
      page.getByRole("button", { name: "COME JOIN US!" }),
    ).toBeVisible();
  });

  test("tells somebody inside the twenty their place and the points to first", async ({
    page,
  }) => {
    // Ten scorers, 1000 down to 100. The eighth holds 300.
    const board = await scoredBoard("lb-standing-eighth", 10);
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);

    await identifyVisitor(page, board.emails[7]);

    await expect(page.getByText("Rank 8")).toBeVisible();
    // POINTS again since 2026-09-21 (node 933-3173, FR-025): first holds 1000,
    // the eighth 300. It counted the seven PEOPLE in between from 2026-09-16
    // until then.
    await expect(
      page.getByText("Need 700 points more to claim 1st place!"),
    ).toBeVisible();
    await expect(page.getByText("YOU", { exact: true })).toBeVisible();
  });

  test("recognises a ticket the gate has never scanned, on no points at all", async ({
    page,
  }) => {
    /*
      FR-016, clarified 2026-09-16. ADMISSION GATES EARNING, NOT RECOGNITION.

      Every holder in this file reaches the board without passing a gate, so the
      rule is exercised by construction throughout — what is NOT exercised
      anywhere else is the visitor who has earned NOTHING yet, because every
      other fixture adjusts points into existence first. That is the ordinary
      state of someone who just bought a ticket: they are in the queue outside,
      they have no points, and the board still has to be theirs.
    */
    const board = await scoredBoard("lb-zero-points", 3);
    const email = `queueing-${board.event.slug}@example.com`;
    const registered = await request(
      `/ticket/register/${board.registrationId}`,
      {
        method: "POST",
        body: JSON.stringify({
          slug: board.event.slug,
          name: "Still Queueing",
          email,
          phone: "081234567890",
          dob: "1996-04-12",
          gender_id: 1,
          agreed: true,
          event_terms_updated_at: await currentTermsUpdatedAt(board.event.slug),
        }),
      },
    );
    expect(registered.status, JSON.stringify(registered.data)).toBe(201);
    await waitFor(
      () => ticketCodesForEmail(email),
      (codes) => codes.length >= 1,
      { what: `a ticket to be issued to ${email}` },
    );
    // NOTHING IS ADJUSTED. No sale, no award, no scan at the entrance.

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, email);

    const card = page.getByRole("region", { name: "Your standing" });
    await expect(card.getByText("YOUR TOTAL POINTS")).toBeVisible();
    // The figure and its unit are two spans, so this reads the paragraph rather
    // than a bare "0" — the countdown in the same card prints raw numbers and
    // "0 days" would otherwise satisfy an exact-text assertion.
    await expect(card.getByText(/^0\s*POINTS$/)).toBeVisible();
    /*
      FR-027, changed 2026-09-17. Three scorers and room for seventeen more: the
      Top 20 is not the race on a board with room left, first place is. This
      read "1 more point to reach Top 20!" until then.

      The distance is POINTS since 2026-09-21 (FR-025) — first holds 300 and
      the visitor nothing — rather than the three people on the board.
    */
    await expect(
      page.getByText("Need 300 points more to claim 1st place!"),
    ).toBeVisible();
    // FR-026: no number, and no "YOU" on a board they are not on.
    await expect(page.getByText(/^Rank \d+$/)).toHaveCount(0);
    await expect(page.getByText("YOU", { exact: true })).toHaveCount(0);
    // The three who DID score are still the board.
    await expect(podium(page)).toHaveCount(3);
  });

  test("puts a visitor the gate admitted on the board, on no points, and the next one below them", async ({
    page,
  }) => {
    /*
      FR-008, FR-009, FR-011 — clarified 2026-09-17, Constitution v9.0.0.

      ADMISSION IS MEMBERSHIP. The holder above who was never scanned is
      recognised and NOT on the board; this one walks through the real gate and
      is on it at zero, with a place, before earning anything. The second
      admission proves the order (earliest first) and that it arrives LIVE — the
      board is already open when it happens.
    */
    const board = await scoredBoard("lb-admitted-zero", 3, undefined, {
      admittingNow: true,
      spare: 2,
    });
    const firstEmail = `first-in-${board.event.slug}@example.com`;
    await admitHolder(board.adminToken, await registerHolder(board, "First In", firstEmail));

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, firstEmail);

    await expect(page.getByText("Rank 4")).toBeVisible();
    await expect(page.getByText("YOU", { exact: true })).toBeVisible();
    // First holds 300; the gate moved no points, so they owe all of it.
    await expect(
      page.getByText("Need 300 points more to claim 1st place!"),
    ).toBeVisible();
    await expect(standings(page)).toHaveCount(1);
    // Their own row, on nothing: the gate moved no points (Principle XI).
    await expect(standings(page).first().locator("td").last()).toHaveText("0");

    await page.evaluate(() => {
      (window as unknown as { __notReloaded: boolean }).__notReloaded = true;
    });

    const secondEmail = `second-in-${board.event.slug}@example.com`;
    await admitHolder(board.adminToken, await registerHolder(board, "Second In", secondEmail));

    // Within FR-011's bound, below the first: admitted later, on the same zero.
    await expect(standings(page)).toHaveCount(2, { timeout: 5_000 });
    await expect(page.getByText("Rank 4")).toBeVisible();
    const names = await usernamesByEmail(board.adminToken);
    await expect(standings(page).nth(1)).toContainText(names.get(secondEmail)!);
    expect(
      await page.evaluate(
        () => (window as unknown as { __notReloaded?: boolean }).__notReloaded,
      ),
    ).toBe(true);
  });

  test("keeps the public board to the Top 20 when a twenty-first is admitted", async () => {
    /*
      FR-007, clarified 2026-09-17. Admission makes a participant, not a place on
      the venue screen: with twenty already on the board the newcomer ranks
      21st, and staff see them while the public page and its data do not.
    */
    test.setTimeout(180_000);
    const board = await scoredBoard("lb-admitted-cap", 20, undefined, { admittingNow: true });
    const email = `twenty-first-${board.event.slug}@example.com`;
    await admitHolder(board.adminToken, await registerHolder(board, "Twenty First", email));

    const names = await usernamesByEmail(board.adminToken);
    const handle = names.get(email);
    expect(handle, "staff do not see the admitted holder").toBeTruthy();

    const { status, data } = await request<Record<string, unknown>>(
      `/leaderboard/${board.event.id}`,
    );
    expect(status, JSON.stringify(data)).toBe(200);
    const entries = (data.entries ?? []) as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(20);
    expect(entries.map((entry) => entry.username)).not.toContain(handle);
  });

  test("never names a place for somebody outside the twenty, in the page or the response", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // Twenty-five scorers: the last holds 100, and twentieth holds 600.
    const board = await scoredBoard("lb-standing-beyond", 25);

    const standings: string[] = [];
    page.on("response", (response) => {
      // ENDS WITH `/me`, not merely contains it: `/_next/static/media/…` does
      // too, and a font parsed as JSON fails in a way that names nothing.
      if (!/\/api\/leaderboard\/[^/]+\/me$/.test(new URL(response.url()).pathname)) {
        return;
      }
      standings.push("");
      const at = standings.length - 1;
      void response
        .text()
        .then((body) => {
          standings[at] = body;
        })
        .catch(() => {});
    });

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[24]);

    await expect(
      page.getByText("Need 500 points more to reach Top 20!"),
    ).toBeVisible();
    // FR-026: no rank anywhere on the screen, and none in the answer either.
    await expect(page.getByText(/^Rank \d+$/)).toHaveCount(0);
    await expect(page.getByText("YOU", { exact: true })).toHaveCount(0);

    await expect
      .poll(() => standings.filter((body) => body !== "").length)
      .toBeGreaterThan(0);
    for (const body of standings.filter((body) => body !== "")) {
      expect(JSON.parse(body)).not.toHaveProperty("rank");
    }
  });

  test("moves the chip when somebody else overtakes, without a reload", async ({
    page,
  }) => {
    // Ten scorers. The eighth holds 300, the ninth 200.
    const board = await scoredBoard("lb-live-overtaken", 10);
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[7]);
    await expect(page.getByText("Rank 8")).toBeVisible();

    await page.evaluate(() => {
      (window as unknown as { __notReloaded: boolean }).__notReloaded = true;
    });

    // #9 climbs past them. Nothing about the visitor changes.
    await adjustPoints(board.adminToken, board.emails[8], "150");

    // FR-011: within five seconds, from the board's own frame.
    await expect(page.getByText("Rank 9")).toBeVisible({ timeout: 5_000 });
    /*
      AND THE SENTENCE DOES NOT MOVE WITH IT (FR-025, changed 2026-09-21). It
      counts POINTS to first place, and #9 going past changes neither the
      visitor's total nor the leader's — so 1000 − 300 is still the distance.
      The participant count this asserted until 2026-09-21 DID move here, from
      seven to eight; that is precisely the reading node 933-3173 withdrew.
    */
    await expect(
      page.getByText("Need 700 points more to claim 1st place!"),
    ).toBeVisible();
    // Their OWN total did not move; only the place did.
    await expect(page.getByLabel("Your standing").getByText("300")).toBeVisible();

    /*
      WHAT DOES MOVE IT IS THE LEADER PULLING AWAY (FR-025, FR-028). The gap is
      derived from the live board rather than from the `/me` read, so this
      arrives within FR-011's bound and without a reload: 1000 + 300 against
      the visitor's unchanged 300. A sentence computed once on arrival would
      still read 700.
    */
    await adjustPoints(board.adminToken, board.emails[0], "300");
    await expect(
      page.getByText("Need 1,000 points more to claim 1st place!"),
    ).toBeVisible({ timeout: 5_000 });
    expect(
      await page.evaluate(
        () => (window as unknown as { __notReloaded?: boolean }).__notReloaded,
      ),
    ).toBe(true);
  });

  test("marks the visitor when they climb into the twenty, and unmarks them when they fall out", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // Twenty-one scorers: twentieth holds 200, and the visitor, last, holds 100.
    const board = await scoredBoard("lb-live-join-twenty", 21);
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[20]);

    await expect(
      page.getByText("Need 100 points more to reach Top 20!"),
    ).toBeVisible();
    await expect(page.getByText("YOU", { exact: true })).toHaveCount(0);

    // Into the board: 100 + 150 = 250, past twentieth's 200.
    await adjustPoints(board.adminToken, board.emails[20], "150");

    await expect(page.getByText("YOU", { exact: true })).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("Rank 20")).toBeVisible();
    await expect(page.getByText(/claim 1st place!$/)).toBeVisible();

    // And out again: the one they passed takes the place back.
    await adjustPoints(board.adminToken, board.emails[19], "200");

    await expect(page.getByText("YOU", { exact: true })).toHaveCount(0, { timeout: 5_000 });
    await expect(page.getByText(/^Rank \d+$/)).toHaveCount(0);
    await expect(page.getByText(/points more to reach Top 20!$/)).toBeVisible();
  });
});

test.describe("US5: a visitor chooses their username", () => {
  test("renames the visitor on the chip and on the board", async ({ page }) => {
    const board = await scoredBoard("lb-rename", 3);
    const names = await usernamesByEmail(board.adminToken);
    const automatic = names.get(board.emails[0])!;

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[0]);
    await expect(podium(page).nth(0)).toContainText(automatic);

    await page.getByRole("button", { name: "Change username" }).click();
    await page.getByPlaceholder(automatic).fill("Arjuna");
    await page.getByRole("button", { name: "Save" }).click();

    // FR-034: the chip AND the board row, within five seconds, with no reload.
    await expect(page.getByText("Arjuna").first()).toBeVisible({ timeout: 5_000 });
    await expect(podium(page).nth(0)).toContainText("Arjuna", { timeout: 5_000 });
    await expect(podium(page).nth(0)).not.toContainText(automatic);
  });

  /*
    Spec 026 FR-019b, SC-064. A RENAME AFTER THE VISITOR'S IDENTITY IS GONE ASKS
    WHO THEY ARE.

    The action returns `identify: true` when the visitor cookie is missing or
    refused, and the dialog read only a message — of which there was none — so a
    visitor whose identity had lapsed was shown "Something went wrong" under the
    name and could press Save forever. The cookie is cleared from outside the
    page, the way an expiry or a cleared browser leaves it.
  */
  test("a rename after the visitor is no longer identified asks them to identify again", async ({
    page,
  }) => {
    const board = await scoredBoard("lb-rename-forgotten", 3);
    const names = await usernamesByEmail(board.adminToken);

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[0]);
    await page.getByRole("button", { name: "Change username" }).click();
    const box = page.getByPlaceholder(names.get(board.emails[0])!);
    await box.fill("Arjuna");

    await page.context().clearCookies({ name: `visitor_${board.event.id}` });
    await page.getByRole("button", { name: "Save" }).click();

    await expect(page.getByPlaceholder("name@email.com")).toBeVisible({
      timeout: 15_000,
    });
    await expect(box).toHaveCount(0);
  });

  test("refuses an empty name and a name somebody else holds", async ({ page }) => {
    const board = await scoredBoard("lb-rename-refused", 3);
    const names = await usernamesByEmail(board.adminToken);

    // The first visitor takes "Arjuna".
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[0]);
    await page.getByRole("button", { name: "Change username" }).click();
    await page.getByPlaceholder(names.get(board.emails[0])!).fill("Arjuna");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 15_000 });

    // A SECOND visitor, on a clean browser state, tries the same name in
    // another case — the index compares case-insensitively (FR-036).
    await page.context().clearCookies();
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await identifyVisitor(page, board.emails[1]);
    await page.getByRole("button", { name: "Change username" }).click();

    const box = page.getByPlaceholder(names.get(board.emails[1])!);
    // Nothing typed is nothing to save.
    await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();

    await box.fill("ARJUNA");
    await page.getByRole("button", { name: "Save" }).click();

    await expect(page.getByText("This username is already taken.")).toBeVisible({
      timeout: 15_000,
    });
    await expect(box).toHaveValue("ARJUNA");
  });
});

test.describe("US6: an organiser changes the default-name prefix", () => {
  test("renames every automatic name and leaves a chosen one alone", async ({
    page,
    context,
  }) => {
    // Three scorers: two keep their automatic names, one chooses "Arjuna".
    const board = await scoredBoard("lb-prefix", 3);
    const admin = await createEventAdmin(token, board.event.id);
    const adminToken = await staffLogin(admin.username, admin.password);

    const chooser = board.emails[1];
    const visitorToken = await visitorApiToken(board.event.id, chooser);
    const named = await request(
      `/leaderboard/${board.event.id}/visitor/username`,
      {
        method: "PUT",
        headers: { "X-Visitor-Token": visitorToken },
        body: JSON.stringify({ username: "Arjuna" }),
      },
    );
    expect(named.status, JSON.stringify(named.data)).toBe(200);

    const before = await usernamesByEmail(adminToken);
    const firstDigits = before.get(board.emails[0])!.slice(-8);
    const thirdDigits = before.get(board.emails[2])!.slice(-8);

    // A visitor is WATCHING the board while the organiser renames.
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await expect(podium(page).nth(1)).toContainText("Arjuna");

    // The organiser changes the prefix on their own event.
    const organiser = await context.newPage();
    await signInAs(organiser, admin, "/admin", /\/admin\//);
    await organiser.goto("/admin/event?tab=others");
    await organiser.getByLabel("Visitor handle prefix").fill("JIVER");
    await organiser.getByRole("button", { name: /save prefix/i }).click();
    await expect(organiser.getByText("Prefix saved.")).toBeVisible({ timeout: 15_000 });
    await organiser.close();

    // FR-038: the open board follows within five seconds, keeping each name's
    // own eight digits — so nothing about WHO is where has changed.
    await expect(podium(page).nth(0)).toContainText(`JIVER_${firstDigits}`, {
      timeout: 5_000,
    });
    await expect(podium(page).nth(2)).toContainText(`JIVER_${thirdDigits}`, {
      timeout: 5_000,
    });
    // The chosen name is the visitor's, whatever the organiser renames.
    await expect(podium(page).nth(1)).toContainText("Arjuna");

    // And the ranking is untouched: same three, same order.
    const after = await usernamesByEmail(adminToken);
    expect(after.get(board.emails[0])).toBe(`JIVER_${firstDigits}`);
    expect(after.get(board.emails[1])).toBe("Arjuna");
    expect(after.get(board.emails[2])).toBe(`JIVER_${thirdDigits}`);
  });

  test("stamps a ticket issued afterwards with the new prefix", async ({ page }) => {
    const board = await scoredBoard("lb-prefix-after", 1);
    const admin = await createEventAdmin(token, board.event.id);
    const adminToken = await staffLogin(admin.username, admin.password);

    await signInAs(page, admin, "/admin", /\/admin\//);
    await page.goto("/admin/event?tab=others");
    await page.getByLabel("Visitor handle prefix").fill("JIVER");
    await page.getByRole("button", { name: /save prefix/i }).click();
    await expect(page.getByText("Prefix saved.")).toBeVisible({ timeout: 15_000 });

    // A ticket registered after the change.
    const email = `after-prefix-${board.event.slug}@example.com`;
    const registered = await request(
      `/ticket/register/${board.registrationId}`,
      {
        method: "POST",
        body: JSON.stringify({
          slug: board.event.slug,
          name: "Later Arrival",
          email,
          phone: "081234567890",
          dob: "1996-04-12",
          gender_id: 1,
          agreed: true,
          event_terms_updated_at: await currentTermsUpdatedAt(board.event.slug),
        }),
      },
    );
    expect(registered.status, JSON.stringify(registered.data)).toBe(201);
    await waitFor(
      () => ticketCodesForEmail(email),
      (codes) => codes.length >= 1,
      { what: `a ticket to be issued to ${email}` },
    );
    await adjustPoints(adminToken, email, "10");

    const names = await usernamesByEmail(adminToken);
    expect(names.get(email)).toMatch(/^JIVER_\d{8}$/);
  });
});

test.describe("US7: staff reset an offensive username", () => {
  test("puts the visitor back on their automatic handle, on the open board", async ({
    page,
    context,
  }) => {
    /*
      FIVE SCORERS, AND THE CHOOSER IS THE FOURTH.

      The row menu belongs to the TABLE, and the table starts at #4 — the top
      three are on the podium, which carries no menu (FR-172). A chooser seeded
      into the podium would leave this scenario clicking a control that is not
      there, and the failure would read as a missing feature rather than a
      fixture that put the visitor in the wrong place.
    */
    const board = await scoredBoard("lb-username-reset", 5);
    const admin = await createEventAdmin(token, board.event.id);
    const adminToken = await staffLogin(admin.username, admin.password);

    // The handle their ticket was stamped with — what a reset must restore,
    // digits and all, rather than a fresh one.
    const chooser = board.emails[3];
    const automatic = (await usernamesByEmail(adminToken)).get(chooser)!;
    expect(automatic).toMatch(/^[A-Za-z0-9_-]+_\d{8}$/);

    const visitorToken = await visitorApiToken(board.event.id, chooser);
    const named = await request(
      `/leaderboard/${board.event.id}/visitor/username`,
      {
        method: "PUT",
        headers: { "X-Visitor-Token": visitorToken },
        body: JSON.stringify({ username: "Arjuna" }),
      },
    );
    expect(named.status, JSON.stringify(named.data)).toBe(200);

    // A visitor is WATCHING the board while the organiser takes the name back.
    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);
    await expect(standings(page).first()).toContainText("Arjuna");

    const organiser = await context.newPage();
    await signInAs(organiser, admin, "/admin", /\/admin\//);
    await organiser.goto("/admin/leaderboard");
    await organiser
      .getByRole("button", { name: /actions for Arjuna/i })
      .click();
    await organiser
      .getByRole("menuitem", { name: /reset username/i })
      .click();
    const dialog = organiser.getByRole("dialog");
    await expect(dialog).toContainText("Arjuna");
    await dialog.getByRole("button", { name: /yes, reset it/i }).click();

    // The console's own row carries the automatic handle again, which is how
    // this knows the write landed rather than that the dialog merely closed.
    await expect(
      organiser.getByRole("button", { name: `Actions for ${automatic}` }),
    ).toBeVisible({ timeout: 15_000 });
    await organiser.close();

    // FR-041: the open board follows within five seconds, with no reload, and
    // the visitor is back on the exact handle their ticket carries.
    await expect(standings(page).first()).toContainText(automatic, {
      timeout: 5_000,
    });
    await expect(page.getByText("Arjuna")).toHaveCount(0);

    // And the reset is what staff see too — the same name, from the API.
    expect((await usernamesByEmail(adminToken)).get(chooser)).toBe(automatic);
  });
});

test.describe("A set Event Time sees every movement as it happens (FR-132)", () => {
  /*
    ─────────────────────────────────────────────────────────────────────────────
    THE BOARD IS READ BEFORE THE POINTS MOVE, AND THAT READ IS THE SUBJECT.

    Reading a board builds the cached ranking for the window it is read under.
    Every movement after that has to reach the SAME ranking, or the board keeps
    serving what it built until the cache expires — ten minutes on a shipped
    deployment. Found 2026-09-17: every credit moved only the all-time ranking,
    so an event with "Set Event Time" saved showed nobody's new points, on the
    console and on the open board alike, while the ledger had them all.

    Hence one scenario per way points reach the ledger, each through the real
    operator it belongs to. A scenario that read the board only AFTER the
    points moved would rebuild from the ledger and pass against the bug.
    ─────────────────────────────────────────────────────────────────────────────
  */

  type WatchedBoard = {
    event: SeededEvent;
    adminToken: string;
    ticketCode: string;
    holderEmail: string;
    window: { from: string; to: string };
  };

  /** An admitted holder on an event whose Event Time is set, with both boards already read. */
  async function watchedBoard(slug: string): Promise<WatchedBoard> {
    const { event, ticketCode, holderEmail } = await eventWithIssuedTicket(token, slug);
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    await admitHolder(adminToken, ticketCode);

    // Four distinct figures, so a board showing the wrong movement cannot pass.
    await setPointSettings(adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "25",
      socialPointsPerUpload: "30",
      socialUploadLimit: 1,
    });

    const window = { from: isoHoursFromNow(-1), to: isoHoursFromNow(24) };
    await setLeaderboardWindow(adminToken, window.from, window.to);

    const at = { event, adminToken, ticketCode, holderEmail, window };
    // Read BEFORE anything moves, so the cached ranking exists and the movement
    // has to reach it. The holder is already on both boards, at zero: the gate
    // admitted them (spec 029 FR-008, clarified 2026-09-17).
    await expectBoards(at, [0]);
    return at;
  }

  /**
   * Both boards, polled for FR-132's five seconds: the console's, which carries
   * addresses, and the open board, which carries only a place and a figure.
   */
  async function expectBoards(at: WatchedBoard, points: number[]): Promise<void> {
    const expected = points.map((figure) => [at.holderEmail, figure]);
    await expect
      .poll(
        async () => {
          const board = await leaderboard(at.adminToken);
          expect(board.status, JSON.stringify(board.data)).toBe(200);
          return boardRows(board).map((row) => [row.email, Number(row.points)]);
        },
        { timeout: 5_000, message: "the console's leaderboard" },
      )
      .toEqual(expected);

    await expect
      .poll(
        async () => {
          const board = await request<{ entries: Array<{ points: string }> }>(
            `/leaderboard/${at.event.id}`,
          );
          expect(board.status, JSON.stringify(board.data)).toBe(200);
          return board.data.entries.map((entry) => Number(entry.points));
        },
        { timeout: 5_000, message: "the open board" },
      )
      .toEqual(points);
  }

  test("shows a tenant's sale", async () => {
    const at = await watchedBoard("lb-window-sale");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    const sale = await recordSale(cashierToken, at.ticketCode, "50000");
    expect(sale.status, JSON.stringify(sale.data)).toBe(200);

    await expectBoards(at, [50]);
  });

  test("shows a game master's award", async () => {
    const at = await watchedBoard("lb-window-game");
    const booth = await createBooth(at.adminToken);
    const operator = await createBoothUser(at.adminToken, booth.id);
    const operatorToken = await staffLogin(operator.username, operator.password);

    const granted = await awardAtBooth(operatorToken, await ticketIdFor(at.ticketCode));
    expect(granted.status, JSON.stringify(granted.data)).toBe(200);

    await expectBoards(at, [25]);
  });

  test("shows a claimed story mission", async () => {
    const at = await watchedBoard("lb-window-story");

    await submitStoryViaApi(
      await visitorApiToken(at.event.id, at.holderEmail),
      at.event.id,
    );

    await expectBoards(at, [30]);
  });

  test("shows an admin's manual adjustment", async () => {
    const at = await watchedBoard("lb-window-adjust");

    await adjustPoints(at.adminToken, at.holderEmail, "40");

    await expectBoards(at, [40]);
  });

  test("shows what moved while a different Event Time was set", async () => {
    // The window read above is cached. Points move under a SECOND window, and
    // the admin then returns to the first: its cached ranking predates the
    // movement and must not be what the board serves.
    const at = await watchedBoard("lb-window-return");

    await setLeaderboardWindow(at.adminToken, isoHoursFromNow(-2), isoHoursFromNow(24));
    await adjustPoints(at.adminToken, at.holderEmail, "40");
    await setLeaderboardWindow(at.adminToken, at.window.from, at.window.to);

    await expectBoards(at, [40]);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * THE BOARD SAYS WHOSE EVENT IT IS (spec 031 FR-006, FR-007).
 *
 * The board already wore an uploaded logo. What spec 031 changed is the other
 * branch: an event with none used to get its NAME as bare text, which read as a
 * styling lapse rather than as "this event has no logo" — and disagreed with
 * every other event-scoped surface.
 *
 * Unlike the guest purchase header, NEITHER of these resolves anything in the
 * browser. The board receives its event as server-rendered props and the mission
 * page reads the event detail server-side, so the mark is correct on the first
 * paint. SC-006 requires that they never acquire the guest header's transition
 * merely because they share a component.
 * ═══════════════════════════════════════════════════════════════════════════
 */
test.describe("the event's mark on the board", () => {  /*
    `page.locator("header")`, NOT `getByRole("banner")`. A <header> nested inside
    <main> carries no implicit banner role — which is the same rule that keeps
    the guest surface down to exactly one banner, and it applies here because the
    leaderboard draws its own chrome inside its main region rather than inheriting
    the site header.
  */

  test("the board wears the event's uploaded logo", async ({ page }) => {
    const board = await scoredBoard("lb-logo", 3);
    const logoURL = await attachEventLogo(board.event.id, token);

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);

    await expect(
      page.locator("header").getByRole("img").first(),
    ).toHaveAttribute("src", logoURL);
  });

  test("an event with no logo gets the icon mark and its name", async ({
    page,
  }) => {
    const board = await scoredBoard("lb-logo-absent", 3);

    await page.goto(`/events/${board.event.slug}/leaderboard?view=board`);

    const header = page.locator("header");
    await expect(header.getByText(board.event.name)).toBeVisible();
    await expect(header.getByRole("img")).toHaveCount(0);
  });
});
