import { type Page, expect, test } from "@playwright/test";

import { adminLogin, request } from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity } from "../support/env";
import { toasts } from "../support/toast";
import {
  admitHolder,
  createBooth,
  createBoothUser,
  createEventAdmin,
  createGateKeeper,
  createTenant,
  createTenantUser,
  deactivateOrganisation,
  eventWithIssuedTicket,
  ledger,
  recordSale,
  signInAs,
  staffLogin,
  staffLoginAttempt,
} from "../support/staff";

test.use(clientIdentity("staff-rbac"));

/**
 * Who may sign in, and what they may reach once they have (US1, US5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE API IS THE BOUNDARY, AND THAT IS WHAT THIS FILE DRIVES.
 *
 * The route guard stops a workspace being RENDERED for a role that does not own
 * it, and the workspace cookie it reads is a routing hint a client could forge.
 * Forging it buys nothing, and the scenarios below are how that stops being an
 * assertion and starts being evidence: every refusal here is the API's, taken
 * with a real credential rather than by editing a cookie.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/** Two events, each with an admin, so cross-event refusals have a subject. */
async function twoEvents() {
  const a = await eventWithIssuedTicket(token, "uat-rbac-a");
  const b = await eventWithIssuedTicket(token, "uat-rbac-b");
  const adminA = await createEventAdmin(token, a.event.id);
  const adminB = await createEventAdmin(token, b.event.id);
  return {
    a,
    b,
    adminA,
    adminB,
    tokenA: await staffLogin(adminA.username, adminA.password),
    tokenB: await staffLogin(adminB.username, adminB.password),
  };
}

/**
 * Signs a member of staff out, THROUGH the confirmation (clarified 2026-09-16).
 *
 * The icon used to submit on the first press. It sits at thumb height beside
 * the theme toggle, and a cashier mid-transaction who caught it was back at a
 * sign-in screen with the till's state gone — so it asks first now, on every
 * surface that has one.
 */
async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: /sign out/i }).click();
  const asking = page.getByRole("dialog");
  await expect(asking.getByText("Sign out?")).toBeVisible();
  await asking.getByRole("button", { name: /yes, sign out/i }).click();
}

