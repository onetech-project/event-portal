import { expect, test } from "@playwright/test";

import {
  adminLogin,
  createRegistrationEvent,
  currentTermsUpdatedAt,
  flushCache,
  request,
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
  ledger,
  recordSale,
  setPointSettings,
  signInAs,
  staffLogin,
} from "../support/staff";

test.use(clientIdentity("event-admin"));

/**
 * What an event Admin runs: organisations, staff, rules, the ledger and the
 * ranking (US4, US5, US6, US7).
 *
 * The ledger is append-only and that is enforced by a trigger, so the
 * interesting question here is not whether a row can be edited — it cannot —
 * but whether the SURFACES tell a consistent story: an adjustment shows as its
 * own entry, the balance moves by exactly the delta, and the ranking counts
 * only what falls inside the window the admin set.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

async function eventAdmin(slug: string) {
  const seeded = await eventWithIssuedTicket(token, slug);
  const admin = await createEventAdmin(token, seeded.event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  // Through the gate, because spec 027 FR-170 makes admission the precondition
  // for earning anything and every scenario below is about what happens AFTER
  // that. The refusal itself is driven in tenant-pos and booth-awards.
  await admitHolder(adminToken, seeded.ticketCode);
  return { ...seeded, admin, adminToken };
}

test.describe("An admin sets up their event", () => {
  test("creates a tenant with a cashier who can then sell", async () => {
    const at = await eventAdmin("uat-admin-tenant");

    const tenant = await createTenant(at.adminToken, "Kopi Kita");
    expect(tenant.id).toBeTruthy();

    const cashier = await createTenantUser(at.adminToken, tenant.id);
    // The credential is disclosed exactly once, and this is the only proof that
    // matters: it works.
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    expect((await recordSale(cashierToken, at.ticketCode, "50000")).status).toBe(
      200,
    );
  });

  test("creates a booth with an operator who can then award", async () => {
    const at = await eventAdmin("uat-admin-booth");

    const booth = await createBooth(at.adminToken, { awardOverride: "30" });
    const operator = await createBoothUser(at.adminToken, booth.id);
    const operatorToken = await staffLogin(operator.username, operator.password);

    const granted = await awardAtBooth(
      operatorToken,
      await ticketIdFor(at.ticketCode),
    );
    expect(granted.status).toBe(200);
    expect(granted.data.points_awarded).toBe("30");
  });

  test("changes the point rules, and the next sale uses the new ones", async () => {
    const at = await eventAdmin("uat-admin-rules");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await setPointSettings(at.adminToken, {
      stepAmount: "5000",
      pointsPerStep: "1",
      minTransactionAmount: "1000",
      defaultBoothAward: "10",
    });

    // 50.000 over a 5.000 step is 10 whole steps at 1 point each.
    const sale = await recordSale(cashierToken, at.ticketCode, "50000");
    expect(sale.data.points_awarded).toBe("10");
  });
});

test.describe("An admin reads the ledger", () => {
  test("every movement names its source and its author", async () => {
    const at = await eventAdmin("uat-admin-ledger");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    await recordSale(cashierToken, at.ticketCode, "50000");

    const history = await ledger(at.adminToken, "?limit=50");
    const entries = history.data.items as Array<Record<string, unknown>>;

    expect(entries.length).toBeGreaterThanOrEqual(1);
    const sale = entries.find((e) => e.source === "TENANT_SALE");
    expect(sale, "the sale is missing from the ledger").toBeTruthy();
    // The DISPLAY NAME, not the username: the ledger is read by a person, and
    // "Cashier Ayu" is what makes a movement attributable to them at a glance.
    //
    // Worth knowing about, though, and not asserted away: display names are not
    // unique. Two accounts sharing one are indistinguishable here, and the
    // entry's `created_by` is the only attribution the surface carries. This
    // fixture gives each account a distinctive name so the assertion means
    // something — a real deployment has no such guarantee.
    expect(sale?.created_by).toBe(cashier.displayName);
    expect(sale?.tenant_name).toBeTruthy();

    // FR-104: the rule IN FORCE when the figure was produced travels with the
    // entry, so the arithmetic stays checkable after the rules change.
    expect(sale?.applied_step_amount).toBeTruthy();
    expect(sale?.applied_points_per_step).toBeTruthy();
  });

  test("filters by source without losing the total", async () => {
    const at = await eventAdmin("uat-admin-filter");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    const booth = await createBooth(at.adminToken);
    const operator = await createBoothUser(at.adminToken, booth.id);
    const operatorToken = await staffLogin(operator.username, operator.password);

    await recordSale(cashierToken, at.ticketCode, "50000");
    await awardAtBooth(operatorToken, await ticketIdFor(at.ticketCode));

    const all = await ledger(at.adminToken, "?limit=50");
    expect((all.data.items as unknown[]).length).toBe(2);

    const sales = await ledger(at.adminToken, "?limit=50&source=TENANT_SALE");
    const rows = sales.data.items as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("TENANT_SALE");
  });

  test("an adjustment is a new entry, never an edit", async () => {
    // FR-105. The correction is compensating, so the history still shows what
    // was originally awarded — which is what makes a dispute answerable.
    const at = await eventAdmin("uat-admin-adjust");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    const sale = await recordSale(cashierToken, at.ticketCode, "50000");
    const awarded = Number(sale.data.points_awarded);

    const adjusted = await request<Record<string, unknown>>(
      "/admin/points/adjust",
      {
        method: "POST",
        token: at.adminToken,
        body: JSON.stringify({
          email: at.holderEmail,
          delta: "-10",
          reason: "Cashier keyed the wrong ticket",
        }),
      },
    );
    expect(adjusted.status).toBe(201);
    expect(Number(adjusted.data.balance_after)).toBe(awarded - 10);

    const history = await ledger(at.adminToken, "?limit=50");
    const entries = history.data.items as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(2);
    expect(entries.some((e) => e.source === "TENANT_SALE")).toBe(true);
    expect(entries.some((e) => e.source === "ADMIN_ADJUSTMENT")).toBe(true);
  });
});

test.describe("An admin runs the leaderboard", () => {
  test("excludes a movement that falls outside the window", async () => {
    const at = await eventAdmin("uat-admin-window");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await recordSale(cashierToken, at.ticketCode, "50000");

    // Ranked all-time first, so the exclusion below is a CHANGE rather than an
    // empty board that was always empty.
    const before = await leaderboard(at.adminToken);
    // Podium AND table: a lone competitor is the leader, so they are on the
    // podium and `standings` is legitimately empty (FR-172).
    expect(boardRows(before).length).toBe(1);

    // A window that opens after everything already earned.
    const from = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const windowed = await request("/admin/leaderboard", {
      method: "PUT",
      token: at.adminToken,
      body: JSON.stringify({ from, to: null }),
    });
    expect(windowed.status).toBe(200);

    const after = await leaderboard(at.adminToken);
    expect(
      boardRows(after).length,
      "a movement before the window opened is still being counted",
    ).toBe(0);

    // The BALANCE is untouched — the window changes the ranking, not the
    // ledger, and confusing the two would let a reporting choice destroy data.
    const history = await ledger(at.adminToken, "?limit=50");
    expect((history.data.items as unknown[]).length).toBe(1);
  });

  test("ranks the holder and exposes the tie-break", async () => {
    const at = await eventAdmin("uat-admin-rank");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await recordSale(cashierToken, at.ticketCode, "50000");

    const board = await leaderboard(at.adminToken);
    const standings = boardRows(board);

    expect(standings[0].rank).toBe(1);
    expect(standings[0].email).toBe(at.holderEmail);
    // The HANDLE rides along (FR-169), so the screen never has to show an
    // address where a name belongs.
    expect(String(standings[0].username ?? "")).toMatch(/^[A-Za-z0-9_-]+_\d{8}$/);
    // The tie-break is made visible rather than implied: a screen that hid it
    // could not explain why two equal scores are in the order they are.
    expect(standings[0].last_at).toBeTruthy();
  });
});

test.describe("The leaderboard is searched and paged by the API", () => {
  /*
   * Spec 027 FR-171, FR-172, FR-174.
   *
   * Driven through the assembled system because the guarantees are the API's,
   * not a component's: the ranks must be GLOBAL rather than per-page, the
   * podium must ignore the search, and the table must start at #4 no matter
   * what was typed. A browser-side filter over an array can look identical on
   * screen while getting every one of those wrong.
   */

  /**
   * Six scorers on ONE event, with unmistakably separated totals.
   *
   * Registered onto the same event rather than given their own, because an
   * adjustment is refused for an address that holds no ticket HERE (FR-114) —
   * six competitors on six events would all be turned away and the fixture
   * would silently produce an empty board.
   *
   * Adjusted rather than sold: an adjustment names the ADDRESS, so this needs
   * no tenants, cashiers or gate keepers to produce a ranking.
   */
  async function sixScorers(slug: string) {
    const { event, registration } = await createRegistrationEvent(token, {
      slug,
      registrationQuota: 20,
    });
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);

    const emails: string[] = [];
    for (let i = 0; i < 6; i++) {
      const email = `scorer${i}-${slug}@example.com`;
      const registered = await request(`/ticket/register/${registration.id}`, {
        method: "POST",
        body: JSON.stringify({
          slug: event.slug,
          name: `Scorer ${i}`,
          email,
          phone: "081234567890",
          dob: "1996-04-12",
          gender_id: 1,
          agreed: true,
          event_terms_updated_at: await currentTermsUpdatedAt(event.slug),
        }),
      });
      expect(registered.status, JSON.stringify(registered.data)).toBe(201);

      // Issuance runs OFF the request path — the handler answers as soon as the
      // order commits and generates tickets in a goroutine. An adjustment is
      // refused for an address holding no ticket here (FR-114), so adjusting
      // immediately loses that race and fails with "no ticket at this event".
      await waitFor(
        () => ticketCodesForEmail(email),
        (codes) => codes.length >= 1,
        { what: `a ticket to be issued to ${email}` },
      );

      // Descending, and far apart, so position is never decided by a tie-break
      // this test is not about.
      const adjusted = await request("/admin/points/adjust", {
        method: "POST",
        token: adminToken,
        body: JSON.stringify({
          email,
          delta: String((6 - i) * 100),
          reason: "seeding a ranking",
        }),
      });
      expect(adjusted.status, JSON.stringify(adjusted.data)).toBe(201);
      emails.push(email);
    }

    return { adminToken, emails };
  }

  test("puts the top three on the podium and starts the table at #4", async () => {
    const board6 = await sixScorers("uat-board-split");

    const board = await leaderboard(board6.adminToken);

    const podium = board.data.podium as Array<Record<string, unknown>>;
    const table = board.data.standings as Array<Record<string, unknown>>;
    expect(podium.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(table[0].rank, "the table does not begin at #4").toBe(4);
    // The total the pager divides is what is BELOW the podium, not everyone.
    expect(board.data.total).toBe(3);
  });

  test("keeps ranks global across pages", async () => {
    // A page's first row is not "#1". Page two continues the numbering, which
    // is only true if the rank is computed before the page is cut.
    const board6 = await sixScorers("uat-board-pages");

    const second = await leaderboard(board6.adminToken, "?page=2&limit=1");

    const table = second.data.standings as Array<Record<string, unknown>>;
    expect(table).toHaveLength(1);
    expect(table[0].rank).toBe(5);
    expect(second.data.page).toBe(2);
    expect(second.data.limit).toBe(1);
    expect(second.data.total_pages).toBe(3);
  });

  test("searches the table without touching the podium", async () => {
    const board6 = await sixScorers("uat-board-search");
    const all = await leaderboard(board6.adminToken);
    const fourth = (all.data.standings as Array<Record<string, unknown>>)[0];

    const found = await leaderboard(
      board6.adminToken,
      `?query=${encodeURIComponent(String(fourth.email))}`,
    );

    const table = found.data.standings as Array<Record<string, unknown>>;
    expect(table).toHaveLength(1);
    expect(table[0].email).toBe(fourth.email);
    // The position in the EVENT, not in the results.
    expect(table[0].rank).toBe(4);
    // And the podium is untouched: it answers "who is winning".
    expect((found.data.podium as unknown[]).length).toBe(3);
  });

  test("finds nobody when the search matches only a podium competitor", async () => {
    /*
     * FR-172's accepted cost, asserted so it stays a DECISION rather than
     * becoming a bug report. The runner-up is real, ranked and on screen — and
     * the table, which starts at #4, correctly has nothing to show. The
     * frontend's empty state is what makes that readable, and it is asserted in
     * the unit tier.
     */
    const board6 = await sixScorers("uat-board-podium-search");
    const board = await leaderboard(board6.adminToken);
    const runnerUp = (board.data.podium as Array<Record<string, unknown>>)[1];

    const found = await leaderboard(
      board6.adminToken,
      `?query=${encodeURIComponent(String(runnerUp.email))}`,
    );

    expect(found.data.standings).toEqual([]);
    expect(found.data.total).toBe(0);
    // Still second, and still on the podium.
    expect(
      (found.data.podium as Array<Record<string, unknown>>)[1].email,
    ).toBe(runnerUp.email);
  });

  test("searches the handle, not only the address", async () => {
    // FR-169 + FR-171. The handle is what the screen shows an admin, so it is
    // what they will type.
    const board6 = await sixScorers("uat-board-handle");
    const board = await leaderboard(board6.adminToken);
    const fourth = (board.data.standings as Array<Record<string, unknown>>)[0];
    const handle = String(fourth.username ?? "");
    expect(handle, "the standing carries no handle").not.toBe("");

    const found = await leaderboard(
      board6.adminToken,
      `?query=${encodeURIComponent(handle)}`,
    );

    const table = found.data.standings as Array<Record<string, unknown>>;
    expect(table).toHaveLength(1);
    expect(table[0].email).toBe(fourth.email);
  });
});

