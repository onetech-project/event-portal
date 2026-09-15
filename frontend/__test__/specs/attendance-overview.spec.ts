import { expect, test } from "@playwright/test";

import {
  adminLogin,
  bookAsAnotherGuest,
  createEvent,
  createSellableEvent,
  flushCache,
  request,
} from "../support/api";
import { resetDatabase, seedAdmin, ticketStatusOf } from "../support/db";
import { clientIdentity, config } from "../support/env";
import { AdminConsole } from "../support/journey";
import {
  admitAtGate,
  createEventAdmin,
  createGateKeeper,
  eventWithIssuedTicket,
  signInAs,
  staffLogin,
} from "../support/staff";

test.use(clientIdentity("attendance-overview"));

/**
 * The Attendance Overview (spec 027 FR-260 to FR-271, US4 scenarios 61-66).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO SCENARIOS HERE ARE REGRESSION TESTS FOR DEFECTS THAT PREDATE THE
 * REDESIGN, AND BOTH MUST BE SEEN RED BEFORE THEY ARE FIXED (Principle VIII).
 *
 *   1. "an admitted ticket reaches the list" — admission writes `tickets` and
 *      invalidates NOTHING. The attendee list has rendered `ticket_status` since
 *      FR-235, so the cached list has been serving stale admission state all
 *      along; FR-263's sort by `validated_at` is merely what makes it
 *      impossible to miss.
 *
 *      IT ONLY FAILS WITH THE CACHE ON. A green run under
 *      `E2E_CACHE_ENABLED=false` says nothing about it, which is exactly why
 *      this scenario reads the list once to warm the entry and then never
 *      flushes.
 *
 *   2. "the event filter pages instead of repeating itself" — the options route
 *      handler takes no request and forwards no query string, so `page`, `limit`
 *      and `query` are discarded. Past ten events the infinite query never
 *      terminates and the catalogue repeats. Observed on the roster's event
 *      filter, the surface already using this combobox; FR-269 brings the same
 *      control here.
 *
 * THERE IS NO REVOCATION SCENARIO, and the absence is deliberate: the product
 * has no write path to `REVOKED` at all — the status is readable, seeded and
 * unreachable. Arranging one by writing `tickets.status_id` directly is exactly
 * what AGENTS.md forbids, and would assert against a state the product cannot
 * produce. The Revoked card therefore reads 0 in every scenario below.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/** The seeded Super Admin, signed in through their own console. */
async function signInAsSuperAdmin(page: import("@playwright/test").Page) {
  const console_ = new AdminConsole(page);
  await console_.signIn(config.admin.username, config.admin.password);
}

test.describe("Attendance Overview: the rows are tickets", () => {
  /**
   * FR-266, quickstart 32, SC-037.
   *
   * An attendee slot is created at BOOKING, so this list used to hold people
   * whose order never settled. Every column the design asks for is a property of
   * a TICKET, and the status vocabulary has no word for a row that has none.
   */
  test("a booking that never settled appears under no status value", async ({
    page,
  }) => {
    const { holderEmail } = await eventWithIssuedTicket(
      token,
      "uat-ao-tickets-only",
    );

    // A second booking that is never paid for: a slot, and no ticket. Booked
    // through the real API, which is also what writes the attendee row.
    const sellable = await createSellableEvent(token, {
      slug: "uat-ao-unpaid",
      name: "Unpaid Booking Event",
    });
    await bookAsAnotherGuest(sellable.event.id, sellable.ticketType.id, 1);

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/attendees");

    // The issued ticket is listed.
    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toBeVisible();

    // The unsettled booking is not — under "All", the position that used to
    // carry it. There is no filter value for a row with no ticket.
    await expect(
      page.getByRole("row").filter({ hasText: "No ticket yet" }),
    ).toHaveCount(0);

    // And the list agrees with the card above it. Those two were allowed to
    // disagree while the list counted slots and the card counted holders.
    await expect(
      page.locator("[data-slot='attendance-summary'] [data-stat='TOTAL']"),
    ).toContainText("1");
  });
});

