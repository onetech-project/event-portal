import { expect, test, type Page } from "@playwright/test";

import { adminLogin, request } from "../support/api";
import { resetDatabase, seedAdmin, ticketIdFor } from "../support/db";
import { clientIdentity } from "../support/env";
import {
  admitHolder,
  awardAtBooth,
  createBooth,
  createBoothUser,
  createEventAdmin,
  createTenant,
  createTenantUser,
  eventWithIssuedTicket,
  recordSale,
  signInAs,
  staffLogin,
  type StaffAccount,
} from "../support/staff";

test.use(clientIdentity("point-settings"));

/**
 * Point Management, driven through the SCREEN and asserted at the AWARD
 * (FR-069, FR-071, FR-187, FR-211 to FR-217).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS: THE TWO HALVES WERE COVERED AND THE JOIN WAS NOT.
 *
 * Before this, every settings change in the acceptance suite went through
 * `setPointSettings` — the API helper — and every scenario asserting an award
 * arranged its configuration that way. So two properties were well covered and
 * one was not covered at all:
 *
 *   - the RULES price correctly (booth-awards.spec.ts, event-admin.spec.ts)
 *   - the SCREEN renders and reports what it was given (the unit tier)
 *   - what the screen SENDS is what the rules then apply  ← nothing asserted it
 *
 * That middle gap is not academic. `ActivityBasePointsCard`'s limit switch was
 * inverted on 2026-09-10 — ON now means "a limit applies" — and its own comment
 * says the hazard out loud: wired the old way round it "renders plausibly while
 * silently giving every non-overriding booth the wrong allowance". The unit
 * tests assert the callback fires with `{ unlimited: false }`; the API tests
 * assert a `null` limit awards without end. Neither can tell you which way the
 * switch is wired, because neither sees both ends.
 *
 * Every scenario here therefore takes the same shape: award or sell FIRST to
 * establish what is in force, change it through the real controls, press Apply
 * Changes, then award or sell AGAIN and assert the figure moved. A screen that
 * stored the opposite of what was chosen passes each half of that and fails the
 * whole.
 *
 * SOCIAL MEDIA IS DELIBERATELY ABSENT. The two social settings are stored and
 * read back (event-admin.spec.ts, "stores the social-media settings"), but
 * nothing awards on them yet — spec 028 owns the submission flow and has not
 * shipped. There is no award to assert a change against, and a scenario that
 * only saved the number would be the storage test that already exists.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  token = await adminLogin();
});

/**
 * The seeded configuration every scenario below starts from, so the baseline
 * assertions say what they are asserting rather than carrying bare numbers.
 *
 * These are COLUMN DEFAULTS (migrations 000021 and 000039), not values a
 * fixture sets — FR-074 gives every event a complete configuration from the
 * moment it exists, and that is the state an admin first opens this screen on.
 */
const SEEDED = {
  boothAward: "10",
  /** One award per ticket per booth, and the period never resets. */
  awardLimit: 1,
} as const;

/** 409010 — this booth's allowance for this ticket is spent (FR-100). */
const AWARD_LIMIT_REACHED = 409010;