test.describe("An admin manages a tenant", () => {
  /*
   * Spec 027 FR-180, FR-181, FR-182, FR-184.
   *
   * The money rule is the reason these run through the assembled system rather
   * than only as component tests: a screen test can only see what a component
   * chose to render, and the assertions below are on the API's own bytes.
   *
   * WHAT THAT RULE IS NOW. Constitution Principle XI reached v8.0.0 on
   * 2026-09-04 and admits exactly ONE reader for the transaction amount: the
   * tenant Overview's TRANSACTION list. Every other response still returns
   * none. So the sweep below is per-endpoint rather than blanket — the
   * permitted one is asserted to CARRY the figure, and its neighbours to carry
   * none.
   */

  test("a tenant's Overview lists who earned points there, and no money", async () => {
    const at = await eventAdmin("uat-tenant-overview");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    const distinctive = "987654";
    expect(
      (await recordSale(cashierToken, at.ticketCode, distinctive)).status,
    ).toBe(200);

    const overview = await request<Record<string, unknown>>(
      `/admin/tenants/${tenant.id}/visitors?page=1&limit=20`,
      { token: at.adminToken },
    );

    expect(overview.status).toBe(200);
    const rows = overview.data.items as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0].email).toBe(at.holderEmail);
    // The HANDLE, so a visitor reads the same here as on the leaderboard.
    expect(String(rows[0].username ?? "")).toMatch(/^[A-Za-z0-9_-]+_\d{8}$/);

    // NO MONEY ON THIS ENDPOINT, asserted on the whole response rather than
    // field by field: a future field carrying the amount would slip past a
    // named-field check. This is the /visitors aggregate, which is NOT the
    // reader Principle XI v8.0.0 admits — see the transaction-list test below
    // for the one that is.
    expect(JSON.stringify(overview.data)).not.toContain(distinctive);
    expect(JSON.stringify(overview.data)).not.toMatch(/amount|revenue|spent/i);
  });

  test("the transaction list is the ONE response carrying an amount, and it never totals them", async () => {
    /*
     * The positive half of the money rule (Constitution Principle XI v8.0.0).
     *
     * Asserted from BOTH directions on purpose. If the amount stops arriving,
     * an admin cannot check a sale against its receipt and the reason for the
     * amendment is gone. If a TOTAL starts arriving, merchant revenue becomes
     * visible, which the principle still forbids — and since the protection is
     * now the shape of this response rather than the absence of a column, that
     * assertion is the guarantee rather than a formality.
     */
    const at = await eventAdmin("uat-tenant-sales");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    const distinctive = "987654";
    expect(
      (await recordSale(cashierToken, at.ticketCode, distinctive)).status,
    ).toBe(200);

    const sales = await request<Record<string, unknown>>(
      `/admin/tenants/${tenant.id}/transactions?page=1&limit=20`,
      { token: at.adminToken },
    );

    expect(sales.status).toBe(200);
    const rows = sales.data.items as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0].email).toBe(at.holderEmail);
    // The figure IS here, on the row it belongs to.
    expect(String(rows[0].amount)).toContain(distinctive);
    // And a receipt is reported as a fact, never as an address: a list must not
    // hand out a credential per row (FR-094).
    expect(typeof rows[0].has_receipt).toBe("boolean");
    expect(JSON.stringify(sales.data)).not.toMatch(/https?:\/\//);

    // NOTHING SUMMED. The envelope counts rows; no field aggregates money.
    expect(JSON.stringify(sales.data)).not.toMatch(
      /revenue|takings|"total_amount"|"sum"|"average"/i,
    );
  });

  test("voiding a sale reverses its points, keeps the history, and refuses a second time", async () => {
    /*
     * FR-184 and Principle XI. A void APPENDS a compensating entry; it never
     * deletes. Applying it twice would take from a visitor more than the sale
     * ever gave them, which is a loss they can see on the leaderboard and an
     * admin cannot undo.
     */
    const at = await eventAdmin("uat-tenant-void");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    expect((await recordSale(cashierToken, at.ticketCode, "500000")).status).toBe(200);

    const listed = await request<Record<string, unknown>>(
      `/admin/tenants/${tenant.id}/transactions?page=1&limit=20`,
      { token: at.adminToken },
    );
    const sale = (listed.data.items as Array<Record<string, unknown>>)[0];
    const awarded = Number(sale.points);
    expect(awarded).toBeGreaterThan(0);

    const before = await request<Record<string, unknown>>(
      `/admin/ledger?page=1&limit=50&email=${encodeURIComponent(at.holderEmail)}`,
      { token: at.adminToken },
    );
    const entriesBefore = (before.data.items as unknown[]).length;

    const voided = await request(
      `/admin/tenants/${tenant.id}/transactions/${sale.id}/void`,
      { method: "POST", token: at.adminToken },
    );
    expect(voided.status).toBe(200);

    // The sale leaves the list: it reads as current sales.
    const after = await request<Record<string, unknown>>(
      `/admin/tenants/${tenant.id}/transactions?page=1&limit=20`,
      { token: at.adminToken },
    );
    expect(after.data.items).toHaveLength(0);
    expect(after.data.total).toBe(0);

    // The history GREW rather than shrank — the compensating entry is the
    // correction, and the original is still there beside it.
    const ledger = await request<Record<string, unknown>>(
      `/admin/ledger?page=1&limit=50&email=${encodeURIComponent(at.holderEmail)}`,
      { token: at.adminToken },
    );
    expect((ledger.data.items as unknown[]).length).toBe(entriesBefore + 1);

    // A second void is refused, and says so in words an admin can act on.
    const again = await request<Record<string, unknown>>(
      `/admin/tenants/${tenant.id}/transactions/${sale.id}/void`,
      { method: "POST", token: at.adminToken },
    );
    expect(again.status).toBe(409);
    expect(String(again.data.message ?? "")).toMatch(/already been voided/i);

    // And it took nothing further: still one compensating entry, not two.
    const finalLedger = await request<Record<string, unknown>>(
      `/admin/ledger?page=1&limit=50&email=${encodeURIComponent(at.holderEmail)}`,
      { token: at.adminToken },
    );
    expect((finalLedger.data.items as unknown[]).length).toBe(entriesBefore + 1);
  });

  test("the status filter narrows the list AND the total it reports", async () => {
    /*
      Spec 027 FR-183. The assertion that matters is the TOTAL, not the rows.

      Filtering after paging is the tempting shortcut — drop the inactive rows
      from the page the server returned — and it leaves the pager promising a
      count it never delivered, with page two short. So this asserts that
      `total` describes the same set as `items` in every mode, which is only
      true if the predicate ran in SQL beside the search.
    */
    const at = await eventAdmin("uat-tenant-status");
    const keep = await createTenant(at.adminToken, "Kept Active");
    const off = await createTenant(at.adminToken, "Turned Off");

    expect(
      (
        await request(`/admin/tenants/${off.id}`, {
          // PATCH, not PUT: the route is a partial update, and an unknown
          // method is refused by the permission middleware as 403 rather than
          // 405 — which reads like an authorisation problem and is not one.
          method: "PATCH",
          token: at.adminToken,
          body: JSON.stringify({ is_active: false }),
        })
      ).status,
    ).toBe(200);

    const page = async (status?: string) => {
      const suffix = status ? `&status=${status}` : "";
      const res = await request<Record<string, unknown>>(
        `/admin/tenants?page=1&limit=20${suffix}`,
        { token: at.adminToken },
      );
      expect(res.status).toBe(200);
      return res.data;
    };

    // NO filter means ALL — the default an admin lands on. A deactivated tenant
    // must not vanish from the page the moment it is switched off.
    const all = await page();
    const allNames = (all.items as Array<Record<string, unknown>>).map(
      (row) => row.name,
    );
    expect(allNames).toContain("Kept Active");
    expect(allNames).toContain("Turned Off");
    expect(all.total).toBe((all.items as unknown[]).length);

    const active = await page("active");
    const activeNames = (active.items as Array<Record<string, unknown>>).map(
      (row) => row.name,
    );
    expect(activeNames).toContain("Kept Active");
    expect(activeNames).not.toContain("Turned Off");
    // The total counts the FILTERED set, not the whole list.
    expect(active.total).toBe((active.items as unknown[]).length);
    expect(Number(active.total)).toBeLessThan(Number(all.total));

    const inactive = await page("inactive");
    const inactiveNames = (
      inactive.items as Array<Record<string, unknown>>
    ).map((row) => row.name);
    expect(inactiveNames).toEqual(["Turned Off"]);
    expect(inactive.total).toBe(1);

    // An unrecognised value is IGNORED, not refused: a stale bookmark should
    // render a wider list, never a broken page.
    const nonsense = await page("nonsense");
    expect(nonsense.total).toBe(all.total);
  });

  test("counts only that tenant's own sales", async () => {
    // The scoping that makes it a tenant screen. A second merchant at the same
    // event must see none of the first's activity.
    const at = await eventAdmin("uat-tenant-scope");
    const mine = await createTenant(at.adminToken, "Kopi Kita");
    const theirs = await createTenant(at.adminToken, "Teh Botol");
    const cashier = await createTenantUser(at.adminToken, mine.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    expect((await recordSale(cashierToken, at.ticketCode, "50000")).status).toBe(200);

    const ours = await request<Record<string, unknown>>(`/admin/tenants/${mine.id}/visitors`, {
      token: at.adminToken,
    });
    const other = await request<Record<string, unknown>>(`/admin/tenants/${theirs.id}/visitors`, {
      token: at.adminToken,
    });

    expect((ours.data.items as unknown[]).length).toBe(1);
    expect(other.data.items).toEqual([]);
  });

  test("a staff roster carries the optional contact details", async () => {
    // FR-181. Created WITH a phone, so the column has something real in it and
    // the assertion is not about an empty string.
    const at = await eventAdmin("uat-tenant-phone");
    const tenant = await createTenant(at.adminToken);
    const created = await request("/admin/tenants/" + tenant.id + "/users", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        username: `cashier-${Date.now()}`,
        display_name: "Budi Santoso",
        email: "budi@example.com",
        phone: "+60 12-345 6789",
      }),
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);

    const roster = await request<Record<string, unknown>>(`/admin/users?tenant_id=${tenant.id}`, {
      token: at.adminToken,
    });

    const members = roster.data.items as Array<Record<string, unknown>>;
    expect(members).toHaveLength(1);
    expect(members[0].email).toBe("budi@example.com");
    expect(members[0].phone).toBe("+60 12-345 6789");
  });

  test("a staff member with no contact details reports them as empty, not missing", async () => {
    // Optional is forced (FR-181): every account predating the column has none.
    // The FIELD must still be present so a screen can distinguish "not recorded"
    // from "the API forgot to send it".
    const at = await eventAdmin("uat-tenant-nophone");
    const tenant = await createTenant(at.adminToken);
    await createTenantUser(at.adminToken, tenant.id);

    const roster = await request<Record<string, unknown>>(`/admin/users?tenant_id=${tenant.id}`, {
      token: at.adminToken,
    });

    const members = roster.data.items as Array<Record<string, unknown>>;
    expect(members[0]).toHaveProperty("phone");
    expect(members[0].phone).toBe("");
  });

  test("another event's tenant is not found, not forbidden", async () => {
    // FR-030: distinguishing them would make the refusal an existence oracle.
    const mine = await eventAdmin("uat-tenant-mine");
    const theirs = await eventAdmin("uat-tenant-theirs");
    const theirTenant = await createTenant(theirs.adminToken);

    const refused = await request<Record<string, unknown>>(`/admin/tenants/${theirTenant.id}/visitors`, {
      token: mine.adminToken,
    });

    // Scoped by the session's event, so it simply matches nothing.
    expect(refused.status).toBe(200);
    expect(refused.data.items).toEqual([]);
  });
});

