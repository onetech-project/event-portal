/**
 * Page objects for the guest purchase journey, written against what the UI
 * actually exposes to a screen reader: labels, roles and accessible names.
 *
 * The app has almost no test ids, and that is fine — driving it by accessible
 * name means a change that breaks these selectors is usually a change that
 * broke accessibility too, which is a signal worth having rather than routing
 * around with brittle CSS paths.
 */

import { expect, type Locator, type Page } from "@playwright/test";

import { toasts } from "./toast";

/** One holder's details. The first form is the buyer (Constitution 3.0.0). */
export type Holder = {
  name: string;
  email: string;
  phone: string;
  /** "Male" | "Female" — the human label the select renders. */
  gender: "Male" | "Female";
  /** DD/MM/YYYY, as the input expects. */
  dob: string;
};

export const defaultHolder: Holder = {
  name: "Budi Santoso",
  // Local part deliberately longer than four characters. At four or fewer the
  // email mask renders identically under the old and new FR-033 rules, so an
  // assertion on the masked address could never be red (research R-037).
  email: "budisantoso@example.com",
  phone: "081234567890",
  gender: "Male",
  dob: "15/08/1995",
};

/**
 * The event detail's tabs (spec 027 FR-230), in FR-230's order.
 *
 * ───────────────────────────────────────────────────────────────────────────
 * `inventory`, `brand` AND `prefix` ARE RETIRED, AND A STALE ONE FAILS SILENTLY.
 *
 * FR-256 split `inventory` into `tickets` and `packages`; FR-253 merged `brand`
 * and `prefix` into `others`. `resolveEventTab` falls back to the DEFAULT tab
 * for a value it does not know rather than erroring — deliberately, so a stale
 * bookmark still lands somewhere usable.
 *
 * The cost lands here: `?tab=inventory` opens EVENT DETAILS, and a scenario
 * looking for the ticket rows times out on a page that never had them. Worse,
 * one asserting a row is ABSENT passes on the empty page for the wrong reason.
 * Both happened across 14 scenarios on 2026-09-12. Keeping this union in step
 * with `lib/event-detail/tabs.ts` is what turns that into a type error.
 * ───────────────────────────────────────────────────────────────────────────
 */
export type EventDetailTab =
  | "edit"
  | "content"
  | "social"
  | "tickets"
  | "packages"
  | "fees"
  | "others";

export class GuestJourney {
  constructor(private readonly page: Page) {}

  // --- Spec 024: the guest chrome ---------------------------------------------
  //
  // The social marks are icon-only with an aria-label, so there is no text in
  // the footer to match on. A regex over the footer's text would pass against a
  // footer rendering NOTHING, which is exactly the false green the suite's
  // "assert on exact labels" rule exists to prevent. These locate by exact
  // accessible name.

  /** One social mark in the footer, by its platform's exact name. */
  socialMark(platformName: string) {
    return this.page.getByRole("contentinfo").getByRole("link", { name: platformName, exact: true });
  }

  /** Every social mark currently in the footer. */
  socialMarks() {
    return this.page.getByRole("contentinfo").getByRole("link");
  }

  /**
   * The header's Help link. Its accessible name is just its visible text —
   * the WhatsApp glyph is aria-hidden — so all three FR-020 destinations are
   * asserted through its href, never through anything visible.
   */
  helpLink() {
    return this.page.getByRole("banner").getByRole("link", { name: /help/i });
  }

  /** The public catalogue. */
  async openCatalogue(): Promise<void> {
    await this.page.goto("/events");
  }

  async openEvent(slug: string): Promise<void> {
    await this.page.goto(`/events/${slug}`);
  }

  /** Detail page → ticket selection. */
  async goToTicketSelection(): Promise<void> {
    await this.page.getByRole("link", { name: /buy tickets/i }).click();
    await this.page.waitForURL(/\/tickets$/);
  }

  async openTicketSelection(slug: string): Promise<void> {
    await this.page.goto(`/events/${slug}/tickets`);
  }

