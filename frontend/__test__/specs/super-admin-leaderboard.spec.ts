import { expect, test, type Page } from "@playwright/test";

import {
  adminLogin,
  createEvent,
  flushCache,
  isoDaysFromNow,
  request,
  staffCredentialHeader,
  updateEvent,
  type SeededEvent,
} from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity, config } from "../support/env";
import { AdminConsole } from "../support/journey";
import {
  adjustPoints,
  chooseUsername,
  registerHolder,
  scoredBoard,
  usernamesByEmail,
} from "../support/points";
import {
  boardRows,
  createEventAdmin,
  eventLeaderboard,
  leaderboard,
  ledger,
  signInAs,
  staffLogin,
} from "../support/staff";

test.use(clientIdentity("super-admin-leaderboard"));

/**
 * The Super Admin's leaderboard (2026-09-23).
 *
 * The event Admin's board, run from the platform console: the same podium,
 * table, search, live stream, duration, adjustment and username reset — for
 * ONE event at a time, named in the address.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EVENT IS THE PATH, AND EVERYTHING BELOW IS ABOUT THAT.
 *
 * An Admin's routes read the event from the credential. A Super Admin's
 * credential carries none, so the Admin's routes looked for an event that was
 * not there: the read answered 500, the stream opened and closed in a loop, and
 * an adjustment said the visitor "holds no ticket". Every capability therefore
 * has a path-scoped twin, and the failure worth catching is not a refusal — it
 * is a write that SUCCEEDS at the wrong event. That is why the capability
 * scenarios arrange one visitor holding tickets at two events at once.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Which board opens is a decision rather than an accident (clarified
 * 2026-09-23): the PUBLISHED event that starts LAST. The picker lists every
 * event, drafts and finished ones included, and offers no "All events" — a
 * ranking across events would add points that were never comparable.
 *
 * The empty world is testable for real here, but a truncated database alone
 * does not give you one. The default is read from the published-events list,
 * which the API caches in Redis. Truncation is plain SQL, so the cache never
 * hears about it, and Redis outlives the run. Measured 2026-09-23: after a
 * scenario that opened a board, the next "No events yet" check was redirected
 * to that scenario's event, which no longer existed, and got the console's
 * 404. So every scenario also flushes the cache through the real route. With
 * that done, and specs running one at a time, nothing adds an event underneath
 * the check.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
  // After the truncation, and through the API rather than around it: see the
  // header. The route answers 200 with the cache off as well, so this holds in
  // both of Principle VII's modes.
  const flushed = await flushCache(token);
  expect(flushed.status, JSON.stringify(flushed.data)).toBe(200);
});

/**
 * The name a ledger entry shows for the Super Admin.
 *
 * `seedAdmin` derives it from the email in exactly this way. Asserting it is how
 * an adjustment is shown to be the SUPER ADMIN's rather than the event Admin's
 * the fixture also created — both could have written an identical entry.
 */
const SUPER_ADMIN_NAME = config.admin.email.split("@")[0];

async function signInAsSuperAdmin(page: Page): Promise<void> {
  await new AdminConsole(page).signIn(config.admin.username, config.admin.password);
}

function boardAt(eventID: string): string {
  return `/super-admin/leaderboard/${eventID}`;
}

/** The board's address EXACTLY — no query left over from the last event. */
function onBoard(eventID: string): RegExp {
  return new RegExp(`/super-admin/leaderboard/${eventID}$`);
}

/**
 * Opens one event's board and waits until it is SUBSCRIBED.
 *
 * The stream opens in an effect after hydration, which makes it the last thing
 * to happen on arrival. Waiting for it means every control on the page answers
 * a click — and it proves, on every board this file opens, that the stream this
 * console asks for exists for that event, whatever its status.
 */
async function openBoard(page: Page, eventID: string): Promise<void> {
  await page.goto(boardAt(eventID));
  // ATTACHED, not visible: the signal carries no chrome and renders `hidden`.
  await expect(page.locator('[data-live="connected"]')).toBeAttached({
    timeout: 20_000,
  });
}

function podium(page: Page) {
  return page.getByRole("list", { name: "Top three" });
}

/** The table's body rows: rank 4 onwards. */
function tableRows(page: Page) {
  return page.getByRole("table").locator("tbody tr");
}

/**
 * The event picker's trigger, named by what it says.
 *
 * It is an unlabelled button whose text IS its state — the event's name, or the
 * placeholder when nothing is chosen — so the name is the assertion.
 */