test.describe("The leaderboard is live", () => {
  /*
   * Spec 027 FR-176, FR-177. Driven through the ASSEMBLED system because every
   * part of this is a seam:
   *
   *   browser -> Next route (session cookie -> bearer token)
   *           -> Go SSE handler (subscribe)
   *           -> hub, published after a sale COMMITS
   *
   * Each piece is unit-tested on its own, and each of those tests passes with
   * the pieces unconnected. Only a real browser holding a real stream open
   * while a real sale commits proves the chain.
   */

  test("pushes the new podium to an open stream when a sale commits", async ({
    page,
  }) => {
    const at = await eventAdmin("uat-live-push");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await signInAs(page, at.admin, "/admin", /\/admin$/);
    await page.goto("/admin/leaderboard");
    // Nobody has scored, so the screen shows its empty state.
    await expect(page.getByText(/nobody has scored yet/i)).toBeVisible();
    // And it is SUBSCRIBED even while empty — the regression that made this
    // scenario fail the first time it ran.
    // ATTACHED, not visible: the subscription signal carries no chrome — the
    // design draws no "Live" badge — so it renders `hidden` and has no box.
    await expect(page.locator('[data-live="connected"]')).toBeAttached({
      timeout: 20_000,
    });

    // A sale lands from somewhere else entirely — a till, not this browser.
    const sale = await recordSale(cashierToken, at.ticketCode, "50000");
    expect(sale.status).toBe(200);

    // The page updates WITHOUT being reloaded. `toBeVisible` polls, so this
    // passes as soon as the stream delivers rather than after a fixed wait.
    await expect(
      page.getByRole("list", { name: /top three/i }),
    ).toBeVisible({ timeout: 20_000 });
    // EXACT: the podium also renders the visitor's generated username, and a
    // substring match collides with it whenever that random name happens to
    // contain "50" (seen as `user_50088516`). The assertion is about the score.
    await expect(page.getByText("50", { exact: true })).toBeVisible();
  });

  test("cues a searched view instead of re-sorting it under the reader", async ({
    page,
  }) => {
    /*
     * FR-177's split, end to end. On a searched page the table must NOT
     * re-sort — a result can vanish mid-read because its rank moved, which
     * reads as the search breaking — so the screen raises a cue and lets the
     * reader choose.
     */
    const at = await eventAdmin("uat-live-cue");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    expect((await recordSale(cashierToken, at.ticketCode, "50000")).status).toBe(200);

    await signInAs(page, at.admin, "/admin", /\/admin$/);
    await page.goto("/admin/leaderboard?query=nobody-matches-this");
    // Wait for the browser to be SUBSCRIBED, not merely painted.
    //
    // The stream opens in an effect after hydration. Recording the sale before
    // that lands means the announce fires with nobody listening and the update
    // is missed — a race in the test, not the product, and one that only became
    // visible once the first frame stopped counting as a movement.
    // ATTACHED, not visible: the subscription signal carries no chrome — the
    // design draws no "Live" badge — so it renders `hidden` and has no box.
    await expect(page.locator('[data-live="connected"]')).toBeAttached({
      timeout: 20_000,
    });

    // Another movement, from the till again.
    expect((await recordSale(cashierToken, at.ticketCode, "50000")).status).toBe(200);

    const cue = page.getByRole("status");
    await expect(cue).toBeVisible({ timeout: 20_000 });
    await expect(cue).toContainText(/has moved/i);
  });

  test("refuses the stream to a browser with no session", async ({ page }) => {
    // The proxy answers 401 rather than redirecting: EventSource follows no
    // redirect usefully and would reconnect against an HTML sign-in page
    // forever.
    const response = await page.request.get("/api/admin/leaderboard/stream");

    expect(response.status()).toBe(401);
  });
});