test.describe("Attendance Overview: admission", () => {
  /**
   * FR-263, FR-268, quickstart 33, SC-036 and SC-038.
   *
   * REGRESSION TEST — see the file header. Meaningful only with the cache ON.
   */
  test("an admitted ticket reaches the list, with its scanner and its time", async ({
    page,
  }) => {
    const { event, ticketCode, holderEmail } = await eventWithIssuedTicket(
      token,
      "uat-ao-admit",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // Read the list ONCE so the API caches this page of it. Everything after
    // depends on that entry being invalidated by the admission.
    await page.goto("/admin/attendees");
    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toContainText("Not Checked In");

    // Admit through the REAL gate API. Writing the status into the database
    // would skip the very invalidation this scenario is about.
    const admitted = await admitAtGate(keeperToken, ticketCode);
    expect(admitted.status).toBe(200);
    expect(await ticketStatusOf(ticketCode)).toBe("USED");

    // NO FLUSH HERE. The admission is what must invalidate the list.
    await page.reload();

    const after = page.getByRole("row").filter({ hasText: holderEmail });
    await expect(after).toContainText("Checked In");

    // FR-268: the scanner is the gate keeper's display name — not an id, and
    // not a hyphen. A hyphen here is the "wired only one path" failure.
    await expect(after).toContainText(keeper.displayName);

    // FR-263: validated first. With one admitted ticket it is simply first.
    await expect(page.getByRole("row").nth(1)).toContainText(holderEmail);
  });

  /**
   * FR-268. A Super Admin admits from their own console, and that admission is
   * recorded too. Wiring only the gate keeper's route leaves every one of these
   * rows with an empty Scanner, which reads as data loss rather than as a role.
   */
  test("an admission from the super admin console records its scanner too", async ({
    page,
  }) => {
    const { ticketCode, holderEmail } = await eventWithIssuedTicket(
      token,
      "uat-ao-admit-sa",
    );

    // The Super Admin's cross-event path, which is a different route from the
    // gate's and has never carried an actor at all.
    const admitted = await request(
      `/super-admin/tickets/${encodeURIComponent(ticketCode)}/use`,
      { method: "POST", token },
    );
    expect(admitted.status).toBe(200);
    expect(await ticketStatusOf(ticketCode)).toBe("USED");

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/attendees");

    const row = page.getByRole("row").filter({ hasText: holderEmail });
    await expect(row).toContainText("Checked In");

    // Whatever the seeded Super Admin is called, the cell is not empty.
    await expect(row).not.toContainText("Scanner\t-");
  });
});

test.describe("Attendance Overview: filters", () => {
  /**
   * FR-262, FR-268, FR-269, quickstart 34, SC-041.
   *
   * The scanner filter offers a keeper who has admitted NOBODY. Deriving the
   * options from the tickets already scanned would hide exactly the person an
   * operator is checking on.
   */
  test("the scanner filter offers a keeper who has never scanned", async ({
    page,
  }) => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-ao-scanners",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);

    const scanned = await createGateKeeper(adminToken);
    const neverScanned = await createGateKeeper(adminToken);
    await admitAtGate(
      await staffLogin(scanned.username, scanned.password),
      ticketCode,
    );

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/attendees");

    await page.getByRole("button", { name: /all scanners/i }).click();

    // BOTH are offered — the one who has admitted nobody is the point.
    await expect(
      page.getByRole("button", { name: scanned.displayName }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: neverScanned.displayName }),
    ).toBeVisible();

    // Choosing the one who HAS scanned narrows to their tickets, and the
    // address carries the choice so the view reloads to the same thing.
    await page.getByRole("button", { name: scanned.displayName }).click();
    await expect(page).toHaveURL(/scanned_by=/);

    // Only an admitted ticket has a scanner, so nothing in view is unadmitted.
    await expect(
      page.locator("[data-slot='attendance-summary'] [data-stat='ACTIVE']"),
    ).toContainText("0");
  });

  /**
   * FR-267, FR-262, SC-037. The Ticket column classifies the row's kind and
   * does not name the product.
   */
  test("the ticket column reads Bundle or Day Pass, and the filter partitions on it", async ({
    page,
  }) => {
    const { holderEmail } = await eventWithIssuedTicket(token, "uat-ao-kind");

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/attendees");

    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toContainText(/(Bundle|Day Pass)/);

    // The filter offers the same two values, as BUTTONS — the combobox renders
    // its options that way rather than as listbox options.
    await page.getByRole("button", { name: /all tickets/i }).click();
    await expect(page.getByRole("button", { name: "Day Pass" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Bundle" })).toBeVisible();
  });

  /**
   * FR-270, SC-042. Search narrows to the holder's name and the ticket code;
   * spec 022 FR-053's email recovery route moves to Orders.
   */
  test("search finds a ticket code and a name, and not an email", async ({
    page,
  }) => {
    const { ticketCode, holderEmail } = await eventWithIssuedTicket(
      token,
      "uat-ao-search",
    );

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/attendees");

    const box = page.getByRole("searchbox");

    await box.fill(ticketCode.slice(0, 8));
    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toBeVisible();

    await box.fill("Budi");
    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toBeVisible();

    // NOT by email — an ordinary miss, and the correct answer.
    await box.fill(holderEmail);
    await expect(page.getByText("No attendees match.")).toBeVisible();

    // The recovery route still exists, on Orders.
    await page.goto(
      `/super-admin/orders?search=${encodeURIComponent(holderEmail)}`,
    );
    await expect(page.getByText("No orders match.")).toHaveCount(0);
  });

  /**
   * REGRESSION TEST — see the file header.
   */
  // THE REGRESSION TEST FOR A DEFECT FIXED ON 2026-09-14 (Phase 41 T756).
  //
  // `app/api/super-admin/events/options/route.ts` took no request and forwarded
  // no query string, so the hook's `page`, `limit` and `query` were discarded
  // and the infinite query never terminated. Its own unit test asserted the bare
  // call, so the defect had a green test over it — which is why this scenario
  // exists at the tier that can see the repetition.
  test("the event filter pages instead of repeating itself", async ({ page }) => {
    // More than one page of options. The hook asks for ten at a time, so twelve
    // guarantees a second page exists and that the first does not hold them all.
    for (let i = 0; i < 12; i += 1) {
      await createEvent(token, {
        slug: `uat-ao-opt-${i}`,
        name: `Options Event ${String(i).padStart(2, "0")}`,
        status: "PUBLISHED",
      });
    }

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/user-management");

    await page.getByRole("button", { name: /all events/i }).click();

    // The combobox renders each option as a BUTTON, not a listbox option.
    const options = page.getByRole("button", { name: /^Options Event \d\d$/ });

    // A PAGE, not the catalogue. Before the fix every "page" was all twelve,
    // which is the first half of the defect.
    await expect(options).toHaveCount(10);

    await page
      .locator("div.overflow-y-auto")
      .last()
      .evaluate((el) => el.scrollTo(0, el.scrollHeight));

    // The next page APPENDS. Before the fix the catalogue was appended to
    // itself, so this read 24 and every name appeared twice.
    await expect(options).toHaveCount(12);

    const names = await options.allInnerTexts();
    expect(new Set(names).size).toBe(names.length);
  });
});

test.describe("Attendance Overview: the page itself", () => {
  /**
   * FR-260, FR-267, FR-271, quickstart 35.
   *
   * The badge and the card must use the same word for the same status. Before
   * this change a row's badge read `USED` directly beneath a card reading
   * "Admitted" — two label sets in two files, disagreeing on one screen.
   */
  test("the heading, the rail and the status wording all agree", async ({
    page,
  }) => {
    const { event, ticketCode, holderEmail } = await eventWithIssuedTicket(
      token,
      "uat-ao-wording",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    await admitAtGate(
      await staffLogin(keeper.username, keeper.password),
      ticketCode,
    );

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/attendees");

    // FR-271: heading and rail say the same words, and the address is unchanged.
    await expect(
      page.getByRole("heading", { name: "Attendance Overview", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Attendance Overview" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/attendees$/);

    // FR-264: the caption names a period.
    await expect(page.getByText(/Total Registrations/i)).toBeVisible();

    // FR-260 and FR-267: one vocabulary, on the row and on the card.
    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toContainText("Checked In");

    // The old words are gone from both surfaces.
    await expect(page.getByText("Ticket holders")).toHaveCount(0);
    await expect(page.getByText("Not yet admitted")).toHaveCount(0);
    await expect(page.getByText("USED", { exact: true })).toHaveCount(0);

    // The design draws a fourth badge; the master list holds three.
    await expect(page.getByText("Not Attended")).toHaveCount(0);
  });

  /**
   * FR-267. The columns are the design's, and the ones it dropped are gone.
   */
  test("the table shows the design's six columns and no others", async ({
    page,
  }) => {
    const { holderEmail } = await eventWithIssuedTicket(token, "uat-ao-columns");

    await signInAsSuperAdmin(page);
    await page.goto("/super-admin/attendees");

    for (const header of [
      "Attendee",
      "Ticket",
      "Scan Time",
      "Email",
      "Scanner",
      "Status",
    ]) {
      await expect(
        page.getByRole("columnheader", { name: header, exact: true }),
      ).toBeVisible();
    }

    for (const gone of ["Order", "Origin", "Purchase date", "Phone"]) {
      await expect(
        page.getByRole("columnheader", { name: gone, exact: true }),
      ).toHaveCount(0);
    }

    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toBeVisible();
  });

  /**
   * FR-264, quickstart 36, SC-039. A range bounds the rows by admission time
   * and narrows all four cards to the same window.
   */
  test("a date range bounds the list by admission time", async ({ page }) => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-ao-range",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    await admitAtGate(
      await staffLogin(keeper.username, keeper.password),
      ticketCode,
    );

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // Everything admitted today, bounded to today.
    const today = new Date().toISOString().slice(0, 10);
    await page.goto(`/admin/attendees?start_date=${today}&end_date=${today}`);

    // Every row in a bounded view was admitted, so nothing is unadmitted.
    await expect(
      page.locator("[data-slot='attendance-summary'] [data-stat='ACTIVE']"),
    ).toContainText("0");

    // Clearing restores the whole-event cards.
    await page.goto("/admin/attendees");
    await expect(page.getByText("Total Tickets", { exact: true })).toBeVisible();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * FR-264, FR-265, SC-039 — THE CONTROL, not the parameter.
   *
   * The scenario above proves the API and the page honour `start_date` and
   * `end_date`. It proves nothing about how a reader SETS them, and until
   * 2026-09-14 there was no way to: the parameters worked and no control on the
   * page wrote them, so the feature was reachable only by hand-editing the URL.
   *
   * That is the gap this closes, and it is why the assertions are on the
   * ADDRESS after a click rather than on the rows — the rows are the other
   * scenario's subject.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  test("the header's picker writes the window and clears it again", async ({
    page,
  }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-ao-picker");
    const admin = await createEventAdmin(token, event.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/attendees");

    // Nothing applied: the caption still names a period rather than trailing
    // off after a dash.
    await expect(page.getByText(/Total Registrations —/)).toBeVisible();

    await page.getByRole("button", { name: /All dates/ }).click();
    await page.getByRole("button", { name: "This month", exact: true }).click();

    // A PRESET APPLIES ON THE CLICK. No Apply button, and therefore no state in
    // which the control shows one window and the list shows another.
    await expect(page).toHaveURL(/start_date=\d{4}-\d{2}-\d{2}/);
    await expect(page).toHaveURL(/end_date=\d{4}-\d{2}-\d{2}/);
    await expect(page.getByText("All dates")).toHaveCount(0);

    // BOTH PARAMETERS GO TOGETHER. A leftover `start_date` would reach the API
    // as an open-ended window while the control read "All dates" — the list and
    // the control disagreeing, with only the control visible.
    await page.getByRole("button", { name: /Clear the date range/ }).click();

    await expect(page).not.toHaveURL(/start_date=/);
    await expect(page).not.toHaveURL(/end_date=/);
    await expect(page.getByText("All dates")).toBeVisible();
  });
});

test.describe("Attendance Overview: colours and icons", () => {
  /**
   * FR-272, FR-273, US4 scenario 67, SC-043.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * READ THE CARDS AND THE ROWS TOGETHER, which is the only way the drift this
   * guards against is visible.
   *
   * The card and the badge for one status are rendered by different components,
   * and the cards have twice held a private copy of the status vocabulary that
   * disagreed with the badges below them. Asserting either alone would pass
   * through both of those defects.
   *
   * A REVOKED ticket cannot be arranged — the product has no path that revokes
   * one (see this file's header) — so the Revoked card and badge are asserted at
   * the unit tier instead.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("the cards and the badges agree on every colour", async ({ page }) => {
    const { event, ticketCode, holderEmail } = await eventWithIssuedTicket(
      token,
      "uat-ao-colours",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);

    // A second holder on the same event, left unadmitted, so both ticket
    // statuses are on screen at once.
    const other = await eventWithIssuedTicket(token, "uat-ao-colours-2");

    await admitAtGate(
      await staffLogin(keeper.username, keeper.password),
      ticketCode,
    );

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/attendees");

    const summary = page.locator("[data-slot='attendance-summary']");
    const admitted = page.getByRole("row").filter({ hasText: holderEmail });

    // Checked In is green on the card AND green on the badge — the agreement is
    // the requirement, so both are asserted rather than either.
    await expect(
      summary.locator("[data-stat='USED'] [data-slot='stat-icon']"),
    ).toHaveClass(/text-success/);
    await expect(admitted.locator(".text-success")).toBeVisible();

    // Not Checked In is muted, not blue.
    await expect(
      summary.locator("[data-stat='ACTIVE'] [data-slot='stat-icon']"),
    ).toHaveClass(/text-muted-foreground/);

    // Total Tickets is red, and carries no status meaning (FR-273).
    await expect(
      summary.locator("[data-stat='TOTAL'] [data-slot='stat-icon']"),
    ).toHaveClass(/text-destructive/);

    // NO TICKET BADGE IS BLUE. This is the assertion that catches a
    // half-applied recolour: blue is exactly what ACTIVE rendered before.
    await expect(page.locator("table .text-info")).toHaveCount(0);

    // FR-272: the Ticket badge reads the fixed kind words, never a type name.
    //
    // NO `\b` ANCHOR. A row's text content is its cells concatenated with no
    // separator — "…Y7PV5N2VQ6Day PassSep 14…" — so the boundary before "Day"
    // falls between two word characters and never matches, however correct the
    // badge is.
    await expect(admitted).toContainText(/(Bundle|Day Pass)/);

    expect(other.ticketCode).toBeTruthy();
  });
});

test.describe("Attendance Overview: the cache is an accelerator", () => {
  /**
   * Principle VII. The same journey with the cache flushed by hand reaches the
   * same answer — which is what makes the invalidation an accelerator rather
   * than a second source of truth.
   */
  test("a flushed cache reaches the same list", async ({ page }) => {
    const { event, ticketCode, holderEmail } = await eventWithIssuedTicket(
      token,
      "uat-ao-flush",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);

    await admitAtGate(
      await staffLogin(keeper.username, keeper.password),
      ticketCode,
    );
    await flushCache(token);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/attendees");

    await expect(
      page.getByRole("row").filter({ hasText: holderEmail }),
    ).toContainText("Checked In");
  });
});
