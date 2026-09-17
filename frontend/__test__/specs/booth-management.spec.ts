import { expect, test } from "@playwright/test";

import { adminLogin, request } from "../support/api";
import { resetDatabase, seedAdmin, ticketIdFor } from "../support/db";
import { clientIdentity } from "../support/env";
import {
  admitHolder,
  awardAtBooth,
  boothAwards,
  createBooth,
  createBoothUser,
  createEventAdmin,
  eventWithIssuedTicket,
  ledger,
  reverseBoothAward,
  signInAs,
  staffLogin,
} from "../support/staff";

test.use(clientIdentity("booth-management"));

/**
 * Admin booth management: the list, the editor, and a booth's Activity tab
 * (FR-124, FR-186 to FR-188).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE REMOVAL IS THE SUBJECT, AND WHAT IT DOES *NOT* DO IS THE HARD PART.
 *
 * Removing an award looks like a delete and is not one. It appends a
 * compensating ledger entry naming the award it cancels, the row leaves the
 * Activity list because the API filters on that name, and NOTHING is erased —
 * read the ledger afterwards and both entries are still there, which Principle
 * XII requires.
 *
 * Two things a plausible implementation gets wrong, so both are asserted
 * directly rather than left to follow:
 *
 *   1. The second removal must be refused by a UNIQUE INDEX, not by a count
 *      read into Go. The tell is that the ledger does not grow on the retry.
 *   2. The booth's per-ticket claim is NOT released. A visitor whose award was
 *      removed still counts as having played there this period, so the same
 *      ticket is still refused by the same limit afterwards.
 *
 * This file also carries the suite's first browser-driven admin DETAIL page.
 * The tenant equivalent has never been driven in a browser — only the API
 * behind it — so there was no scenario to copy.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/**
 * An event with an admin, a booth, a game master and one ADMITTED holder.
 *
 * Admitted rather than merely issued: FR-170 makes admission the precondition
 * for earning anything, and every scenario here is about what happens after an
 * award has landed.
 */
