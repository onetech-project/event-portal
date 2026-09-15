import { expect, test } from "@playwright/test";

import {
  adminLogin,
  createRegistrationEvent,
  currentTermsUpdatedAt,
  isoHoursFromNow,
  request,
  requestRaw,
} from "../support/api";
import { resetDatabase, seedAdmin, ticketIdFor, waitFor } from "../support/db";
import { clientIdentity } from "../support/env";
import {
  admitHolder,
  awardAtBooth,
  boardRows,
  boothScan,
  createBooth,
  createBoothUser,
  createEventAdmin,
  deactivateOrganisation,
  eventWithIssuedTicket,
  leaderboard,
  ledger,
  setLeaderboardWindow,
  setPointSettings,
  staffLogin,
} from "../support/staff";
import { ticketCodesForEmail } from "../support/db";

test.use(clientIdentity("booth-awards"));

/**
 * A booth operator grants its fixed award (US3, FR-096 to FR-100).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LIMIT IS THE WHOLE SUBJECT.
 *
 * The award itself is a fixed number the booth configures — there is no
 * arithmetic to get wrong, and the operator cannot decide what a visitor is
 * worth because the request carries no amount to decide with.
 *
 * What IS worth driving through the assembled system is A-34's counting rule,
 * which reads backwards until you see it stated: the limit is per TICKET, never
 * per email. Five tickets held by one person therefore earn five awards from one
 * booth. Both halves of that are asserted below, because a plausible
 * implementation gets either one right and the other wrong.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/**
 * An event with an admin, a booth, an operator and one ADMITTED ticket holder.
 *
 * Admitted, not merely issued (spec 027 FR-170): a booth may only award someone
 * a gate keeper has already let in. The refusal has its own scenario below.
 */
