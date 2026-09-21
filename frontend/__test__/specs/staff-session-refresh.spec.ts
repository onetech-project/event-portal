import { createHash } from "node:crypto";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { adminLogin, request, staffCredentialHeader } from "../support/api";
import { db, resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity, config } from "../support/env";
import {
  createEventAdmin,
  createTenant,
  createTenantUser,
  deactivateOrganisation,
  deactivateUserAnywhere,
  eventWithIssuedTicket,
  signInAs,
  staffLogin,
  type StaffAccount,
} from "../support/staff";

test.use(clientIdentity("staff-session-refresh"));

/**
 * Sliding staff sessions (spec 030, Better Auth's model).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT A BROWSER CAN PROVE HERE, AND WHAT IT CANNOT.
 *
 * A session lasts `SESSION_TTL` from its LAST USE, and using it pushes
 * that end forward at most once per `SESSION_UPDATE_AGE`. The rig sets
 * the update age to `0s`, so every request refreshes and a scenario can watch the
 * end move without waiting out the shipped 24-hour throttle.
 *
 * What a browser cannot reach is the far end of the window — a session going a
 * whole lifetime unused is days away by configuration, and no test may move
 * PostgreSQL's clock, which is the clock that decides. That arithmetic, the
 * throttle actually holding, and the refusal to resurrect an expired session
 * are covered by database-backed Go tests in
 * `backend/internal/auth/session_renewal_test.go`, which can set a lifetime
 * short enough to elapse (research R10 records the exclusion).
 *
 * The earlier draft of this feature dropped the `staff_session` cookie to
 * simulate an expiry. That is meaningless now: the cookie's Max-Age is the
 * SESSION's lifetime, not a short access token's, so deleting it is signing out
 * of this browser rather than reaching any boundary.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * MODE. The suite asks the API whether it slides sessions rather than reading
 * an env flag, so a UAT run reads the truth of the deployment it is pointed at
 * instead of a local guess. With refresh off, the sliding scenarios skip and
 * the off-mode one takes over.
 */

let superToken = "";
let refreshOn = false;

/**
 * Whether this API slides its sessions, asked of the API ITSELF.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * OBSERVED, NOT INFERRED FROM THE LIFETIME — and it had to become so.
 *
 * This used to sign in and read `expires_at`: refresh on meant `SESSION_TTL`
 * (24h on the rig), off meant `JWT_TTL` (12h), so anything past half a day was
 * the sliding one. That stopped being true the moment `JWT_TTL` was folded away
 * and `SESSION_TTL` took over BOTH modes — the lifetime is now identical either
 * way, so the old check answered "on" always, the sliding scenarios never
 * skipped, and the maintainer's refresh-off run failed on a session that was
 * behaving exactly as configured.
 *
 * There is no field to read instead: one credential comes back either way, and
 * adding one would be inventing a switch the API does not otherwise need. So
 * this does the only thing that distinguishes them — USES a session and looks
 * at whether its end moved.
 *
 * Still the truth of the deployment rather than a local flag, which is the
 * point: a UAT run against a real API reads what that API does.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function askWhetherRefreshIsOn(): Promise<boolean> {
  const { data } = await request<{ session_token: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({
      username: config.admin.username,
      password: config.admin.password,
    }),
  });
  const credential = data.session_token;

  const before = await sessionEnd(credential);
  // A second between the two reads, so a move is distinguishable from the same
  // millisecond rather than from rounding.
  await new Promise((resolve) => setTimeout(resolve, 1_100));

  const { status } = await request("/auth/me", {
    headers: staffCredentialHeader(credential),
  });
  expect(status, "the probe's own session was refused").toBe(200);

  const after = await sessionEnd(credential);
  return after.getTime() > before.getTime();
}

async function cookieValue(
  context: BrowserContext,
  name: string,
): Promise<string | undefined> {
  const jar = await context.cookies();
  return jar.find((cookie) => cookie.name === name)?.value;
}

/**
 * When the session behind a credential currently ends, read from the database.
 *
 * READ, never written — the constitution's rule about not writing state from a
 * test is about arranging it, and this arranges nothing. It is read rather than
 * asked of the API because no endpoint reports a session's end after sign-in:
 * that is the model, not an omission, and the end moving is exactly what these
 * scenarios have to observe.
 */
