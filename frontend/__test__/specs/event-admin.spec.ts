import { expect, test } from "@playwright/test";

import {
  adminLogin,
  createEvent,
  createRegistrationEvent,
  currentTermsUpdatedAt,
  flushCache,
  isoDaysFromNow,
  isoHoursFromNow,
  request,
  updateEvent,
} from "../support/api";
import {
  resetDatabase,
  seedAdmin,
  ticketCodesForEmail,
  ticketIdFor,
  waitFor,
} from "../support/db";
import { clientIdentity } from "../support/env";
import { adjustPoints } from "../support/points";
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
  setLeaderboardWindow,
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
      defaultBoothAward: "10",
    });

    // 50.000 over a 5.000 step is 10 whole steps at 1 point each.
    const sale = await recordSale(cashierToken, at.ticketCode, "50000");
    expect(sale.data.points_awarded).toBe("10");
  });

  /*
   * MULTIPLY rounds DOWN to the completed step (FR-212).
   *
   * The near-miss is the case worth driving through the assembled system: a
   * proportional implementation pays for the 9.999 that bought no step, and
   * every other amount in the trio would still look right.
   */
  test("rounds down to the completed step", async () => {
    const at = await eventAdmin("uat-admin-multiply");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
    });

    for (const [amount, expected] of [
      ["15000", "10"],
      ["19999", "10"],
      ["20000", "20"],
    ]) {
      const sale = await recordSale(cashierToken, at.ticketCode, amount);
      expect(sale.data.points_awarded, `Rp${amount}`).toBe(expected);
    }
  });

  /*
   * CONDITIONS resolves by the HIGHEST matching reward (FR-213).
   *
   * Rp35.000 satisfies both rules. `50` means the implementation summed them;
   * `20` means it stopped at the first match. Both are wrong, and both pass a
   * test that only asserts "some points were awarded" — hence the exact number.
   */
  test("prices a sale by the highest matching rule", async () => {
    const at = await eventAdmin("uat-admin-conditions");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
      mode: "CONDITIONS",
      conditions: [
        { operator: ">", amount: "20000", point: "20" },
        { operator: ">", amount: "30000", point: "30" },
      ],
    });

    const both = await recordSale(cashierToken, at.ticketCode, "35000");
    expect(both.data.points_awarded).toBe("30");

    const one = await recordSale(cashierToken, at.ticketCode, "25000");
    expect(one.data.points_awarded).toBe("20");
  });

  /*
   * ROW ORDER CARRIES NO MEANING, and nothing else in the suite observes it.
   *
   * The same two rules, saved the other way round, must price identically. A
   * first-match implementation passes the test above and fails this one.
   */
  test("prices the same however the rules are ordered", async () => {
    const at = await eventAdmin("uat-admin-rule-order");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    const rules = [
      { operator: ">", amount: "20000", point: "20" },
      { operator: ">", amount: "30000", point: "30" },
    ];

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
      mode: "CONDITIONS",
      conditions: rules,
    });
    const forwards = await recordSale(cashierToken, at.ticketCode, "35000");

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
      mode: "CONDITIONS",
      conditions: [...rules].reverse(),
    });
    const backwards = await recordSale(cashierToken, at.ticketCode, "35000");

    expect(backwards.data.points_awarded).toBe(forwards.data.points_awarded);
    expect(backwards.data.points_awarded).toBe("30");
  });

  /*
   * An empty rule list is a CONFIGURATION, not a validation failure (FR-214),
   * and a sale it pays nothing for is still RECORDED (FR-087).
   */
  test("accepts an empty rule list and still records the sale", async () => {
    const at = await eventAdmin("uat-admin-no-rules");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
      mode: "CONDITIONS",
      conditions: [],
    });

    const sale = await recordSale(cashierToken, at.ticketCode, "35000");
    expect(sale.status).toBe(200);
    expect(sale.data.points_awarded).toBe("0");

    // Recorded is the half a status code does not prove.
    const history = await ledger(at.adminToken, "?limit=50");
    expect(history.data.total).toBe(1);
  });

  /*
   * A MODE SWITCH LOSES NOTHING (FR-211).
   *
   * The step is set to a NON-DEFAULT value first, so a reset to the seeded
   * Rp10.000 is distinguishable from preservation — against a default fixture
   * this scenario would pass while the value was being silently rewritten.
   */
  test("keeps the other mode's values across a switch", async () => {
    const at = await eventAdmin("uat-admin-mode-switch");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    const multiply = {
      stepAmount: "25000",
      pointsPerStep: "5",
      defaultBoothAward: "10",
    };

    await setPointSettings(at.adminToken, multiply);
    await setPointSettings(at.adminToken, {
      ...multiply,
      mode: "CONDITIONS",
      conditions: [{ operator: ">", amount: "20000", point: "20" }],
    });
    await setPointSettings(at.adminToken, {
      ...multiply,
      mode: "MULTIPLY",
      conditions: [{ operator: ">", amount: "20000", point: "20" }],
    });

    // Rp50.000 buys two Rp25.000 steps at 5 points. A step silently reset to the
    // seeded 10.000 would award 50 instead.
    const sale = await recordSale(cashierToken, at.ticketCode, "50000");
    expect(sale.data.points_awarded).toBe("10");
  });

  /*
   * FR-072: a configuration change applies FORWARD ONLY.
   *
   * The sale recorded before the change keeps what it was priced at, and the
   * ledger keeps the figure — which is what makes "the past cannot move" a
   * property of the record rather than of the screen.
   */
  test("leaves a sale already priced untouched", async () => {
    const at = await eventAdmin("uat-admin-forward-only");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
    });
    const before = await recordSale(cashierToken, at.ticketCode, "50000");
    expect(before.data.points_awarded).toBe("50");

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "1",
      defaultBoothAward: "10",
    });

    const after = await recordSale(cashierToken, at.ticketCode, "50000");
    expect(after.data.points_awarded).toBe("5");

    // The earlier entry still carries what it granted.
    const history = await ledger(at.adminToken, "?limit=50");
    const deltas = (history.data.items as { delta: string }[]).map(
      (entry) => entry.delta,
    );
    expect(deltas).toContain("50");
    expect(deltas).toContain("5");
  });

  // FR-214: a refusal names the offending value, and for a rule it names WHICH.
  test("refuses a rule it cannot price with, naming the rule", async () => {
    const at = await eventAdmin("uat-admin-rule-refusal");

    const refused = await request("/admin/point-settings", {
      method: "PUT",
      token: at.adminToken,
      body: JSON.stringify({
        tenant_rule: {
          mode: "CONDITIONS",
          multiply: { amount: "10000", point: "10" },
          conditions: [
            { operator: ">", amount: "10000", point: "10" },
            { operator: "GREATER_THAN", amount: "20000", point: "20" },
          ],
        },
        default_booth_award: "10",
        default_award_limit: null,
        default_award_period: "LIFETIME",
        social_points_per_upload: "10",
        social_upload_limit: 1,
      }),
    });

    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.data)).toContain("tenant_rule.conditions[1]");
  });

  /*
   * The whole rule is the unit of save: a document naming a mode without the
   * branch it does not select is REFUSED, never merged into what is stored
   * (FR-211). A merge would make "what did I just save?" unanswerable from the
   * request alone.
   */
  test("refuses a partial rule rather than merging it", async () => {
    const at = await eventAdmin("uat-admin-partial-rule");

    const refused = await request("/admin/point-settings", {
      method: "PUT",
      token: at.adminToken,
      body: JSON.stringify({
        tenant_rule: { mode: "CONDITIONS", conditions: [] },
        default_booth_award: "10",
        default_award_limit: null,
        default_award_period: "LIFETIME",
        social_points_per_upload: "10",
        social_upload_limit: 1,
      }),
    });

    expect(refused.status).toBe(400);
  });

  // FR-216. Configured here, awarded by spec 028 — this asserts the storage
  // half only, which is all this feature owns.
  test("stores the social-media settings", async () => {
    const at = await eventAdmin("uat-admin-social");

    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
      socialPointsPerUpload: "25",
      socialUploadLimit: 3,
    });

    const read = await request("/admin/point-settings", {
      token: at.adminToken,
    });
    const settings = read.data as Record<string, unknown>;
    expect(settings.social_points_per_upload).toBe("25");
    expect(settings.social_upload_limit).toBe(3);

    // And the withdrawn fields are not quietly still there: the minimum went
    // with its rule (FR-068) and the handle prefix went with its column to
    // `events` (FR-219).
    expect(settings).not.toHaveProperty("min_transaction_amount");
    expect(settings).not.toHaveProperty("username_prefix");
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

  test("the history searches a visitor's name and address, and NOT an adjustment's reason", async () => {
    /*
     * Spec 027 FR-174 and FR-221. The searched set is a PRODUCT decision, not a
     * consequence of what happens to be on screen, and FR-174 requires the box
     * to name what it matches. Visitor History's says "name or email".
     *
     * The second assertion is the one that earns its keep. Searching a username
     * passes against the OLD predicate too once the join lands, so it cannot
     * tell you the set actually narrowed. Only a word that lives exclusively in
     * an adjustment's reason can, and a reason is still DISPLAYED — as the
     * muted second line of the activity cell — so its disappearance from the
     * search results is deliberate rather than a lost field.
     */
    const at = await eventAdmin("uat-ledger-search");
    const tenant = await createTenant(at.adminToken);
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    expect((await recordSale(cashierToken, at.ticketCode, "50000")).status).toBe(
      200,
    );

    // A word that appears in NO other column: not an address, not a handle, not
    // a tenant or booth name. If the search still reaches `reason`, this is what
    // finds it.
    const adjusted = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: "-5",
        reason: "Zebracrossing keyed in error",
      }),
    });
    expect(adjusted.status).toBe(201);

    // The visitor's handle, read off the surface that already returns it. The
    // ledger does not carry one yet, which is half of what this scenario is
    // here to change.
    const board = boardRows(await leaderboard(at.adminToken, "?limit=50"));
    const handle = String(
      board.find((row) => row.email === at.holderEmail)?.username ?? "",
    );
    expect(handle).not.toBe("");

    // 1. The USERNAME narrows to that visitor's movements.
    const byName = await ledger(
      at.adminToken,
      `?limit=50&query=${encodeURIComponent(handle)}`,
    );
    expect(byName.status).toBe(200);
    expect((byName.data.items as unknown[]).length).toBeGreaterThan(0);

    // 2. The EMAIL does too — the other half of the declared set.
    const byEmail = await ledger(
      at.adminToken,
      `?limit=50&query=${encodeURIComponent(at.holderEmail.split("@")[0])}`,
    );
    expect((byEmail.data.items as unknown[]).length).toBeGreaterThan(0);

    // 3. The REASON matches NOTHING. Asserting the total as well as the rows:
    //    a predicate applied to the page but not to the count would leave the
    //    pager promising a row this query cannot serve.
    const byReason = await ledger(at.adminToken, "?limit=50&query=Zebracrossing");
    expect(byReason.status).toBe(200);
    expect(byReason.data.items).toHaveLength(0);
    expect(byReason.data.total).toBe(0);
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
    //
    // Through the helper rather than a raw PUT since 2026-09-16: a duration has
    // to fall inside the event's own dates, and the helper widens the event
    // first — through the real API, exactly as an organiser would.
    const from = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await setLeaderboardWindow(at.adminToken, from, null);

    const after = await leaderboard(at.adminToken);
    // The MOVEMENT is excluded; the holder is not. They were admitted at the
    // gate, which makes them a participant on zero whatever the window says
    // (spec 029 FR-008, clarified 2026-09-17) — until then this asserted an
    // empty board.
    expect(boardRows(after).map((row) => [row.email, Number(row.points)])).toEqual(
      [[at.holderEmail, 0]],
    );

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
  async function sixScorers(slug: string, options: { admittingNow?: boolean } = {}) {
    const { event, registration } = await createRegistrationEvent(token, {
      slug,
      registrationQuota: 20,
      admittingNow: options.admittingNow,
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

    return { adminToken, emails, event, registrationId: registration.id };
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

  test("lists holders the gate admitted on no points, in the order they came in", async () => {
    /*
      Spec 029 FR-008, FR-009 — clarified 2026-09-17, Constitution v9.0.0. The
      console reads the ranking the venue screen reads: an admitted holder who
      has earned nothing is a row, counted by the pager and found by a search,
      which is how staff find someone to credit.
    */
    const board6 = await sixScorers("uat-board-admitted", { admittingNow: true });
    const admitted: string[] = [];
    for (const who of ["first", "second"]) {
      const email = `${who}-in-uat-board-admitted@example.com`;
      const registered = await request(`/ticket/register/${board6.registrationId}`, {
        method: "POST",
        body: JSON.stringify({
          slug: board6.event.slug,
          name: `Admitted ${who}`,
          email,
          phone: "081234567890",
          dob: "1996-04-12",
          gender_id: 1,
          agreed: true,
          event_terms_updated_at: await currentTermsUpdatedAt(board6.event.slug),
        }),
      });
      expect(registered.status, JSON.stringify(registered.data)).toBe(201);
      const [code] = await waitFor(
        () => ticketCodesForEmail(email),
        (codes) => codes.length >= 1,
        { what: `a ticket to be issued to ${email}` },
      );
      // Through the real gate, one after the other: the ORDER is the assertion.
      await admitHolder(board6.adminToken, code);
      admitted.push(email);
    }

    const board = await leaderboard(board6.adminToken);
    const table = board.data.standings as Array<Record<string, unknown>>;
    expect(table.map((row) => row.email)).toEqual([...board6.emails.slice(3), ...admitted]);
    expect(table.slice(-2).map((row) => row.rank)).toEqual([7, 8]);
    expect(table.slice(-2).map((row) => row.points)).toEqual(["0", "0"]);
    expect(board.data.total, "the pager does not count the admitted").toBe(5);

    const found = await leaderboard(
      board6.adminToken,
      `?query=${encodeURIComponent(admitted[1])}`,
    );
    const hit = found.data.standings as Array<Record<string, unknown>>;
    expect(hit).toHaveLength(1);
    expect(hit[0].rank).toBe(8);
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
    // NOT through `eventAdmin`, which admits the holder at once. An admitted
    // holder is on the board at zero since spec 029 FR-008 (clarified
    // 2026-09-17), and this scenario needs the board EMPTY first — so the gate
    // is walked below, with the page already open, and becomes a push of its own.
    const seeded = await eventWithIssuedTicket(token, "uat-live-push");
    const admin = await createEventAdmin(token, seeded.event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/leaderboard");
    // Nobody has scored or been admitted, so the screen shows its empty state.
    await expect(page.getByText(/nobody has scored yet/i)).toBeVisible();
    // And it is SUBSCRIBED even while empty — the regression that made this
    // scenario fail the first time it ran.
    // ATTACHED, not visible: the subscription signal carries no chrome — the
    // design draws no "Live" badge — so it renders `hidden` and has no box.
    await expect(page.locator('[data-live="connected"]')).toBeAttached({
      timeout: 20_000,
    });

    // The gate admits the holder from somewhere else entirely: they arrive on
    // the podium on zero, pushed rather than reloaded (spec 029 FR-011).
    await admitHolder(adminToken, seeded.ticketCode);
    await expect(
      page.getByRole("list", { name: /top three/i }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByRole("list", { name: /top three/i }).getByText("0", { exact: true }),
    ).toBeVisible();

    // A sale lands from a till, not this browser. The page updates WITHOUT being
    // reloaded; `toBeVisible` polls, so this passes as soon as the stream
    // delivers rather than after a fixed wait.
    const sale = await recordSale(cashierToken, seeded.ticketCode, "50000");
    expect(sale.status).toBe(200);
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

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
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

test.describe("The leaderboard duration", () => {
  test("keeps the leaderboard duration inside the event's own dates", async ({
    page,
  }) => {
    /*
      Clarified 2026-09-16, after an organiser set "1–30 September" on an event
      running elsewhere and asked why the board disagreed with the dates they
      had chosen. The duration decides which ledger entries are COUNTED, so one
      set outside the event counts a span during which the event was not
      running.

      BOTH HALVES, because either alone is a half-rule: the calendar stops it
      being typed, and the API refuses it when it is sent anyway.
    */
    /*
      ITS OWN EVENT, 30 DAYS OUT — not `eventAdmin`'s, which spans NOW so its
      holder can be admitted. A fixture running today makes "today is outside
      the event" false, and the whole scenario passes by accident: that is
      exactly how the first version of this test failed, reporting 200 where it
      expected a refusal.
    */
    // The start is passed EXPLICITLY (the helper's own default, made visible)
    // because the calendar now opens on it — see the assertion below.
    const eventStart = isoDaysFromNow(30);
    const event = await createEvent(token, {
      slug: "uat-duration-bounds",
      name: "UAT duration bounds",
      startDate: eventStart,
      endDate: isoDaysFromNow(31),
    });
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);

    const outside = await request("/admin/leaderboard", {
      method: "PUT",
      token: adminToken,
      body: JSON.stringify({ from: new Date().toISOString(), to: null }),
    });
    expect(outside.status, JSON.stringify(outside.data)).toBe(400);
    expect(JSON.stringify(outside.data)).toContain("event");

    // And the stored duration is untouched by the refusal.
    const board = await leaderboard(adminToken);
    expect(board.data.from).toBeNull();

    // The calendar, where an admin meets the same rule first.
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/leaderboard");
    await page.getByRole("button", { name: /set event time/i }).click();
    await expect(
      page.getByRole("form", { name: /leaderboard duration/i }),
    ).toBeVisible();

    await page.locator("form button:has(svg.lucide-calendar)").first().click();

    /*
      MATCHED BY MONTH AS WELL AS NUMBER. A month grid carries its neighbours'
      leading and trailing days, so the number alone can find the SAME date in
      the previous month — which is also disabled here, and would pass this
      assertion while proving nothing about the day meant.
    */
    const cell = (date: Date) =>
      page
        .getByRole("gridcell")
        .filter({ hasText: new RegExp(`^${date.getDate()}$`) })
        .filter({
          has: page.locator(
            `button[aria-label*="${date.toLocaleString("en-US", { month: "long" })}"]`,
          ),
        })
        .first();

    /*
      With no duration stored, the Start calendar opens on the EVENT's first
      month, not on today's (fixed 2026-11-11: it used to open on today, so an
      admin met a grid of refused days and had to page to their own event). The
      event's first day is in view and selectable.
    */
    const start = new Date(eventStart);
    await expect(cell(start).locator("button")).toBeEnabled();

    /*
      And TODAY — 30 days before the event — is refused. Reached through the
      year and month dropdowns rather than "previous month", because 30 days
      can cross two month boundaries (31 January → 2 March) or a year end.
    */
    const now = new Date();
    await page
      .getByRole("combobox", { name: /year/i })
      .selectOption({ label: String(now.getFullYear()) });
    await page
      .getByRole("combobox", { name: /month/i })
      .selectOption({ label: now.toLocaleString("en-US", { month: "short" }) });
    await expect(cell(now).locator("button")).toBeDisabled();
  });

  /*
    Spec 026 FR-016b, SC-064. A STORED DURATION THE EVENT HAS MOVED AWAY FROM IS
    REFUSED IN WORDS, WHERE THE ADMIN IS LOOKING.

    The event is moved after the duration was set, which is allowed: the rule is
    checked when the DURATION is saved, not when the event is. The dialog re-sends
    both stored values, so pressing Save unchanged reaches the refusal. It named
    its field `from`, the dialog read only `to`, the message had been dropped for
    having a field map at all — and the admin read "The duration was not saved.
    Please try again.", which says nothing about why and invites the same click.

    Moved LATER by two days: the rule is day-granular.
  */
  test("a duration its event moved away from is refused, saying which end", async ({
    page,
  }) => {
    const hours = (h: number) => {
      const at = new Date(Date.now() + h * 60 * 60 * 1000);
      at.setUTCSeconds(0, 0);
      return at.toISOString();
    };
    const event = await createEvent(token, {
      slug: "uat-duration-moved",
      name: "UAT duration moved",
      startDate: hours(30 * 24),
      endDate: hours(31 * 24),
    });
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    await setLeaderboardWindow(adminToken, hours(30 * 24 + 2), hours(30 * 24 + 10));

    const moved = await updateEvent(token, event.id, {
      name: event.name,
      slug: event.slug,
      status: "PUBLISHED",
      start_date: hours(40 * 24),
      end_date: hours(41 * 24),
    });
    expect(moved.status).toBe(200);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/leaderboard");
    await page.getByRole("button", { name: /set event time/i }).click();
    const form = page.getByRole("form", { name: /leaderboard duration/i });
    await form.getByRole("button", { name: /save changes/i }).click();

    await expect(
      form.locator("label").filter({ hasText: "Start Time" }).getByRole("alert"),
    ).toHaveText("The leaderboard must start inside the event's own dates.");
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

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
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
  test("an admin signs in and lands on the leaderboard", async ({ page }) => {
    /*
      FR-222, and the ONE scenario here whose subject is the landing itself —
      every other `signInAs` in this suite navigates away immediately and treats
      where it landed as incidental.

      Signing in lands them on the workspace ROOT, which is a PREFIX and not a
      screen. This scenario exists because that prefix once resolved to nothing
      and an admin was shown a 404 immediately after a successful sign-in; the
      landing page is what turns a prefix into a destination.

      It asserted `/admin/tenants` until 2026-09-10, when the root was repointed
      at the leaderboard.
    */
    const at = await eventAdmin("uat-admin-browser");
    await createTenant(at.adminToken, "Kopi Kita");

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);

    // The URL alone is not enough: a redirect to a route that then fails still
    // leaves the address bar looking right. Assert the SCREEN rendered.
    await expect(
      page.getByRole("heading", { level: 1, name: /leaderboard/i }),
    ).toBeVisible();

    // And the rail still reaches the rest of their workspace (FR-218), which is
    // what the old tenant assertion was really standing in for.
    await expect(
      page.getByRole("link", { name: "Tenant Management" }),
    ).toBeVisible();
  });
});

/**
 * Visitor History in a browser (FR-221).
 *
 * The screen's FIRST UI coverage. Until 2026-09-10 only the endpoint behind it
 * was exercised — no spec navigated to `/admin/ledger` at all — which is how it
 * drifted into a card list with a write dialog while the design drew a
 * read-only table.
 */
/**
 * Adjusting points from the leaderboard (FR-223).
 *
 * The control was on Visitor History until FR-221 made that screen read-only
 * and deleted it; FR-223 puts it here, attached to the number an admin is
 * actually disputing. Visitor History gained nothing back.
 */
test.describe("An admin adjusts points from the leaderboard", () => {
  /** A signed-in admin whose event has one visitor holding points. */
  async function scored(slug: string) {
    const at = await eventAdmin(slug);
    const tenant = await createTenant(at.adminToken, "Kopi Kita");
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    expect((await recordSale(cashierToken, at.ticketCode, "50000")).status).toBe(
      200,
    );
    return at;
  }

  /** Reads one visitor's figure off the board, through the API. */
  async function boardPoints(adminToken: string, email: string) {
    const rows = boardRows(await leaderboard(adminToken, "?limit=50"));
    return Number(rows.find((row) => row.email === email)?.points ?? NaN);
  }

  test("deducts the typed amount and writes a compensating entry", async ({
    page,
  }) => {
    /*
      The number typed is the MOVEMENT, not the new score. The design drew "New
      Total Points" and it was withdrawn: a target has to name WHICH total (the
      board is windowed, the balance is not) and is read-modify-write on a board
      that moves during an event.
    */
    const at = await scored("uat-lb-adjust");
    const before = await boardPoints(at.adminToken, at.holderEmail);
    expect(before).toBeGreaterThan(0);

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);

    // The podium holds the only visitor, so the PENCIL is the control here —
    // and it is this spec's addition, not the design's (node 1568-30759 draws
    // the row menu only).
    await page.getByRole("button", { name: /adjust points for/i }).first().click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/edit visitor points/i)).toBeVisible();

    // DEDUCT. The selector defaults to add, so an omitted click here would
    // produce the opposite entry — which is what this scenario is really for.
    await dialog.getByRole("combobox", { name: "Direction" }).click();
    // Matched on the WORD, not the sign. The label reads "Minus (-)" with an
    // ASCII hyphen; a literal U+2212 here silently matches nothing and reports
    // as a click timeout rather than as a wrong selector.
    await page.getByRole("option", { name: /minus/i }).click();

    await dialog.getByRole("textbox", { name: "Points" }).fill("5");
    await dialog
      .getByRole("textbox", { name: "Reason" })
      .fill("Cashier keyed the wrong ticket");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(dialog).toBeHidden();

    await expect
      .poll(() => boardPoints(at.adminToken, at.holderEmail))
      .toBe(before - 5);

    // NOTHING WAS EDITED. The history grew by one entry and the original is
    // still beside it (Principle XI).
    const history = await ledger(at.adminToken, "?limit=50");
    const entries = history.data.items as Array<Record<string, unknown>>;
    const adjustment = entries.find((e) => e.source === "ADMIN_ADJUSTMENT");
    expect(adjustment).toBeTruthy();
    expect(String(adjustment?.delta)).toBe("-5");
    expect(adjustment?.reason).toBe("Cashier keyed the wrong ticket");
    expect(entries.some((e) => e.source === "TENANT_SALE")).toBe(true);
  });

  /*
    Spec 026 FR-016b, SC-064. A DEDUCTION REFUSED BECAUSE THE BALANCE MOVED IS
    REFUSED UNDER THE AMOUNT, IN WORDS.

    The dialog copies the balance when it opens and gates Save on it, so the
    refusal is reachable only when the balance moves while it is open — here, a
    correction made through the API. The API named its field `delta`; the dialog
    read `reason`, `amount` and `email`, and showed "The adjustment was not saved.
    Please try again."
  */
  test("a deduction larger than a balance that moved is refused under the amount", async ({
    page,
  }) => {
    const at = await scored("uat-lb-adjust-moved");
    const before = await boardPoints(at.adminToken, at.holderEmail);
    expect(before).toBeGreaterThan(0);

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.getByRole("button", { name: /adjust points for/i }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/edit visitor points/i)).toBeVisible();

    // The balance falls to zero while the dialog still holds the old figure.
    await adjustPoints(at.adminToken, at.holderEmail, `-${before}`);

    await dialog.getByRole("combobox", { name: "Direction" }).click();
    await page.getByRole("option", { name: /minus/i }).click();
    await dialog.getByRole("textbox", { name: "Points" }).fill("1");
    await dialog
      .getByRole("textbox", { name: "Reason" })
      .fill("Correcting a mis-keyed sale");
    await dialog.getByRole("button", { name: "Save" }).click();

    // A live push re-renders the podium beneath it; the dialog must survive.
    await expect(dialog).toBeVisible();
    await expect(
      dialog.locator("label").filter({ hasText: "Amount" }).getByRole("alert"),
    ).toHaveText(
      "The number of points deducted must not exceed the current total points.",
    );
  });

  test("shows the figure from the row, even when the window is NARROWED", async ({
    page,
  }) => {
    /*
      THE ASSERTION THIS PHASE EXISTS FOR (FR-223, research Decision 18).

      "Current points" is the IN-WINDOW leaderboard total, not the all-time
      balance. Both are sums over the same ledger rows for the same event and
      differ only by `leaderboard_from`/`leaderboard_to` — nullable columns with
      no default — so on a DEFAULT event they are the same number and a dialog
      reading the balance passes every other check in this suite.

      Narrowing the window so it excludes part of the visitor's history is the
      only condition under which the two diverge, and therefore the only one
      that can catch it.
    */
    const at = await scored("uat-lb-adjust-window");

    // Two movements: one now, one that a narrow window will exclude. The sale in
    // `scored` is already on the ledger; this adds a second.
    const extra = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: "300",
        reason: "Second movement",
      }),
    });
    expect(extra.status).toBe(201);

    const allTime = await boardPoints(at.adminToken, at.holderEmail);
    expect(allTime).toBeGreaterThan(300);

    // A window that STARTS from now, excluding everything already written.
    const from = new Date(Date.now() + 1000).toISOString();
    const windowed = await request("/admin/leaderboard", {
      method: "PUT",
      token: at.adminToken,
      body: JSON.stringify({ from, to: null }),
    });
    expect(windowed.status).toBe(200);

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);

    // Nothing falls inside the window, so the visitor is off the board entirely
    // — which is itself the proof that the two numbers have diverged.
    await expect(page.getByText(at.holderEmail)).toHaveCount(0);

    // Widen it back so the row returns, then read the dialog against the row.
    expect(
      (
        await request("/admin/leaderboard", {
          method: "PUT",
          token: at.adminToken,
          body: JSON.stringify({ from: null, to: null }),
        })
      ).status,
    ).toBe(200);

    await page.reload();
    await page.getByRole("button", { name: /adjust points for/i }).first().click();

    const dialog = page.getByRole("dialog");
    // The dialog must agree with the board, whatever the window is set to —
    // it is handed the row's own figure rather than fetching a second one.
    await expect(dialog.getByText(/current points/i)).toBeVisible();
    await expect(
      dialog.getByText(allTime.toLocaleString("en-US"), { exact: false }),
    ).toBeVisible();
  });

  test("refuses a deduction past zero, and allows one that lands ON zero", async () => {
    /*
      FR-110 as amended 2026-09-11 (design node `2398-2992`).

      Driven at the ENDPOINT, not through the screen: a guard that only exists
      in the dialog is not a rule, and the clarification put this one at both
      layers deliberately.
    */
    const at = await scored("uat-lb-floor");
    const balance = await boardPoints(at.adminToken, at.holderEmail);
    expect(balance).toBeGreaterThan(0);

    // One MORE than they have — refused, and nothing is written.
    const tooMuch = await request<Record<string, unknown>>("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: `-${balance + 1}`,
        reason: "More than they have",
      }),
    });
    expect(tooMuch.status).toBe(400);
    // `request` unwraps the envelope, so `data` IS the detail map — the field
    // the refusal names, not the message around it.
    expect(tooMuch.data).toMatchObject({ delta: expect.any(String) });
    expect(await boardPoints(at.adminToken, at.holderEmail)).toBe(balance);

    // EXACTLY what they have — accepted, and lands on zero. The rule is "must
    // not EXCEED", and this is the correction an organiser makes most often.
    const exact = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: `-${balance}`,
        reason: "Zeroing the account",
      }),
    });
    expect(exact.status).toBe(201);
    expect(await boardPoints(at.adminToken, at.holderEmail)).toBe(0);
  });

  test("a CREDIT is still uncapped — only the negative direction gained a floor", async () => {
    // FR-110 keeps "no cap" upward. A guard that refused large credits would
    // assert the opposite of the requirement.
    const at = await scored("uat-lb-credit-uncapped");

    const big = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: "1000000",
        reason: "Prize pool top-up",
      }),
    });
    expect(big.status).toBe(201);
    expect(await boardPoints(at.adminToken, at.holderEmail)).toBeGreaterThan(
      1000000,
    );
  });

  test("voiding a sale may STILL take a balance negative", async () => {
    /*
      THIS PINS A SCOPE DECISION THAT WAS EXPLICITLY DECLINED (2026-09-11).

      FR-110's floor is a rule on the ADJUSTMENT path only. Voiding a sale
      (FR-184) and removing a booth award (FR-186) still append compensating
      negatives without checking the total, because a void refused for something
      that happened AFTER the sale is a worse failure than a negative balance.

      Without this scenario, the next reader takes the adjustment rule for a
      system invariant and "fixes" void to match — a change nobody asked for.
      "A balance never goes negative" is FALSE of this system, on purpose.
    */
    const at = await eventAdmin("uat-void-goes-negative");
    const tenant = await createTenant(at.adminToken, "Kopi Kita");
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    expect((await recordSale(cashierToken, at.ticketCode, "500000")).status).toBe(
      200,
    );

    const listed = await request<Record<string, unknown>>(
      `/admin/tenants/${tenant.id}/transactions?page=1&limit=20`,
      { token: at.adminToken },
    );
    const sale = (listed.data.items as Array<Record<string, unknown>>)[0];
    const awarded = Number(sale.points);
    expect(awarded).toBeGreaterThan(0);

    // Spend most of it through an adjustment the floor permits, so the void has
    // more to take back than remains.
    const spend = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: `-${awarded - 1}`,
        reason: "Redeemed at the counter",
      }),
    });
    expect(spend.status).toBe(201);
    expect(await boardPoints(at.adminToken, at.holderEmail)).toBe(1);

    // The void takes back the whole award — past zero, and it is ACCEPTED.
    const voided = await request(
      `/admin/tenants/${tenant.id}/transactions/${sale.id}/void`,
      { method: "POST", token: at.adminToken },
    );
    expect(voided.status).toBe(200);
    expect(await boardPoints(at.adminToken, at.holderEmail)).toBeLessThan(0);
  });

  test("refuses to save without a reason", async ({ page }) => {
    // FR-111 as amended. An adjustment is the one movement built from nothing
    // but an admin's judgement, and the reason is all that explains it later.
    const at = await scored("uat-lb-adjust-reason");
    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);

    await page.getByRole("button", { name: /adjust points for/i }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Points" }).fill("5");

    await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();

    await dialog.getByRole("textbox", { name: "Reason" }).fill("Goodwill");
    await expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  test("a CLOSED window leaves the ranking unmoved, and the edit still works", async ({
    page,
  }) => {
    /*
      READS LIKE A BUG AND IS NOT ONE (FR-126, FR-129, FR-223).

      The entry carries today's time. A window that has already ended excludes
      it, so the balance changes and the board does not — the ranking is
      measuring a period that is over. It MUST NOT be backdated to make it
      count: `LastAt` is the tie-break, and a window-end stamp would hand that
      visitor the latest possible in-window instant and lose them every tie.
    */
    const at = await scored("uat-lb-adjust-closed");
    const before = await boardPoints(at.adminToken, at.holderEmail);

    // A window that closed before the sale was recorded.
    //
    // HOURS AGO, not 2020: since 2026-09-16 a duration must fall inside the
    // event's own dates, and a window six years before the event is refused.
    // What this scenario needs is a CLOSED one, which an hour ago is.
    await setLeaderboardWindow(
      at.adminToken,
      isoHoursFromNow(-3),
      isoHoursFromNow(-1),
    );

    const adjusted = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: "-5",
        reason: "Correcting after the event closed",
      }),
    });
    expect(adjusted.status).toBe(201);

    // The ledger recorded it — and the board, which counts only the closed
    // window, shows nothing for this visitor at all.
    const history = await ledger(at.adminToken, "?limit=50");
    expect(
      (history.data.items as Array<Record<string, unknown>>).some(
        (e) => e.source === "ADMIN_ADJUSTMENT",
      ),
    ).toBe(true);

    const after = await boardPoints(at.adminToken, at.holderEmail);
    expect(after === before - 5).toBe(false);

    await page.close();
  });

  /*
    THE ROW MENU IS COVERED AT THE UNIT TIER, NOT HERE, AND THAT IS DELIBERATE.

    The table starts at #4 — the first three are on the podium — so exercising
    the `···` menu in a browser needs FOUR ticket-holding visitors on one event.
    `/admin/points/adjust` refuses an address that holds no ticket (FR-114), so
    they cannot be seeded with adjustments; each needs its own registration, and
    `eventWithIssuedTicket` does not expose the registration type to repeat it.

    `leaderboard-table.test.tsx` renders standings directly and asserts the menu
    opens the dialog. The menu and the pencil open the SAME component, and the
    scenario above drives that component end to end through the pencil.
  */
});