test.describe("Signing in", () => {
  test("every event role signs in by USERNAME, and the Super Admin by email", async () => {
    // `users` carries a CHECK enforcing exactly one identifier, so these are
    // genuinely different credentials rather than two spellings of one.
    const { event } = await eventWithIssuedTicket(token, "uat-rbac-identifiers");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    expect(admin.username).not.toContain("@");
    expect(cashier.username).not.toContain("@");
    await expect(
      staffLogin(cashier.username, cashier.password),
    ).resolves.toBeTruthy();
  });

  test("refuses the issued password once it has been replaced", async () => {
    const { event } = await eventWithIssuedTicket(token, "uat-rbac-reset");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    // `password`, not `initial_password`: creation discloses an INITIAL
    // credential, a reset discloses a replacement. Different words for
    // different moments, and the shapes are deliberately not shared.
    const reset = await request<{ password: string }>(
      `/admin/users/${cashier.id}/reset-password`,
      { method: "POST", token: adminToken },
    );
    expect(reset.status).toBe(200);
    expect(reset.data.password).not.toBe(cashier.password);

    // The old one dies immediately — a reset that left it working would make
    // "reset the password" no answer at all to a credential that leaked.
    expect(await staffLoginAttempt(cashier.username, cashier.password)).toBe(401);
    expect(await staffLoginAttempt(cashier.username, reset.data.password)).toBe(
      200,
    );
  });

  test("lands each role in its own workspace", async ({ page }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-rbac-landing");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const booth = await createBooth(adminToken);
    const operator = await createBoothUser(adminToken, booth.id);

    // The destination comes from the ROLE the API returns, not from the login
    // screen that was opened. Signing a booth operator in at the ADMIN screen
    // must still land them at the booth — which is the assertion that the path
    // grants nothing.
    await signInAs(page, operator, "/admin", /\/game-master/);
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SIGN-IN PASSWORD CAN BE SHOWN, AND IS MASKED AGAIN ON SUBMIT (spec 028
 * FR-276; quickstart 43).
 *
 * The case that matters is the REFUSAL. A successful sign-in navigates away; a
 * refused one leaves the form on screen — on a phone or tablet at a venue that
 * the next operator may pick up — so a password left readable there is readable
 * by whoever looks next.
 *
 * No account is arranged: the refusal is the same whatever the username, and the
 * scenario is about what the FORM does with it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("The sign-in password's show/hide control", () => {
  test("shows the typed password, and masks it again when the sign-in is refused", async ({
    page,
  }) => {
    await page.goto("/tenant/login");
    const form = page.getByRole("form", { name: /sign in/i });
    const field = form.getByLabel("Password", { exact: true });

    await form.getByLabel(/username/i).fill("nobody-here");
    await field.fill("wrong-password-1");
    await expect(field).toHaveAttribute("type", "password");

    await form.getByRole("button", { name: "Show password" }).click();
    await expect(field).toHaveAttribute("type", "text");
    await expect(field).toHaveValue("wrong-password-1");
    await expect(
      form.getByRole("button", { name: "Hide password" }),
    ).toBeVisible();

    await form.getByRole("button", { name: /get started/i }).click();

    // The refusal is toasted (FR-016b, amended 2026-09-24).
    await expect(toasts(page).first()).toBeVisible();
    await expect(page).toHaveURL(/\/tenant\/login/);
    await expect(field).toHaveAttribute("type", "password");
    await expect(
      form.getByRole("button", { name: "Show password" }),
    ).toBeVisible();
  });
});

test.describe("An event Admin is confined to their own event", () => {
  test("cannot read another event's ledger", async () => {
    const { tokenA, b } = await twoEvents();

    // There is no parameter through which to ask: the event comes from the
    // credential. So the refusal is that the OTHER event's data never appears,
    // not that a request for it is rejected.
    const mine = await ledger(tokenA, "?limit=50");
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.data)).not.toContain(b.holderEmail);
  });

  test("cannot create staff on another event's tenant", async () => {
    const { tokenA, tokenB } = await twoEvents();
    const tenantB = await createTenant(tokenB, "Their Tenant");

    const refused = await request(`/admin/tenants/${tenantB.id}/users`, {
      method: "POST",
      token: tokenA,
      body: JSON.stringify({
        username: "poached",
        display_name: "Poached",
        email: "poached@example.com",
      }),
    });

    // 403, and the contrast with the gate is deliberate rather than an
    // inconsistency. At a gate a STRANGER presents a code, so confirming it is
    // real somewhere is a disclosure; here an authenticated Admin is naming a
    // UUID they could only hold if someone gave it to them, and the message
    // ("not available to you") reveals nothing about the other event.
    expect(refused.status).toBe(403);
  });

  test("cannot deactivate a user on another event", async () => {
    const { tokenA, tokenB } = await twoEvents();
    const tenantB = await createTenant(tokenB, "Their Tenant");
    const theirCashier = await createTenantUser(tokenB, tenantB.id);

    const refused = await request(`/admin/users/${theirCashier.id}/deactivate`, {
      method: "PATCH",
      token: tokenA,
      body: JSON.stringify({ is_active: false }),
    });

    expect(refused.status).toBe(403);
    // Still able to sign in, which is what proves nothing happened.
    expect(
      await staffLoginAttempt(theirCashier.username, theirCashier.password),
    ).toBe(200);
  });
});

test.describe("A role reaches only its own surfaces", () => {
  test("a cashier cannot reach the admin's ledger", async () => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-rbac-cashier",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    // Through the gate first (spec 027, FR-170). Without it the cashier's own
    // surface refuses for a reason that has nothing to do with the role under
    // test, and this scenario would prove the wrong thing.
    await admitHolder(adminToken, ticketCode);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    // Their own surface works…
    expect((await recordSale(cashierToken, ticketCode, "50000")).status).toBe(
      200,
    );

    // …and the admin's does not. 403, not 404: the route exists and they are
    // known — they simply do not hold it.
    const refused = await ledger(cashierToken, "?limit=10");
    expect(refused.status).toBe(403);
  });

  test("a gate keeper cannot record a sale", async () => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-rbac-gate",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const keeper = await createGateKeeper(adminToken);
    const keeperToken = await staffLogin(keeper.username, keeper.password);

    const refused = await recordSale(keeperToken, ticketCode, "50000");

    expect(refused.status).toBe(403);
  });

  test("an event Admin cannot create another Admin — that is the Super Admin's alone", async () => {
    // FR-042. An admin who could mint admins could mint one on any event the
    // Super Admin later created.
    const { a, tokenA } = await twoEvents();

    const refused = await request("/super-admin/admins", {
      method: "POST",
      token: tokenA,
      body: JSON.stringify({
        username: "self-promoted",
        display_name: "Self Promoted",
        email: "sp@example.com",
        event_id: a.event.id,
      }),
    });

    expect(refused.status).toBe(403);
  });
});