async function sessionEnd(credential: string): Promise<Date> {
  // Hashed HERE rather than in SQL: `pgcrypto` is not installed, and adding an
  // extension so a test can call `digest()` would change the deployed schema to
  // suit the suite. The API does exactly this — SHA-256 of the presentation, as
  // presented — so a mismatch here means the two disagree, which is worth
  // knowing.
  const hash = createHash("sha256").update(credential).digest();

  const { rows } = await db().query<{ expires_at: Date }>(
    `SELECT expires_at FROM sessions WHERE token_hash = $1`,
    [hash],
  );
  expect(rows, "no session matched the presented credential").toHaveLength(1);
  return rows[0].expires_at;
}

/** An Admin signed in through the browser, on their own event. */
async function signedInAdmin(page: Page, slug: string): Promise<StaffAccount> {
  const { event } = await eventWithIssuedTicket(superToken, slug);
  const admin = await createEventAdmin(superToken, event.id);
  await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
  return admin;
}

test.beforeAll(async () => {
  await resetDatabase();
  await seedAdmin();
  superToken = await adminLogin();
  refreshOn = await askWhetherRefreshIsOn();
});

test.describe("A staff session that slides", () => {
  test.beforeEach(() => {
    test.skip(
      !refreshOn,
      "this API does not slide sessions; the off-mode scenario covers it",
    );
  });

  /*
   * THE FEATURE. Not "they stay signed in" — that would pass against a session
   * that simply had not expired yet — but that the END MOVED while they worked.
   */
  test("using it pushes the session's end forward", async ({
    page,
    context,
  }) => {
    await signedInAdmin(page, "uat-slide-forward");

    const credential = await cookieValue(context, "staff_session");
    expect(credential, "no session credential was stored").toBeTruthy();

    const before = await sessionEnd(credential!);

    // A second between requests, so the new end is distinguishable from the old
    // one rather than landing in the same millisecond.
    await page.waitForTimeout(1_100);
    await page.goto("/admin/event");
    await expect(page).not.toHaveURL(/\/login/);

    const after = await sessionEnd(credential!);
    expect(
      after.getTime(),
      "the session's end did not move; it is not sliding",
    ).toBeGreaterThan(before.getTime());

    // And the credential itself never changes. There is nothing to rotate, so a
    // browser that reloaded mid-request cannot end up holding a retired one.
    expect(await cookieValue(context, "staff_session")).toBe(credential);
  });

  /*
   * The point of sliding, stated as the staff member experiences it: they keep
   * working and are never asked for their password again. Several navigations,
   * each of which refreshes, and the last is still admitted.
   */
  test("a staff member working across several requests stays signed in", async ({
    page,
    context,
  }) => {
    await signedInAdmin(page, "uat-slide-working");
    const credential = await cookieValue(context, "staff_session");
    expect(credential).toBeTruthy();

    for (const path of ["/admin/event", "/admin/profile", "/admin/leaderboard"]) {
      await page.goto(path);
      await expect(page).not.toHaveURL(/\/login/);
    }

    // And the credential they are still holding is the one they signed in with,
    // still good — asked of the API directly, because "the page rendered" can
    // be true of a page that rendered its own refusals.
    const { status } = await request("/auth/me", {
      headers: staffCredentialHeader(credential!),
    });
    expect(status).toBe(200);
  });

  /*
   * A browser that goes away and comes back. The session is the same row and
   * the same credential — nothing was refreshed, exchanged or reissued in the
   * meantime, which is what makes "come back tomorrow" work.
   */
  test("a returning browser is still signed in on the same credential", async ({
    page,
    context,
  }) => {
    await signedInAdmin(page, "uat-slide-returning");
    const credential = await cookieValue(context, "staff_session");

    // Everything but the cookies discarded, which is what closing the tab does.
    await page.goto("about:blank");
    await page.goto("/admin/event");

    await expect(page).not.toHaveURL(/\/login/);
    expect(await cookieValue(context, "staff_session")).toBe(credential);
  });

  /*
   * TWO PAGES AT ONCE is the ordinary case, not an edge one, and it is where
   * the withdrawn design was fragile: two tabs presented the same refresh token
   * and one of them could be told its credential had been stolen. There is
   * nothing to rotate now, so both simply succeed — and the refresh is a
   * guarded UPDATE, so the concurrent writes serialize rather than collide.
   */
  test("two pages loading at once both succeed", async ({ page, context }) => {
    await signedInAdmin(page, "uat-slide-tabs");
    const credential = await cookieValue(context, "staff_session");

    const second = await context.newPage();
    await Promise.all([page.goto("/admin/event"), second.goto("/admin/event")]);

    await expect(page).not.toHaveURL(/\/login/);
    await expect(second).not.toHaveURL(/\/login/);
    expect(await cookieValue(context, "staff_session")).toBe(credential);

    await second.close();
  });

  /*
   * FR-022, Principle X. The credential is `httpOnly`, so no page script can
   * read it — which is the whole reason it may sit in a browser at all. Asked
   * of the DOM rather than of the cookie jar: Playwright's jar reports the
   * attribute, and what matters is that script cannot see the value.
   */
  test("no script can read the session credential", async ({
    page,
    context,
  }) => {
    await signedInAdmin(page, "uat-slide-httponly");

    const credential = await cookieValue(context, "staff_session");
    expect(credential).toBeTruthy();

    const visible = await page.evaluate(() => document.cookie);
    expect(visible).not.toContain("staff_session=");
    expect(visible).not.toContain(credential!);
  });
});