function picker(page: Page, says: string) {
  return page.getByRole("button", { name: says, exact: true });
}

/** One visitor's in-window figure, as the event's own Admin reads it. */
async function pointsOf(adminToken: string, email: string): Promise<number> {
  const rows = boardRows(await leaderboard(adminToken, "?limit=50"));
  return Number(rows.find((row) => row.email === email)?.points ?? NaN);
}

/**
 * Moves a published event's start EARLIER, to `days` from now.
 *
 * Only ever earlier, keeping the standard +31d end: a registration event's
 * ticket windows sit inside its original +30d/+31d span, and widening is the one
 * move that keeps them there (spec 015 FR-005). Through the real PUT, which is
 * also what invalidates the cached event list the default is read from.
 */
async function startsIn(event: SeededEvent, days: number): Promise<void> {
  const moved = await updateEvent(token, event.id, {
    name: event.name,
    slug: event.slug,
    status: "PUBLISHED",
    start_date: isoDaysFromNow(days),
    end_date: isoDaysFromNow(31),
  });
  expect(moved.status, JSON.stringify(moved.data)).toBe(200);
}

/**
 * Five events whose natural orders all disagree about which one is "first".
 *
 *   created  name              status     starts
 *   1st      Zebra Nights      PUBLISHED  +25d
 *   2nd      Mango Market      PUBLISHED  +30d   <- the default
 *   3rd      Aurora Expo       PUBLISHED  +20d
 *   4th      Borealis Preview  DRAFT      +45d
 *   5th      Comet Finale      COMPLETED  +40d
 *
 * Every plausible wrong rule opens something else: the picker's own order (by
 * name) opens Aurora, the oldest event Zebra, the newest Comet, the latest start
 * whatever the status Borealis, and "anything but a draft" Comet. Only "the
 * published event that starts last" opens Mango, which is first on none of the
 * other lists.
 *
 * A COMPLETED event starting in the future is deliberate, not realistic: status
 * is stored and never derived from dates (FR-233), and it must start after Mango
 * to catch a rule that merely leaves drafts out.
 *
 * Each board's leader is NAMED, so the podium says whose board is on screen.
 */
async function catalogue(scorers: number) {
  const zebra = await scoredBoard(token, "zebra-nights", 1, undefined, {
    name: "Zebra Nights",
  });
  await startsIn(zebra.event, 25);
  const mango = await scoredBoard(token, "mango-market", scorers, undefined, {
    name: "Mango Market",
  });
  const aurora = await scoredBoard(token, "aurora-expo", scorers, undefined, {
    name: "Aurora Expo",
  });
  await startsIn(aurora.event, 20);
  const draft = await createEvent(token, {
    slug: "borealis-preview",
    name: "Borealis Preview",
    status: "DRAFT",
    startDate: isoDaysFromNow(45),
    endDate: isoDaysFromNow(46),
  });
  const completed = await createEvent(token, {
    slug: "comet-finale",
    name: "Comet Finale",
    status: "COMPLETED",
    startDate: isoDaysFromNow(40),
    endDate: isoDaysFromNow(41),
  });

  await chooseUsername(zebra.event.id, zebra.emails[0], "Zebra Zed");
  await chooseUsername(mango.event.id, mango.emails[0], "Mango Maven");
  await chooseUsername(aurora.event.id, aurora.emails[0], "Aurora Ace");

  return { zebra, mango, aurora, draft, completed };
}

/**
 * Two events running side by side, and one visitor holding a ticket at BOTH.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SHARED VISITOR IS WHAT GIVES "THIS EVENT ONLY" ITS TEETH.
 *
 * Aimed at the wrong event, an action on somebody who holds no ticket there is
 * REFUSED — the operator sees an error and so does a test. Aimed at the wrong
 * event for somebody who DOES hold one there, it succeeds, silently, on another
 * event's ledger. Only the second is a failure a scenario can miss.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Here: five scorers on 500..100, so the podium is full and the table has #4 and
 * #5; the shared visitor is #4 on 200. There: four scorers on 4000..1000 and the
 * shared visitor #5 on 50 — so there's #4 is somebody who exists nowhere else,
 * which is what a search scoped to the wrong event would find.
 *
 * Both admit NOW, so today is inside each event and the duration calendar offers
 * it.
 */
