import { expect, test } from "@playwright/test";

import { adminLogin, request } from "../support/api";
import { resetDatabase, seedAdmin, ticketStatusOf } from "../support/db";
import { clientIdentity, config } from "../support/env";
import {
  admitAtGate,
  createEventAdmin,
  createGateKeeper,
  eventWithIssuedTicket,
  signInAs,
  staffLogin,
  staffLoginAttempt,
} from "../support/staff";

test.use(clientIdentity("gate-keeper"));

/**
 * The gate keeper admits ticket holders (spec 027 US8, FR-140 to FR-144).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS AT ALL.
 *
 * FR-140 removed the public ticket page and the unauthenticated lookup behind
 * it, which left the gate keeper as the ONLY party who can validate a ticket.
 * Before that change this role signed in and saw a landing page; an event
 * shipping without these scenarios can sell, brand and score, and cannot let
 * anybody in.
 *
 * The happy path is one guarded UPDATE and has been covered in Go for specs.
 * What needs a real browser and a real API is the set of refusals, because each
 * fails differently and only the assembled system can tell them apart.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

test.describe("A gate keeper admits a ticket holder", () => {
  test("signs in and lands on the scanner, not a placeholder", async ({
    page,
  }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-gate-signin");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);

    await signInAs(page, keeper, "/gate-keeper", /\/gate-keeper/);

    // FR-151: the workspace follows the operator shape — a home naming the
    // precondition, with one control that opens the camera.
    await expect(
      page.getByRole("heading", { name: "Ticket Required" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /scan ticket now/i }),
    ).toBeVisible();

    // FR-147: and nothing to type into, here or on the scanner.
    await expect(page.getByLabel(/ticket code/i)).toHaveCount(0);
  });

  /*
   * Three scenarios here used to type a ticket code: the valid scan, the
   * second scan, and another event's ticket. FR-147 removed the box, so they
   * are driven through the API below — which is where their rules live anyway.
   *
   * The camera path itself is proved in `operator-scan.spec.ts`, once, with a
   * real Chromium camera and a real decode. Repeating it per scenario would be
   * a browser launch each time to re-prove the same hop.
   */

  test("admits a valid ticket, and refuses the second scan with the time", async () => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-gate-admit",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    // The status screen READS first and admits nobody (FR-151).
    const before = await request<{ status: string; admissible: boolean }>(
      `/gate/tickets/${encodeURIComponent(ticketCode)}`,
      { token: keeperToken },
    );
    expect(before.status).toBe(200);
    expect(before.data.status).toBe("ACTIVE");
    expect(before.data.admissible).toBe(true);
    expect(await ticketStatusOf(ticketCode)).toBe("ACTIVE");

    const admitted = await admitAtGate(keeperToken, ticketCode);
    expect(admitted.status).toBe(200);
    expect(await ticketStatusOf(ticketCode)).toBe("USED");

    // FR-143: the second scan is refused, and the refusal names WHEN.
    const again = await admitAtGate(keeperToken, ticketCode);
    expect(again.status).toBe(409);
    expect(String(again.data.message ?? "")).toMatch(/already been used/i);
    expect(String(again.data.message ?? "")).toMatch(/\d{4}-\d{2}-\d{2}T/);

    // And the status screen now says so too, with no admit offered.
    const after = await request<{ status: string; admissible: boolean }>(
      `/gate/tickets/${encodeURIComponent(ticketCode)}`,
      { token: keeperToken },
    );
    expect(after.data.status).toBe("USED");
    expect(after.data.admissible).toBe(false);
  });

  test("refuses a ticket from another event as simply not found", async () => {
    // FR-142. Not a 403 and no mention of another event: confirming the code is
    // real somewhere is exactly what whoever presented it must not learn — and
    // the READ must not be a way around the write's scoping either.
    const mine = await eventWithIssuedTicket(token, "uat-gate-mine");
    const theirs = await eventWithIssuedTicket(token, "uat-gate-theirs");

    const admin = await createEventAdmin(token, mine.event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    const read = await request(
      `/gate/tickets/${encodeURIComponent(theirs.ticketCode)}`,
      { token: keeperToken },
    );
    expect(read.status).toBe(404);

    const admitted = await admitAtGate(keeperToken, theirs.ticketCode);
    expect(admitted.status).toBe(404);
    expect(await ticketStatusOf(theirs.ticketCode)).toBe("ACTIVE");
  });

  test("refuses a deactivated gate keeper on their next request", async () => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-gate-revoked",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    // Deactivation ends their sessions in the same transaction, so the refusal
    // is immediate rather than waiting for a sweeper or an expiry.
    const deactivated = await request(`/admin/users/${keeper.id}/deactivate`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({ is_active: false }),
    });
    expect(deactivated.status).toBe(200);

    const refused = await admitAtGate(keeperToken, ticketCode);
    expect(refused.status).toBe(401);
    expect(await ticketStatusOf(ticketCode)).toBe("ACTIVE");

    // And they cannot sign back in to get a fresh one.
    expect(await staffLoginAttempt(keeper.username, keeper.password)).toBe(401);
  });
});

test.describe("The public ticket lookup is gone (FR-140)", () => {
  test("an unauthenticated lookup of a KNOWN-GOOD code is refused", async () => {
    // The code must be real, and that is the whole point of the scenario. A
    // made-up code would 404 against an endpoint that still existed, so the
    // assertion would pass without proving anything was removed.
    const { ticketCode } = await eventWithIssuedTicket(token, "uat-gate-gone");

    const response = await fetch(
      `${config.apiURL}/tickets/${encodeURIComponent(ticketCode)}`,
    );
    const body = await response.text();

    // 401, not 404, and the difference is Echo's rather than ours: a Group
    // registers a catch-all for its prefix so the group's middleware still runs
    // on unmatched paths, and `/api/v1` is the staff group. An anonymous caller
    // is therefore told to sign in for a route that exists for NOBODY.
    //
    // Slightly misleading, and deliberately not asserted as 404: the
    // requirement is that no unauthenticated caller can read a ticket, and
    // pinning the number would couple this to a framework detail while proving
    // less. What matters is below.
    expect(response.status).not.toBe(200);

    // Nothing about the ticket comes back — not its code, not its status, not
    // the holder. This is the assertion that would fail if the endpoint were
    // restored, whatever status it chose to answer with.
    expect(body).not.toContain(ticketCode);
    expect(body).not.toMatch(/ACTIVE|USED|REVOKED|attendee/i);
  });

  test("the public ticket page is gone too", async ({ page }) => {
    const { ticketCode } = await eventWithIssuedTicket(token, "uat-gate-page");

    const response = await page.goto(
      `/tickets/${encodeURIComponent(ticketCode)}`,
    );

    expect(response?.status()).toBe(404);
  });
});