async function boothFor(
  slug: string,
  options: Parameters<typeof createBooth>[1] = {},
) {
  const seeded = await eventWithIssuedTicket(token, slug);
  const admin = await createEventAdmin(token, seeded.event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  await admitHolder(adminToken, seeded.ticketCode);

  const booth = await createBooth(adminToken, options);
  const operator = await createBoothUser(adminToken, booth.id);
  const operatorToken = await staffLogin(operator.username, operator.password);

  return { ...seeded, admin, adminToken, booth, operator, operatorToken };
}

async function awardOnce(at: Awaited<ReturnType<typeof boothFor>>) {
  const ticketID = await ticketIdFor(at.ticketCode);
  const granted = await awardAtBooth(at.operatorToken, ticketID);
  expect(granted.status).toBe(200);
  return ticketID;
}

const rowsOf = (data: Record<string, unknown>) =>
  data.items as Array<Record<string, unknown>>;

test.describe("The booth list", () => {
  test("the status filter narrows the list AND the total it reports", async () => {
    /*
      FR-188, and the assertion that matters is the TOTAL rather than the rows.

      Filtering after paging is the tempting shortcut — drop the inactive rows
      from the page the server already returned — and it leaves the pager
      promising a count it never delivered, with page two short. `total` must
      describe the same set as `items` in every mode, which is only true if the
      predicate ran in SQL beside the search.

      This is the tenant scenario's twin, deliberately: the two lists must not
      diverge on a rule that reads identically on both screens.
    */
    const at = await boothFor("uat-booth-status", { name: "Kept Active" });
    const off = await createBooth(at.adminToken, { name: "Turned Off" });

    expect(
      (
        await request(`/admin/booths/${off.id}`, {
          // PATCH, not PUT: the route is a partial update, and an unknown
          // method is refused by the permission middleware as a 403, which
          // reads like an authorisation problem and is not one.
          method: "PATCH",
          token: at.adminToken,
          body: JSON.stringify({ is_active: false }),
        })
      ).status,
    ).toBe(200);

    const page = async (status?: string) => {
      const suffix = status ? `&status=${status}` : "";
      const res = await request<Record<string, unknown>>(
        `/admin/booths?page=1&limit=20${suffix}`,
        { token: at.adminToken },
      );
      expect(res.status).toBe(200);
      return res.data;
    };

    // NO filter means ALL — the default an admin lands on. A deactivated booth
    // must not vanish from the page the moment it is switched off.
    const all = await page();
    const allNames = rowsOf(all).map((row) => row.name);
    expect(allNames).toContain("Kept Active");
    expect(allNames).toContain("Turned Off");
    expect(all.total).toBe(rowsOf(all).length);

    const active = await page("active");
    const activeNames = rowsOf(active).map((row) => row.name);
    expect(activeNames).toContain("Kept Active");
    expect(activeNames).not.toContain("Turned Off");
    expect(active.total).toBe(rowsOf(active).length);
    expect(Number(active.total)).toBeLessThan(Number(all.total));

    const inactive = await page("inactive");
    expect(rowsOf(inactive).map((row) => row.name)).toEqual(["Turned Off"]);
    expect(inactive.total).toBe(1);

    // An unrecognised value is IGNORED, not refused: a stale bookmark should
    // render a wider list, never a broken page.
    expect((await page("nonsense")).total).toBe(all.total);
  });

  test("carries no awarded-point total, and generates the booth number", async () => {
    /*
      FR-124 and FR-188 together, asserted on the WIRE.

      The total is not hidden from a screen — nothing computes one for a booth
      any more, which is the difference between "a field a future component
      might render" and a figure that does not exist. And the code is generated:
      the Create dialog has no field for one, so a required code would have
      refused every submission naming a field the admin was never shown.
    */
    const at = await boothFor("uat-booth-shape");
    await awardOnce(at);

    const listed = await request<Record<string, unknown>>(
      "/admin/booths?page=1&limit=20",
      { token: at.adminToken },
    );
    expect(listed.status).toBe(200);

    const row = rowsOf(listed.data).find((b) => b.id === at.booth.id);
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty("points");
    expect(String(row?.code ?? "")).not.toBe("");

    // Created WITHOUT a code, exactly as the dialog does it.
    const made = await request<Record<string, unknown>>("/admin/booths", {
      method: "POST",
      token: at.adminToken,
      body: JSON.stringify({ name: "Photo Booth" }),
    });
    expect(made.status).toBe(201);
    expect(String(made.data.code ?? "")).toMatch(/^photo-booth-\d{4}$/);
  });
});

test.describe("A booth's Activity tab", () => {
  test("lists one row per award, with the visitor's handle and email", async () => {
    const at = await boothFor("uat-booth-activity", { awardOverride: "25" });
    await awardOnce(at);

    const listed = await boothAwards(
      at.adminToken,
      at.booth.id,
      "?page=1&limit=20",
    );
    expect(listed.status).toBe(200);

    const rows = rowsOf(listed.data);
    expect(rows).toHaveLength(1);
    expect(rows[0].points).toBe("25");
    expect(rows[0].email).toBe(at.holderEmail);
    expect(String(rows[0].username ?? "")).not.toBe("");
    // Points and no money: a booth award has no monetary figure anywhere near
    // it, so unlike a tenant sale there is nothing here to bound.
    expect(rows[0]).not.toHaveProperty("amount");
  });

  test("shows only this booth's awards", async () => {
    // The scoping that makes it a booth screen. A second activity at the same
    // event must see none of the first's rows.
    const at = await boothFor("uat-booth-scope");
    await awardOnce(at);

    const other = await createBooth(at.adminToken, { name: "Ring Toss Two" });
    const listed = await boothAwards(
      at.adminToken,
      other.id,
      "?page=1&limit=20",
    );

    expect(listed.status).toBe(200);
    expect(rowsOf(listed.data)).toHaveLength(0);
    expect(listed.data.total).toBe(0);
  });
});

test.describe("Removing an award", () => {
  test("reverses the points, keeps the history, and refuses a second time", async () => {
    /*
      FR-186, all three halves in one scenario because they are one behaviour.

      The ledger count is the assertion that separates a REVERSAL from a delete:
      it must GROW by one when the award is removed, and NOT grow again on the
      retry. A implementation that deleted the entry would shrink it; one that
      guarded the retry in Go instead of at the index would still grow it if two
      requests raced.
    */
    const at = await boothFor("uat-booth-remove", { awardOverride: "25" });
    await awardOnce(at);

    const before = await ledger(at.adminToken, "?page=1&limit=50");
    expect(before.status).toBe(200);
    const beforeCount = rowsOf(before.data).length;

    const listed = await boothAwards(
      at.adminToken,
      at.booth.id,
      "?page=1&limit=20",
    );
    const award = rowsOf(listed.data)[0];

    const removed = await reverseBoothAward(
      at.adminToken,
      at.booth.id,
      String(award.id),
    );
    expect(removed.status).toBe(200);

    // The row LEAVES the list, and its total leaves with it.
    const after = await boothAwards(
      at.adminToken,
      at.booth.id,
      "?page=1&limit=20",
    );
    expect(rowsOf(after.data)).toHaveLength(0);
    expect(after.data.total).toBe(0);

    // ...but the LEDGER holds both entries. Principle XII requires the original
    // and its correction to stay visible; only the Activity list hides one.
    const grown = await ledger(at.adminToken, "?page=1&limit=50");
    const grownRows = rowsOf(grown.data);
    expect(grownRows).toHaveLength(beforeCount + 1);
    expect(grownRows.filter((e) => e.source === "BOOTH_AWARD")).toHaveLength(1);
    expect(
      grownRows.filter((e) => e.source === "ADMIN_ADJUSTMENT"),
    ).toHaveLength(1);

    // A second removal is refused, and takes nothing further.
    const again = await reverseBoothAward(
      at.adminToken,
      at.booth.id,
      String(award.id),
    );
    expect(again.status).toBe(409);
    expect(String(again.data.message ?? "")).toMatch(/already been removed/i);

    const unchanged = await ledger(at.adminToken, "?page=1&limit=50");
    expect(rowsOf(unchanged.data)).toHaveLength(beforeCount + 1);
  });

  test("does NOT give the ticket its allowance back", async () => {
    /*
      FR-186's deliberate omission, and the reason it gets its own scenario:
      "undo" is what the control looks like, and releasing the claim is what an
      implementation reaches for next.

      Reversing points is not a claim that the visitor never played. The booth's
      per-ticket allowance stays spent, so the same ticket is refused by the same
      limit afterwards — the identical 409010 `booth-awards.spec.ts` asserts on a
      booth whose allowance was spent the ordinary way.
    */
    const at = await boothFor("uat-booth-claim", {
      awardLimitMode: "FIXED",
      awardLimit: 1,
      awardPeriod: "LIFETIME",
    });
    const ticketID = await awardOnce(at);

    const listed = await boothAwards(
      at.adminToken,
      at.booth.id,
      "?page=1&limit=20",
    );
    const award = rowsOf(listed.data)[0];
    expect(
      (
        await reverseBoothAward(at.adminToken, at.booth.id, String(award.id))
      ).status,
    ).toBe(200);

    const retry = await awardAtBooth(at.operatorToken, ticketID);
    expect(retry.status).toBe(409);
    expect(retry.data.code).toBe(409010);
  });
});

test.describe("Booth management in a browser", () => {
  /**
   * Spec 026 FR-016a, SC-064. A BLANK TENANT NAME IS REFUSED IN A SENTENCE.
   *
   * The dialog has no client check for the name, so the API decides — and it
   * answered with the sentence in its message and the bare word "required" in
   * the field map. The field map is what lands under the input, so an organiser
   * read "required" where "A name is required." was meant.
   */
  test("a tenant with no name is refused under the name, in a sentence", async ({
    page,
  }) => {
    const seeded = await eventWithIssuedTicket(token, "uat-tenant-blank");
    const admin = await createEventAdmin(token, seeded.event.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/tenants");
    await page.getByRole("button", { name: /add tenant/i }).click();

    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Create", exact: true }).click();

    await expect(
      dialog.locator("label").filter({ hasText: "Tenant name" }).getByRole("alert"),
    ).toHaveText("A name is required.");
  });

  /**
   * Spec 026 FR-019b, SC-064. A BLANK POINTS FIELD NAMES ITSELF, INSIDE THE
   * DIALOG.
   *
   * Switching on "Use Special Points" and leaving the number empty sends
   * `award_override: ""`, which cannot be read as a decimal. The API refused the
   * whole body as "The request body could not be parsed." — naming no field —
   * and the dialog routed that message to the PAGE, under its own backdrop, so
   * the dialog stayed open with nothing in it explaining why.
   */
  test("a booth with special points switched on and no number says which field", async ({
    page,
  }) => {
    const seeded = await eventWithIssuedTicket(token, "uat-booth-blank-pts");
    const admin = await createEventAdmin(token, seeded.event.id);

    await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/booths");
    await page.getByRole("button", { name: /add booth/i }).click();

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/booth name/i).fill("Blank Points Zone");
    await dialog.getByRole("switch", { name: "Use Special Points" }).click();
    await dialog.getByRole("button", { name: "Create", exact: true }).click();

    await expect(dialog).toBeVisible();
    await expect(
      dialog
        .locator("label")
        .filter({ hasText: "Points per Visitor" })
        .getByRole("alert"),
    ).toHaveText("Enter a number, like 1.5.");
  });

  test("an admin reaches a booth's detail page and removes an award", async ({
    page,
  }) => {
    const at = await boothFor("uat-booth-browser", {
      name: "Manjo Zone",
      awardOverride: "250",
    });
    await awardOnce(at);

    // The workspace root is a PREFIX, not a screen — the landing page redirects.
    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/booths");

    /*
      FR-188 forbids three pieces of copy the design carries onto booth screens:
      a title reading "Tenant Management", a description ending "interacting
      with this tenant", and a name field labelled "Tenant Booth".

      Asserted on the SCREEN'S OWN heading and description, not as a global
      absence of the words. The sidebar legitimately carries a "Tenant
      Management" nav link on every admin page, so a page-wide check fails on
      correct markup — and would have gone on failing until someone deleted the
      navigation to satisfy it.
    */
    await expect(
      page.getByRole("heading", { name: "Booth management", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByText("Click a booth to view details, activity, and team access"),
    ).toBeVisible();

    /*
      FR-124, pinned as the COLUMN SET rather than as the absence of a number.

      "No award, no limit, no points" is a statement about what the table has,
      and asserting four exact headers says it once and cannot be satisfied by a
      figure that happens to be missing from one row's data.
    */
    await expect(page.getByRole("columnheader")).toHaveText([
      "Booth",
      "Status",
      "Booth number",
      "Open",
    ]);

    // The LINK, not the bare text: the name appears twice in a row — once in
    // the cell and once as the link's screen-reader name — so several "View"
    // links do not all announce themselves identically.
    await page.getByRole("link", { name: /view manjo zone/i }).click();
    await page.waitForURL(/\/admin\/booths\/[0-9a-f-]+$/);

    // FR-124: the header states the FACT of an override and never its value.
    //
    // Only the FLAG is asserted. A page-wide check for "250" would be wrong as
    // well as brittle — the Activity row below legitimately shows what the
    // award granted, and the requirement is about the header restating a
    // setting it cannot edit, not about the figure appearing nowhere.
    await expect(page.getByText("Custom points")).toBeVisible();

    // The Activity tab is the one open by default.
    await expect(
      page.getByRole("tab", { name: "Activity", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(at.holderEmail)).toBeVisible();

    /*
      The removal goes through ConfirmDestructiveDialog and NOT `window.confirm`.
      Playwright dismisses a native dialog by default and this suite registers no
      handler, so a native confirm would make the guard unexercisable — which is
      the whole reason FR-185 replaced three of them.
    */
    await page
      .getByRole("button", { name: new RegExp(`remove the award`, "i") })
      .first()
      .click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("250");
    await dialog.getByRole("button", { name: /yes, remove it/i }).click();

    await expect(page.getByText(at.holderEmail)).toHaveCount(0);
  });

  test("the status filter puts its choice in the address", async ({ page }) => {
    const at = await boothFor("uat-booth-filter", { name: "Still Running" });
    const off = await createBooth(at.adminToken, { name: "Switched Off" });
    expect(
      (
        await request(`/admin/booths/${off.id}`, {
          method: "PATCH",
          token: at.adminToken,
          body: JSON.stringify({ is_active: false }),
        })
      ).status,
    ).toBe(200);

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/booths");

    // The control draws no visible label; its accessible name is derived from
    // the parameter it owns, which is why this is getByLabel and not a heading.
    await page.getByLabel("Status").click();
    await page.getByRole("option", { name: "Inactive" }).click();

    await expect.poll(() => page.url()).toContain("status=inactive");

    // The LINK, not the bare text: each row carries its booth name twice — once
    // in the cell and once as the View link's screen-reader name — so a text
    // query matches two elements and fails strict mode on correct markup.
    await expect(
      page.getByRole("link", { name: /view switched off/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /view still running/i }),
    ).toHaveCount(0);
  });
});