test.describe("The podium survives real CSS", () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * TWO BUGS THAT EVERY OTHER TIER RENDERED AS PASSING.
   *
   * Both shipped, both were reported from a screenshot, and neither is
   * reachable without a real browser resolving real stylesheets:
   *
   * 1. The plinth's gradient GROUND carried `-z-10`. `position: relative` with
   *    `z-index: auto` does not create a stacking context, so the panel did not
   *    go behind its parent — it escaped upward and painted behind the PAGE
   *    background. It rendered every time and was impossible to see.
   *
   * 2. The initials and the competitor's name were `text-white`, copied from a
   *    design that has no light theme. Staff surfaces carry a light switch
   *    (FR-167), and in light theme both were white on white.
   *
   * jsdom resolves no Tailwind, so a unit test sees only class strings — every
   * assertion there passed while the screen was unreadable.
   * ───────────────────────────────────────────────────────────────────────────
   */

  /** An admin signed in, looking at a leaderboard with somebody on the podium. */
  async function podiumOnScreen(page: import("@playwright/test").Page, slug: string) {
    const at = await eventAdmin(slug);
    const adjusted = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: "500",
        reason: "seeding a podium",
      }),
    });
    expect(adjusted.status, JSON.stringify(adjusted.data)).toBe(201);

    await signInAs(page, at.admin, "/admin", /\/admin$/);
    await page.goto("/admin/leaderboard");
    await expect(page.getByRole("list", { name: /top three/i })).toBeVisible();
    return at;
  }

  test("paints the plinth's gradient ground instead of hiding it behind the page", async ({
    page,
  }) => {
    await podiumOnScreen(page, "uat-podium-ground");

    const ground = page.locator('li[class*="isolate"] > div[aria-hidden]').first();

    // The gradient is actually declared…
    await expect(ground).toHaveCSS("background-image", /gradient/);

    // …and nothing pushes it out of its parent's stacking context. These two
    // properties ARE the bug: a negative z-index here, or an ancestor that
    // does not isolate, and the panel disappears behind the page while every
    // other assertion keeps passing.
    const escapes = await ground.evaluate((el) => {
      const z = getComputedStyle(el).zIndex;
      const isolated = getComputedStyle(el.parentElement!).isolation;
      return { z, isolated };
    });
    expect(escapes.z === "auto" || Number(escapes.z) >= 0).toBe(true);
    expect(escapes.isolated).toBe("isolate");
  });

  test("keeps the podium legible after switching to the light theme", async ({
    page,
  }) => {
    // FR-167: dark is the default and light is one press away. The design is
    // dark-only, so light is exactly where a hardcoded colour goes wrong.
    const at = await podiumOnScreen(page, "uat-podium-light");

    // The handle comes from the API rather than from a DOM guess. An earlier
    // version of this test walked the structure (`li > div + span`), the
    // restructure that fixed the ground moved that span inside a wrapper, and
    // the selector silently matched NOTHING — so it measured the list's own
    // inherited colour and reported a contrast of 20 for a screen that was
    // perfectly readable.
    const board = await leaderboard(at.adminToken);
    const handle = String(
      (board.data.podium as Array<Record<string, unknown>>)[0].username,
    );
    expect(handle).not.toBe("");

    await page.getByRole("button", { name: /switch to light theme/i }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    const name = page
      .getByRole("list", { name: /top three/i })
      .getByText(handle, { exact: true });
    await expect(name).toBeVisible();

    const contrast = await name.evaluate((el) => {
      /*
        Colours are normalised through a CANVAS, not parsed with a regex.

        This project's tokens are oklch, and Chromium hands them back from
        `getComputedStyle` in the authored space — `lab(2.75 0 0)`, not
        `rgb(...)`. A `[\d.]+` regex reads those three Lab channels as if they
        were RGB, which turned near-black-on-white into "rgb(2.75, 0, 0) on
        rgb(100, 0, 0)" and reported a contrast of 20 for a screen with about
        as much contrast as a screen can have.

        Painting into a canvas asks the browser to resolve whatever space it
        likes into sRGB bytes, so this works for hex, rgb, lab, oklch and
        anything added later.
      */
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d")!;
      const toRGB = (colour: string) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b];
      };

      // Walk up for the nearest PAINTED background — the podium's own
      // ancestors are mostly transparent, so the wall is further up.
      let node: Element | null = el;
      let ground = "rgb(255, 255, 255)";
      while (node) {
        const bg = getComputedStyle(node).backgroundColor;
        if (bg && !bg.includes("rgba(0, 0, 0, 0)") && bg !== "transparent") {
          ground = bg;
          break;
        }
        node = node.parentElement;
      }

      const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      return {
        distance: Math.abs(lum(toRGB(getComputedStyle(el).color)) - lum(toRGB(ground))),
        text: getComputedStyle(el).color,
        ground,
      };
    });

    // White-on-white scored 0. Legible text clears this by a wide margin, so
    // the threshold is deliberately loose — it is here to catch INVISIBLE, not
    // to grade contrast.
    expect(
      contrast.distance,
      `the podium's name is ${contrast.text} on ${contrast.ground}`,
    ).toBeGreaterThan(80);
  });
});