test.describe("Revocation takes effect on the next request", () => {
  test("a deactivated cashier is refused, and cannot sign back in", async () => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-rbac-revoke",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    const off = await request(`/admin/users/${cashier.id}/deactivate`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({ is_active: false }),
    });
    expect(off.status).toBe(200);

    // The token they already hold stops working — deactivation deletes their
    // sessions in the same transaction rather than waiting for expiry.
    expect((await recordSale(cashierToken, ticketCode, "50000")).status).toBe(
      401,
    );
    expect(await staffLoginAttempt(cashier.username, cashier.password)).toBe(401);
  });

  test("a deactivated TENANT refuses its users", async () => {
    // FR-054: switching off an organisation switches off everyone acting as it,
    // without touching their accounts one by one.
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-rbac-tenant-off",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    await admitHolder(adminToken, ticketCode);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);
    const cashierToken = await staffLogin(cashier.username, cashier.password);

    expect((await recordSale(cashierToken, ticketCode, "50000")).status).toBe(
      200,
    );

    const off = await deactivateOrganisation(adminToken, "tenants", tenant.id);
    expect(off.status).toBe(200);

    const refused = await recordSale(cashierToken, ticketCode, "50000");
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });
});

/**
 * Signing out (spec 027).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REPORTED FROM THE FIELD, AND INVISIBLE TO EVERY OTHER TIER.
 *
 * One server action served five surfaces and redirected to `/super-admin/login`
 * unconditionally, so a cashier signing out was shown the Super Admin's screen
 * and asked for credentials it would never accept. Nothing caught it: the unit
 * tier asserted the hard-coded path it was written against, and no scenario
 * here had ever pressed the button.
 *
 * It is checked through the BROWSER because that is where the defect lived —
 * the action, the workspace it is bound to, and the redirect only meet in an
 * assembled page.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("Signing out returns a role to its own door", () => {
  test("a cashier lands on the tenant sign-in screen, not the Super Admin's", async ({
    page,
  }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-signout-tenant");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    await signInAs(page, cashier, "/tenant", /\/tenant$/);

    await signOut(page);

    await expect(page).toHaveURL(/\/tenant\/login$/);
    // The screen names the role it admits, which is the whole reason there are
    // five of them rather than one.
    await expect(page.getByRole("form", { name: /sign in/i })).toBeVisible();
  });

  test("a game master lands on the game master sign-in screen", async ({
    page,
  }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-signout-booth");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const booth = await createBooth(adminToken);
    const master = await createBoothUser(adminToken, booth.id);

    await signInAs(page, master, "/game-master", /\/game-master$/);

    await signOut(page);

    await expect(page).toHaveURL(/\/game-master\/login$/);
  });

  /**
   * The other half, and the one a cookie alone cannot give.
   *
   * Deleting the browser's cookie used to be the whole of signing out, so a
   * token captured beforehand kept working until it expired. Here the SAME
   * token is presented straight to the API after the operator signs out of the
   * browser — which is exactly what a stolen credential would do.
   */
  test("the credential stops working, not just the browser's copy of it", async ({
    page,
  }) => {
    const { event, ticketCode } = await eventWithIssuedTicket(
      token,
      "uat-signout-revoke",
    );
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    // The scan below must succeed BEFORE sign-out, so the holder is inside.
    await admitHolder(adminToken, ticketCode);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    await signInAs(page, cashier, "/tenant", /\/tenant$/);

    /*
      THE SAME token the browser is holding, not a second sign-in.

      That distinction is the whole test. Signing out ends ONE session, so a
      separately-issued credential is deliberately left alone — a colleague at
      another till must not be signed out by this one. What must stop working is
      a COPY of this session's token, which is what someone reading the cookie
      would have.
    */
    const cookies = await page.context().cookies();
    const stolen = cookies.find((c) => c.name === "staff_session")?.value;
    expect(stolen, "no staff_session cookie; the sign-in did not take").toBeTruthy();

    const before = await request(`/tenant/scan/${ticketCode}`, { token: stolen });
    expect(before.status, "the copied token should work before sign-out").toBe(200);

    await signOut(page);
    await expect(page).toHaveURL(/\/tenant\/login$/);

    const after = await request(`/tenant/scan/${ticketCode}`, { token: stolen });
    expect(
      after.status,
      "a copy of the token still works after sign-out; the session was not ended",
    ).toBe(401);
  });
});