async function twoBoards() {
  const here = await scoredBoard(token, "harbour-nights", 5, undefined, {
    name: "Harbour Nights",
    admittingNow: true,
  });
  const there = await scoredBoard(
    token,
    "thornfield-fair",
    4,
    (index) => (4 - index) * 1000,
    { name: "Thornfield Fair", admittingNow: true },
  );
  const shared = here.emails[3];
  await registerHolder(there, "Player Shared", shared);
  await adjustPoints(there.adminToken, shared, "50");
  return { here, there, shared };
}

test.describe("Which board opens", () => {
  test("with no events at all, says so and offers nothing to act on", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    // From the rail, as an operator arrives: the link is part of the feature.
    await page
      .getByRole("navigation")
      .getByRole("link", { name: "Leaderboard", exact: true })
      .click();

    await expect(page).toHaveURL(/\/super-admin\/leaderboard$/);
    await expect(page.getByText("No events yet", { exact: true })).toBeVisible();

    // Nothing to pick and nothing to set a duration on. getByText rather than a
    // role for the absences: "Open Leaderboard" is an anchor the shared Button
    // stamps role=button, and a negative under the wrong role passes vacuously.
    await expect(page.getByRole("button", { name: "Choose an event" })).toHaveCount(0);
    await expect(podium(page)).toHaveCount(0);
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByText("Set Event Time")).toHaveCount(0);
    await expect(page.getByText("Open Leaderboard")).toHaveCount(0);
  });

  test("opens the published event that starts last, whatever its name or age", async ({
    page,
  }) => {
    const world = await catalogue(1);

    await signInAsSuperAdmin(page);
    await page
      .getByRole("navigation")
      .getByRole("link", { name: "Leaderboard", exact: true })
      .click();

    // A REDIRECT to the event's own address, not a board rendered at the bare
    // one: every island below reads its event from the `[id]` segment.
    await expect(page).toHaveURL(onBoard(world.mango.event.id));
    await expect(picker(page, "Mango Market")).toBeVisible();
    await expect(podium(page)).toContainText("Mango Maven");
    for (const elsewhere of ["Zebra Zed", "Aurora Ace"]) {
      await expect(page.getByText(elsewhere)).toHaveCount(0);
    }
  });

  test("with events but none published, opens none and asks for a choice", async ({
    page,
  }) => {
    const draft = await createEvent(token, {
      slug: "borealis-preview",
      name: "Borealis Preview",
      status: "DRAFT",
    });
    await createEvent(token, {
      slug: "comet-finale",
      name: "Comet Finale",
      status: "COMPLETED",
    });

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/leaderboard");

    // No fallback to a draft: a board nobody can be on yet looks broken.
    await expect(
      page.getByText("Choose an event to see its leaderboard", { exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/super-admin\/leaderboard$/);
    await expect(podium(page)).toHaveCount(0);
    await expect(page.getByText("Set Event Time")).toHaveCount(0);
    await expect(page.getByText("Open Leaderboard")).toHaveCount(0);

    // The picker is there, with NOTHING chosen — and the choice it offers is
    // real: a draft's board opens, because a duration is often set before an
    // event does.
    await picker(page, "Choose an event").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Borealis Preview", exact: true })
      .click();
    await expect(page).toHaveURL(onBoard(draft.id));
    await expect(page.getByText("Nobody has scored yet", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Set Event Time" })).toBeVisible();
  });
});

test.describe("The event picker", () => {
  test("lists every event, offers no All events, and a choice re-scopes the board", async ({
    page,
  }) => {
    // Four scorers on the two boards compared, so each has a TABLE row as well
    // as a podium: a switch that re-rendered one half and not the other is the
    // defect keying the islands by event exists to prevent.
    const world = await catalogue(4);

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/leaderboard");
    await expect(page).toHaveURL(onBoard(world.mango.event.id));
    await expect(page.locator('[data-live="connected"]')).toBeAttached({
      timeout: 20_000,
    });
    await expect(tableRows(page).first()).toContainText(world.mango.emails[3]);

    await picker(page, "Mango Market").click();
    const offered = page.getByRole("dialog");
    // EVERY event, in the picker's own order (by name), and nothing else: this
    // exact list is what proves there is no "All events" row, and that drafts
    // and finished events are offered alongside published ones.
    await expect(offered.getByRole("button")).toHaveText([
      "Aurora Expo",
      "Borealis Preview",
      "Comet Finale",
      "Mango Market",
      "Zebra Nights",
    ]);
    await expect(page.getByText(/all events/i)).toHaveCount(0);

    await offered.getByRole("button", { name: "Aurora Expo", exact: true }).click();

    await expect(page).toHaveURL(onBoard(world.aurora.event.id));
    await expect(picker(page, "Aurora Expo")).toBeVisible();
    await expect(podium(page)).toContainText("Aurora Ace");
    await expect(podium(page)).not.toContainText("Mango Maven");
    await expect(tableRows(page).first()).toContainText(world.aurora.emails[3]);
    await expect(page.getByText(world.mango.emails[3])).toHaveCount(0);
    // And the new board is live on its OWN stream, not left on the old one.
    await expect(page.locator('[data-live="connected"]')).toBeAttached({
      timeout: 20_000,
    });
  });
});

test.describe("An address that names no event", () => {
  /*
    BOTH ARE THE CONSOLE'S 404, AND NEITHER IS AN ERROR BOUNDARY.

    A malformed id and an unknown one fail differently underneath — the event
    read refuses the first as a validation error, the ranking read answers 404
    for both — and an error boundary would offer a retry that can never work.
    An event exists in both scenarios, so the bare index would redirect: this is
    about the ADDRESS, not an empty world.
  */
  for (const [what, id] of [
    ["an unknown event", "00000000-0000-4000-8000-000000000000"],
    ["a malformed id", "not-an-event"],
  ] as const) {
    test(`${what} is the console's not-found page`, async ({ page }) => {
      await createEvent(token, { slug: "harbour-nights", name: "Harbour Nights" });
      await signInAsSuperAdmin(page);

      await page.goto(boardAt(id));

      await expect(
        page.getByRole("heading", { name: "We couldn't find that record" }),
      ).toBeVisible();
      await expect(page.getByText("Set Event Time")).toHaveCount(0);
      // The console's navigation stays, so the way back is one click.
      await expect(
        page.getByRole("navigation").getByRole("link", { name: "Leaderboard", exact: true }),
      ).toBeVisible();
    });
  }

  test("the stream for an unknown event is refused, never opened empty", async ({
    page,
  }) => {
    /*
      The stream answers its status BEFORE it writes the SSE headers. Checked
      after them, an unknown event got a 200 and a stream that never carries a
      frame — which EventSource treats as healthy, so the board would sit on
      "connecting" forever with nothing to say why.

      A 200 here would also never finish, so the request's own timeout is what
      fails the scenario in that case.
    */
    await signInAsSuperAdmin(page);
    const response = await page.request.get(
      "/api/super-admin/events/00000000-0000-4000-8000-000000000000/leaderboard/stream",
      { timeout: 10_000 },
    );
    expect(response.status()).toBe(404);
  });
});

test.describe("The chosen event's board does what the Admin's does, there only", () => {
  test("splits podium and table, and searches inside the chosen event", async ({
    page,
  }) => {
    const { here, there } = await twoBoards();
    const names = await usernamesByEmail(here.adminToken);

    await signInAsSuperAdmin(page);
    await openBoard(page, here.event.id);

    // The top three on the podium, and the table starting at #4 (FR-172).
    await expect(podium(page).getByRole("listitem")).toHaveCount(3);
    for (const email of here.emails.slice(0, 3)) {
      await expect(podium(page)).toContainText(names.get(email)!);
    }
    await expect(tableRows(page)).toHaveCount(2);
    await expect(tableRows(page).first()).toContainText("#4");
    await expect(tableRows(page).first()).toContainText(here.emails[3]);
    await expect(tableRows(page).nth(1)).toContainText(here.emails[4]);
    for (const email of there.emails) {
      await expect(page.getByText(email)).toHaveCount(0);
    }

    // A search is the API's, scoped by the same address (FR-171).
    const search = page.getByRole("searchbox", { name: "Search by username or email" });
    await search.fill(here.emails[4]);
    await expect(page).toHaveURL(/[?&]query=/);
    await expect(tableRows(page)).toHaveCount(1);
    await expect(tableRows(page).first()).toContainText(here.emails[4]);

    // There's #4 exists at no other event, so a search sent to the wrong one
    // would FIND them. Here, nobody below the podium matches.
    await search.fill(there.emails[3]);
    await expect(
      page.getByText("Nobody below the top three matches that search."),
    ).toBeVisible();
    // And the podium ignores the search (FR-172).
    await expect(podium(page)).toContainText(names.get(here.emails[0])!);
  });

  test("is live on the chosen event's stream, and deaf to another's", async ({
    page,
  }) => {
    const { here, there } = await twoBoards();
    const hereNames = await usernamesByEmail(here.adminToken);
    const thereNames = await usernamesByEmail(there.adminToken);

    await signInAsSuperAdmin(page);
    await openBoard(page, here.event.id);
    // Survives anything but a reload, so the update below is proven PUSHED.
    await page.evaluate(() => {
      (window as unknown as { stillHere: boolean }).stillHere = true;
    });

    // The other event moves FIRST. A board subscribed to it would draw its
    // podium from this frame; one subscribed here never hears of it.
    await adjustPoints(there.adminToken, there.emails[3], "90000");
    // Then this event: its last-placed visitor overtakes everybody.
    const climber = here.emails[4];
    await adjustPoints(here.adminToken, climber, "5000");

    await expect(podium(page)).toContainText(hereNames.get(climber)!, {
      timeout: 20_000,
    });
    await expect(podium(page)).not.toContainText(thereNames.get(there.emails[3])!);
    expect(
      await page.evaluate(() => (window as unknown as { stillHere?: boolean }).stillHere),
    ).toBe(true);
  });

  test.describe(() => {
    /*
      THE BROWSER IN THE APP'S OWN ZONE, for this scenario only.

      The calendar draws days in the READER's zone and the API checks a duration
      day-granular in the APP's (Asia/Jakarta). Left to the host, a runner on UTC
      between 19:00 and midnight picks a "today" that is already tomorrow's
      event in Jakarta and is refused — a clock-dependent red that says nothing
      about which event the write reached, which is this scenario's subject.
    */
    test.use({ timezoneId: "Asia/Jakarta" });

    test("sets the chosen event's duration, and no other event's", async ({ page }) => {
      const { here, there } = await twoBoards();

      await signInAsSuperAdmin(page);
      await openBoard(page, here.event.id);

      // Today, as the BROWSER draws it: the calendar is in the reader's zone, and
      // so is the midnight the chosen day is saved as.
      const today = await page.evaluate(() => {
        const now = new Date();
        return {
          day: now.getDate(),
          month: now.toLocaleString("en-US", { month: "long" }),
          midnight: new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
        };
      });

      await page.getByRole("button", { name: "Set Event Time" }).click();
      const form = page.getByRole("form", { name: "Leaderboard duration" });
      const start = form.locator("label").filter({ hasText: "Start Time" }).getByRole("button");
      await start.click();
      /*
        MATCHED BY MONTH AS WELL AS NUMBER, as the Admin's duration scenario does:
        a month grid carries its neighbours' leading and trailing days, so the
        number alone can find the same date in another month.
      */
      await page
        .getByRole("gridcell")
        .filter({ hasText: new RegExp(`^${today.day}$`) })
        .filter({ has: page.locator(`button[aria-label*="${today.month}"]`) })
        .first()
        .locator("button")
        .click();
      // The calendar stays open after a pick (a single date with a time); close
      // it the way a reader would, leaving the dialog open behind it.
      await page.keyboard.press("Escape");
      await expect(start).not.toHaveText("Pick a date and time");
      await form.getByRole("button", { name: "Save Changes" }).click();
      await expect(form).toBeHidden();

      // Read back through each event's OWN Admin, whose event is their credential
      // — an oracle that shares nothing with the path the Super Admin wrote to.
      const saved = await leaderboard(here.adminToken);
      expect(saved.data.from).not.toBeNull();
      expect(new Date(String(saved.data.from)).toISOString()).toBe(today.midnight);
      expect(saved.data.to).toBeNull();

      const untouched = await leaderboard(there.adminToken);
      expect(untouched.data.from).toBeNull();
      expect(untouched.data.to).toBeNull();

      // And the Super Admin's own read agrees about which event holds it.
      expect((await eventLeaderboard(token, here.event.id)).data.from).toBe(saved.data.from);
    });
  });

  test("adjusts points on the chosen event's ledger, and no other event's", async ({
    page,
  }) => {
    const { here, there, shared } = await twoBoards();
    const name = (await usernamesByEmail(here.adminToken)).get(shared)!;
    const before = {
      here: await pointsOf(here.adminToken, shared),
      there: await pointsOf(there.adminToken, shared),
    };
    expect(before).toEqual({ here: 200, there: 50 });
    const reason = "Super Admin settled a disputed sale";

    await signInAsSuperAdmin(page);
    await openBoard(page, here.event.id);

    // #4, so the TABLE's row menu — the podium's pencil opens the same dialog.
    await page.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Adjust points" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/edit visitor points/i)).toBeVisible();
    // Direction left on its default, ADD: the entry below must read +7.
    await dialog.getByRole("textbox", { name: "Points" }).fill("7");
    await dialog.getByRole("textbox", { name: "Reason" }).fill(reason);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();

    await expect.poll(() => pointsOf(here.adminToken, shared)).toBe(before.here + 7);
    expect(await pointsOf(there.adminToken, shared)).toBe(before.there);

    // One new entry on THIS event's ledger, attributed to the Super Admin.
    const entries = (await ledger(here.adminToken, "?limit=50")).data.items as Array<
      Record<string, unknown>
    >;
    const written = entries.filter((entry) => entry.reason === reason);
    expect(written).toHaveLength(1);
    expect(written[0].source).toBe("ADMIN_ADJUSTMENT");
    expect(String(written[0].delta)).toBe("7");
    expect(written[0].email).toBe(shared);
    expect(written[0].created_by).toBe(SUPER_ADMIN_NAME);

    // And nothing on the other event's, where the same visitor also holds a
    // ticket and the write would have been ACCEPTED had it been sent there.
    const elsewhere = (await ledger(there.adminToken, "?limit=50")).data.items as Array<
      Record<string, unknown>
    >;
    expect(elsewhere.some((entry) => entry.reason === reason)).toBe(false);
  });

  test("resets a username on the chosen event, and leaves another event's alone", async ({
    page,
  }) => {
    const { here, there, shared } = await twoBoards();
    // The handle their ticket here was stamped with — what a reset restores.
    const automatic = (await usernamesByEmail(here.adminToken)).get(shared)!;
    expect(automatic).toMatch(/_\d{8}$/);
    // The SAME chosen name at both events: a reset aimed at the wrong one would
    // succeed, and the screen here would still say "Arjuna".
    await chooseUsername(here.event.id, shared, "Arjuna");
    await chooseUsername(there.event.id, shared, "Arjuna");

    await signInAsSuperAdmin(page);
    await openBoard(page, here.event.id);

    await page.getByRole("button", { name: "Actions for Arjuna" }).click();
    await page.getByRole("menuitem", { name: "Reset username" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Arjuna");
    await dialog.getByRole("button", { name: "Yes, reset it" }).click();

    // The console's own row carries the automatic handle again, which is how
    // this knows the write landed rather than that the dialog merely closed.
    await expect(
      page.getByRole("button", { name: `Actions for ${automatic}` }),
    ).toBeVisible({ timeout: 15_000 });

    expect((await usernamesByEmail(here.adminToken)).get(shared)).toBe(automatic);
    expect((await usernamesByEmail(there.adminToken)).get(shared)).toBe("Arjuna");
  });
});

test.describe("Open Leaderboard", () => {
  test("links to the chosen published event's public board, and to nothing else", async ({
    page,
  }) => {
    /*
      The public board serves PUBLISHED events only, so for a draft or a
      finished one the link would open a 404 in a new tab — and a Super Admin
      reaches those boards routinely, because the picker lists them.
    */
    const harbour = await createEvent(token, { slug: "harbour-nights", name: "Harbour Nights" });
    const thornfield = await createEvent(token, {
      slug: "thornfield-fair",
      name: "Thornfield Fair",
      startDate: isoDaysFromNow(20),
      endDate: isoDaysFromNow(21),
    });
    const draft = await createEvent(token, {
      slug: "borealis-preview",
      name: "Borealis Preview",
      status: "DRAFT",
    });
    const completed = await createEvent(token, {
      slug: "comet-finale",
      name: "Comet Finale",
      status: "COMPLETED",
    });

    await signInAsSuperAdmin(page);
    await openBoard(page, harbour.id);
    // An anchor the shared Button stamps role=button.
    const open = page.getByRole("button", { name: "Open Leaderboard" });
    await expect(open).toHaveAttribute(
      "href",
      `/events/${harbour.slug}/leaderboard?view=board`,
    );
    // And the board it names answers.
    const served = await page.request.get(`/events/${harbour.slug}/leaderboard?view=board`);
    expect(served.status()).toBe(200);

    // Switching events moves the link with the board.
    await picker(page, "Harbour Nights").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Thornfield Fair", exact: true })
      .click();
    await expect(page).toHaveURL(onBoard(thornfield.id));
    await expect(open).toHaveAttribute(
      "href",
      `/events/${thornfield.slug}/leaderboard?view=board`,
    );

    // A draft and a finished event: the board is served, the link is not.
    for (const unpublished of [draft, completed]) {
      await openBoard(page, unpublished.id);
      await expect(page.getByRole("button", { name: "Set Event Time" })).toBeVisible();
      await expect(page.getByText("Open Leaderboard")).toHaveCount(0);
    }
  });
});

test.describe("Who may open it", () => {
  test("a signed-out browser is sent to sign in, and comes back to the board", async ({
    page,
  }) => {
    const event = await createEvent(token, { slug: "harbour-nights", name: "Harbour Nights" });

    await page.goto(boardAt(event.id));

    await expect(page).toHaveURL(/\/super-admin\/login/);
    expect(new URL(page.url()).searchParams.get("next")).toBe(boardAt(event.id));

    const form = page.getByRole("form", { name: /sign in/i });
    await form.getByLabel(/username/i).fill(config.admin.username);
    // Exact: the field's eye button is named "Show password" (FR-276).
    await form.getByLabel("Password", { exact: true }).fill(config.admin.password);
    await form.getByRole("button", { name: /get started/i }).click();
    await expect(page).toHaveURL(onBoard(event.id), { timeout: 30_000 });
    await expect(picker(page, "Harbour Nights")).toBeVisible();
  });

  test("the board's stream refuses a browser with no session", async ({ page }) => {
    // 401, not a redirect: EventSource follows no redirect usefully and would
    // reconnect against an HTML sign-in page forever.
    const event = await createEvent(token, { slug: "harbour-nights", name: "Harbour Nights" });

    const response = await page.request.get(
      `/api/super-admin/events/${event.id}/leaderboard/stream`,
    );

    expect(response.status()).toBe(401);
  });

  test("an event Admin is refused, even for their own event, by the API and the console", async ({
    page,
  }) => {
    /*
      These routes read the event from the PATH, so they are granted to the
      Super Admin alone (migration 000061). An Admin holding them could reach
      any event by editing a URL — their OWN event is the tempting case, and
      the one tried here: refused for the route, not for the event.
    */
    const board = await scoredBoard(token, "harbour-nights", 1, undefined, {
      name: "Harbour Nights",
    });
    const admin = await createEventAdmin(token, board.event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const path = `/super-admin/events/${board.event.id}`;
    const reason = "An Admin reaching through the Super Admin's route";

    expect((await eventLeaderboard(adminToken, board.event.id)).status).toBe(403);

    const window = await request(`${path}/leaderboard`, {
      method: "PUT",
      token: adminToken,
      // Inside the event's own +30d/+31d dates, so only the route can refuse it.
      body: JSON.stringify({ from: isoDaysFromNow(30.5), to: null }),
    });
    expect(window.status, JSON.stringify(window.data)).toBe(403);

    const adjusted = await request(`${path}/points/adjust`, {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({ email: board.emails[0], delta: "5", reason }),
    });
    expect(adjusted.status, JSON.stringify(adjusted.data)).toBe(403);

    // Straight to the API with fetch, not `request`: a stream that WAS opened
    // would never finish, and `request` reads the whole body.
    const stream = await fetch(`${config.apiURL}${path}/leaderboard/stream`, {
      headers: staffCredentialHeader(adminToken),
      signal: AbortSignal.timeout(10_000),
    });
    expect(stream.status).toBe(403);
    await stream.body?.cancel();

    // Refused means nothing happened.
    expect((await leaderboard(board.adminToken)).data.from).toBeNull();
    const entries = (await ledger(board.adminToken, "?limit=50")).data.items as Array<
      Record<string, unknown>
    >;
    expect(entries.some((entry) => entry.reason === reason)).toBe(false);

    // And the console will not render the board for them either: the
    // workspace is refused before any of its markup is sent (proxy.ts).
    await signInAs(page, admin, "/admin", /\/admin\//);
    await page.goto(boardAt(board.event.id));
    await expect(page).not.toHaveURL(/\/super-admin\/leaderboard/);
    await expect(picker(page, "Harbour Nights")).toHaveCount(0);
  });
});