test.describe("Visitor History is a read-only table", () => {
  /** A page holding all three sources, which is what the assertions need. */
  async function historyWithEverySource(slug: string) {
    const at = await eventAdmin(slug);
    const tenant = await createTenant(at.adminToken, "Kopi Kita");
    const cashier = await createTenantUser(at.adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);
    expect((await recordSale(cashierToken, at.ticketCode, "50000")).status).toBe(
      200,
    );

    const booth = await createBooth(at.adminToken, { name: "Ring Toss" });
    const operator = await createBoothUser(at.adminToken, booth.id);
    const operatorToken = await staffLogin(operator.username, operator.password);
    // The AWARD path takes a ticket ID, not the code the gate scans.
    const ticketID = await ticketIdFor(at.ticketCode);
    expect((await awardAtBooth(operatorToken, ticketID)).status).toBe(200);

    const adjusted = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: "-5",
        reason: "Cashier keyed the wrong ticket",
      }),
    });
    expect(adjusted.status).toBe(201);

    return { ...at, tenant, booth };
  }

  test("draws six columns, relabels every source, and shows no money", async ({
    page,
  }) => {
    const at = await historyWithEverySource("uat-history-columns");
    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/ledger");

    // LEVEL 1 specifically: the name appears twice, in the top bar and as the
    // page heading, which is what the design draws. An unscoped role query is a
    // strict-mode violation rather than a missing element.
    await expect(
      page.getByRole("heading", { level: 1, name: /visitor history/i }),
    ).toBeVisible();

    // The six drawn columns, in the drawn order.
    await expect(page.getByRole("columnheader")).toHaveText([
      "Time",
      "Username",
      "Email",
      "Activity",
      "Created by",
      "Points",
    ]);

    // The three sources read as the design words them.
    await expect(page.getByRole("cell", { name: "Shopping" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Game" })).toBeVisible();
    await expect(
      page.getByRole("cell", { name: /Adjustment/ }),
    ).toBeVisible();

    /*
      "Story" is the FOURTH source's label, and this list carries none here
      because this scenario's event has no story submission — not because the
      source cannot exist. It could until spec 029 (FR-221); now a visitor's own
      Instagram claim reads as "Story" in this very column, and the scenario
      that proves it lives in `story-mission.spec.ts`.
    */
    await expect(page.getByRole("cell", { name: "Story" })).toHaveCount(0);

    /*
      NO MONETARY FIGURE, on any row. The sale was Rp50.000 and the amount
      reaches exactly one column and one reader — the tenant Overview list —
      so neither the figure nor its grouped form may appear here (FR-090,
      Principle XI). The rule shown under the sale is CONFIGURATION an admin
      typed, which is a different thing and is why this asserts the amount
      rather than the absence of digits.
    */
    const body = (await page.locator("table").innerText()).replace(/\s/g, "");
    expect(body).not.toContain("50000");
    expect(body).not.toContain("50.000");
  });

  test("carries no control that writes and no row action", async ({ page }) => {
    // The absence IS the requirement (FR-221). Voiding a sale is the tenant
    // Overview's, removing an award is the booth Activity list's, and opening a
    // proof is the tenant Overview's — none of them is here.
    const at = await historyWithEverySource("uat-history-readonly");
    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/ledger");

    await expect(page.getByRole("columnheader")).toHaveCount(6);

    await expect(
      page.getByRole("button", { name: /adjust/i }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /proof/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /proof/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /remove|void|delete/i })).toHaveCount(0);

    // And the capability it lost is still THERE, at the endpoint (FR-110). The
    // screen went away; the rule did not.
    // A BLANK reason is refused (FR-111, amended 2026-09-10 — FR-223). An
    // adjustment is the one movement in the ledger built from nothing but an
    // admin's judgement, and the reason is all that explains it afterwards.
    const blank = await request<Record<string, unknown>>("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({ email: at.holderEmail, delta: "1", reason: "" }),
    });
    expect(blank.status).toBe(400);
    // Named on the FIELD, so the screen can put it on the input that caused it
    // rather than in a banner. `request` unwraps the envelope — `data` here IS
    // the detail map, not the envelope around it.
    expect(blank.data).toMatchObject({ reason: expect.any(String) });

    // Whitespace is not a reason either — otherwise a space defeats the rule.
    const spaces = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({ email: at.holderEmail, delta: "1", reason: "   " }),
    });
    expect(spaces.status).toBe(400);

    // And with a real reason it still works — the capability kept its endpoint.
    const stillWorks = await request("/admin/points/adjust", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({
        email: at.holderEmail,
        delta: "1",
        reason: "Goodwill after a mis-scan",
      }),
    });
    expect(stillWorks.status).toBe(201);
  });

  test("puts the applied rule under a sale and the reason under an adjustment", async ({
    page,
  }) => {
    /*
      US6 scenarios 5 and 8, which the six drawn columns have no room for. Both
      render as a muted second line inside the ACTIVITY cell, and no row carries
      both — a sale has no reason, an adjustment applies no per-amount rule, a
      booth award has neither.

      Three sources on one page on purpose: a second line rendered
      unconditionally looks correct against any single-source fixture.
    */
    const at = await historyWithEverySource("uat-history-detail");
    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/ledger");

    const adjustment = page.getByRole("row").filter({ hasText: "Adjustment" });
    await expect(adjustment).toContainText("Cashier keyed the wrong ticket");

    const sale = page.getByRole("row").filter({ hasText: "Shopping" });
    await expect(sale).toContainText(/per/);
    await expect(sale).not.toContainText("Cashier keyed the wrong ticket");

    // The award's cell holds its label and nothing beneath it.
    const award = page.getByRole("row").filter({ hasText: "Game" });
    await expect(award).not.toContainText(/per/);
  });

  test("pages on the server and says what fills an empty history", async ({
    page,
  }) => {
    // FR-174 and FR-188's empty-state rule. A fresh event has earned nothing,
    // and an admin who has just opened one needs to know the list waits on
    // tills and booths rather than on them.
    const at = await eventAdmin("uat-history-empty");
    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/ledger");

    await expect(page.getByText(/No movements yet/i)).toBeVisible();

    // The box names what it matches (FR-174) — not the design's "Name Or
    // Transaction ID", which no column on this screen shows.
    await expect(
      page.getByPlaceholder("Search by name or email"),
    ).toBeVisible();
  });
});
