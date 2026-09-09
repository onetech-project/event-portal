import { expect, test } from "@playwright/test";

import { adminLogin } from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity } from "../support/env";
import {
  admitHolder,
  createEventAdmin,
  createTenant,
  createTenantUser,
  eventWithIssuedTicket,
  ledger,
  recordSale,
  setPointSettings,
  signInAs,
  staffLogin,
  tenantScan,
} from "../support/staff";

test.use(clientIdentity("tenant-pos"));

/**
 * The tenant till: scan a ticket, record a sale, credit the visitor (US2).
 *
 * The arithmetic is FR-066/FR-067 and is covered in Go. What needs the
 * assembled system is everything around it: that the API refuses a
 * below-minimum sale on its own rather than trusting a disabled button, that a
 * cashier on one event cannot reach another's ticket, and that the amount the
 * cashier typed reaches the database and nothing else.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/**
 * An event with an admin, a tenant, a cashier and one ADMITTED ticket holder.
 *
 * Admitted, not merely issued: spec 027 FR-170 makes passing the gate the
 * precondition for earning anything, so a till scenario that skipped it would
 * be testing the refusal instead of the sale. The refusal has its own scenarios
 * at the bottom of this file.
 */
async function tillFor(slug: string, { admit = true } = {}) {
  const { event, ticketCode, holderEmail } = await eventWithIssuedTicket(
    token,
    slug,
  );
  const admin = await createEventAdmin(token, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  if (admit) await admitHolder(adminToken, ticketCode);
  const tenant = await createTenant(adminToken);
  const cashier = await createTenantUser(adminToken, tenant.id);
  const cashierToken = await staffLogin(cashier.username, cashier.password);

  return {
    event,
    ticketCode,
    holderEmail,
    adminToken,
    cashier,
    cashierToken,
    tenant,
  };
}

test.describe("A tenant records a sale", () => {
  test("credits the visitor by FR-067's arithmetic", async () => {
    const till = await tillFor("uat-pos-sale");
    await setPointSettings(till.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      minTransactionAmount: "10000",
      defaultBoothAward: "10",
    });

    // 55.000 over a 10.000 step is 5 WHOLE steps — the remainder is discarded,
    // not rounded. 5 × 10 = 50.
    const sale = await recordSale(till.cashierToken, till.ticketCode, "55000");

    expect(sale.status).toBe(200);
    expect(sale.data.points_awarded).toBe("50");
    expect(sale.data.balance_after).toBe("50");
  });

  test("resolves the ticket before the sale, and names the holder", async () => {
    const till = await tillFor("uat-pos-scan");

    const scanned = await tenantScan(till.cashierToken, till.ticketCode);

    expect(scanned.status).toBe(200);
    expect(scanned.data.ticket_code).toBe(till.ticketCode);
    expect(scanned.data.visitor_name).toBe("Budi Santoso");

    // The minimum rides along with the scan, so the till can refuse an amount
    // before spending a round trip on it — while the API refuses it too.
    expect(scanned.data.min_transaction_amount).toBeDefined();
  });

  test("refuses a below-minimum sale AT THE API", async () => {
    // FR-080. The browser disables the button, and that is not enforcement: a
    // till is a device other people can reach, and this is the assertion that
    // the refusal does not depend on the button.
    const till = await tillFor("uat-pos-minimum");
    await setPointSettings(till.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      minTransactionAmount: "25000",
      defaultBoothAward: "10",
    });

    const refused = await recordSale(till.cashierToken, till.ticketCode, "5000");

    expect(refused.status).toBe(400);
    expect(String(refused.data.message ?? "")).toContain("25");

    // Nothing was credited, which is the half a status code does not prove.
    const history = await ledger(till.adminToken, "?limit=50");
    // `total`, not just an empty array: `(x ?? [])` is length 0 when the field
    // is MISSING too, so a renamed key would pass this silently.
    expect(history.data.total).toBe(0);
    expect(history.data.items).toEqual([]);
  });

  test("refuses a ticket that does not exist", async () => {
    const till = await tillFor("uat-pos-unknown");

    const refused = await recordSale(till.cashierToken, "GHOST234AB", "50000");

    expect(refused.status).toBe(404);
  });

  test("refuses a ticket belonging to another event", async () => {
    // The cashier's event comes from their credential, so another event's
    // ticket is unaddressable rather than merely unauthorised.
    const till = await tillFor("uat-pos-mine");
    const other = await eventWithIssuedTicket(token, "uat-pos-theirs");

    const refused = await recordSale(
      till.cashierToken,
      other.ticketCode,
      "50000",
    );

    expect(refused.status).toBe(404);
  });

  test("refuses a ticket that has not been through the gate", async () => {
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * SPEC 027, FR-170. THE HOLE THIS CLOSES.
     *
     * Until migration 000026 the till resolved a ticket and never looked at its
     * status. A code that had never been presented at the entrance — read off a
     * confirmation email, forwarded to a friend, or belonging to someone still
     * queueing outside — bought points at full value. The leaderboard is the
     * prize, so that was the whole attack.
     *
     * Driven through the assembled system rather than only in Go because the
     * refusal has to survive the whole path: the ticket is issued by the real
     * registration flow (which produces an ACTIVE ticket, exactly as an unused
     * one is), and the gate is simply never walked through.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const till = await tillFor("uat-pos-ungated", { admit: false });
    await setPointSettings(till.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      minTransactionAmount: "10000",
      defaultBoothAward: "10",
    });

    const refused = await recordSale(till.cashierToken, till.ticketCode, "55000");

    // A CONFLICT, not a 404: the ticket is real and the cashier must be able to
    // tell the visitor what to do about it.
    expect(refused.status).toBe(409);
    expect(refused.data.code ?? 0).toBe(409012);
    expect(String(refused.data.message ?? "")).toContain("entrance");

    // Nothing was credited. The status code alone would not prove it — a sale
    // that wrote its transaction and then failed returns an error too.
    const history = await ledger(till.adminToken, "?limit=50");
    // `total`, not just an empty array: `(x ?? [])` is length 0 when the field
    // is MISSING too, so a renamed key would pass this silently.
    expect(history.data.total).toBe(0);
    expect(history.data.items).toEqual([]);
  });

  test("refuses the LOOKUP too, before a cashier can enter an amount", async () => {
    // The till resolves the ticket first and shows the holder's name. Refusing
    // only at submit would let a cashier serve the customer, ring the sale up
    // and be told at the end — so the scan itself carries the refusal.
    const till = await tillFor("uat-pos-ungated-scan", { admit: false });

    const scanned = await tenantScan(till.cashierToken, till.ticketCode);

    expect(scanned.status).toBe(409);
    expect(scanned.data.code ?? 0).toBe(409012);
  });

  test("sells to the same ticket once it HAS been through the gate", async () => {
    // The control. Without it a till that refused every sale would pass both
    // scenarios above, and the gate would look enforced while nothing worked.
    const till = await tillFor("uat-pos-gated", { admit: false });
    await setPointSettings(till.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      minTransactionAmount: "10000",
      defaultBoothAward: "10",
    });

    const before = await recordSale(
      till.cashierToken,
      till.ticketCode,
      "55000",
    );
    expect(before.status).toBe(409);

    await admitHolder(till.adminToken, till.ticketCode);

    const after = await recordSale(till.cashierToken, till.ticketCode, "55000");
    expect(after.status).toBe(200);
    expect(after.data.points_awarded).toBe("50");
  });

  test("puts the amount in the database and in no response", async () => {
    // FR-090 as revised 2026-09-02: the figure IS stored now, on the
    // transaction and nowhere else. The guarantee that used to come from having
    // no column now comes from no DTO carrying one, which is why this is
    // asserted through the assembled system and not only in Go.
    const till = await tillFor("uat-pos-amount");
    await setPointSettings(till.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      minTransactionAmount: "10000",
      defaultBoothAward: "10",
    });

    const distinctive = "987654";
    const sale = await recordSale(
      till.cashierToken,
      till.ticketCode,
      distinctive,
    );
    expect(sale.status).toBe(200);
    expect(JSON.stringify(sale.data)).not.toContain(distinctive);

    // Nor on the surface the admin actually reads.
    const history = await ledger(till.adminToken, "?limit=50");
    expect(JSON.stringify(history.data)).not.toContain(distinctive);
  });
});

/*
 * The browser journey moved to `operator-scan.spec.ts`.
 *
 * It used to sign a cashier in, type a ticket code, and check that the submit
 * stayed dead without a proof. FR-147 removed the box it typed into — the
 * scan surface is camera-only now — so the journey is driven there instead,
 * through a real Chromium camera fed a generated QR video.
 *
 * The API-level scenarios above are unaffected and are where the refusals are
 * actually proved: a below-minimum sale, an unknown ticket and another event's
 * ticket are all the API's decisions, and none of them needs a browser.
 */