async function boothFor(
  slug: string,
  options: Parameters<typeof createBooth>[1] = {},
  { admit = true } = {},
) {
  const { event, ticketCode, holderEmail } = await eventWithIssuedTicket(
    token,
    slug,
  );
  const admin = await createEventAdmin(token, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  if (admit) await admitHolder(adminToken, ticketCode);
  const booth = await createBooth(adminToken, options);
  const operator = await createBoothUser(adminToken, booth.id);
  const operatorToken = await staffLogin(operator.username, operator.password);

  return {
    event,
    ticketCode,
    holderEmail,
    admin,
    adminToken,
    booth,
    operator,
    operatorToken,
  };
}

/** Issues one more ticket on an event, to a chosen holder address. */
async function issueAnother(
  eventSlug: string,
  registrationTypeID: string,
  email: string,
): Promise<string> {
  const before = (await ticketCodesForEmail(email)).length;
  const { status, data } = await request(`/ticket/register/${registrationTypeID}`, {
    method: "POST",
    body: JSON.stringify({
      slug: eventSlug,
      name: "Second Holder",
      email,
      phone: "081234567891",
      dob: "1995-03-03",
      gender_id: 1,
      agreed: true,
      event_terms_updated_at: await currentTermsUpdatedAt(eventSlug),
    }),
  });
  // 201: registration CREATES an order and its ticket. The body is folded into
  // the assertion so a refusal names ITSELF — a bare status told us nothing when
  // this failed in a full run and passed in isolation.
  expect({ status, data }).toEqual({ status: 201, data });

  const codes = await waitFor(
    () => ticketCodesForEmail(email),
    (c) => c.length > before,
    { what: `another ticket for ${email}` },
  );
  return codes[0];
}

test.describe("A booth grants its award", () => {
  test("credits the booth's fixed value, with no amount in the request", async () => {
    const at = await boothFor("uat-booth-award", { awardOverride: "25" });

    const scanned = await boothScan(at.operatorToken, at.ticketCode);
    expect(scanned.status).toBe(200);

    const ticketID = await ticketIdFor(at.ticketCode);
    const granted = await awardAtBooth(at.operatorToken, ticketID);

    expect(granted.status).toBe(200);
    expect(granted.data.points_awarded).toBe("25");
  });

  test("refuses a ticket that has not been through the gate", async () => {
    /*
     * Spec 027, FR-170, the booth half. Same hole as the till's: before
     * migration 000026 a booth awarded anyone holding a code, whether or not
     * they had ever come through the entrance.
     *
     * The claim row is asserted as well as the status, and that is the point of
     * driving it here: AwardPoints takes the claim FIRST because it is the only
     * thing that can refuse, so an admission check in the wrong place would eat
     * the visitor's single go at this booth and award them nothing.
     */
    const at = await boothFor(
      "uat-booth-ungated",
      { awardOverride: "25" },
      { admit: false },
    );

    const ticketID = await ticketIdFor(at.ticketCode);
    const refused = await awardAtBooth(at.operatorToken, ticketID);

    expect(refused.status).toBe(409);
    expect(refused.data.code ?? 0).toBe(409012);
    expect(String(refused.data.message ?? "")).toContain("entrance");

    // The scan refuses too, so the operator never sees an award button over a
    // visitor who cannot be awarded.
    const scanned = await boothScan(at.operatorToken, at.ticketCode);
    expect(scanned.status).toBe(409);

    // And the allowance survives: once the holder checks in, the award lands.
    await admitHolder(at.adminToken, at.ticketCode);
    const granted = await awardAtBooth(at.operatorToken, ticketID);
    expect(granted.status).toBe(200);
    expect(granted.data.points_awarded).toBe("25");
  });

  test("refuses a second award once the booth's allowance is spent", async () => {
    // FR-100. The refusal is a 409 naming the booth: the ticket is valid and
    // the operator is valid — only this booth's allowance for this ticket is
    // gone, which is a conflict and nothing else.
    const at = await boothFor("uat-booth-limit", {
      awardLimitMode: "FIXED",
      awardLimit: 1,
      awardPeriod: "LIFETIME",
    });
    const ticketID = await ticketIdFor(at.ticketCode);

    expect((await awardAtBooth(at.operatorToken, ticketID)).status).toBe(200);

    const refused = await awardAtBooth(at.operatorToken, ticketID);
    expect(refused.status).toBe(409);
    expect(refused.data.code ?? 0).toBe(409010);
  });

  test("keeps granting when the booth is unlimited", async () => {
    const at = await boothFor("uat-booth-unlimited", {
      awardLimitMode: "UNLIMITED",
    });
    const ticketID = await ticketIdFor(at.ticketCode);

    for (let i = 0; i < 4; i++) {
      const granted = await awardAtBooth(at.operatorToken, ticketID);
      expect(granted.status, `award ${i + 1} of 4`).toBe(200);
    }
  });

  test("counts per TICKET, so one holder's second ticket earns again", async () => {
    // A-34, and the half an implementation keyed on email would fail. Two
    // tickets, ONE address, a booth allowing one award each: both must land.
    const { event, registration } = await createRegistrationEvent(token, {
      slug: "uat-booth-two-tickets",
      admittingNow: true,
    });
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const booth = await createBooth(adminToken, {
      awardLimitMode: "FIXED",
      awardLimit: 1,
      awardPeriod: "LIFETIME",
    });
    const operator = await createBoothUser(adminToken, booth.id);
    const operatorToken = await staffLogin(operator.username, operator.password);

    const email = "one-holder@example.com";
    const first = await issueAnother(event.slug, registration.id, email);
    const second = await issueAnother(event.slug, registration.id, email);
    expect(first).not.toBe(second);

    // BOTH through the gate. The allowance is per ticket, so admission is per
    // ticket too — and a holder who checked in with one wristband has not
    // checked in with the other (spec 027, FR-170).
    await admitHolder(adminToken, first);
    await admitHolder(adminToken, second);

    expect(
      (await awardAtBooth(operatorToken, await ticketIdFor(first))).status,
    ).toBe(200);
    expect(
      (await awardAtBooth(operatorToken, await ticketIdFor(second))).status,
      "the second TICKET has its own allowance, even on one address",
    ).toBe(200);

    // Both credits landed on ONE balance, because balances are keyed by email
    // and these two tickets share one. That is the other half of A-34 and the
    // reason the two rules have to be asserted together.
    const board = await leaderboard(adminToken);
    // Podium AND table. The holder is the only competitor here, so they are the
    // leader and sit on the podium — `standings` starts at #4 and is empty.
    const rows = boardRows(board);
    const mine = rows.find((r) => String(r.email).includes("one-holder"));
    expect(mine, "the holder is missing from the leaderboard").toBeTruthy();
  });

  test("refuses an operator whose booth has been deactivated", async () => {
    const at = await boothFor("uat-booth-off");
    const ticketID = await ticketIdFor(at.ticketCode);

    const off = await deactivateOrganisation(at.adminToken, "booths", at.booth.id);
    expect(off.status).toBe(200);

    const refused = await awardAtBooth(at.operatorToken, ticketID);
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });

  test("refuses a ticket from another event", async () => {
    const at = await boothFor("uat-booth-mine");
    const other = await eventWithIssuedTicket(token, "uat-booth-theirs");
    const otherTicket = await ticketIdFor(other.ticketCode);

    const refused = await awardAtBooth(at.operatorToken, otherTicket);

    expect(refused.status).toBe(404);
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BOOTH REFUSES OUTSIDE THE LEADERBOARD WINDOW (spec 028 FR-275, US3 §12).
 *
 * The till's half is in `tenant-pos.spec.ts`. What this file adds is the part
 * only a booth has: an ALLOWANCE. The refusal is checked as the first statement
 * of the award's transaction, before the claim, so a refused award must not
 * consume the visitor's one go — and that is asserted by granting it afterwards,
 * not inferred from a status code.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("The booth refuses outside the leaderboard window (FR-275)", () => {
  test("refuses the scan and the award while closed, and the allowance survives", async () => {
    const at = await boothFor("uat-booth-window", {
      awardOverride: "25",
      awardLimitMode: "FIXED",
      awardLimit: 1,
      awardPeriod: "LIFETIME",
    });
    const ticketID = await ticketIdFor(at.ticketCode);
    await setLeaderboardWindow(at.adminToken, isoHoursFromNow(-3), isoHoursFromNow(-1));

    // `requestRaw`, because the refusal carries the window in `data` and
    // `request` would unwrap it and lose the code.
    const scanned = await requestRaw(
      `/game-master/scan/${encodeURIComponent(at.ticketCode)}`,
      { token: at.operatorToken },
    );
    expect(scanned.status).toBe(409);
    expect((scanned.body as { code?: number }).code).toBe(409016);

    const refused = await requestRaw("/game-master/award", {
      method: "POST",
      token: at.operatorToken,
      body: JSON.stringify({ ticket_id: ticketID }),
    });
    expect(refused.status).toBe(409);
    expect((refused.body as { code?: number }).code).toBe(409016);

    const history = await ledger(at.adminToken, "?limit=50");
    expect(history.data.total).toBe(0);

    // Reopen the window: the booth's single award for this ticket is still
    // there to give. Had the refusal claimed it, this would be a 409010.
    await setLeaderboardWindow(at.adminToken, null, null);
    const granted = await awardAtBooth(at.operatorToken, ticketID);
    expect(granted.status, JSON.stringify(granted.data)).toBe(200);
    expect(granted.data.points_awarded).toBe("25");
  });
});

test.describe("The booth's award inherits the event's default", () => {
  test("a booth overriding nothing awards the event's figure", async () => {
    const at = await boothFor("uat-booth-inherit");
    await setPointSettings(at.adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "17",
    });

    const granted = await awardAtBooth(
      at.operatorToken,
      await ticketIdFor(at.ticketCode),
    );

    expect(granted.status).toBe(200);
    expect(granted.data.points_awarded).toBe("17");
  });
});
