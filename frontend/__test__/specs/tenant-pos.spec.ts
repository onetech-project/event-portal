import { expect, test } from "@playwright/test";

import { adminLogin, isoHoursFromNow, request, requestRaw } from "../support/api";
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
  setLeaderboardWindow,
  setPointSettings,
  signInAs,
  staffLogin,
  tenantScan,
} from "../support/staff";

test.use(clientIdentity("tenant-pos"));

/**
 * The tenant till: scan a ticket, record a sale, credit the visitor (US2).
 *
 * The arithmetic is FR-066/FR-212/FR-213 and is covered in Go. What needs the
 * assembled system is everything around it: that the API judges an amount on
 * its own rather than trusting a disabled button, that a cashier on one event
 * cannot reach another's ticket, and that the amount the cashier typed reaches
 * the database and nothing else.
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

    /*
     * The scan carries NO minimum (FR-068 withdrawn, FR-079 withdrawn).
     *
     * It used to: the till read `min_transaction_amount` off the scan so it
     * could disable its own submit. There is no minimum any more, so the field
     * is REMOVED rather than left returning zero — a till reading a zero
     * minimum behaves correctly by accident, and that stops holding the moment
     * someone repurposes the field.
     *
     * That field was also the only reason `scan` read the settings row, so its
     * removal takes a database round trip off the hottest operator path.
     */
    expect(scanned.data.min_transaction_amount).toBeUndefined();
  });

  /*
   * There is NO minimum transaction, and a malformed amount is still refused.
   *
   * This test used to assert the opposite — that a Rp5.000 sale was refused
   * against a configured Rp25.000 floor. FR-068 is withdrawn and FR-080 is
   * revised, so the assertion is INVERTED rather than deleted: what replaces a
   * business floor is a data-validity refusal, and both halves need holding.
   *
   * Why the rule went away: the tenant rule already expresses any floor an
   * organiser wants. Under MULTIPLY, `floor(amount / step)` pays nothing below
   * one step. Under CONDITIONS, the thresholds ARE the minimum, written where a
   * reader can see them. A separate scalar was a second way to say the same
   * thing, and the two could disagree.
   *
   * It runs on the SEEDED configuration deliberately — it calls no
   * `setPointSettings`. That keeps it honest about the shipped default rather
   * than about a floor the test itself installed, and it is why this scenario
   * could be written and confirmed RED before any code moved.
   */
  test("accepts any positive amount, and refuses a malformed one", async () => {
    const till = await tillFor("uat-pos-no-minimum");

    // Rp1. Accepted and RECORDED. Whatever it earns — nothing, at the seeded
    // step — is a zero-delta ledger entry (FR-087), never a refusal.
    const tiny = await recordSale(till.cashierToken, till.ticketCode, "1");
    expect(tiny.status).toBe(200);

    // Recorded is the half a status code does not prove. `total`, not just an
    // empty array: `(x ?? [])` has length 0 when the field is MISSING too, so a
    // renamed key would pass a length check silently.
    const history = await ledger(till.adminToken, "?limit=50");
    expect(history.data.total).toBe(1);

    // Zero and negative are refused as malformed input — a data-validity rule,
    // not a business floor (FR-080 revised).
    const zero = await recordSale(till.cashierToken, till.ticketCode, "0");
    expect(zero.status).toBe(400);

    const negative = await recordSale(till.cashierToken, till.ticketCode, "-5000");
    expect(negative.status).toBe(400);

    // Neither refusal moved anything: still the one sale from above.
    const after = await ledger(till.adminToken, "?limit=50");
    expect(after.data.total).toBe(1);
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

/**
 * The refusal's envelope, intact.
 *
 * `request` unwraps to `body.data ?? body`, which loses `code` and `message`
 * whenever `data` is not null — and a leaderboard-window refusal carries the
 * window IN `data`. Reading its code through `request` would read `undefined`.
 */
type Envelope = { code?: number; message?: string; data?: { from?: string | null; to?: string | null } };

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * NOBODY EARNS OUTSIDE THE LEADERBOARD WINDOW (spec 028 FR-275, US2 §12).
 *
 * THE DEFECT, 2026-09-14: neither the scan nor the sale read the window. A sale
 * after the leaderboard closed was credited, moved a balance, and was excluded
 * from the ranking — a credit nobody was competing for. Editing a ticket type's
 * dates changed nothing either, correctly: the till ignores the ADMISSION
 * window (A-07). The LEADERBOARD window is what ends earning.
 *
 * The boundary itself — scanned inside, submitted after — is pinned in Go
 * (`leaderboard_window_test.go`), where the window can be closed between the two
 * calls deterministically. This rig has no clock control, and a seconds-wide
 * window in a browser run is a flaky test rather than a stricter one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("The till refuses outside the leaderboard window (FR-275)", () => {
  test("a closed window refuses the scan and the sale, and credits nothing", async () => {
    const till = await tillFor("uat-pos-window-closed");
    await setPointSettings(till.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
    });
    await setLeaderboardWindow(till.adminToken, isoHoursFromNow(-3), isoHoursFromNow(-1));

    const scanned = await requestRaw(
      `/tenant/scan/${encodeURIComponent(till.ticketCode)}`,
      { token: till.cashierToken },
    );
    const scanBody = scanned.body as Envelope;
    expect(scanned.status).toBe(409);
    expect(scanBody.code).toBe(409016);
    expect(scanBody.data?.from).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(scanBody.data?.to).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const sold = await requestRaw("/tenant/transaction", {
      method: "POST",
      token: till.cashierToken,
      body: JSON.stringify({ ticket_code: till.ticketCode, amount: "55000", proof_uploads: [] }),
    });
    expect(sold.status).toBe(409);
    expect((sold.body as Envelope).code).toBe(409016);

    // Nothing was credited — `total`, not an empty array, for the reason the
    // gated scenario above gives.
    const history = await ledger(till.adminToken, "?limit=50");
    expect(history.data.total).toBe(0);
  });

  test("a window not yet open refuses with its own code", async () => {
    const till = await tillFor("uat-pos-window-early");
    await setLeaderboardWindow(till.adminToken, isoHoursFromNow(24), null);

    const scanned = await requestRaw(
      `/tenant/scan/${encodeURIComponent(till.ticketCode)}`,
      { token: till.cashierToken },
    );
    expect(scanned.status).toBe(409);
    expect((scanned.body as Envelope).code).toBe(409015);
    expect((scanned.body as Envelope).data?.to ?? null).toBeNull();
  });

  test("an event with no window set is never refused", async () => {
    // The NORMAL state of a new event: both bounds are nullable with no default.
    // Refusing on NULL would stop every till until an admin found the dialog.
    const till = await tillFor("uat-pos-window-unset");
    await setLeaderboardWindow(till.adminToken, null, null);

    const scanned = await tenantScan(till.cashierToken, till.ticketCode);
    expect(scanned.status).toBe(200);
  });

  test("an unrecognised code is still 'not recognised' after the window closes", async () => {
    // FR-275's precedence keeps FR-078 true: a QR that is not a ticket reads as
    // not recognised whatever the window. Checking the window before the ticket
    // lookup would answer a cereal box with "points have closed".
    const till = await tillFor("uat-pos-window-ghost");
    await setLeaderboardWindow(till.adminToken, isoHoursFromNow(-3), isoHoursFromNow(-1));

    const scanned = await requestRaw("/tenant/scan/GHOST234AB", {
      token: till.cashierToken,
    });
    expect(scanned.status).toBe(404);
  });

  test("an admin adjustment still succeeds while the window is closed", async () => {
    // FR-275 names the till and the booth. An adjustment after close is written
    // at its own time and moves the balance, not the ranking (2026-09-10).
    const till = await tillFor("uat-pos-window-adjust");
    await setLeaderboardWindow(till.adminToken, isoHoursFromNow(-3), isoHoursFromNow(-1));

    const adjusted = await request("/admin/points/adjust", {
      method: "POST",
      token: till.adminToken,
      body: JSON.stringify({
        email: till.holderEmail,
        delta: "40",
        reason: "Correction after the leaderboard closed",
      }),
    });
    expect(adjusted.status).toBe(201);

    const history = await ledger(till.adminToken, "?limit=50");
    expect(history.data.total).toBe(1);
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