/**
 * The shipped default (FR-018, FR-019): a session lasts `SESSION_TTL` from sign-in
 * and never moves, exactly as it did before spec 030.
 *
 * This is what the maintainer's `E2E_STAFF_REFRESH_ENABLED=false` run proves,
 * and it is the scenario SC-002 rests on.
 */
test.describe("A staff session with refresh switched off", () => {
  test.beforeEach(() => {
    test.skip(refreshOn, "this API slides sessions; see the scenarios above");
  });

  test("does not move the session's end when it is used", async ({
    page,
    context,
  }) => {
    await signedInAdmin(page, "uat-slide-off");

    const credential = await cookieValue(context, "staff_session");
    expect(credential).toBeTruthy();
    const before = await sessionEnd(credential!);

    await page.waitForTimeout(1_100);
    await page.goto("/admin/event");
    await expect(page).not.toHaveURL(/\/login/);

    const after = await sessionEnd(credential!);
    expect(
      after.getTime(),
      "the session slid with refresh off",
    ).toBe(before.getTime());
  });
});

/**
 * Ending a sign-in ends the session (spec 030 US2).
 *
 * The credential IS the row, so every way of ending access deletes it and the
 * cookie is refused on the very next request. Each scenario ends a sign-in a
 * different way and then presents the credential that named it — copied
 * BEFORE, so the cookie being gone from this browser is not what makes it
 * useless.
 */
/**
 * Presents a session credential straight to the API, as a thief holding a copy
 * would. `/auth/me` because it is the one authenticated route every role holds.
 */
async function callWith(credential: string): Promise<number> {
  const { status } = await request("/auth/me", {
    headers: staffCredentialHeader(credential),
  });
  return status;
}