test.describe("The ranking is a cache, not a second truth", () => {
  test("survives a flush with the identical order, and reconciles to zero", async () => {
    /*
     * quickstart.md scenario 7, and the one nothing else covers.
     *
     * Principle XI makes the ledger the record and the ranking a derived
     * convenience. That claim is only worth anything if the derived copy can be
     * DESTROYED and rebuilt to the same answer — otherwise the cache has quietly
     * become a second source of truth and the ledger is decorative.
     *
     * Flushing is how that gets tested at all: a ranking that was never
     * discarded proves nothing, because a correct rebuild and a stale hit look
     * the same from outside.
     */
    const at = await eventAdmin("uat-admin-rebuild");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await recordSale(cashierToken, at.ticketCode, "70000");

    const before = await leaderboard(at.adminToken);
    const orderBefore = boardRows(before).map(
      (r) => `${r.rank}:${r.email}:${r.points}`,
    );
    expect(orderBefore.length).toBeGreaterThanOrEqual(1);

    // Discard every derived total.
    const flushed = await flushCache(token);
    expect(flushed.status).toBe(200);

    const after = await leaderboard(at.adminToken);
    const orderAfter = boardRows(after).map(
      (r) => `${r.rank}:${r.email}:${r.points}`,
    );

    // IDENTICAL — same ranks, same emails, same figures. Only latency differs.
    expect(orderAfter).toEqual(orderBefore);

    // And the reconciler agrees: nothing drifted, because the rebuild came from
    // the ledger both times.
    const reconciled = await request<{
      checked: number;
      drifted: unknown[];
      rebuilt: boolean;
    }>("/super-admin/points/reconcile", {
      method: "POST",
      token,
      body: JSON.stringify({ event_id: at.event.id }),
    });

    expect(reconciled.status).toBe(200);
    expect(reconciled.data.checked).toBeGreaterThanOrEqual(1);
    expect(
      reconciled.data.drifted,
      "the cached ranking disagrees with the ledger it is derived from",
    ).toHaveLength(0);
  });
});

test.describe("The admin console in a browser", () => {
  test("an admin signs in and reaches their own event's tenants", async ({
    page,
  }) => {
    const at = await eventAdmin("uat-admin-browser");
    await createTenant(at.adminToken, "Kopi Kita");

    // Signing in lands them on the workspace ROOT, which is a prefix and not a
    // screen — the landing page is what turns it into one.
    await signInAs(page, at.admin, "/admin", /\/admin\/tenants/);

    // The LINK, not the bare text: the tenant's name appears twice in a row —
    // once in the cell and once as the link's screen-reader name, so eight
    // "View" links do not all announce themselves identically.
    await expect(
      page.getByRole("link", { name: /view kopi kita/i }),
    ).toBeVisible();
  });
});
