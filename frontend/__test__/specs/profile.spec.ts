import { expect, test } from "@playwright/test";

import { adminLogin, request } from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity } from "../support/env";
import { toastWith } from "../support/toast";
import {
  createEventAdmin,
  createTenant,
  createTenantUser,
  eventWithIssuedTicket,
  signInAs,
  staffLogin,
} from "../support/staff";

test.use(clientIdentity("profile"));

/**
 * The profile page (spec 027 FR-224 to FR-227). Covers User Story 5.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS FILE EXISTS BECAUSE FR-050 HAD NO ACCEPTANCE COVERAGE AT ALL.
 *
 * Changing your own password has shipped since spec 027's first increment.
 * Nothing in `specs/` exercised it: `admin/password`, `super-admin/password`,
 * "Your password" and `changePassword` all returned nothing. So this is not an
 * extension of an existing spec — Principle VIII's "a new user-visible flow
 * arrives with coverage" applies in its strict form, and the gap it closes is
 * older than the feature that closed it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE TWO ASSERTIONS THAT MATTER MOST ARE A PAIR, and neither is sufficient
 * alone. A password change must end every OTHER session and KEEP the one doing
 * the changing (FR-050). An implementation that ends nothing passes the first
 * half; one that ends everything passes the second. Together they are SC-025.
 *
 * That split was clarified on 2026-09-11 against a feature request that asked
 * for the opposite — a dialog promising "you will need to login again" — so the
 * wording is pinned in the unit tests and the BEHAVIOUR is pinned here.
 */

/** Reads the generated password the collapsible is showing. */
async function shownPassword(page: import("@playwright/test").Page) {
  const value = page.locator("form .font-mono").first();
  await expect(value).toBeVisible();
  const text = (await value.textContent())?.trim() ?? "";
  expect(text).not.toBe("");
  return text;
}

/**
 * Opens the change-password section.
 *
 * FR-225 makes the row a COLLAPSIBLE TRIGGER rather than a link, so this is a
 * press that reveals a form on the same page — if it ever navigates, every
 * assertion after it fails on a different screen.
 */
async function openChangePassword(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: /change password/i }).click();
  await expect(page.getByLabel(/current password/i)).toBeVisible();
}