test.describe("A sign-in that has been ended", () => {
  test("signing out refuses the credential that was in the browser", async ({
    page,
    context,
  }) => {
    await signedInAdmin(page, "uat-end-signout");
    const copied = await cookieValue(context, "staff_session");
    expect(copied).toBeTruthy();
    expect(await callWith(copied!)).toBe(200);

    await page.getByRole("button", { name: /sign out/i }).click();
    const asking = page.getByRole("dialog");
    await expect(asking.getByText("Sign out?")).toBeVisible();
    await asking.getByRole("button", { name: /yes, sign out/i }).click();
    await expect(page).toHaveURL(/\/admin\/login/);

    expect(await callWith(copied!)).toBe(401);
  });

  /*
   * Deactivation refuses the account without deleting its sessions (FR-054):
   * the flag is what the resolver reads, so reactivating restores access
   * without anyone signing in again. From the browser's side that is
   * indistinguishable from any other refusal — which is the point.
   *
   * The sign-in screen must NOT say "expired". Nothing expired; an
   * administrator ended it, and telling someone to wait for a session that is
   * never coming back sends them to the wrong remedy (FR-015).
   */
  test("a deactivated account is sent to sign in, and not told it expired", async ({
    page,
  }) => {
    const { event } = await eventWithIssuedTicket(superToken, "uat-end-deactivated");
    const admin = await createEventAdmin(superToken, event.id);
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // Deactivated by the PLATFORM, through the Super Admin's own unscoped route
    // — an event Admin is deactivated by a Super Admin and nobody else
    // (FR-043), so the event-scoped route answers 403 for one.
    expect((await deactivateUserAnywhere(superToken, admin.id)).status).toBe(200);

    await page.goto("/admin/event");

    await expect(page).toHaveURL(/\/admin\/login/);
    // And the credentials went with them, or the next navigation would bounce
    // off the sign-in screen and back into the workspace that refused them.
    expect(await cookieValue(page.context(), "staff_session")).toBeUndefined();
  });

  // Nothing expired — an administrator ended it — and telling someone to wait
  // for a session that is never coming back sends them to the wrong remedy
  // (FR-015).
  test("does not tell a revoked staff member their session expired", async ({
    page,
  }) => {
    const { event } = await eventWithIssuedTicket(superToken, "uat-end-not-expired");
    const admin = await createEventAdmin(superToken, event.id);
    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    expect((await deactivateUserAnywhere(superToken, admin.id)).status).toBe(200);
    await page.goto("/admin/event");

    await expect(page).toHaveURL(/\/admin\/login/);
    expect(page.url()).not.toContain("reason=expired");
  });

  /*
   * An organisation switched off deletes NO session either — its users are
   * refused by a flag the resolver reads. So this is the scenario that proves
   * the ACTOR is re-resolved on every request rather than carried from the
   * session that was opened before the tenant went dark.
   */
  /*
   * An organisation switched off deletes NO session (FR-054) — its users are
   * refused by a flag the resolver reads. So this is the case that proves the
   * ACTOR is re-resolved on every request rather than carried from the session
   * that was opened before the tenant went dark.
   *
   * IT IS ALSO THE CASE THAT NEEDED THE GATEKEEPER TO ASK. The till reads
   * nothing from the API until a code is scanned, so nothing on this screen
   * would ever be refused; what sends the cashier to sign in is `proxy.ts`
   * resolving the credential on the navigation itself.
   */
  test("a cashier of a deactivated tenant is sent to sign in", async ({
    page,
    context,
  }) => {
    const { event } = await eventWithIssuedTicket(superToken, "uat-end-org-off");
    const admin = await createEventAdmin(superToken, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    await signInAs(page, cashier, "/tenant", /\/tenant/);
    const credential = await cookieValue(context, "staff_session");
    expect(await callWith(credential!)).toBe(200);

    expect(
      (await deactivateOrganisation(adminToken, "tenants", tenant.id)).status,
    ).toBe(200);

    // The credential stops working at once...
    expect(await callWith(credential!)).toBe(401);

    // ...and the till itself, which reads nothing, still sends them to sign in.
    await page.goto("/tenant");
    await expect(page).toHaveURL(/\/tenant\/login/);
    expect(await cookieValue(context, "staff_session")).toBeUndefined();
  });

  /*
   * FR-050's pair, through the real screens: the device that changed the
   * password keeps working, and the other one is out on its very next request.
   */
  test("a password change ends other devices and keeps this one", async ({
    page,
    context,
  }) => {
    const admin = await signedInAdmin(page, "uat-end-other-device");

    // "Another device": a second sign-in, straight through the API, so this
    // browser's own cookie jar is untouched by it.
    const elsewhere = await staffLogin(admin.username, admin.password);
    expect(await callWith(elsewhere)).toBe(200);

    await page.goto("/admin/profile");
    await page.getByRole("button", { name: /change password/i }).click();
    await expect(page.locator("form .font-mono").first()).toBeVisible();
    await page.getByLabel(/current password/i).fill(admin.password);
    await page.getByRole("button", { name: /^save$/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /change password/i }).click();
    await expect(page.getByText("Never changed")).toBeHidden();

    expect(await callWith(elsewhere)).toBe(401);

    // And this browser carries on, on the same credential it started with.
    const here = await cookieValue(context, "staff_session");
    expect(await callWith(here!)).toBe(200);
    await page.goto("/admin/event");
    await expect(page).not.toHaveURL(/\/login/);
  });
});

/**
 * The stateless carrier (spec 030 US4, constitution 10.0.0).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO BROWSER APPEARS IN THIS BLOCK, AND THAT IS THE REQUIREMENT RATHER THAN A
 * SHORTCUT.
 *
 * The console never holds one of these. It presents the session cookie, which
 * is resolved against the database on every request, so a revocation reaches it
 * immediately — and the amendment says the stateless carrier is "never the
 * browser's credential". A scenario that drove a browser here would be
 * exercising a client this system does not have.
 *
 * What is covered here is what an API CONSUMER sees end to end against the real
 * API: minting against a live session, the token surviving that session's
 * revocation, and the cookie for the same session being refused at once.
 *
 * THE EXPIRY ITSELF IS NOT HERE. It needs a lifetime short enough to elapse,
 * and the rig runs `JWT_TTL=15m` because that is the shipped default.
 * `backend/internal/auth/stateless_test.go` covers it with a sub-second
 * lifetime, which is an ordinary configuration rather than a contrivance.
 * ─────────────────────────────────────────────────────────────────────────────
 */
test.describe("A stateless token", () => {
  /** Mints one against a live session, the way a consumer would. */
  async function mint(
    credential: string,
  ): Promise<{ status: number; token?: string }> {
    const { status, data } = await request<{ token: string }>("/auth/token", {
      method: "POST",
      headers: staffCredentialHeader(credential),
    });
    return { status, token: data?.token };
  }

  /** Presents a bearer token, which is the OTHER carrier entirely. */
  async function callWithBearer(token: string): Promise<number> {
    const { status } = await request("/auth/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    return status;
  }

  test("is minted against a live session and works", async () => {
    const { event } = await eventWithIssuedTicket(superToken, "uat-jwt-mint");
    const admin = await createEventAdmin(superToken, event.id);
    const credential = await staffLogin(admin.username, admin.password);

    const { status, token } = await mint(credential);
    expect(status).toBe(200);
    expect(token).toBeTruthy();

    expect(await callWithBearer(token!)).toBe(200);
  });

  /*
   * THE WINDOW THE CONSTITUTION ADMITS, asserted so that anyone closing it has
   * to decide to amend 10.0.0 back first.
   *
   * The session is revoked. The cookie stops working on the very next request;
   * the token does not, and cannot — there is no denylist, and there will not
   * be one. `JWT_TTL` is the whole of the bound.
   */
  test("outlives its session's revocation, while the cookie does not", async () => {
    const { event } = await eventWithIssuedTicket(superToken, "uat-jwt-outlives");
    const admin = await createEventAdmin(superToken, event.id);
    const credential = await staffLogin(admin.username, admin.password);

    const { token } = await mint(credential);
    expect(token).toBeTruthy();

    // Ended by the platform, which deletes the session row.
    expect((await deactivateUserAnywhere(superToken, admin.id)).status).toBe(200);

    expect(await callWith(credential)).toBe(401);
    expect(await callWithBearer(token!)).toBe(200);
  });

  // FR-009b: the session is re-resolved AT MINT, so a revocation that lands
  // first refuses rather than handing out a fresh credential with a full
  // lifetime ahead of it.
  test("is not minted for a session that has already ended", async () => {
    const { event } = await eventWithIssuedTicket(superToken, "uat-jwt-dead");
    const admin = await createEventAdmin(superToken, event.id);
    const credential = await staffLogin(admin.username, admin.password);

    expect((await deactivateUserAnywhere(superToken, admin.id)).status).toBe(200);

    const { status, token } = await mint(credential);
    expect(status).toBe(401);
    expect(token).toBeFalsy();
  });

  /*
   * A TOKEN CANNOT MINT ITS SUCCESSOR. The route is on the authenticated group,
   * which only the cookie reaches, so "MUST NOT refresh itself" is structural
   * rather than a check someone could delete.
   */
  test("cannot mint another token", async () => {
    const { event } = await eventWithIssuedTicket(superToken, "uat-jwt-no-refresh");
    const admin = await createEventAdmin(superToken, event.id);
    const credential = await staffLogin(admin.username, admin.password);

    const { token } = await mint(credential);
    expect(token).toBeTruthy();

    const { status } = await request("/auth/token", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(status).toBe(401);
  });

  // A forged or malformed bearer is refused exactly as every other bad
  // credential is, and indistinguishably (FR-029).
  test("is refused when it is not one of ours", async () => {
    for (const presented of ["not-a-token", "a.b.c"]) {
      expect(await callWithBearer(presented)).toBe(401);
    }
  });
});
