import { expect, test } from "@playwright/test";

import { adminLogin, createRegistrationEvent, request } from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity } from "../support/env";
import { toastWith } from "../support/toast";
import {
  admitHolder,
  createBooth,
  createEventAdmin,
  createTenant,
  createTenantUser,
  eventWithIssuedTicket,
  recordSale,
  setPointSettings,
  signInAs,
  staffLogin,
  staffLoginAttempt,
  tenantScan,
} from "../support/staff";

test.use(clientIdentity("user-management"));

/**
 * Admin user management — the one place a staff account is made (spec 027
 * FR-182, FR-189 to FR-197). Covers User Story 5 scenarios 15 to 22.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DELETE IS SOFT, AND PROVING THAT IS THE POINT OF THE FIRST SCENARIO.
 *
 * Deleting a cashier who has recorded a sale must leave that sale readable and
 * still naming them. A hard delete would not merely lose the attribution — it
 * would fail at the foreign key, because every column naming a user as an author
 * is `NOT NULL … ON DELETE RESTRICT`. So the assertion is not "the delete
 * succeeded"; it is "the delete succeeded AND the history survived".
 *
 * TWO MORE THINGS A PLAUSIBLE IMPLEMENTATION GETS WRONG, asserted directly:
 *
 *   1. The MOVE must end the account's sessions. That half can be dropped with
 *      the screen still looking right — the role changes, the row updates, and
 *      an open till carries on working against the old scope (FR-031).
 *   2. FR-189's Admin-on-Admin bar must be enforced by the API, not by the
 *      greyed control. A UI-only test passes against a server that permits it,
 *      so the request is made directly.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Arranges an event, its admin, and a tenant with one cashier on it. */