  /**
   * Bumps a ticket's quantity using the stepper's accessible controls, which is
   * how a keyboard user would do it.
   */
  async selectQuantity(ticketName: string, quantity: number): Promise<void> {
    // The row starts collapsed behind an "Add <name>" control and only becomes a
    // stepper once the first one is added.
    //
    // Waiting explicitly rather than probing isVisible() matters: on a cold
    // `next dev` the row can still be hydrating, and a probe would quietly
    // report "not visible", skip the click, and leave the stepper that never
    // appears to time out fifteen seconds later with a misleading message.
    const add = this.page.getByRole("button", { name: `Add ${ticketName}` });
    await expect(add).toBeVisible();

    // The counter is an aria-live <span>, not an input, so its text is the
    // assertion — and reading it after each click keeps the loop from racing
    // ahead of React's re-render.
    const stepper = this.page.getByLabel(`Quantity for ${ticketName}`);

    /*
      CLICKED UNTIL IT TAKES, because the first press can land before hydration.

      The row is server-rendered, so "Add" is visible and clickable the moment
      the HTML and CSS have painted — but its handler only exists once React has
      hydrated, and a press before that does nothing at all: React does not
      replay a click that arrived before it was listening. On a cold server the
      JS chunks arrive late enough for the first scenario of a run to hit this
      (measured 2026-11-11: "an expired payment returns the seats to the pool"
      failed with the stepper never appearing, and passed every warm re-run).
      Reproduced deterministically by holding the JS chunks while letting the
      CSS through — the single click failed exactly as the real run did.

      SAFE TO REPEAT: "Add" sets the quantity to 1 (`onChange(1)`), it does not
      increment, so a press that DID take followed by another cannot make 2. And
      once it takes the button is replaced by the stepper, so the loop stops
      clicking.
    */
    await expect(async () => {
      if (await add.isVisible()) await add.click();
      await expect(stepper).toHaveText("1", { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });

    const increase = this.page.getByRole("button", { name: `Increase ${ticketName}` });
    for (let i = 1; i < quantity; i++) {
      await increase.click();
      await expect(stepper).toHaveText(String(i + 1));
    }
  }

  /**
   * Adjusts an already-selected row to an exact quantity, in either direction.
   *
   * Unlike selectQuantity this assumes the stepper is already showing, which is
   * what makes it the right helper for a guest correcting a refused selection
   * rather than building a new one.
   */
  async setQuantity(ticketName: string, quantity: number): Promise<void> {
    const stepper = this.page.getByLabel(`Quantity for ${ticketName}`);
    await expect(stepper).toBeVisible();

    const increase = this.page.getByRole("button", { name: `Increase ${ticketName}` });
    const decrease = this.page.getByRole("button", { name: `Decrease ${ticketName}` });

    // Read between clicks rather than computing a click count up front: the
    // counter is the source of truth, and stepping to it cannot drift.
    for (let guard = 0; guard < 20; guard++) {
      const current = Number((await stepper.textContent()) ?? "0");
      if (current === quantity) return;
      await (current < quantity ? increase : decrease).click();
      await expect(stepper).toHaveText(String(current < quantity ? current + 1 : current - 1));
    }

    throw new Error(`could not step ${ticketName} to ${quantity}`);
  }

  /**
   * Why the availability gate refused the selection (spec 013).
   *
   * A TOAST since 2026-09-24 (spec 026 FR-016b, amended): the panel it used to
   * render above Buy Ticket pushed the button down under the guest's pointer.
   * The selection panel raises ONE toast under one id, so a second refusal
   * replaces the first and this matches exactly one — which is what lets a
   * scenario still count "once, not once per broken line" from its text.
   */
  refusals() {
    return toasts(this.page);
  }

  /**
   * Presses "Buy Ticket" and waits for the availability check it fires to
   * settle (spec 013).
   *
   * The button does not open the terms itself. It asks the server whether this
   * exact selection can still be bought, and only a clean answer opens the
   * gate — so a caller expecting the dialog must wait for the round trip, and a
   * caller expecting a refusal has somewhere to assert instead.
   *
   * This only presses. Waiting belongs to the caller's assertion — `toBeVisible`
   * on the dialog, or `toContainText` on the refusal — both of which retry, so
   * they absorb the round trip without a sleep. Waiting here instead would have
   * to re-find the button, and an open Radix dialog marks the page behind it
   * `aria-hidden`, so by role it is no longer there to find.
   */
  async buyTicket(): Promise<void> {
    const button = this.page.getByRole("button", { name: /buy ticket/i });
    await expect(button).toBeEnabled();
    await button.click();
  }

  /**
   * The full gate: press Buy Ticket, pass the availability check, agree to the
   * terms. Agreement is what books the order, so this is the moment quota is
   * actually taken.
   */
  async agreeToTermsAndBook(): Promise<string> {
    await this.buyTicket();

    const dialog = this.page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Spec 022 FR-048a (2026-08-26): this helper takes the MANUAL route.
    //
    // Most fixtures seed a one-paragraph document, and since FR-014d was reversed
    // such a document does not overflow its reading area and never ticks itself —
    // manual is the only route it offers. Scrolling here would wait on an Agree
    // button that never appears and time out.
    //
    // Deliberately NOT scroll-then-fall-back: a helper that tries both cannot tell
    // a working automatic tick from a deleted one, which is the failure Principle
    // VIII exists to prevent. The scroll route is asserted separately and against
    // a genuinely long document, in guest-purchase.spec.ts.
    await dialog.getByRole("checkbox").click();
    await dialog.getByRole("button", { name: /^agree$/i }).click();

    // Booking + agreement are two calls; the dialog closes and the app lands on
    // the holder-forms step, whose URL carries the order number.
    await this.page.waitForURL(/\/orders\/[^/]+$/, { timeout: 30_000 });
    return this.orderNumberFromUrl();
  }

  /**
   * Ticks the agreement box and presses Agree on an ALREADY-OPEN terms dialog,
   * expecting booking to refuse rather than navigate (spec 013 FR-013a).
   *
   * A sibling of `agreeToTermsAndBook` rather than a flag on it: that one blocks
   * on `waitForURL`, and a refused booking never produces the URL it waits for.
   * It also has a long tail of happy-path callers that must not be disturbed.
   *
   * Deliberately does NOT press Buy Ticket. The caller owns the gap between the
   * passing check and this press, because that gap is where the race under test
   * happens. Pressing it here would also fail outright: an open dialog marks the
   * page behind it `aria-hidden`, so the button is no longer there to find.
   *
   * Presses only. The assertion belongs to the caller — what a refusal looks
   * like is exactly what the amendment changed.
   */
  async agreeExpectingRefusal(): Promise<void> {
    const dialog = this.page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // The manual route, for the same reason as agreeToTermsAndBook (FR-048a).
    await dialog.getByRole("checkbox").click();
    await dialog.getByRole("button", { name: /^agree$/i }).click();
  }

  /**
   * Scrolls the open Terms & Conditions to the bottom and waits for the gate to
   * open (spec 022 FR-014b).
   *
   * Scrolls the region rather than pressing End, because the two are different
   * assertions: this one is "the guest read it", and pressing keys is what the
   * keyboard-only scenario tests deliberately and separately.
   *
   * REQUIRES a document long enough to overflow its reading area. Since FR-014d
   * was reversed (2026-08-26) a short document never ticks the box at all, so
   * against one this helper scrolls nothing, waits on an Agree button that never
   * appears, and times out after 15 seconds. Every caller seeds `longTermsHtml()`
   * or `putLongTerms()`; that is a precondition, not a coincidence.
   *
   * The shared journey helpers no longer call this — they tick the checkbox
   * (FR-048a). It survives for the scenarios whose actual subject is the scroll
   * route.
   */
  async readTermsToTheEnd(): Promise<void> {
    const dialog = this.page.getByRole("dialog");
    const region = dialog.getByRole("region", { name: /terms and conditions/i });
    await expect(region).toBeVisible();

    // Scroll, then let the observer fire. Repeated because a document whose
    // images or fonts settle late can grow after the first scroll, leaving the
    // sentinel just out of view.
    await expect(async () => {
      await region.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
      await expect(dialog.getByRole("button", { name: /^agree$/i })).toBeVisible({
        timeout: 1_000,
      });
    }).toPass({ timeout: 15_000 });
  }

  orderNumberFromUrl(): string {
    const match = this.page.url().match(/\/orders\/([^/?#]+)/);
    if (!match) throw new Error(`no order number in URL: ${this.page.url()}`);
    return decodeURIComponent(match[1]);
  }

  /** Fills the nth holder form (0-based). Form 0 is the buyer. */
  async fillHolder(index: number, holder: Holder): Promise<void> {
    const form = this.page.getByRole("form", { name: /visitor registration/i });

    await form.getByLabel(/full name/i).nth(index).fill(holder.name);
    await form.getByLabel(/email address/i).nth(index).fill(holder.email);
    await form.getByLabel(/phone number/i).nth(index).fill(holder.phone);
    await form.getByPlaceholder("DD/MM/YYYY").nth(index).fill(holder.dob);

    // A custom select rendered in a portal, so the options are NOT inside the
    // form — they must be located from the page.
    //
    // exact:true is load-bearing: Playwright's name matching is substring by
    // default, and "Male" matches "Female" too.
    await this.page.getByRole("combobox", { name: "Gender" }).nth(index).click();
    const listbox = this.page.getByRole("listbox");
    await listbox.getByRole("option", { name: holder.gender, exact: true }).click();
    await expect(listbox).toBeHidden();
  }

  /**
   * Submits the forms and starts payment. This is the call that reaches the
   * gateway, so it is where the stub earns its keep.
   */
  async payWithQris(): Promise<void> {
    // "Pay with QRIS" is the (sr-only, pre-checked) payment-method radio, not
    // the action. The action is the submit inside the continue gate, whose
    // wrapper catches the click and surfaces field errors while the form is
    // still invalid.
    const submit = this.page.getByRole("button", { name: /continue to payment/i });
    await expect(submit).toBeEnabled();
    await submit.click();

    await this.page.waitForURL(/\/checkout$/, { timeout: 30_000 });
  }

  /** The QR screen, waiting on the provider. */
  async expectAwaitingPayment(): Promise<void> {
    await expect(this.page.getByText(/waiting for payment/i)).toBeVisible();
    await this.expectQrisFrameContents();
  }

  /**
   * The Scan to Pay card carries what the design draws and nothing else
   * (spec 020, contracts/ui.md).
   *
   * Asserted two ways because the two profiles can supply different things.
   *
   * The sentinels are the strong pin, and they only work locally: the runner
   * hands the frontend the five retired values (playwright.config.ts), so
   * before spec 020 the frame printed them and this method failed naming them.
   * A deployment cannot be made to export those, so under the uat profile the
   * sentinel half passes vacuously.
   *
   * The label half is what still bites there. `NMID`, `Dicetak oleh` and
   * `Versi Cetak` are the literal captions the frame used to print beside the
   * real values, so they catch a reintroduction in an environment carrying
   * genuine merchant configuration, which is the only kind a deployment has.
   */
  async expectQrisFrameContents(): Promise<void> {
    // Located by its text rather than by heading role, deliberately: the role
    // only holds AFTER spec 020 (the title used to be a styled div), and a
    // locator that cannot resolve against the old markup would fail this method
    // on a timeout instead of on the thing it exists to catch. The absences are
    // asserted before the positives for the same reason — the first failure a
    // reader sees should name the field that came back.
    const card = this.page
      .getByText("Scan to Pay", { exact: true })
      .locator("xpath=ancestor::*[@data-slot='card'][1]");
    await expect(card).toBeVisible();

    const text = (await card.textContent()) ?? "";

    // Absent: the five the runner is actively trying to make it print.
    for (const sentinel of [
      "E2E-MERCHANT-MUST-NOT-RENDER",
      "E2E-NMID-MUST-NOT-RENDER",
      "E2E-TERMINAL-MUST-NOT-RENDER",
      "E2E-ACQUIRER-MUST-NOT-RENDER",
      "E2E-VERSION-MUST-NOT-RENDER",
    ]) {
      expect(text, `payment card still renders ${sentinel}`).not.toContain(sentinel);
    }

    // Absent: the captions, which bite wherever real values are configured.
    for (const label of ["NMID", "Dicetak oleh", "Versi Cetak"]) {
      expect(text, `payment card still renders the "${label}" label`).not.toContain(
        label,
      );
    }

    // Present: the heading as a real heading, its subtitle, and the live code.
    await expect(card.getByRole("heading", { name: "Scan to Pay" })).toBeVisible();
    await expect(
      card.getByText(/use any e-wallet or mobile banking app supporting qris/i),
    ).toBeVisible();
    await expect(card.getByRole("img", { name: /qris code for/i })).toBeVisible();
  }

  /**
   * After settlement the SSE stream pushes the transition and the app moves to
   * the confirmation screen on its own — no reload.
   */
  async expectConfirmation(): Promise<void> {
    await this.page.waitForURL(/\/success$/, { timeout: 45_000 });
    // The heading, not loose body text: this screen also renders "Payment" in
    // its summary, and a regex broad enough to match that would pass on the
    // still-pending checkout page too.
    await expect(
      this.page.getByRole("heading", { name: /payment successful/i }),
    ).toBeVisible();
  }
}

export class AdminConsole {
  constructor(private readonly page: Page) {}

  /**
   * Signs the Super Admin in at the ONE login screen.
   *
   * The identifier field is labelled "Username" and takes an email here — the
   * Super Admin's identifier IS an address, and the action decides which field
   * to send by whether the value contains an `@`. One box, because a second
   * would ask every operator to understand an identity model that exists for
   * exactly one account.
   */
  /**
   * Sign in to the console.
   *
   * The parameter is a USERNAME. It was named `email` and every caller passed
   * `config.admin.email`, which types `uat@example.com` into a field that wants
   * `uat` — so sign-in was refused and the test sat on the login screen until
   * `waitForURL` gave up 30 seconds later. That reads as a broken page rather
   * than as wrong credentials, which is why the name is corrected rather than
   * left as a comment (spec 027 FR-007/FR-016, migration 000033).
   */
  async signIn(username: string, password: string): Promise<void> {
    await this.page.goto("/super-admin/login");
    const form = this.page.getByRole("form", { name: /sign in/i });
    await form.getByLabel(/username/i).fill(username);
    // Exact: the field's eye button is named "Show password" (FR-276).
    await form.getByLabel("Password", { exact: true }).fill(password);
    await form.getByRole("button", { name: /get started/i }).click();
    await this.page.waitForURL(/\/super-admin\/events/, { timeout: 30_000 });
  }

  async openOrders(): Promise<void> {
    await this.page.goto("/super-admin/orders");
  }

  /**
   * Opens a row's action menu and returns it.
   *
   * Every per-order action lives behind one kebab, so an action does not exist
   * in the DOM until the menu is open — a scenario that clicks straight at
   * "Resend email" would be asserting on a control no operator can see either.
   */
  async openRowActions(row: Locator): Promise<Locator> {
    await row.getByRole("button", { name: /actions for/i }).click();
    return this.page.getByRole("menu");
  }

  async openValidation(): Promise<void> {
    await this.page.goto("/super-admin/validate");
  }

  async openEvents(): Promise<void> {
    await this.page.goto("/super-admin/events");
  }

  /**
   * Opens an event's detail page, on a named TAB (spec 027 FR-230).
   *
   * The page became a tab set on 2026-09-11. It opens on Event details, so a
   * scenario that wants the ticket types, the packages or the fees has to say
   * which — a caller that omits the tab, or names a RETIRED one, lands on Event
   * details and reads the empty result as a data problem. See `EventDetailTab`.
   *
   * The tab is a URL parameter rather than a click because that is what FR-230
   * requires it to be: linkable, reloadable, and reachable by the back button.
   */
  async openEvent(eventId: string, tab?: EventDetailTab): Promise<void> {
    const at = tab === undefined ? "" : `?tab=${tab}`;
    await this.page.goto(`/super-admin/events/${eventId}${at}`);
  }

  /**
   * One row's units in one order status, read from that status's COLUMN.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE TABLE IS FLAT NOW (spec 027 FR-243). THERE IS NO ROW TO EXPAND.
   *
   * The buckets sat on a card, then behind a "Show sales detail" expander, and
   * are now a column per status. `expandInventoryRow` lived here for the middle
   * design and is gone with it.
   *
   * The bilingual bucket labels went with it too — a column header is the bare
   * master-list name, `PAID` and `EXPIRED`, so a scenario asserting
   * "Terjual / Sold: 0" is asserting against a surface that no longer exists.
   * FR-243 records the loss of the quota-holding split as ACCEPTED, so the
   * numbers are what a scenario can still hold the page to.
   * ───────────────────────────────────────────────────────────────────────────
   *
   * BY HEADER POSITION, not a fixed index: the status columns are derived from
   * the data (FR-243), so their number and order follow whatever statuses the
   * event's orders are actually in. An index written down here would read the
   * wrong column on the next event.
   */
  async soldUnitsOf(rowName: string, status: string): Promise<string> {
    const table = this.page.getByRole("table").first();

    // WAIT FOR THE ROW BEFORE READING THE HEADERS. `allInnerTexts()` resolves
    // once and does not retry, so on a page still fetching its rows it returns
    // an empty list and the miss reports "no PAID column; saw:" with nothing
    // after it — a locator problem wearing a schema problem's clothes.
    const row = table.getByRole("row").filter({ hasText: rowName });
    await expect(row).toBeVisible();

    const headers = await table.getByRole("columnheader").allInnerTexts();
    const column = headers.findIndex((text) => text.trim() === status);
    if (column === -1) {
      throw new Error(
        `no "${status}" column on the inventory table; saw: ${headers.join(", ")}`,
      );
    }

    const cell = row.getByRole("cell").nth(column);
    await expect(cell).toBeVisible();
    return (await cell.innerText()).trim();
  }

  /**
   * The Available figure for one inventory row — REMAINING quota, never a total.
   *
   * By TEST ID rather than by cell position. The first version of this helper
   * indexed `nth(3)` and broke in the same change that wrote it: the expand
   * control added a leading cell, so every index shifted and the assertion read
   * the Price column instead — reporting "Rp 150.000" where it wanted "10".
   */
  remainingQuotaOf(name: string): Locator {
    return this.page
      .getByRole("row")
      .filter({ hasText: name })
      .getByTestId("remaining-quota");
  }

  // --- Pagination (spec 021) -----------------------------------------------
  //
  // Every admin list shares one control, so these work on all of them. The
  // scenarios drive the real buttons rather than the address bar wherever they
  // can, because what is under test is what an operator can actually do.

  /** The paging control, scoped so a page with one list has one match. */
  private pagination(): Locator {
    return this.page.getByRole("navigation", { name: /pagination/i });
  }

  // LINKS, not buttons, since FR-183 moved every list onto `data-table-pagination`.
  // A page is an address, so the controls are anchors — which also means a
  // middle-click opens page 3 in a new tab, and `isEnabled()` no longer applies.

  async goToNextPage(): Promise<void> {
    await this.pagination().getByRole("link", { name: /next page/i }).click();
  }

  async goToPreviousPage(): Promise<void> {
    await this.pagination().getByRole("link", { name: /previous page/i }).click();
  }

  async goToPage(n: number): Promise<void> {
    await this.pagination().getByRole("link", { name: `Page ${n}` }).click();
  }

  async setPageSize(size: number): Promise<void> {
    // Page-scoped for the same reason as reportedTotal(): the size control sits
    // beside the navigation, not inside it — it resizes the list, it does not
    // move you through it.
    await this.page.getByLabel(/rows per page/i).click();
    await this.page.getByRole("option", { name: String(size) }).click();
  }

  /**
   * Whether a further page exists in that direction, as the controls report it.
   *
   * `aria-disabled`, not `isEnabled()`: a link cannot be disabled, so the
   * control keeps its place in the tab order and ANNOUNCES that it does nothing
   * rather than vanishing or going silently inert.
   */
  async canGoForward(): Promise<boolean> {
    return this.stepIsAvailable(/next page/i);
  }

  async canGoBack(): Promise<boolean> {
    return this.stepIsAvailable(/previous page/i);
  }

  private async stepIsAvailable(name: RegExp): Promise<boolean> {
    const disabled = await this.pagination()
      .getByRole("link", { name })
      .getAttribute("aria-disabled");
    return disabled === null;
  }

  /**
   * "Page 3 of 7" → { page: 3, totalPages: 7 }.
   *
   * Read from screen-reader-only text in the nav. The design shows position
   * through styling alone, which says nothing to a screen reader — so the
   * control states it in words, and this reads the same words.
   */
  async currentPage(): Promise<{ page: number; totalPages: number }> {
    const text = (await this.pagination().getByText(/page \d+ of \d+/i).innerText()).trim();
    const [, page, totalPages] = /page (\d+) of (\d+)/i.exec(text) ?? [];
    return { page: Number(page), totalPages: Number(totalPages) };
  }

  /** The total the list reports for the current filters, from "Showing X to Y of Z entries". */
  async reportedTotal(): Promise<number> {
    // Scoped to the PAGE, not the nav: the count is a sibling of the navigation
    // rather than part of it — it reports a position, it does not move you. The
    // phrase is specific enough to be unambiguous, and a page shows one list.
    const text = await this.page
      .getByText(/showing \d+ to \d+ of \d+ entries/i)
      .innerText();
    const [, total] = /of (\d+)/.exec(text) ?? [];
    return Number(total);
  }

  /**
   * The first cell of every visible row — the identifier a paging walk collects
   * to prove it saw each record exactly once.
   */
  async visibleRowKeys(): Promise<string[]> {
    const cells = this.page.locator("tbody tr td:first-child");
    return (await cells.allInnerTexts()).map((t) => t.trim());
  }
}