/**
 * A wrong address inside a workspace stays inside it (2026-09-03).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NEXT RESOLVES `not-found.tsx` UP THE TREE, AND THE FALLBACK IS THE GUEST PAGE.
 *
 * A workspace without its own 404 falls through to `app/not-found.tsx` — the
 * public page, carrying the site header and footer. A signed-in operator who
 * mistypes an address was therefore shown the guest site, offered links to the
 * event listing, and left with the browser's back button as the only way back
 * into the workspace.
 *
 * Checked through the BROWSER because the thing that decides it is the
 * directory layout: nothing in a unit test can see where a file sits.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("A wrong address inside a workspace keeps its own chrome", () => {
  test("a cashier sees the till's 404, not the guest site's", async ({ page }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-404-tenant");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    await signInAs(page, cashier, "/tenant", /\/tenant$/);
    // TWO segments: `/tenant/<one-segment>` is the ticket route, so a single
    // nonsense segment is a ticket lookup rather than a missing page.
    await page.goto("/tenant/no-such/screen");

    await expect(
      page.getByRole("heading", { name: /couldn't find that page/i }),
    ).toBeVisible();
    // The workspace's own bar, not the guest header.
    await expect(page.getByRole("button", { name: /sign out/i })).toBeVisible();
    await expect(page.getByRole("img", { name: "Manjo" })).toHaveCount(0);

    await page.getByRole("link", { name: /back to the till/i }).click();
    await expect(page).toHaveURL(/\/tenant$/);
  });

  test("a game master sees the booth's 404", async ({ page }) => {
    const { event } = await eventWithIssuedTicket(token, "uat-404-booth");
    const admin = await createEventAdmin(token, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const booth = await createBooth(adminToken);
    const master = await createBoothUser(adminToken, booth.id);

    await signInAs(page, master, "/game-master", /\/game-master$/);
    await page.goto("/game-master/no-such/screen");

    await expect(
      page.getByRole("heading", { name: /couldn't find that page/i }),
    ).toBeVisible();
    await expect(page.getByRole("img", { name: "Manjo" })).toHaveCount(0);
  });
});