test.describe("The profile page", () => {
  test.beforeAll(async () => {
    await resetDatabase();
    await seedAdmin();
  });

  test("shows the account's own identity, including the name it signs in with", async ({
    page,
  }) => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "uat-profile-id");
    const admin = await createEventAdmin(superToken, event.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/profile");

    // The USERNAME, which design node 1603-3433 does not draw — it shows an
    // email there, because it predates FR-007 making the username every role's
    // only sign-in identifier. A profile that cannot tell a user the name they
    // sign in with is the defect this row prevents.
    await expect(page.getByText("Username")).toBeVisible();
    await expect(page.getByText(admin.username, { exact: true })).toBeVisible();
    await expect(page.getByText("Committee Position")).toBeVisible();

    // The scope sub-line: the event this admin acts on.
    await expect(page.getByText(event.name).first()).toBeVisible();

    // FR-226: never changed since issue — a fact, not a blank. This account
    // still holds the password its creator generated and handed over.
    await expect(page.getByText("Never changed")).toBeVisible();
  });

  test("changes the password, keeps this session, and moves the date", async ({
    page,
  }) => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "uat-profile-chg");
    const admin = await createEventAdmin(superToken, event.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/profile");
    await expect(page.getByText("Never changed")).toBeVisible();

    await openChangePassword(page);
    const generated = await shownPassword(page);
    await page.getByLabel(/current password/i).fill(admin.password);
    await page.getByRole("button", { name: /^save$/i }).click();

    // FR-225: the confirmation comes BEFORE anything is sent, and it says what
    // actually happens. It must NOT promise a re-login on this device.
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/other device/i)).toBeVisible();
    await expect(dialog.getByText(/stay signed in here/i)).toBeVisible();
    await dialog.getByRole("button", { name: /change password/i }).click();

    /*
      THE TOAST — and "Password changed" rather than /signed out/i, because the
      difference is a race.

      The dialog's own copy says "Every other device signed in as you will be
      signed out", so a loose match on "signed out" is satisfied the moment the
      dialog OPENS. An earlier draft of this test did exactly that and then
      asserted against the API before the request had been sent, which read as
      "the other session survived" and sent the investigation into the backend.
      The backend was right the whole time.

      This string appears only in the toast, which is raised after the action
      resolves. The toast is portalled to `<body>` by `StaffTheme`, so it
      survives the collapsible closing itself.
    */
    await expect(page.getByText("Password changed", { exact: true })).toBeVisible();

    /*
      THE HALF THAT IS EASY TO GET WRONG IN THE OTHER DIRECTION.

      This session SURVIVES. Navigate somewhere else in the console and stay
      there — no redirect to sign-in. FR-050 ends every OTHER session and keeps
      this one, and `internal/auth/service.go` says why at the call site.
    */
    await page.goto("/admin/tenants");
    await expect(page).toHaveURL(/\/admin\/tenants/);
    await expect(page).not.toHaveURL(/\/admin\/login/);

    // FR-226: the date moved, and it is RE-READ from the server rather than
    // patched into client state.
    await page.goto("/admin/profile");
    await expect(page.getByText("Never changed")).toBeHidden();

    // And the new credential is the one that works now.
    const token = await staffLogin(admin.username, generated);
    expect(token).toBeTruthy();
  });

  /**
   * Spec 026 FR-019b, SC-064. AN ENDED SESSION IS NOT A WRONG PASSWORD.
   *
   * `INVALID_CREDENTIALS` and `UNAUTHORIZED` were both 401001, and the action
   * filed every 401001 under the current-password field — so an admin whose
   * session had been ended elsewhere was told the password they typed correctly
   * was wrong, and would reasonably try again, and again.
   *
   * The session is ended the way FR-050 ends one: a password change made from
   * another session. The browser keeps its cookie, so the page and the action's
   * own session check both pass; only the API knows the session is gone.
   */
  test("a change sent after the session ended says so, not that the password is wrong", async ({
    page,
  }) => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "uat-profile-end");
    const admin = await createEventAdmin(superToken, event.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/profile");
    await openChangePassword(page);

    // Ended from outside the browser, while its form is open.
    const elsewhere = await staffLogin(admin.username, admin.password);
    const changed = await request("/auth/password", {
      method: "POST",
      token: elsewhere,
      body: JSON.stringify({
        current_password: admin.password,
        new_password: "changed-from-elsewhere",
      }),
    });
    expect(changed.status).toBe(200);

    await page.getByLabel(/current password/i).fill(admin.password);
    await page.getByRole("button", { name: /^save$/i }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /change password/i })
      .click();

    // Toasted: the refusal names neither field (FR-016b, amended 2026-09-24).
    await expect(toastWith(page, "Sign in to continue.")).toBeVisible();
  });

  test("ends other sessions at the endpoint, with no browser involved", async () => {
    // The same guarantee as the browser scenario below, made where it is made.
    // Two sessions for one account; the change is sent on the FIRST.
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "uat-profile-api");
    const admin = await createEventAdmin(superToken, event.id);

    const keep = await staffLogin(admin.username, admin.password);
    const other = await staffLogin(admin.username, admin.password);
    expect(keep).not.toBe(other);
    expect((await request("/auth/me", { token: other })).status).toBe(200);

    const changed = await request("/auth/password", {
      method: "POST",
      token: keep,
      body: JSON.stringify({
        current_password: admin.password,
        new_password: "a-brand-new-password",
      }),
    });
    expect(changed.status).toBe(200);

    expect(
      (await request("/auth/me", { token: keep })).status,
      "the session doing the changing was signed out",
    ).toBe(200);
    expect(
      (await request("/auth/me", { token: other })).status,
      "another session survived the password change",
    ).toBe(401);
  });

  test("signs out the other devices", async ({ page, browser }) => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "uat-profile-oth");
    const admin = await createEventAdmin(superToken, event.id);

    // A SECOND signed-in browser for the same account — the shoulder-surfer's
    // session, in the threat model FR-050 is written against.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signInAs(otherPage, admin, "/admin", /\/admin\/leaderboard/);

    /*
      THE OTHER SESSION IS CHECKED AT THE API, NOT BY RE-RENDERING ITS PAGE, and
      the first attempt at this test got that wrong.

      Asserting `otherPage.goto("/admin/tenants")` redirects to the login screen
      FAILED — the page rendered its workspace in full. That is not the session
      surviving; it is a question about how a console page behaves once its
      credential dies, which is a different subject with its own caching and
      error-boundary answers.

      FR-031's guarantee is precise and belongs where it is made: the NEXT
      REQUEST carrying that credential is refused, with no window. So the cookie
      is read and presented to the API directly — the same thing a copy of the
      session in someone else's hands would be, and the idiom `staff-rbac.spec.ts`
      already uses for sign-out.
    */
    const jar = await other.cookies();
    const otherToken = jar.find((c) => c.name === "staff_session")?.value;
    expect(
      otherToken,
      "no staff_session cookie; the second sign-in did not take",
    ).toBeTruthy();

    const before = await request("/auth/me", { token: otherToken });
    expect(before.status, "the other session should work before the change").toBe(
      200,
    );

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/profile");
    await openChangePassword(page);
    await page.getByLabel(/current password/i).fill(admin.password);
    await page.getByRole("button", { name: /^save$/i }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /change password/i })
      .click();
    /*
      THE TOAST — and "Password changed" rather than /signed out/i, because the
      difference is a race.

      The dialog's own copy says "Every other device signed in as you will be
      signed out", so a loose match on "signed out" is satisfied the moment the
      dialog OPENS. An earlier draft of this test did exactly that and then
      asserted against the API before the request had been sent, which read as
      "the other session survived" and sent the investigation into the backend.
      The backend was right the whole time.

      This string appears only in the toast, which is raised after the action
      resolves. The toast is portalled to `<body>` by `StaffTheme`, so it
      survives the collapsible closing itself.
    */
    await expect(page.getByText("Password changed", { exact: true })).toBeVisible();

    /*
      Without this assertion, the "keeps this session" one above is satisfied by
      an implementation that ends NO sessions at all. The two are SC-025, and
      neither half is sufficient alone.
    */
    const after = await request("/auth/me", { token: otherToken });
    expect(after.status, "another session survived the password change").toBe(401);

    await other.close();
  });

  /**
   * FR-226 says EVERY write to `password_hash` stamps the column — the
   * self-service change and the admin RESET alike.
   *
   * Asserted through the API rather than a screen, because a Tenant cashier has
   * no profile page (FR-224 scopes it to two workspaces) while `/auth/me` is in
   * the folder every role holds. That is the point: the capability is every
   * role's even where the screen is not.
   *
   * This is the half most likely to be missed. It passes because all three
   * password paths funnel through one query; had the stamp been written
   * per-caller it would have been forgotten here, producing a profile that says
   * "Never changed" about an account re-credentialled this morning.
   */
  test("an admin reset moves the date too", async () => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "uat-profile-rst");
    const admin = await createEventAdmin(superToken, event.id);
    const adminToken = await staffLogin(admin.username, admin.password);
    const tenant = await createTenant(adminToken);
    const cashier = await createTenantUser(adminToken, tenant.id);

    const before = await request<{ password_changed_at: string | null }>(
      "/auth/me",
      { token: await staffLogin(cashier.username, cashier.password) },
    );
    expect(before.status).toBe(200);
    expect(before.data.password_changed_at).toBeNull();

    const reset = await request<{ password: string }>(
      `/admin/users/${cashier.id}/reset-password`,
      { method: "POST", token: adminToken },
    );
    expect(reset.status).toBe(200);

    const after = await request<{ password_changed_at: string | null }>(
      "/auth/me",
      { token: await staffLogin(cashier.username, reset.data.password) },
    );
    expect(after.status).toBe(200);
    expect(after.data.password_changed_at).not.toBeNull();
  });

  /**
   * FR-227. The standalone screens are DELETED, not redirected: two addresses
   * for one control is how the next reader fixes a bug on the page nobody uses.
   *
   * Checked together with the footer card, because the deletion and the
   * retarget are ONE change — shipping the deletion alone would turn the only
   * route to a password change into a 404.
   */
  test("the old password screen is gone and the footer card leads to the profile", async ({
    page,
  }) => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "uat-profile-del");
    const admin = await createEventAdmin(superToken, event.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    await expect(
      page.getByRole("link", { name: /your profile/i }),
    ).toHaveAttribute("href", "/admin/profile");

    /*
      A DEAD END INSIDE THE CONSOLE'S OWN CHROME, which is the shape
      `dead-ends.spec.ts` owns: `[...not-found]` catches the address and
      `not-found.tsx` answers it inside this workspace's layout, so an operator
      who follows a stale bookmark keeps their navigation instead of landing on
      the public site.

      Asserting the ABSENCE of the form alone would pass against a blank page,
      so the refusal is checked positively.
    */
    await page.goto("/admin/password");
    await expect(
      page.getByText(/couldn't find that page/i),
    ).toBeVisible();
    await expect(page.getByLabel(/current password/i)).toBeHidden();
  });
});