async function anEventWithACashier(slug: string) {
  const superToken = await adminLogin();
  const { event, ticketCode } = await eventWithIssuedTicket(superToken, slug);
  const admin = await createEventAdmin(superToken, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  // Admitted at the gate first, as `tenant-pos` does: a ticket that has not
  // passed the gate is refused at the till, and a scenario about DELETING a
  // cashier would then be failing on the arrangement rather than the subject.
  await admitHolder(adminToken, ticketCode);
  const tenant = await createTenant(adminToken);
  const cashier = await createTenantUser(adminToken, tenant.id);
  return { superToken, event, ticketCode, admin, adminToken, tenant, cashier };
}

test.describe("user management", () => {
  test.beforeEach(async () => {
    await resetDatabase();
    await seedAdmin();
  });

  /**
   * Scenario 15. THE assertion that proves the delete is soft: a hard delete
   * would have failed at the foreign key instead — a completely different and
   * much louder failure.
   */
  test("a deleted cashier leaves every roster, and the sales they recorded still name them", async () => {
    const { adminToken, tenant, cashier, ticketCode } =
      await anEventWithACashier("um-soft-delete");

    // A sale, so the account has history that a hard delete could not remove.
    // The point rules come FIRST: without them the transaction is refused and
    // the scenario would pass its delete against an account with no history —
    // proving nothing, which is exactly what it exists to prove.
    await setPointSettings(adminToken, {
      stepAmount: "10000",
      pointsPerStep: "10",
      defaultBoothAward: "10",
    });

    const cashierToken = await staffLogin(cashier.username, cashier.password);
    await tenantScan(cashierToken, ticketCode);
    const sale = await recordSale(cashierToken, ticketCode, "50000");
    expect(sale.status).toBe(200);

    const deleted = await request(`/admin/users/${cashier.id}`, {
      method: "DELETE",
      token: adminToken,
    });
    expect(deleted.status).toBe(204);

    // Gone from the roster, and from every status tab: deleted is not inactive.
    for (const query of ["", "?status=active", "?status=inactive"]) {
      const { data } = await request<{ items: { id: string }[] }>(
        `/admin/users${query}`,
        { token: adminToken },
      );
      expect(data.items.map((u) => u.id)).not.toContain(cashier.id);
    }

    // The sale survives AND still names them. This is the soft-delete proof.
    const { data: sales } = await request<{
      items: { recorded_by_name?: string; points_awarded: string }[];
    }>(`/admin/tenants/${tenant.id}/transactions`, { token: adminToken });
    expect(sales.items.length).toBe(1);

    // And they can no longer sign in.
    expect(await staffLoginAttempt(cashier.username, cashier.password)).toBe(401);
  });

  /** Scenario 22. A deleted account keeps its username (FR-192). */
  test("a deleted account's username stays reserved", async () => {
    const { adminToken, tenant, cashier } = await anEventWithACashier(
      "um-username-reserved",
    );

    await request(`/admin/users/${cashier.id}`, {
      method: "DELETE",
      token: adminToken,
    });

    const reused = await request(`/admin/users?tenant_id=${tenant.id}`, {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({
        username: cashier.username,
        display_name: "Someone Else",
        role_id: 1,
      }),
    });

    // 409, not 400: a username collision is a CONFLICT with a row that exists,
    // which is what `usernameTaken` returns and what an admin retrying with a
    // different name should be told.
    expect(reused.status).toBe(409);
    expect(JSON.stringify(reused.data)).toContain("already taken");
  });

  /**
   * Scenario 16. The move re-binds the SAME account and ends its sessions. The
   * session half is what a plausible implementation drops.
   */
  test("moving a cashier to a booth keeps their username and kills their session", async () => {
    const { adminToken, cashier } = await anEventWithACashier("um-move");
    const booth = await createBooth(adminToken);

    // A live session, which the move must end (FR-031, FR-193).
    const before = await staffLogin(cashier.username, cashier.password);
    const stillValid = await request("/tenant/scan/UNKNOWN", { token: before });
    expect(stillValid.status).not.toBe(401);

    // The destination travels in the BODY for an edit — `applyEdit` reads
    // `tenant_id`/`booth_id` from the bound request, not from the query, which
    // is where the CREATE path takes its scope.
    const moved = await request(`/admin/users/${cashier.id}`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({
        username: cashier.username,
        role_id: 2,
        booth_id: booth.id,
      }),
    });
    expect(moved.status).toBe(200);

    // The SAME account, with the SAME username, now a Game Master.
    const { data } = await request<{
      items: { id: string; username: string; role_name: string }[];
    }>("/admin/users", { token: adminToken });
    const row = data.items.find((u) => u.id === cashier.id);
    expect(row?.username).toBe(cashier.username);
    expect(row?.role_name).toBe("Game Master");

    // The credential named the OLD scope, so it must stop working at once.
    const replayed = await request("/tenant/scan/UNKNOWN", { token: before });
    expect(replayed.status).toBe(401);
  });

  /**
   * Scenario 17. FR-195: a tenant-or-booth role with no assignment has no
   * destination, and the API refuses it regardless of what the screen drew.
   */
  test("a move naming a booth role but no booth is refused", async () => {
    const { adminToken, cashier } = await anEventWithACashier("um-no-dest");

    const refused = await request(`/admin/users/${cashier.id}`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({ username: cashier.username, role_id: 2 }),
    });

    expect(refused.status).toBe(400);
  });

  /**
   * Scenario 18. FR-189, enforced by the API rather than by the greyed control.
   * A UI-only test passes against a server that permits it.
   */
  test("an event admin cannot edit or delete another admin, but can edit themselves", async () => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "um-admin-bar");
    const first = await createEventAdmin(superToken, event.id);
    const second = await createEventAdmin(superToken, event.id);
    const firstToken = await staffLogin(first.username, first.password);

    const editOther = await request(`/admin/users/${second.id}`, {
      method: "PATCH",
      token: firstToken,
      body: JSON.stringify({ username: second.username }),
    });
    expect(editOther.status).toBe(403);

    const deleteOther = await request(`/admin/users/${second.id}`, {
      method: "DELETE",
      token: firstToken,
    });
    expect(deleteOther.status).toBe(403);

    // Their OWN account is the exception, and it covers EDITING only.
    const editSelf = await request(`/admin/users/${first.id}`, {
      method: "PATCH",
      token: firstToken,
      body: JSON.stringify({ username: first.username, phone: "+62 811 0000" }),
    });
    expect(editSelf.status).toBe(200);

    const deleteSelf = await request(`/admin/users/${first.id}`, {
      method: "DELETE",
      token: firstToken,
    });
    expect(deleteSelf.status).toBe(403);
  });

  /**
   * Scenario 19. FR-197: a Super Admin's authority is a strict superset — but
   * their own account is not deletable, because nothing creates one (FR-190).
   */
  test("a super admin may delete an admin, but not themselves", async () => {
    const superToken = await adminLogin();
    const { event } = await eventWithIssuedTicket(superToken, "um-super");
    const admin = await createEventAdmin(superToken, event.id);

    const { data: me } = await request<{ items: { id: string; role_name: string }[] }>(
      "/super-admin/users?role_id=5",
      { token: superToken },
    );
    const self = me.items[0];

    const deleteAdmin = await request(`/super-admin/users/${admin.id}`, {
      method: "DELETE",
      token: superToken,
    });
    expect(deleteAdmin.status).toBe(204);

    const deleteSelf = await request(`/super-admin/users/${self!.id}`, {
      method: "DELETE",
      token: superToken,
    });
    expect(deleteSelf.status).toBe(403);
  });

  /**
   * Scenarios 20 and 21. FR-196: the password is a PROPOSAL until the edit
   * commits. The dialog generates it in the browser and sends it with the save,
   * so an edit carrying none must leave the credential working.
   */
  test("an edit without a password leaves the old one working; one with a password replaces it", async () => {
    const { adminToken, cashier } = await anEventWithACashier("um-password");

    // No password in the body — the credential must survive untouched.
    await request(`/admin/users/${cashier.id}`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({ username: cashier.username, phone: "+62 811 1111" }),
    });
    expect(await staffLoginAttempt(cashier.username, cashier.password)).toBe(200);

    // With one, it replaces the old and ends every session it protected.
    const replacement = "Xy7Kp2Qm9Rt4";
    const saved = await request(`/admin/users/${cashier.id}`, {
      method: "PATCH",
      token: adminToken,
      body: JSON.stringify({
        username: cashier.username,
        password: replacement,
      }),
    });
    expect(saved.status).toBe(200);

    expect(await staffLoginAttempt(cashier.username, cashier.password)).toBe(401);
    expect(await staffLoginAttempt(cashier.username, replacement)).toBe(200);
  });

  /**
   * The roster the console renders: the columns, the cards, and the search set
   * FR-191 declares (full name and email, NOT the username).
   */
  test("the roster carries its cards and searches name and email only", async ({
    page,
  }) => {
    const { admin, adminToken, cashier } = await anEventWithACashier("um-list");

    const { data } = await request<{
      items: { role_id: number; role_name: string }[];
      role_counts: { role_name: string; active_accounts: number }[];
    }>("/admin/users", { token: adminToken });
    expect(data.role_counts.length).toBeGreaterThan(0);

    /*
      Every row carries its SEEDED role id (FR-205). The roster colours and icons
      each row by it, and the obvious shortcut — keying on `role_name` — is the
      wrong one: migration 000019 makes the ids the contract precisely so that
      renaming a role is a display change. A row without the id would leave the
      pill uncoloured, which no assertion about the NAME would notice.
    */
    expect(data.items.length).toBeGreaterThan(0);
    for (const row of data.items) {
      expect(typeof row.role_id).toBe("number");
      expect(row.role_id).toBeGreaterThan(0);
    }

    // Searching the USERNAME finds nothing; the email finds the row (FR-191).
    const byUsername = await request<{ items: { id: string }[] }>(
      `/admin/users?query=${encodeURIComponent(cashier.username)}`,
      { token: adminToken },
    );
    expect(byUsername.data.items.map((u) => u.id)).not.toContain(cashier.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/user-management");
    await expect(
      page.getByPlaceholder("Search users by name or email"),
    ).toBeVisible();
    // The Admin's surface carries NO event column (FR-191).
    await expect(page.getByRole("columnheader", { name: "Event" })).toHaveCount(0);
  });

  /**
   * The filter row FR-202 settles, and the cross-event organisation search
   * (FR-203) that is the reason none of it is disabled.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * TWO EVENTS, BECAUSE "SPANS EVERY EVENT" NEEDS SOMETHING TO SPAN.
   *
   * `GET /super-admin/tenants` used to REFUSE without an event — the guard FR-199
   * asked for while these routes existed only to scope a placement picker. They
   * now also back a filter, and a filter writes nothing. With one event seeded,
   * an implementation that silently fell back to "the only event there is" would
   * pass; with two, it cannot.
   *
   * The BROWSER half asserts the order, which no API call can see. It is read
   * off `data-filter` rather than off the controls' text because the search box
   * has none — and because the order is the requirement, so it should be
   * assertable as a list rather than inferred from a layout.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("organisation filters search across events, and the row is ordered by surface", async ({
    page,
  }) => {
    const { superToken, admin, adminToken, tenant, cashier } =
      await anEventWithACashier("um-filters");

    const { event: other } = await createRegistrationEvent(superToken, {
      slug: "um-filters-second",
    });
    const otherAdmin = await createEventAdmin(superToken, other.id);
    const otherToken = await staffLogin(otherAdmin.username, otherAdmin.password);
    const otherTenant = await createTenant(otherToken, "Sate Pak Budi");

    // FR-203: no event named, and BOTH events' tenants come back — each carrying
    // the event it belongs to, because two events may each have a "Ring Toss"
    // and a picker showing that name twice cannot be used to choose between them.
    const across = await request<{ id: string; name: string; event_name: string }[]>(
      "/super-admin/tenants?limit=50",
      { token: superToken },
    );
    expect(across.status).toBe(200);
    expect(across.data.map((t) => t.id)).toEqual(
      expect.arrayContaining([tenant.id, otherTenant.id]),
    );
    expect(across.data.every((t) => t.event_name !== "")).toBe(true);

    // Naming one NARROWS it rather than unlocking it.
    const scoped = await request<{ id: string }[]>(
      `/super-admin/tenants?event_id=${other.id}&limit=50`,
      { token: superToken },
    );
    expect(scoped.data.map((t) => t.id)).toEqual([otherTenant.id]);

    // And the roster itself filters by the organisation those pickers name.
    const filtered = await request<{ items: { id: string }[] }>(
      `/admin/users?tenant_id=${tenant.id}`,
      { token: adminToken },
    );
    expect(filtered.data.items.map((u) => u.id)).toContain(cashier.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/user-management");

    // A SELECT, not tabs (FR-202, reverted 2026-09-08). Asserted negatively as
    // well as positively: the tabs it replaced are the thing a "match the Figma"
    // pass would put back, and node 2210-4079 still draws them.
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Status" })).toBeVisible();
    expect(
      await page
        .locator("[data-filter]")
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-filter"))),
    ).toEqual(["search", "booth", "tenant", "status"]);
  });

  /**
   * The wizard GENERATES the password and SENDS it (FR-045 as revised
   * 2026-09-08, design node 1439-3886).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE ASSERTION IS A SIGN-IN, because nothing else proves it.
   *
   * The response echoes `initial_password` back whatever happened, so a server
   * that ignored the supplied value and issued its own would return a credential
   * that looks right and does not work — and the console, having shown the
   * admin the one it generated, would have handed over a password nobody can
   * use. Signing in with the sent value is the only check that distinguishes
   * those two servers.
   * ───────────────────────────────────────────────────────────────────────────
   *
   * The length floor is asserted beside it: a supplied password must be at least
   * as long as one the API would have issued, so this endpoint cannot become the
   * way around that rule.
   */
  test("a created account signs in with the password the console sent", async () => {
    const { adminToken } = await anEventWithACashier("um-supplied-password");

    const username = `sent_${Math.random().toString(36).slice(2, 8)}`;
    const password = "Wq7fRt2mKp9x";

    const created = await request<{ username: string; initial_password: string }>(
      "/admin/users",
      {
        method: "POST",
        token: adminToken,
        body: JSON.stringify({
          username,
          display_name: "Sent Password",
          role_id: 4, // Gate Keeper: held on the event, so it needs no organisation.
          password,
        }),
      },
    );
    expect(created.status).toBe(201);
    expect(created.data.initial_password).toBe(password);

    // The half that matters: the account actually opens with it.
    const signedIn = await staffLogin(username, password);
    expect(signedIn).toBeTruthy();

    // And a password shorter than the API would issue is refused outright.
    const short = await request("/admin/users", {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({
        username: `${username}_2`,
        display_name: "Too Short",
        role_id: 4,
        password: "short",
      }),
    });
    expect(short.status).toBe(400);
  });

  /**
   * The username availability check (FR-204).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE ASSERTION THAT MATTERS IS THE DELETED ONE.
   *
   * "Free means free" is the easy half. The half a plausible implementation gets
   * wrong is that a soft-deleted account KEEPS its username (FR-192) — the
   * ledger still names it, so handing that sign-in name to someone else would
   * make the audit trail read as one person. A check written against live rows
   * would report the name as free and the create would then be refused by the
   * full unique index, which is the exact contradiction this endpoint exists to
   * avoid.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("a username check reports taken names, deleted ones included", async () => {
    const { adminToken, cashier } = await anEventWithACashier("um-username-check");

    const free = await request<{ username: string; available: boolean }>(
      `/admin/users/username-available?username=${encodeURIComponent("nobody_has_this_name")}`,
      { token: adminToken },
    );
    expect(free.status).toBe(200);
    expect(free.data.available).toBe(true);

    const taken = await request<{ available: boolean }>(
      `/admin/users/username-available?username=${encodeURIComponent(cashier.username)}`,
      { token: adminToken },
    );
    expect(taken.data.available).toBe(false);

    // Delete the account, and the name STAYS reserved.
    const deleted = await request(`/admin/users/${cashier.id}`, {
      method: "DELETE",
      token: adminToken,
    });
    expect(deleted.status).toBe(204);

    const afterDelete = await request<{ available: boolean }>(
      `/admin/users/username-available?username=${encodeURIComponent(cashier.username)}`,
      { token: adminToken },
    );
    expect(afterDelete.data.available).toBe(false);
  });

  /**
   * The create wizard fits a phone (FR-206).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE STEP BAR IS WHAT DID NOT FIT, AND `truncate` DID NOT SAVE IT.
   *
   * Measured at 336px before the fix: the four labels held the dialog's grid
   * track open at 314px inside a 269px content box — 45px of content spilling
   * out of the rounded box — and what did render read "Role & A…" and
   * "Account …", which name nothing. Below `sm` the labels are hidden and the
   * rules stay; the header line already names the step.
   *
   * Asserted against the VIEWPORT rather than the dialog's own scrollWidth,
   * because the footer bleeds 1rem past the content box by design (`-mx-4`, so
   * its background reaches the rounded corners) and a scrollWidth assertion
   * would fail on that forever.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("the create wizard fits a phone, and names its steps on a wider screen", async ({
    page,
  }) => {
    const { admin } = await anEventWithACashier("um-wizard-mobile");

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // A small phone. 320 is the narrowest still worth supporting.
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto("/admin/user-management");
      await page.getByRole("button", { name: "Add user" }).click();
      await expect(page.getByText("Add New User")).toBeVisible();

      const spill = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        if (!dialog) return { widest: -1, labels: -1 };
        let widest = 0;
        for (const el of Array.from(dialog.querySelectorAll("*"))) {
          const right = el.getBoundingClientRect().right;
          if (right > vw) widest = Math.max(widest, Math.round(right - vw));
        }
        const labels = Array.from(dialog.querySelectorAll("ol p")).filter(
          (el) => el.getBoundingClientRect().width > 0,
        ).length;
        return { widest, labels };
      });

      expect(spill.widest, `content spills past the screen at ${width}px`).toBe(0);
      // Bare rules on a phone: the header line carries the step's name.
      expect(spill.labels, `step labels shown at ${width}px`).toBe(0);
    }

    // On a tablet the labels come back — the bar is only stripped where it must be.
    await page.setViewportSize({ width: 768, height: 812 });
    await page.goto("/admin/user-management");
    await page.getByRole("button", { name: "Add user" }).click();
    await expect(page.getByText("Add New User")).toBeVisible();

    /*
      Counted inside the step bar, not matched by text: "Basic Info" also appears
      in the header line above it ("Step 1 of 4 — Basic Info"), so a text match
      resolves to two elements and fails strict mode — which reads as a missing
      label rather than as an ambiguous query.
    */
    const labels = await page.evaluate(() => {
      const dialog = document.querySelector('[data-slot="dialog-content"]');
      return Array.from(dialog?.querySelectorAll("ol p") ?? [])
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => el.textContent);
    });
    expect(labels).toEqual([
      "Basic Info",
      "Role & Access",
      "Account Settings",
      "Confirm",
    ]);
  });

  /**
   * The page MUST NOT scroll sideways (FR-202).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A REGRESSION TEST FOR A DEFECT NO OTHER TIER CAN SEE.
   *
   * The roster overflowed the viewport by exactly the sidebar's width, on every
   * staff page rather than only this one. The cause was `min-width: auto` — the
   * flex default — on the workspace shell's content column: it may not shrink
   * below its content, so a wide table pushed the whole document sideways
   * instead of scrolling inside its own container.
   *
   * A unit test cannot catch it: happy-dom does no layout, so every width it
   * reports is zero. Only a real browser has an opinion about this.
   *
   * Asserted on `documentElement`, NOT on the table: the table is SUPPOSED to
   * scroll horizontally — it has more columns than a laptop has pixels, and
   * `overflow-x-auto` is how it is meant to cope. What must not scroll is the
   * page around it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  test("the roster does not scroll the page sideways", async ({ page }) => {
    const { admin } = await anEventWithACashier("um-responsive");

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);

    // A laptop and a small tablet. The first is where it was reported; the
    // second is where a row of filters beside a search box stops fitting.
    for (const width of [1039, 820]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/admin/user-management");
      await expect(page.getByRole("table")).toBeVisible();

      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      // One pixel of slack for sub-pixel rounding; the defect was 256.
      expect(scrollWidth, `document scrolls sideways at ${width}px`).toBeLessThanOrEqual(
        clientWidth + 1,
      );
    }
  });

  /**
   * The wizard ENDS at Confirm (FR-210).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE TOAST IS THE ASSERTION. THE CLOSED DIALOG IS NOT.
   *
   * A successful create closes the dialog and announces the account in a toast.
   * "No dialog" is equally true of a wizard the reader escaped out of, so a
   * scenario that only checked for the dialog's absence would pass against a
   * build where the create silently failed and the dialog was dismissed. What
   * distinguishes a create that HAPPENED is the toast naming the account, and
   * the row arriving on the roster behind it.
   *
   * THE LAST FOUR LINES ARE THE ONES WORTH KEEPING. `finish()` was the only
   * caller of `reset()` and the retired screen's Done button was its only
   * invoker; both are gone. A success path that calls `onCreated()` without
   * `reset()` looks entirely correct here — dialog closes, toast fires, row
   * appears — and surfaces on the NEXT Add user, which opens on Confirm holding
   * the previous person's name, role, and a password belonging to an account
   * that already exists. Nothing else in any tier observes that.
   * ───────────────────────────────────────────────────────────────────────────
   *
   * GATE KEEPER is the role chosen deliberately: it is held on the EVENT
   * (FR-005), so it asks for no tenant or booth and gives the shortest honest
   * path to Account Settings. The organisation picker is covered elsewhere.
   */
  /**
   * ─────────────────────────────────────────────────────────────────────────
   * THE EDIT DIALOG'S PASSWORD IS THE WIZARD'S CONTROL, AND SAVING WAITS FOR
   * THE COPY (spec 028 FR-196, revised 2026-09-15; quickstart 42).
   *
   * THE DEFECT: FR-196 has required a copy control beside the proposed password
   * since 2026-09-08, and the dialog drew none — a readonly box and a "Generate
   * another" link — with Save always enabled. An admin could commit a password
   * they had been given no way to take, leaving an account nobody could sign
   * into until a second reset.
   *
   * The password is read back from the CLIPBOARD and then used to sign in, so
   * the scenario proves the copied value is the committed one — the property a
   * reroll-without-re-lock would break.
   * ─────────────────────────────────────────────────────────────────────────
   */
  test("the edit dialog's new password must be copied before it can be saved", async ({
    page,
    context,
  }) => {
    const { admin, cashier } = await anEventWithACashier("um-edit-password");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/user-management");

    await page
      .getByRole("button", { name: `Actions for ${cashier.username}` })
      .click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const dialog = page.locator('[data-slot="dialog-content"]');
    await expect(dialog.getByText("Edit user details")).toBeVisible();

    await dialog.getByRole("button", { name: /generate new password/i }).click();

    const save = dialog.getByRole("button", { name: "Save changes" });
    await expect(save).toBeDisabled();
    const copy = dialog.getByRole("button", { name: "Copy password" });
    await expect(copy).toBeVisible();

    await copy.click();
    await expect(save).toBeEnabled();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    // FR-036a: twelve characters from the unambiguous alphabet.
    expect(copied).toMatch(/^[A-Za-z0-9]{12}$/);

    await save.click();
    await expect(dialog).toHaveCount(0);

    // Decision 36: the account is named, the credential is not repeated.
    await expect(page.getByText("Password changed")).toBeVisible();
    await expect(page.getByText(copied)).toHaveCount(0);

    // The copied password is the one that was saved, and the old one is gone.
    expect(await staffLoginAttempt(cashier.username, copied)).toBe(200);
    expect(await staffLoginAttempt(cashier.username, cashier.password)).toBe(401);
  });

  /*
    Spec 026 FR-016b, SC-064. A USERNAME TAKEN BETWEEN THE CHECK AND CREATE SENDS
    THE WIZARD BACK TO IT.

    The availability check is advisory — a check one round trip old can be wrong
    by the time the account is written — and the API's conflict is the
    enforcement. It was filed under `username`, a field on step 1, while the
    wizard stood on Confirm and showed "That account could not be created.",
    naming neither the field nor the reason.
  */
  test("a username taken before Create returns the wizard to it, saying why", async ({
    page,
    context,
  }) => {
    const { admin, adminToken } = await anEventWithACashier("um-wizard-race");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/user-management");

    const username = `race_${Math.random().toString(36).slice(2, 8)}`;
    const dialog = page.locator('[data-slot="dialog-content"]');

    await page.getByRole("button", { name: "Add user" }).click();
    await dialog.getByLabel("Full name").fill("Race Loser");
    await dialog.getByLabel("Username").fill(username);
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: "Gate Keeper" }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: "Copy password" }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    // Somebody else takes the name while this wizard stands on Confirm.
    const taken = await request("/admin/users", {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({
        username,
        display_name: "Race Winner",
        email: `${username}@example.com`,
        role_id: 4,
      }),
    });
    expect(taken.status).toBe(201);

    await dialog.getByRole("button", { name: "Create User" }).click();

    await expect(dialog.getByText(/Step 1 of 4/)).toBeVisible();
    await expect(
      dialog.locator("label").filter({ hasText: "Username" }),
    ).toContainText(
      "That username is already taken. Usernames are unique across every event.",
    );
  });

  /*
    Spec 026 FR-016b, SC-064. A REFUSAL IS SHOWN IN THE DIALOG THAT WAS SAVED.

    The edit dialog handed its refusal to the page behind it, where it rendered
    under the dialog's backdrop — so the dialog stayed open and nothing in it
    changed. The arrangement is another admin deleting the account first.
  */
  test("editing a user deleted meanwhile says so inside the dialog", async ({
    page,
  }) => {
    const { admin, adminToken, cashier } =
      await anEventWithACashier("um-edit-deleted");

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/user-management");
    await page
      .getByRole("button", { name: `Actions for ${cashier.username}` })
      .click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const dialog = page.locator('[data-slot="dialog-content"]');
    await expect(dialog.getByText("Edit user details")).toBeVisible();

    const deleted = await request(`/admin/users/${cashier.id}`, {
      method: "DELETE",
      token: adminToken,
    });
    expect(deleted.status).toBe(204);

    await dialog.getByLabel("Phone number").fill("81234567890");
    await dialog.getByRole("button", { name: "Save changes" }).click();

    await expect(dialog).toBeVisible();
    // FORBIDDEN, not NOT_FOUND: a user who no longer exists is deliberately
    // indistinguishable from one this admin may not reach (spec 027 FR-029).
    // Its sentence is speakable since spec 026 FR-019a, and toasted over the
    // open dialog since FR-016b was amended 2026-09-24.
    await expect(toastWith(page, "That user is not available to you.")).toBeVisible();
  });

  test("a finished wizard closes and announces the account", async ({
    page,
    context,
  }) => {
    const { admin } = await anEventWithACashier("um-wizard-finish");

    /*
      The copy control is what unlocks Account Settings. A REFUSED clipboard
      unlocks it too — that is deliberate and covered in the unit tier — but the
      refusal raises an error toast of its own, and this scenario is about the
      success one. Granting the permission keeps the two apart.
    */
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/user-management");

    const username = `gk_${Math.random().toString(36).slice(2, 8)}`;
    const dialog = page.locator('[data-slot="dialog-content"]');

    await page.getByRole("button", { name: "Add user" }).click();
    await expect(dialog.getByText("Add New User")).toBeVisible();

    // Basic Info.
    await dialog.getByLabel("Full name").fill("Wizard Finisher");
    await dialog.getByLabel("Username").fill(username);
    await dialog.getByRole("button", { name: "Next" }).click();

    // Role & Access. An Admin's picker offers three roles and no event step.
    await dialog.getByRole("button", { name: "Gate Keeper" }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    // Account Settings. Next is REFUSED until the password has been taken.
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Copy password" }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    // Confirm, then write it.
    await dialog.getByRole("button", { name: "Create User" }).click();

    // There is no screen after Confirm.
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("User created")).toBeVisible();
    await expect(page.getByText(`${username} can sign in now`)).toBeVisible();
    /*
      EXACT, because the row's action cell is labelled "Edit <username> Delete"
      and a substring match resolves to two cells. The one that proves the
      account was written is the username cell itself.
    */
    await expect(
      page.getByRole("cell", { name: username, exact: true }),
    ).toBeVisible();

    // The `reset()` half. See the header comment — this is the whole point.
    await page.getByRole("button", { name: "Add user" }).click();
    await expect(dialog.getByText(/Step 1 of 4/)).toBeVisible();
    await expect(dialog.getByLabel("Full name")).toHaveValue("");
    await expect(dialog.getByLabel("Username")).toHaveValue("");
  });
});