/**
 * An event with an admin, a booth, a game master and one ADMITTED holder.
 *
 * Admitted rather than merely issued: FR-170 makes passing the gate the
 * precondition for earning anything, so a scenario that skipped it would be
 * asserting the gate's refusal while believing it was asserting an award.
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
  const ticketID = await ticketIdFor(seeded.ticketCode);

  return { ...seeded, admin, adminToken, booth, operatorToken, ticketID };
}

/** The same, with a tenant and a cashier instead of a booth. */
async function tillFor(slug: string) {
  const seeded = await eventWithIssuedTicket(token, slug);
  const admin = await createEventAdmin(token, seeded.event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  await admitHolder(adminToken, seeded.ticketCode);

  const tenant = await createTenant(adminToken);
  const cashier = await createTenantUser(adminToken, tenant.id);
  const cashierToken = await staffLogin(cashier.username, cashier.password);

  return { ...seeded, admin, adminToken, tenant, cashierToken };
}

/** Signs the event Admin in and opens Point Management. */
async function openPointManagement(page: Page, admin: StaffAccount) {
  // The workspace root is a PREFIX, not a screen — the landing page redirects.
  await signInAs(page, admin, "/admin", /\/admin\/leaderboard/);
  await page.goto("/admin/point-settings");

  await expect(
    page.getByRole("heading", { name: "Point Management", level: 1 }),
  ).toBeVisible();

  /*
    THE SAVE CARD'S ABSENCE IS INFORMATION (FR-217), and this is where that is
    checked in a browser.

    It never unmounts — `aria-hidden` is what takes it away, so the exit has
    something to animate — and `getByRole` skips a hidden subtree in Playwright
    for the same reason it does in Testing Library. So this assertion means what
    it meant when the card really was conditional: a reader arriving at a screen
    they have not touched is told nothing is pending.
  */
  await expect(applyButton(page)).toHaveCount(0);
}

const applyButton = (page: Page) =>
  page.getByRole("button", { name: "Apply Changes" });

/**
 * The tenant card's OPEN tab panel, and every rule query has to go through it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Both panels render the SAME editor — it branches on `rule.mode` itself — and
 * Base UI keeps a panel mounted once it has been visited. So the moment a
 * scenario clicks the other tab there are two copies of every control in the
 * DOM, and `getByText`/`getByLabel` match hidden elements: an unscoped query
 * resolves to two and fails strict mode on correct markup.
 *
 * `getByRole` is most of what tells them apart, because the inactive panel is
 * `hidden` and therefore not in the accessibility tree.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BUT IT IS NOT ENOUGH ON ITS OWN, AND THE NAME IS NOT OPTIONAL.
 *
 * Immediately after a tab is CLICKED both panels are in the tree — the one
 * being left has not been hidden yet — so a bare `getByRole("tabpanel")`
 * resolves to two. Playwright does not retry a strict mode violation the way it
 * retries a mismatch, so the assertion fails outright on a page that settles
 * correctly a moment later, and the captured snapshot shows the single panel
 * that makes the error look impossible.
 *
 * Naming the panel makes the query say which mode it means, which is what the
 * caller meant anyway.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const activePanel = (page: Page, mode: "Conditions" | "Multiply") =>
  page.getByRole("tabpanel", { name: mode });

/**
 * Picks a rule's comparison from the design system's `Select` (FR-220).
 *
 * `selectOption` is NOT usable here and its failure is misleading, which is why
 * this exists as a named helper rather than two inline clicks. The operator was
 * a native `<select>` until FR-220; against a Base UI trigger `selectOption`
 * fails as a LOCATOR error — "element is not a <select>" — which reads like a
 * missing control rather than a changed one.
 *
 * The option list is PORTALLED to the body, so it is outside the tab panel the
 * trigger sits in: the trigger is found within `panel`, the option on `page`.
 */
async function chooseOperator(
  page: Page,
  panel: ReturnType<typeof activePanel>,
  row: number,
  label: string,
) {
  const trigger = panel.getByLabel(`Rule ${row} operator`);
  await trigger.click();

  /*
    ───────────────────────────────────────────────────────────────────────────
    THE OPTION IS TAKEN FROM THE LISTBOX THIS TRIGGER OWNS, AND ONLY THAT ONE.

    Every rule gets its own `Select`, each offering the same five labels, and a
    popup that has been opened once STAYS IN THE DOCUMENT after it closes. From
    rule 2 onward there are therefore two copies of "Greater Than" on the page:
    the live one, and rule 1's in a popup marked `data-closed`.

    A page-wide `getByRole("option")` picks between them by luck. Read out of a
    failing run's trace, the DOM at that moment held two portals and two
    `select-content` popups — `base-ui-_r_0_-list` (closed, rule 1's) and
    `base-ui-_r_7_-list` (open, rule 2's) — and the click had latched onto an
    option carrying `aria-selected="false"`, which the open popup's freshly
    defaulted "Greater Than" never has.

    FILTERING BY VISIBILITY DOES NOT FIX IT, and the reason is worth keeping:
    the closed popup fades out through `data-closed:fade-out-0`, and to
    Playwright an element at `opacity: 0` is still VISIBLE — its check is a
    non-empty box plus `visibility`, and opacity is neither. So the dying popup
    satisfies `visible: true` for as long as it is still laid out, and the click
    then waits fifteen seconds for a box that is on its way out. It failed that
    way intermittently: once in a full run, having passed a scoped one.

    `aria-controls` is the unambiguous link, and Base UI sets it only while the
    trigger is expanded — hence the wait, which also guarantees the popup exists
    before anything is read off it. Scoping to `panel` could never have worked:
    the list is PORTALLED to the body, outside the panel the trigger sits in.
    ───────────────────────────────────────────────────────────────────────────
  */
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const listbox = await trigger.getAttribute("aria-controls");

  // NOT `exact`. Playwright matches an accessible name as a case-insensitive
  // SUBSTRING by default, and the option's name leads with the comparison glyph
  // — "≥ Greater or Equal" — so an exact match against the words alone finds
  // nothing. The five labels do not overlap, so a substring is unambiguous.
  //
  // An ATTRIBUTE selector rather than `#id`: the generated ids carry underscores
  // and the odd shape of React's `useId`, which a CSS id selector would have to
  // escape.
  await page
    .locator(`[id="${listbox}"]`)
    .getByRole("option", { name: label })
    .click();
}

/**
 * The live confirmation toast. Dismissed ones linger in the DOM, hence the
 * `data-removed` exclusion — the same locator `gate-keeper.spec.ts` uses.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CONFIRMATION IS A TOAST, AND ITS TWO HALVES ARE SEPARATE ELEMENTS.
 *
 * It used to be an in-page `StatusAlert` reading "Saved. New awards follow
 * these values; awards already granted are unchanged." — one text node, with
 * the full stop in it — and this file matched that sentence as a person reads
 * it. The console then moved its confirmations to toasts, and
 * `toast.success("Saved", { description: … })` renders the title and the
 * description as SIBLINGS: the toast's own text is "SavedNew awards follow
 * these values…", with nothing between them. No element on the page contains
 * the sentence any more, so the old `getByText` could not match however long it
 * waited — and it timed out on a save that had already succeeded, which is the
 * confusing part: the Apply card was gone from the failure snapshot.
 *
 * Match the toast, and assert the two halves AGAINST it rather than against
 * each other.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const confirmationToast = (page: Page) =>
  page
    .locator('[data-sonner-toast]:not([data-removed="true"])')
    .filter({ hasText: /New awards follow these values/ });

/**
 * Commits the form and waits until the save has actually landed.
 *
 * Both waits matter. The confirmation says the server answered; the card
 * LEAVING says the form re-seeded from what came back, which is the moment the
 * screen and the configuration agree. Awarding between those two would race the
 * save it is meant to be testing.
 */
async function applyChanges(page: Page) {
  /*
    A PREVIOUS SAVE'S TOAST WOULD ANSWER FOR THIS ONE.

    Sonner holds a toast for four seconds, and the scenario that applies twice
    does an award, a switch and a fill between the two — well inside that. Left
    on screen, the older toast either resolves alongside the new one and fails
    strict mode on a correct page, or is matched INSTEAD of it and reports a
    save that has not happened yet. Clear the screen first, so what this waits
    for can only be the toast this click raised.
  */
  await dismissToasts(page);

  await applyButton(page).click();

  const confirmation = confirmationToast(page);
  // EXACTLY one. Two would mean the dismissal above missed something, and the
  // assertions below could then be answered by the PREVIOUS save's toast — the
  // failure mode this helper exists to rule out. It also fails loudly instead
  // of resolving two elements and dying of a strict-mode violation.
  await expect(confirmation).toHaveCount(1);
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText("Saved");
  await expect(applyButton(page)).toHaveCount(0);
}

/**
 * Closes whatever toasts are on screen and waits until they are gone.
 *
 * Best-effort per button — a toast that dismisses itself mid-loop takes its
 * close button with it, and that race is not a failure. The count assertion
 * afterwards is what actually decides, and it costs nothing when there was
 * nothing to close.
 */
async function dismissToasts(page: Page) {
  const toasts = page.locator('[data-sonner-toast]:not([data-removed="true"])');
  for (const close of await toasts.getByLabel("Close toast").all()) {
    await close.click({ timeout: 2_000 }).catch(() => undefined);
  }
  await expect(toasts).toHaveCount(0);
}

test.describe("The booth award an admin types is the one a game master grants", () => {
  /**
   * Spec 026 FR-019b, SC-064. A DECIMAL IN A WHOLE-NUMBER SETTING IS REFUSED
   * UNDER THAT SETTING, BEFORE ANYTHING IS SENT.
   *
   * The screen's own check allowed two decimal places for every figure, and the
   * daily upload limit is a whole number on the server. "2.5" passed the screen,
   * failed to decode, and the admin read "The request body could not be parsed."
   * at the top of a long form, nowhere near the box or the Apply button.
   */
  test("a decimal daily upload limit is refused under that limit", async ({
    page,
  }) => {
    const at = await tillFor("uat-ps-decimal-limit");
    await openPointManagement(page, at.admin);

    await page.getByLabel("Daily upload limit").fill("2.5");

    await expect(
      page.getByRole("alert").filter({ hasText: /daily upload limit/i }),
    ).toHaveText("Enter the daily upload limit as a whole number.");
  });

  test("changing Standard Check-in changes what the next scan awards", async ({
    page,
  }) => {
    /*
      The booth carries its OWN unlimited allowance and no award override, so
      the only thing this scenario can change is the event-level figure. That
      separation is deliberate: the seeded limit is 1 per lifetime, and a booth
      inheriting it could only ever be awarded once — the "before" and "after"
      awards would be a limit test wearing an award test's assertions.
    */
    const at = await boothFor("uat-points-award", {
      awardLimitMode: "UNLIMITED",
    });

    const before = await awardAtBooth(at.operatorToken, at.ticketID);
    expect(before.status).toBe(200);
    expect(
      before.data.points_awarded,
      "the seeded event default is what an inheriting booth grants",
    ).toBe(SEEDED.boothAward);

    await openPointManagement(page, at.admin);

    // `getByLabel`, not the chip: `PTS` is `aria-hidden` and three controls on
    // this screen would announce themselves identically without their labels.
    await page.getByLabel("Standard check-in points").fill("33");
    await applyChanges(page);

    const after = await awardAtBooth(at.operatorToken, at.ticketID);

    expect(after.status).toBe(200);
    expect(after.data.points_awarded).toBe("33");
  });

  test("the limit switch decides whether there IS a limit, in both directions", async ({
    page,
  }) => {
    /*
      ─────────────────────────────────────────────────────────────────────────
      THE INVERTED-SWITCH SCENARIO, AND THE REASON THIS FILE WAS WRITTEN.

      "Limit scans per visitor" reads as a limit APPLYING: ON stores a number,
      OFF stores `null`. Wired the other way round the screen still renders
      correctly, still reports the right thing to its unit tests, and hands
      every non-overriding booth the opposite allowance.

      Only a chain that flips it BOTH WAYS catches that. A switch stuck on
      `null` passes the OFF half; one stuck on a number passes the ON half.

      The arithmetic, since the counter carries across the whole scenario:

        award 1  200  count 1        the seeded limit of 1 is in force
        award 2  409                 and refuses, which is the baseline
        switch OFF, apply            the limit becomes null
        award 3  200  count 2        which is the only reason this can land
        switch ON with 3, apply      the limit becomes exactly 3
        award 4  200  count 3        2 < 3
        award 5  409                 3 < 3 is false

      The last two are what pin the NUMBER rather than merely its presence: a
      screen that stored any limit at all would refuse at award 4.
      ─────────────────────────────────────────────────────────────────────────
    */
    const at = await boothFor("uat-points-limit");

    expect((await awardAtBooth(at.operatorToken, at.ticketID)).status).toBe(200);

    const spent = await awardAtBooth(at.operatorToken, at.ticketID);
    expect(spent.status, `the seeded limit is ${SEEDED.awardLimit}`).toBe(409);
    expect(spent.data.code ?? 0).toBe(AWARD_LIMIT_REACHED);

    await openPointManagement(page, at.admin);

    const limitSwitch = page.getByRole("switch", {
      name: "Limit scans per visitor",
    });
    await expect(limitSwitch).toBeChecked();

    // ── OFF: the number and the period go with it, they are not merely dimmed.
    await limitSwitch.click();
    await expect(page.getByLabel("Visit limit")).toHaveCount(0);
    await expect(page.getByLabel("Resets")).toHaveCount(0);
    await applyChanges(page);

    expect(
      (await awardAtBooth(at.operatorToken, at.ticketID)).status,
      "the switch is off, so nothing should refuse this",
    ).toBe(200);

    // ── ON again. The box comes back EMPTY, not seeded with a number nobody
    // chose, so the form is not yet sendable — FR-071's three states must not
    // share an encoding, and "unlimited" must not be reachable by leaving a
    // box blank.
    await limitSwitch.click();
    await expect(page.getByLabel("Visit limit")).toHaveValue("");
    await expect(applyButton(page)).toBeDisabled();

    await page.getByLabel("Visit limit").fill("3");
    await applyChanges(page);

    expect(
      (await awardAtBooth(at.operatorToken, at.ticketID)).status,
      "two awards used, three allowed",
    ).toBe(200);

    const refused = await awardAtBooth(at.operatorToken, at.ticketID);
    expect(refused.status, "three used, three allowed").toBe(409);
    expect(refused.data.code ?? 0).toBe(AWARD_LIMIT_REACHED);
  });
});

test.describe("The tenant rule an admin types is the one a sale is priced by", () => {
  test("changing the multiply values changes what the till credits", async ({
    page,
  }) => {
    const till = await tillFor("uat-points-multiply");

    const before = await recordSale(till.cashierToken, till.ticketCode, "50000");
    expect(before.status).toBe(200);
    // Rp 50.000 over the seeded Rp 10.000 step is five whole steps at 10 each.
    expect(before.data.points_awarded).toBe("50");

    await openPointManagement(page, till.admin);

    /*
      MULTIPLY is the seeded mode, so its tab is the one already open. Asserted
      rather than assumed: the tab is bound to `tenant_rule.mode`, which is
      saved configuration and not a view preference, so a tab holding its own
      selection would let the visible editor and the document being saved
      disagree.
    */
    await expect(page.getByRole("tab", { name: "Multiply" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    const panel = activePanel(page, "Multiply");
    await panel.getByLabel("Multiply amount").fill("25000");
    await panel.getByLabel("Multiply points").fill("5");
    await applyChanges(page);

    const after = await recordSale(till.cashierToken, till.ticketCode, "50000");
    expect(after.status).toBe(200);
    expect(after.data.points_awarded).toBe("10");

    /*
      AND THE REMAINDER IS DISCARDED, at the step the admin just typed.

      One rupiah short of the second step earns one step's points. This is the
      clarification the whole mode was specified from — 15.000 against a 10.000
      step earns 10, not 15 — re-asserted against a step chosen on the screen
      rather than the seeded one, so a rounding rule accidentally hard-coded to
      the default step could not pass.
    */
    const short = await recordSale(till.cashierToken, till.ticketCode, "49999");
    expect(short.status).toBe(200);
    expect(short.data.points_awarded).toBe("5");
  });

  test("switching to Conditions and adding rules re-prices the same sale", async ({
    page,
  }) => {
    const till = await tillFor("uat-points-conditions");

    const before = await recordSale(till.cashierToken, till.ticketCode, "150000");
    expect(before.status).toBe(200);
    // Fifteen whole steps of the seeded rule, at 10 points each.
    expect(before.data.points_awarded).toBe("150");

    await openPointManagement(page, till.admin);

    await page.getByRole("tab", { name: "Conditions" }).click();
    const panel = activePanel(page, "Conditions");

    // The seeded document carries no rules. The HEADER stands and the message
    // sits beneath it, rather than the message replacing the table — an empty
    // list is a valid configuration (FR-214), not a load that failed.
    await expect(panel.getByText(/No rules available/)).toBeVisible();

    await panel.getByRole("button", { name: "Add Rule" }).click();
    await chooseOperator(page, panel, 1, "Greater or Equal");
    await panel.getByLabel("Rule 1 transaction value").fill("100.000");
    await panel.getByLabel("Rule 1 reward points").fill("500");

    await panel.getByRole("button", { name: "Add Rule" }).click();
    await chooseOperator(page, panel, 2, "Greater Than");
    await panel.getByLabel("Rule 2 transaction value").fill("20000");
    await panel.getByLabel("Rule 2 reward points").fill("20");

    /*
      THE TWO THRESHOLDS ARE TYPED DIFFERENTLY ON PURPOSE (FR-220).

      Rule 1 is typed WITH the thousands grouping an admin reads, rule 2
      without. Both must reach the wire as plain digits — the field strips the
      dot on the way out — and the awards below are what prove it: a stored
      `"100.000"` would be unmarshalled by `decimal.NewFromString` as ONE
      HUNDRED, so rule 1 would match every sale here and both assertions would
      come back `500`.
    */
    await expect(panel.getByLabel("Rule 1 transaction value")).toHaveValue(
      "100.000",
    );
    await expect(panel.getByLabel("Rule 2 transaction value")).toHaveValue(
      "20.000",
    );

    await applyChanges(page);

    /*
      THE HIGHEST MATCH WINS, NOT THE FIRST AND NOT THE SUM (FR-213).

      Rp 150.000 matches both rules. 500 is the answer; 20 would mean the rows
      are read top-down, and 520 would mean they accumulate. Both of those are
      plausible implementations that price this exact sale differently, which
      is why the sale is chosen to match more than one rule.
    */
    /*
      READ THE STORED DOCUMENT BACK, before asserting on any award (FR-220).

      The awards below already prove this indirectly — a stored `"100.000"`
      would decode as ONE HUNDRED, so rule 1 would match the Rp50.000 sale and
      both assertions would come back `500`. But a wrong award is ambiguous
      between "the grouping leaked" and "the pricing is wrong", and those are
      repaired in different files. This says which.
    */
    const stored = await request("/admin/point-settings", {
      token: till.adminToken,
    });
    expect(stored.status).toBe(200);
    const rules = (stored.data as { tenant_rule: { conditions: { amount: string }[] } })
      .tenant_rule.conditions;
    expect(rules.map((r) => r.amount)).toEqual(["100000", "20000"]);

    const high = await recordSale(till.cashierToken, till.ticketCode, "150000");
    expect(high.status).toBe(200);
    expect(high.data.points_awarded).toBe("500");

    // And a sale matching only the second earns the second's reward, so the
    // figure above is not simply "whichever rule was typed first".
    const low = await recordSale(till.cashierToken, till.ticketCode, "50000");
    expect(low.status).toBe(200);
    expect(low.data.points_awarded).toBe("20");
  });
});

test.describe("A booth's own override is set through its Edit dialog", () => {
  test("the dialog's two switches decide the award and the allowance", async ({
    page,
  }) => {
    /*
      The dialog expresses FR-071's three states with two switches:

        Use Special Points OFF             -> INHERIT
        ON, Visitor Limit OFF              -> UNLIMITED
        ON, Visitor Limit ON               -> FIXED, with a number and a period

      This drives the middle one, which is the state with no number anywhere on
      the form — so nothing about the request can be read off a filled box, and
      a dialog that sent INHERIT or FIXED instead would be caught by the award
      rather than by the dialog closing.
    */
    const at = await boothFor("uat-points-override", { name: "Ring Toss" });

    const before = await awardAtBooth(at.operatorToken, at.ticketID);
    expect(before.status).toBe(200);
    expect(before.data.points_awarded).toBe(SEEDED.boothAward);

    await signInAs(page, at.admin, "/admin", /\/admin\/leaderboard/);
    await page.goto("/admin/booths");

    // The LINK, not the bare name: a row carries its booth name twice, once in
    // the cell and once as the link's accessible name.
    await page.getByRole("link", { name: /view ring toss/i }).click();
    await page.waitForURL(/\/admin\/booths\/[0-9a-f-]+$/);

    // FR-124: the header states the FACT of an override. There is none yet.
    await expect(page.getByText("Custom points")).toHaveCount(0);

    await page.getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Everything below the switch is HIDDEN while the booth inherits — a booth
    // that follows the event has nothing to state, and a greyed-out number
    // reads as "in force but locked" where an absent one cannot be misread.
    await expect(dialog.getByRole("textbox", { name: /^point/i })).toHaveCount(0);

    await dialog.getByRole("switch", { name: "Use Special Points" }).click();
    await dialog.getByRole("textbox", { name: /^point/i }).fill("77");

    // OFF is UNLIMITED here, and it is already off on a booth that has never
    // carried a FIXED limit. Asserted rather than clicked: clicking it would
    // silently pass if the initial state were wrong.
    await expect(
      dialog.getByRole("switch", { name: "Visitor Limit & Reset Period" }),
    ).not.toBeChecked();

    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Custom points")).toBeVisible();

    const after = await awardAtBooth(at.operatorToken, at.ticketID);

    expect(
      after.status,
      "the second award only lands because the dialog stored UNLIMITED",
    ).toBe(200);
    expect(after.data.points_awarded).toBe("77");
  });
});
