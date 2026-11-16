import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  adminLogin,
  adminOrders,
  attachEventLogo,
  bookAsAnotherGuest,
  createEvent,
  createFee,
  createPackage,
  createSellableEvent,
  createTicketType,
  deleteTicketType,
  isoDaysFromNow,
  isoHoursFromNow,
  paymentExternalReference,
  publicOrder,
  longTermsHtml,
  publicGenders,
  publicTicketTypes,
  putLongTerms,
  putTerms,
  resendTicketEmail,
  signedLinkTo,
  updateTicketTypeWindow,
} from "../support/api";
import {
  cidReferences,
  clearMailbox,
  downloadAttachment,
  isPDF,
  pdfPageCount,
  waitForMail,
} from "../support/mail";
import {
  attendeeCountFor,
  orderRow,
  orderStatusOf,
  quotaOf,
  resetDatabase,
  seedAdmin,
  ticketCodesFor,
  waitFor,
} from "../support/db";
import { clientIdentity, config } from "../support/env";
import { defaultHolder, GuestJourney, type Holder } from "../support/journey";
import {
  PaymentStatus,
  deliverNotification,
  expireOrder,
  failNextGatewaySession,
  settleOrder,
} from "../support/payment";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("guest-purchase"));

/**
 * The journey this product exists for: an unauthenticated guest goes from the
 * catalogue to a paid, issued ticket, without ever creating an account
 * (Constitution Principle VI).
 *
 * Everything here runs against the real stack. The only substitution is the
 * payment provider, and even that is substituted at the network boundary — the
 * API still speaks the Core API protocol to it, and settlement still arrives as
 * a correctly signed webhook that the real handler verifies.
 */

let token: string;

test.beforeEach(async () => {
  await resetDatabase();
  await seedAdmin();
  // Mailpit keeps everything it has ever received. Without this, a delivery
  // assertion matches a PREVIOUS run's message and passes while proving nothing
  // — a silent failure, which is why it is here rather than left to each spec.
  await clearMailbox();
  token = await adminLogin();
});

test.describe("Guest purchase, end to end", () => {
  test("browses, books, pays and receives tickets", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-full-journey",
      name: "UAT Full Journey",
      quota: 10,
      price: "150000.00",
    });

    const guest = new GuestJourney(page);

    // --- Browse -------------------------------------------------------------
    await guest.openCatalogue();
    await expect(page.getByText("UAT Full Journey")).toBeVisible();

    await guest.openEvent(event.slug);
    await guest.goToTicketSelection();

    // --- Select and agree ---------------------------------------------------
    await guest.selectQuantity(ticketType.name, 2);

    expect(await quotaOf(ticketType.id)).toBe(10); // nothing held yet

    const orderNumber = await guest.agreeToTermsAndBook();
    expect(orderNumber).toMatch(/^ORD-/);

    // Agreement is what takes the seats, inside the booking transaction.
    expect(await quotaOf(ticketType.id)).toBe(8);
    expect(await orderStatusOf(orderNumber)).toBe("PENDING");
    expect(await attendeeCountFor(orderNumber)).toBe(2);

    // The guest-facing list reflects the hold immediately — the cache was
    // invalidated when the booking committed, not when a TTL elapsed.
    const afterBooking = await publicTicketTypes(event.slug);
    expect(afterBooking[0].quota_remaining).toBe(8);

    // --- Holder forms -------------------------------------------------------
    // Two tickets, two holders. The first form is the buyer and the only address
    // that receives the tickets (Constitution 3.0.0).
    const second: Holder = {
      name: "Siti Rahayu",
      email: "siti@example.com",
      phone: "081298765432",
      gender: "Female",
      dob: "02/03/1998",
    };

    await guest.fillHolder(0, defaultHolder);
    await guest.fillHolder(1, second);

    // --- Payment ------------------------------------------------------------
    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    const order = await orderRow(orderNumber);
    expect(order.buyer_email).toBe(defaultHolder.email);
    expect(order.buyer_name).toBe(defaultHolder.name);

    // The gateway settles. The order moves because the real callback handler
    // authenticated a real token — nothing here writes to the database.
    expect(await settleOrder(orderNumber)).toBe(200);

    // --- Confirmation -------------------------------------------------------
    // The SSE stream pushes the transition; the page moves on its own.
    await guest.expectConfirmation();

    expect(await orderStatusOf(orderNumber)).toBe("PAID");

    // One ticket per attendee, issued by the non-blocking post-payment work.
    const codes = await waitFor(
      () => ticketCodesFor(orderNumber),
      (c) => c.length === 2,
      { what: "two tickets to be issued" },
    );
    expect(codes).toHaveLength(2);
    expect(new Set(codes).size).toBe(2); // codes are unique

    // Paying does not return quota: the seats are sold, not released.
    expect(await quotaOf(ticketType.id)).toBe(8);

    // And the admin sees the order without any manual refresh of the cache.
    const orders = await adminOrders(token, { status: "PAID" });
    expect(orders.map((o) => o.order_number)).toContain(orderNumber);

    // --- Delivery -----------------------------------------------------------
    // Spec 016. Up to here the suite only ever checked orders.email_sent, which
    // says a send succeeded and nothing about what was sent. These read the real
    // MIME the production mailer composed, off Mailpit, after a real SMTP hop.
    const mail = await waitForMail(defaultHolder.email);

    // FR-005a / SC-022: the subject names the order and the event it belongs to.
    // event.name is "UAT Full Journey" here, not "MANJO 2026", so this assertion
    // also fails a hardcoded event name — which is what makes FR-005a's "read it
    // from the order" genuinely covered rather than merely stated.
    expect(mail.Subject).toBe(`[${orderNumber}] E-receipt & E-Ticket for ${event.name}`);

    expect(mail.Attachments).toHaveLength(2); // FR-001 / SC-001
    const [receiptPart, ticketsPart] = mail.Attachments;

    // Receipt first, tickets second — fixed so two mail clients cannot show the
    // buyer a different first attachment (FR-004).
    expect(receiptPart.FileName).toBe(`receipt-${orderNumber}.pdf`);
    expect(ticketsPart.FileName).toBe(`tickets-${orderNumber}.pdf`);
    expect(receiptPart.ContentType).toBe("application/pdf");
    expect(ticketsPart.ContentType).toBe("application/pdf");

    const receipt = await downloadAttachment(mail.ID, receiptPart.PartID);
    const ticketsPDF = await downloadAttachment(mail.ID, ticketsPart.PartID);
    expect(isPDF(receipt)).toBe(true);
    expect(isPDF(ticketsPDF)).toBe(true);

    // FR-002 / SC-002: one page per issued ticket. This order has two.
    expect(pdfPageCount(ticketsPDF)).toBe(2);

    // FR-030 / SC-006: ticket codes live in the attachment alone.
    for (const code of codes) {
      expect(mail.HTML).not.toContain(code);
    }
    expect(mail.HTML).toContain("Buyer Information");

    // FR-033 / SC-023: the buyer's phone masks its LAST FOUR characters and
    // nothing else, rendered exactly as stored — no +62 normalisation and no
    // reformatting. defaultHolder.phone is 081234567890.
    //
    // Written as LITERALS on purpose. Asserting through MaskPhone() would pass
    // for whatever shape the helper returns, so the scenario could never be red —
    // the failure Principle VIII names by hand (research R-027). The negative
    // assertion names the superseded shape so a failure shows both side by side.
    expect(mail.HTML).toContain("08123456****");
    expect(mail.HTML).not.toContain("08123***7890");

    // FR-033 / SC-026: the email masks the LAST THREE characters of its local part
    // and keeps the whole domain. defaultHolder.email is budisantoso@example.com.
    //
    // Literals again, for the reason above — and note the fixture's local part is
    // deliberately longer than four characters: at four or fewer both the old and
    // new rules render "b***", so this assertion could not be red (R-037).
    expect(mail.HTML).toContain("budisant***@example.com");
    expect(mail.HTML).not.toContain("budis******@example.com");

    // FR-023a, FR-025: every cid: the body references resolves to an inline
    // part, and the inline parts are NOT counted as attachments. A reference
    // with no part renders as a broken image and raises no error anywhere, so
    // this pairing is the only thing that catches it.
    const referenced = cidReferences(mail.HTML);
    expect(referenced.length).toBeGreaterThan(0);
    const inlineNames = (mail.Inline ?? []).map((p) => p.ContentID || p.FileName);
    for (const cid of referenced) {
      expect(inlineNames).toContain(cid);
    }
    expect(mail.Attachments).toHaveLength(2); // unchanged by the inline images

    // FR-023b / SC-020: the mark never grows the header band. Asserted on the
    // WIDTH ATTRIBUTE, which is the half Outlook's Word engine obeys — a body
    // that set only the CSS would render the mark at its full asset width for
    // every Outlook recipient.
    //
    // THE HEIGHT IS NO LONGER PINNED, and must not be re-added (spec 031
    // FR-012). This read `width="108" height="61"` until then. 108:61 is the
    // EMBEDDED JIVE mark's exact aspect ratio, which was harmless while that was
    // the only mark there could be — and distorts every event logo of a
    // different shape now that an organiser's own is carried here, for exactly
    // the recipients the width attribute exists to serve.
    //
    // The e-ticket footer's equivalent assertions are NOT here and must not be
    // added: production PDFs are compressed, so the text a page draws never
    // appears in the downloaded bytes (research R-025). That coverage lives at the
    // Go tier, through RenderTicketsPDFPlain.
    expect(mail.HTML).toContain('width="108"');
    expect(mail.HTML).not.toContain('height="61"');
    expect(mail.HTML).toContain("height:auto");

    // FR-024b / SC-014: times render in Asia/Jakarta with a WIB suffix. The API
    // runs under TZ=UTC (playwright.config.ts), so this passes only if the code
    // converts — which is the whole point of pinning the zone there.
    expect(mail.HTML).toContain("WIB");
    expect(mail.HTML).not.toContain("UTC");

    // FR-037: IDR with Indonesian separators, and no Rp anywhere.
    expect(mail.HTML).toContain("IDR ");
    expect(mail.HTML).not.toContain("Rp ");

    // FR-029: the receipt's attribution must not appear in the email body.
    expect(mail.HTML).not.toContain("Powered By Manjo");
    expect(mail.HTML).toContain("© 2026 manjo");

    // FR-031a: nested tables only — Outlook on Windows implements neither.
    expect(mail.HTML).not.toContain("display:flex");
    expect(mail.HTML).not.toContain("display:grid");

    // --- Resend -------------------------------------------------------------
    // FR-007 / SC-005: the same pair, with the same already-issued codes.
    expect((await resendTicketEmail(orderNumber)).status).toBe(202);

    const resent = await waitForMail(defaultHolder.email, { minCount: 2 });
    expect(resent.ID).not.toBe(mail.ID);
    expect(resent.Attachments).toHaveLength(2);
    expect(resent.Attachments[0].FileName).toBe(`receipt-${orderNumber}.pdf`);
    expect(resent.Attachments[1].FileName).toBe(`tickets-${orderNumber}.pdf`);

    const resentTickets = await downloadAttachment(resent.ID, resent.Attachments[1].PartID);
    expect(pdfPageCount(resentTickets)).toBe(2);

    // The codes are unchanged: a resend must never invalidate the pass the guest
    // already holds.
    expect(await ticketCodesFor(orderNumber)).toEqual(codes);
  });

  /**
   * Spec 023. Checkout resolves a holder's gender through the ALL-KNOWN
   * projection of the master list — the one that includes retired entries so a
   * restored form can still submit what it was saved with (spec 011 FR-031).
   * That projection now comes from the read cache.
   *
   * The risk this covers is not "the wrong names appear". It is that the two
   * projections get collapsed into one: serve checkout the ACTIVE-only list and
   * every retired gender starts being refused, while a form filled from the same
   * list still looks perfectly normal. Booking through the browser with the
   * cache already warm is what exercises that resolution end to end.
   */
  test("a purchase completes with the gender master list already cached", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-gender-cache",
      name: "UAT Gender Cache",
      quota: 5,
      price: "150000.00",
    });

    // Warm the master list before the journey starts, so checkout resolves the
    // holder's gender against a CACHED master rather than a fresh read.
    const genders = await publicGenders();
    expect(genders.length).toBeGreaterThan(0);

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);

    const orderNumber = await guest.agreeToTermsAndBook();
    expect(orderNumber).toMatch(/^ORD-/);

    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    // The gender resolved and the attendee was written — the assertion that
    // would fail if checkout had been handed the wrong projection.
    expect(await attendeeCountFor(orderNumber)).toBe(1);
    expect(await orderStatusOf(orderNumber)).toBe("PENDING");
  });

  /*
   * "a guest can look up an issued ticket by its code" was HERE, and was
   * deleted by spec 027 FR-140 rather than rewritten: a visitor may no longer
   * validate their own ticket, and the page and API it drove are both gone.
   *
   * This is the ONLY scenario removed from this file. Everything else in it is
   * untouched, and that is deliberate — the whole point of running this file
   * against a feature that replaced the identity system is that its passing is
   * evidence the guest journey did not change (FR-103, SC-017). A diff here
   * touching anything else would mean the journey regressed and the test was
   * edited to hide it.
   *
   * The issuance it proved is still covered: `settleOrder` → `ticketCodesFor`
   * appears in the scenarios above and below, so "a paid order issues a ticket
   * with a code" is not what was lost. What was lost is only the guest-facing
   * way to read that code back, which no longer exists.
   */

  test("an expired payment returns the seats to the pool", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-expiry",
      quota: 6,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 3);
    const orderNumber = await guest.agreeToTermsAndBook();

    expect(await quotaOf(ticketType.id)).toBe(3);

    await guest.fillHolder(0, defaultHolder);
    await guest.fillHolder(1, { ...defaultHolder, name: "Second Holder" });
    await guest.fillHolder(2, { ...defaultHolder, name: "Third Holder" });
    await guest.payWithQris();

    expect(await expireOrder(orderNumber)).toBe(200);

    await waitFor(
      () => orderStatusOf(orderNumber),
      (s) => s === "EXPIRED",
      { what: "the order to expire" },
    );

    // Quota is back, and the guest-facing list says so on the next read.
    expect(await quotaOf(ticketType.id)).toBe(6);
    const listed = await publicTicketTypes(event.slug);
    expect(listed[0].quota_remaining).toBe(6);

    // Spec 019 FR-003/FR-006/FR-008. The guest never left the payment screen, so
    // the dialog opens over it and its ONE action leads back to the event rather
    // than to the site home. Asserted here rather than in a scenario of its own
    // because this is the only place the suite arranges a real provider expiry.
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: /time's up/i })).toBeVisible();

    const action = dialog.getByRole("link");
    await expect(action).toHaveCount(1);
    await expect(action).toHaveAccessibleName(/return to event page/i);

    // FR-005: the expiry moved nothing by itself. Still on /checkout until the
    // guest presses, and only then on the event's own page.
    expect(new URL(page.url()).pathname).toMatch(/\/checkout$/);
    await action.click();
    await expect(page).toHaveURL(new RegExp(`/events/${event.slug}$`));
  });

  /**
   * Spec 019 FR-005/FR-007, the holder-forms half of the same rule. The scenario
   * above cannot reach it: its order has already started payment, so it is on the
   * payment screen by the time it expires. Here the guest never leaves the forms
   * and the booking hold lapses underneath them.
   *
   * Booking and checkout share one deadline column, so the ordinary expiry
   * sweeper releases an untouched hold with no payment involved — which is what
   * lets this be arranged entirely through the real system rather than by writing
   * a status into the database (Principle VIII).
   *
   * The wait budget comes from `testInfo.timeout` rather than a literal: that
   * value is already scaled by the same factor the config applies to
   * BOOKING_HOLD, so a headed `npm run test:slow` run — where the hold grows to
   * minutes — stretches with it instead of hanging on a hardcoded 30 seconds.
   */
  test("an expired hold sends the guest back to the event from the holder forms", async ({
    page,
  }, testInfo) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-hold-expiry",
      quota: 4,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 2);
    const orderNumber = await guest.agreeToTermsAndBook();

    expect(await quotaOf(ticketType.id)).toBe(2);

    // Half-filled deliberately: FR-001 keeps the forms rendered behind the
    // dialog, so what the guest typed is neither cleared nor submitted.
    await guest.fillHolder(0, defaultHolder);

    await waitFor(
      () => orderStatusOf(orderNumber),
      (status) => status === "EXPIRED",
      {
        timeoutMs: Math.round(testInfo.timeout * 0.6),
        intervalMs: 1_000,
        what: "the booking hold to lapse",
      },
    );

    // The seats went back on sale without anyone reopening the page.
    expect(await quotaOf(ticketType.id)).toBe(4);

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: /time's up/i })).toBeVisible();

    // The forms are still there behind it — the dialog did not replace the screen
    // (FR-001). Located by attribute rather than by role on purpose: the open
    // dialog marks everything behind it aria-hidden, so a role query is excluded
    // from the accessibility tree and would report "not found" for a form that is
    // sitting right there. checkout/page.test.tsx documents the same trap.
    await expect(page.locator('form[aria-label="Visitor registration"]')).toBeAttached();

    const action = dialog.getByRole("link");
    await expect(action).toHaveCount(1);
    await expect(action).toHaveAccessibleName(/return to event page/i);

    // FR-005 again, and this is the assertion that would catch an automatic
    // redirect: the guest is still on the forms address until they press.
    expect(new URL(page.url()).pathname).toMatch(/\/orders\/[^/]+$/);
    await action.click();
    await expect(page).toHaveURL(new RegExp(`/events/${event.slug}$`));
  });

  /**
   * Spec 015. A multi-day event sells one product per day, and before this
   * feature every one of them advertised — and printed — the parent event's
   * opening date. The buyer holding a Day 2 pass was shown Day 1.
   *
   * This is the defect scenario: it fails against unfixed code, where both
   * lines render the same event-level date.
   */
  test("each order line shows its own ticket's date, not the event's", async ({ page }) => {
    // The event runs three days; the two passes admit on the first two.
    const eventStart = isoDaysFromNow(30);
    const eventEnd = isoDaysFromNow(33);

    const { event, ticketType: dayOne } = await createSellableEvent(token, {
      slug: "uat-multi-day",
      ticketName: "Day 1 Pass",
      quota: 5,
      startDate: eventStart,
      endDate: eventEnd,
      eventStart: isoHoursFromNow(30 * 24 + 9),
      eventEnd: isoHoursFromNow(30 * 24 + 23),
    });

    const dayTwo = await createTicketType(token, {
      eventId: event.id,
      name: "Day 2 Pass",
      price: "150000.00",
      quota: 5,
      eventStart: isoHoursFromNow(31 * 24 + 9),
      eventEnd: isoHoursFromNow(31 * 24 + 23),
    });

    // The public list carries each type's own window.
    const listed = await publicTicketTypes(event.slug);
    const listedOne = listed.find((t) => t.name === "Day 1 Pass");
    const listedTwo = listed.find((t) => t.name === "Day 2 Pass");
    expect(listedOne?.event_start).toBeTruthy();
    expect(listedTwo?.event_start).toBeTruthy();
    expect(listedOne?.event_start).not.toBe(listedTwo?.event_start);

    // Buy one of each, so the Order Summary panel has two lines to tell apart.
    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(dayOne.name, 1);
    await guest.selectQuantity(dayTwo.name, 1);
    await guest.agreeToTermsAndBook();

    // Each line names its own day. Against unfixed code both read the event's
    // opening date and these two dates are identical.
    //
    // The count is asserted through `expect`, which retries, BEFORE the text is
    // read — `allTextContents()` does not wait, and the order page now shows a
    // loading shell while the server renders it (frontend-architecture-refactor FR-024). Reading
    // straight after `waitForURL` samples the shell and finds nothing.
    const lines = page.locator('[data-testid="order-line-date"]');
    await expect(lines).toHaveCount(2);
    const lineDates = await lines.allTextContents();

    expect(lineDates[0]).not.toBe(lineDates[1]);
  });

  /**
   * The other half of the same rule (FR-012): surfaces that describe the EVENT
   * keep describing the event. Only a ticket's date moves to the ticket.
   */
  test("the event's own surfaces still show the event's dates", async ({ page }) => {
    const eventStart = isoDaysFromNow(30);
    const eventEnd = isoDaysFromNow(33);

    const { event } = await createSellableEvent(token, {
      slug: "uat-event-dates-unchanged",
      quota: 5,
      startDate: eventStart,
      endDate: eventEnd,
      eventStart: isoHoursFromNow(30 * 24 + 9),
      eventEnd: isoHoursFromNow(30 * 24 + 23),
    });

    // The landing page's Dates cell spans the whole event, not the one ticket.
    await page.goto(`/events/${event.slug}`);
    const dates = page.getByText(/Dates/i).first();
    await expect(dates).toBeVisible();

    // A three-day event cannot be rendered as a single day: if the Dates cell
    // had been switched to the ticket's window it would collapse to one date.
    const infoBar = page.locator("body");
    await expect(infoBar).toContainText("-");
  });

  /**
   * Spec 007 FR-003, clarified 2026-09-23. Once the start has passed, the
   * countdown STAYS in the journey's framing under its unchanged "Event starts
   * in" label, with every unit at 00. It used to vanish at the start, and a
   * frame that loses a piece the moment the doors open looks broken.
   *
   * Arranged through the real create. The API accepts a past start (it only
   * requires that the end not come before it), and an event that began
   * yesterday and ends tomorrow is the ordinary case: one already under way.
   * A whole day past also covers "never negative". Without the floor, the Days
   * unit would read -1.
   */
  test("an event already under way keeps its countdown, frozen at zero", async ({
    page,
  }) => {
    const event = await createEvent(token, {
      slug: "uat-countdown-started",
      name: "Already Under Way",
      startDate: isoDaysFromNow(-1),
      endDate: isoDaysFromNow(1),
    });

    await page.goto(`/events/${event.slug}/tickets`);

    // Waited for, not assumed: the section renders nothing until the BROWSER
    // has read the clock. Zeros are a reading of the clock too, and one the
    // server could get wrong by a second (FR-008).
    const countdown = page.getByRole("region", {
      name: "Time remaining until the event starts",
    });
    await expect(countdown).toBeVisible();
    await expect(countdown.getByText("Event starts in", { exact: true })).toBeVisible();
    // Each figure sits immediately before its label, which is also how
    // sales-countdown.test.tsx reads it.
    for (const unit of ["Days", "Hours", "Min", "Sec"]) {
      await expect(
        countdown.getByText(unit, { exact: true }).locator("xpath=preceding-sibling::*[1]"),
        `the ${unit} unit`,
      ).toHaveText("00");
    }
  });

  /**
   * Spec 015 revision 2, FR-021a. A bundle admits on every day its parts admit,
   * and its one line has to name each of them.
   *
   * The reported defect: a "Day 1 & 2" bundle rendered as a single date because
   * the wire carried only the earliest constituent start. The buyer was told they
   * were attending on one day while holding admission for two. This fails against
   * that code — one date where two are expected.
   */
  test("a bundle line names every day it admits on", async ({ page }) => {
    const { event, ticketType: dayOne } = await createSellableEvent(token, {
      slug: "uat-bundle-days",
      ticketName: "Day 1 Pass",
      quota: 5,
      startDate: isoDaysFromNow(30),
      endDate: isoDaysFromNow(33),
      eventStart: isoHoursFromNow(30 * 24 + 9),
      eventEnd: isoHoursFromNow(30 * 24 + 23),
    });

    const dayTwo = await createTicketType(token, {
      eventId: event.id,
      name: "Day 2 Pass",
      price: "150000.00",
      quota: 5,
      eventStart: isoHoursFromNow(31 * 24 + 9),
      eventEnd: isoHoursFromNow(31 * 24 + 23),
    });

    await createPackage(token, {
      eventId: event.id,
      name: "Day 1 & 2 Bundle",
      price: "250000.00",
      ticketTypeIds: [dayOne.id, dayTwo.id],
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity("Day 1 & 2 Bundle", 1);
    await guest.agreeToTermsAndBook();

    // One line, naming both days. Against unfixed code it names only the first.
    // Counted through a retrying assertion first — see the multi-day test above
    // for why a bare `allTextContents()` samples the loading shell.
    const bundleLines = page.locator('[data-testid="order-line-date"]');
    await expect(bundleLines).toHaveCount(1);
    const dates = await bundleLines.allTextContents();

    const bundleLine = dates[0];
    expect(bundleLine).toMatch(/\d/);
    // Two distinct days are listed, not collapsed to one and not ranged.
    expect(bundleLine.split(",").length).toBe(2);
  });

  /**
   * Spec 019 FR-011/FR-014. Everywhere else the suite books a package with
   * quantity 1 — and a single unit never carried a visitor number — so the only
   * shape that ever showed one has until now been assembled nowhere but jsdom.
   * This books two units of one bundle in a real browser.
   */
  test("a bundle bought twice shows two unnumbered holder cards", async ({ page }) => {
    const { event, ticketType: dayOne } = await createSellableEvent(token, {
      slug: "uat-bundle-twice",
      ticketName: "Day 1 Pass",
      quota: 6,
    });
    const dayTwo = await createTicketType(token, {
      eventId: event.id,
      name: "Day 2 Pass",
      price: "150000.00",
      quota: 6,
    });
    await createPackage(token, {
      eventId: event.id,
      name: "Two-Day Bundle",
      price: "250000.00",
      ticketTypeIds: [dayOne.id, dayTwo.id],
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity("Two-Day Bundle", 2);
    const orderNumber = await guest.agreeToTermsAndBook();

    // Located by attribute rather than by role: `form` is not an implicit ARIA
    // role unless it is named, and keying off the DOM here keeps the query
    // working whichever way the heading markup moves.
    const form = page.locator('form[aria-label="Visitor registration"]');
    const titles = form.locator('[data-slot="card-title"]');

    // Two purchased units, two cards, each covering that unit's two tickets.
    await expect(titles).toHaveCount(2);
    await expect(titles.nth(0)).toContainText("Two-Day Bundle");
    await expect(titles.nth(0)).toContainText("2 tickets");
    await expect(titles.nth(1)).toContainText("Two-Day Bundle");
    await expect(titles.nth(1)).toContainText("2 tickets");

    // FR-011: nothing numbers them any more. The two headings are now identical,
    // which is the accepted cost recorded in the spec's Assumptions.
    await expect(form.getByText(/^Visitor \d+$/)).toHaveCount(0);

    // FR-014: one card still fills its WHOLE unit. Two cards filled, four
    // attendees stored — proven against the real API rather than a stubbed fetch.
    await guest.fillHolder(0, defaultHolder);
    await guest.fillHolder(1, { ...defaultHolder, name: "Second Unit Holder" });
    await guest.payWithQris();

    expect(await attendeeCountFor(orderNumber)).toBe(4);
  });

  /**
   * FR-009, reversed on 2026-08-12: the panel's Event box is labelled "Event" and
   * names the event's own dates, not the windows of the tickets on the order.
   */
  test("the Order Summary's Event box names the event, not the tickets", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-event-box",
      quota: 5,
      startDate: isoDaysFromNow(30),
      endDate: isoDaysFromNow(33),
      // A narrow one-day window inside a three-day event.
      eventStart: isoHoursFromNow(31 * 24 + 9),
      eventEnd: isoHoursFromNow(31 * 24 + 23),
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    await guest.agreeToTermsAndBook();

    // The box spans the whole event; the line names the single day the ticket
    // admits on. If the box had been derived from the ticket the two would match.
    const boxRange = await page.getByText(/Gate opens at/i).locator("..").textContent();
    // Wait for the line before reading it — see the note in the multi-day test.
    const lines = page.locator('[data-testid="order-line-date"]');
    await expect(lines).toHaveCount(1);
    const lineDate = (await lines.allTextContents())[0];

    expect(boxRange).toBeTruthy();
    expect(boxRange).not.toBe(lineDate);
  });

  /**
   * Spec 011 FR-016 / FR-016a / FR-016b, constitution v4.0.0. The holder-forms
   * step shows the PRE-FEE subtotal; the fee-inclusive total appears for the
   * first time on the checkout step, alongside the breakdown that explains it.
   *
   * The fee is created here rather than relied upon: `resetDatabase` truncates
   * `fees`, so without this call every order has `total_amount === subtotal` and
   * every assertion below would pass against unfixed code as readily as fixed.
   */
  test("the forms step shows the subtotal and the checkout step adds the fee", async ({
    page,
  }) => {
    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "10.00" });

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-fee-presentation",
      name: "UAT Fee Presentation",
      quota: 5,
      price: "500000.00",
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    // The two figures must genuinely differ, or nothing below is a test.
    const booked = await publicOrder(orderNumber);
    expect(booked.subtotal).toBe("500000.00");
    expect(booked.total_amount).toBe("550000.00");

    // (a) Forms step: the subtotal, and the fee-inclusive total NOWHERE on the
    // page. Against unfixed code the panel renders 550.000 here.
    // Wait for the panel itself before reading the body: a bare `textContent()`
    // does not retry, and the order page shows a loading shell first, so this
    // otherwise samples "Loading your order…" and matches nothing.
    await expect(
      page.getByRole("heading", { name: /order summary/i }),
    ).toBeVisible();

    const formsBody = await page.locator("body").textContent();
    expect(formsBody).toMatch(/500[.,]000/);
    expect(formsBody).not.toMatch(/550[.,]000/);
    // The note must not still claim the figure includes fees.
    await expect(page.getByText(/includes all taxes and fees/i)).toHaveCount(0);

    // (b) Checkout step: the breakdown and the fee-inclusive total.
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    const checkoutBody = await page.locator("body").textContent();
    expect(checkoutBody).toMatch(/550[.,]000/);
    await expect(page.getByText(/^Subtotal \(\d+ items?\)$/)).toBeVisible();

    // (c) The money did not move (FR-016b / SC-005a). The amount actually
    // presented for payment is the fee-inclusive total, exactly as before —
    // read from the API, not from the screen.
    const paying = await publicOrder(orderNumber);
    expect(paying.total_amount).toBe("550000.00");
    expect(paying.payment?.amount).toBe("550000.00");
    expect(await orderRow(orderNumber)).toMatchObject({ total_amount: "550000.00" });
  });

  /**
   * Spec 020 FR-001 to FR-006 and FR-013: the Scan to Pay card carries what the
   * design draws, and none of the five fields it used to print.
   *
   * `expectAwaitingPayment` already runs this check for every scenario that
   * reaches the payment screen. It gets a named home here anyway, because a
   * contract enforced only as a side effect of a helper is a contract nobody
   * can find when it fails.
   *
   * What makes it a test rather than a tautology is in playwright.config.ts:
   * the runner hands the frontend all five retired values. Against pre-019 code
   * the frame prints them and this fails naming them; after 019 nothing reads
   * them, so the same env block also demonstrates that a deployment still
   * exporting the retired names is simply ignored (FR-013).
   */
  test("the payment card shows the code and none of the retired frame fields", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-qris-frame",
      name: "UAT QRIS Frame",
      quota: 5,
      price: "250000.00",
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    // The inventory itself, present and absent halves both.
    await guest.expectAwaitingPayment();

    // The code is the live one this order was issued, not a placeholder: the
    // API reports a path for it, and the image on screen is this order's.
    //
    // The src is THIS application's route, not the API's: the browser no longer
    // addresses the API at all (spec 018 FR-001), so the frame loads the code
    // through a proxy that fetches it server-side.
    const paying = await publicOrder(orderNumber);
    expect(paying.payment?.qr_image_path).toBeTruthy();
    const qr = page.getByRole("img", { name: /qris code for/i });
    await expect(qr).toHaveAttribute(
      "src",
      `/api/order/${encodeURIComponent(orderNumber)}/qris`,
    );

    // The instructions no longer send the guest to a label that is gone
    // (FR-010, FR-011). The amount is named; no merchant is.
    await page.getByRole("button", { name: /how to pay with qris/i }).click();
    const steps = page.getByRole("list").filter({ hasText: /enter your PIN/i });
    await expect(steps).toContainText(/250[.,]000/);
    await expect(steps).not.toContainText(/merchant name printed/i);
    await expect(steps).not.toContainText("E2E-MERCHANT-MUST-NOT-RENDER");
  });

  // Spec 011 FR-006, clarified 2026-08-13: the phone floor is twelve digits,
  // counted on the value exactly as the guest typed it — no prefix inspection,
  // so a number can be too short in local form and long enough in international
  // form. Every other holder fixture in this suite is already twelve digits and
  // stays valid under both the old floor and the new one (research R29), which
  // is why this scenario has to type an eleven-digit number itself: nothing
  // else in the suite can tell the two rules apart.
  test("an 11-digit phone is refused, and the same number in 62… form is accepted", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-phone-floor",
      name: "UAT Phone Floor",
      quota: 5,
      price: "150000.00",
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    await guest.agreeToTermsAndBook();

    const phone = page
      .getByRole("form", { name: /visitor registration/i })
      .getByLabel(/phone number/i)
      .first();
    const submit = page.getByRole("button", { name: /continue to payment/i });
    const tooShort = page.getByText("Enter a phone number of 12-15 digits.");

    // `08123456789` is an ordinary Indonesian local-form number and eleven
    // digits long. It was valid until 2026-08-13; it is now too short. Against
    // unfixed code this order proceeds and the two assertions below fail.
    await guest.fillHolder(0, { ...defaultHolder, phone: "08123456789" });

    await expect(tooShort).toBeVisible();
    await expect(submit).toBeDisabled();

    // The same subscriber number written internationally is twelve digits and
    // passes. Nothing normalises between the two forms — the guest's choice is
    // what is validated and what is stored (FR-006).
    await phone.fill("628123456789");
    await phone.blur();

    await expect(tooShort).toHaveCount(0);
    await expect(submit).toBeEnabled();
  });

  // Manjo notifications carry no signature, no digest, and no field that could
  // authenticate them, so the bearer token is the entire mechanism. Presenting
  // the wrong one is the only way in.
  /**
   * Spec 011 FR-030 – FR-033 (clarified 2026-08-19). The defect scenario.
   *
   * When the gateway leg of checkout fails, the API answers with "Your details
   * are saved — please try again." It is telling the truth: TX-D commits every
   * holder's details before CreateTransaction is ever called, and the failure
   * compensates nothing. The guest was then returned to a screen with every
   * field blank, which is the promise being broken.
   *
   * This is the ONLY arrangement that reaches that state. A successful checkout
   * cannot stand in for it — `payment_started` flips true and the forms address
   * forwards to /checkout — and an order nobody has submitted must still show
   * empty cards, so simply loading the forms proves nothing either. Against
   * unfixed code the reload assertion below goes red; every other assertion here
   * passes on both sides, which is exactly why the reload one has to exist.
   *
   * Throttle note (constitution v4.2.0, Principle VIII): this is the first
   * scenario to call POST /ticket/checkout/:order_id twice for one order, and
   * RATE_LIMIT_CHECKOUT defaults to rate 0.2/s with burst 3. It books its own
   * event and order so it never shares an allowance with another scenario, and
   * two of three is inside the burst with the throttle enabled.
   */
  test("a payment that fails leaves the holder forms filled on the way back", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-restore-forms",
      quota: 4,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 2);
    const orderNumber = await guest.agreeToTermsAndBook();

    // Two cards, two distinguishable holders: a restore that filled every card
    // from the same slot would pass a single-holder check.
    const first: Holder = { ...defaultHolder, name: "Restored Ayu", email: "ayu@example.com" };
    const second: Holder = {
      name: "Restored Bagus",
      email: "bagus@example.com",
      phone: "081234509876",
      gender: "Female",
      dob: "02/03/1990",
    };
    await guest.fillHolder(0, first);
    await guest.fillHolder(1, second);

    // The gateway refuses the next session open. The refusal returns before the
    // stub records the reference, so the retry further down is not a duplicate.
    expect(await failNextGatewaySession()).toBe(200);

    const submit = page.getByRole("button", { name: /continue to payment/i });
    await expect(submit).toBeEnabled();
    await submit.click();

    // The API's own words, rendered verbatim by the form.
    await expect(
      page.getByText(
        /We could not start the payment with the provider\. Your details are saved/i,
      ),
    ).toBeVisible();

    // Saved, and payment genuinely never started: no compensation ran, so the
    // order keeps its status and its hold.
    const afterFailure = await publicOrder(orderNumber);
    expect(afterFailure.status).toBe("PENDING");
    expect(afterFailure.payment_started).toBe(false);
    expect(afterFailure.slots.map((slot) => slot.name).sort()).toEqual([
      "Restored Ayu",
      "Restored Bagus",
    ]);
    // Still held — a failed open must not release the seats.
    expect(await quotaOf(ticketType.id)).toBe(2);

    // THE ASSERTION. Reload the forms address and find the work still there.
    await page.reload();
    const form = page.locator('form[aria-label="Visitor registration"]');
    await expect(form).toBeVisible();

    // Paired positives, so a screen that failed to render its cards cannot
    // satisfy the checks below by having nothing to disagree with.
    await expect(
      page.getByText("The invoice and e-ticket will be sent via email"),
    ).toBeVisible();
    await expect(form.getByLabel(/full name/i)).toHaveCount(2);

    await expect(form.getByLabel(/full name/i).nth(0)).toHaveValue(first.name);
    await expect(form.getByLabel(/email address/i).nth(0)).toHaveValue(first.email);
    await expect(form.getByLabel(/phone number/i).nth(0)).toHaveValue(first.phone);
    await expect(form.getByPlaceholder("DD/MM/YYYY").nth(0)).toHaveValue(first.dob);
    await expect(form.getByLabel(/full name/i).nth(1)).toHaveValue(second.name);
    await expect(form.getByLabel(/email address/i).nth(1)).toHaveValue(second.email);
    await expect(form.getByPlaceholder("DD/MM/YYYY").nth(1)).toHaveValue(second.dob);

    // Gender is a custom select: the trigger shows the human label, followed by
    // the chevron glyph — hence a prefix match rather than an exact one. It is
    // ANCHORED on purpose: "Male" is a substring of "Female", so an unanchored
    // check would pass on the wrong restored value.
    await expect(
      page.getByRole("combobox", { name: "Gender" }).nth(0),
    ).toHaveText(new RegExp(`^${first.gender}`));
    await expect(
      page.getByRole("combobox", { name: "Gender" }).nth(1),
    ).toHaveText(new RegExp(`^${second.gender}`));

    // FR-033: nothing announces the restore. The delivery chip asserted above
    // stays the only notice on the forms.
    await expect(page.getByText(/restored|previously entered/i)).toHaveCount(0);

    // Enabled on arrival (FR-009 unchanged), and it goes through untouched.
    await expect(submit).toBeEnabled();
    await submit.click();
    await page.waitForURL(/\/checkout$/, { timeout: 30_000 });

    const afterRetry = await publicOrder(orderNumber);
    expect(afterRetry.payment_started).toBe(true);
    expect(afterRetry.slots.map((slot) => slot.name).sort()).toEqual([
      "Restored Ayu",
      "Restored Bagus",
    ]);
  });

  /**
   * The other half of FR-030, and the reason the scenario above cannot simply
   * assert "the fields have values": an order nobody has submitted has nothing
   * to restore, and must still open with empty cards. Without this pair, a
   * prefill that fired unconditionally would look correct.
   */
  test("an order whose forms were never submitted still opens empty", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-restore-empty",
      quota: 4,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 2);
    const orderNumber = await guest.agreeToTermsAndBook();

    expect((await publicOrder(orderNumber)).slots.every((slot) => slot.name === null)).toBe(
      true,
    );

    await page.reload();
    const form = page.locator('form[aria-label="Visitor registration"]');
    await expect(form.getByLabel(/full name/i)).toHaveCount(2);
    for (const index of [0, 1]) {
      await expect(form.getByLabel(/full name/i).nth(index)).toHaveValue("");
      await expect(form.getByLabel(/email address/i).nth(index)).toHaveValue("");
      await expect(form.getByPlaceholder("DD/MM/YYYY").nth(index)).toHaveValue("");
    }
    await expect(
      page.getByRole("button", { name: /continue to payment/i }),
    ).toBeDisabled();
  });

  /**
   * "Apply these details to all tickets" on the first card (spec 011 FR-037):
   * the guest fills one card and every ticket is issued to that holder.
   *
   * Three tickets, so the fan-out is shown reaching past the card next door.
   * The first card is edited AFTER the switch is turned on, and it is the edited
   * name that must reach every ticket — a one-off copy taken at that moment would pass
   * a check made only against what was typed before it.
   */
  test("one holder's details applied to every ticket reach every issued ticket", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-apply-to-all",
      quota: 4,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 3);
    const orderNumber = await guest.agreeToTermsAndBook();

    const form = page.locator('form[aria-label="Visitor registration"]');
    await expect(form.getByLabel(/full name/i)).toHaveCount(3);

    await guest.fillHolder(0, defaultHolder);
    await form.getByRole("switch", { name: /apply these details to all tickets/i }).click();

    // The copies are shown, and cannot be edited while the switch is on.
    for (const index of [1, 2]) {
      await expect(form.getByLabel(/full name/i).nth(index)).toHaveValue(defaultHolder.name);
      await expect(form.getByLabel(/full name/i).nth(index)).toBeDisabled();
      await expect(form.getByLabel(/email address/i).nth(index)).toHaveValue(
        defaultHolder.email,
      );
      await expect(form.getByPlaceholder("DD/MM/YYYY").nth(index)).toHaveValue(
        defaultHolder.dob,
      );
      // Anchored: "Male" is a substring of "Female".
      await expect(
        page.getByRole("combobox", { name: "Gender" }).nth(index),
      ).toHaveText(new RegExp(`^${defaultHolder.gender}`));
    }

    // A live mirror, not a one-off copy.
    const renamed = "Budi Santoso Putra";
    await form.getByLabel(/full name/i).nth(0).fill(renamed);
    await expect(form.getByLabel(/full name/i).nth(2)).toHaveValue(renamed);

    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    // Stored per slot: every ticket holds the first card's holder.
    const stored = await publicOrder(orderNumber);
    expect(stored.slots).toHaveLength(3);
    const holderOf = ({ name, email, phone, dob, gender_id }: (typeof stored.slots)[number]) => ({
      name,
      email,
      phone,
      dob,
      gender_id,
    });
    expect(holderOf(stored.slots[0]).name).toBe(renamed);
    expect(holderOf(stored.slots[0]).email).toBe(defaultHolder.email);
    for (const slot of stored.slots) {
      expect(holderOf(slot)).toEqual(holderOf(stored.slots[0]));
    }

    // And issued: three tickets, one per slot, to the same holder.
    expect(await settleOrder(orderNumber)).toBe(200);
    await guest.expectConfirmation();
    const codes = await waitFor(
      () => ticketCodesFor(orderNumber),
      (c) => c.length === 3,
      { what: "three tickets to be issued" },
    );
    expect(new Set(codes).size).toBe(3);
  });

  test("a callback with a bad token is rejected and changes nothing", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-bad-token",
      quota: 4,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    const status = await deliverNotification({
      orderNumber,
      status: PaymentStatus.Completed,
      invalidToken: true,
    });

    expect(status).toBe(401);
    expect(await orderStatusOf(orderNumber)).toBe("PENDING");
    expect(await ticketCodesFor(orderNumber)).toHaveLength(0);
  });

  /**
   * Spec 013. The guest chose while the seats were there and pressed Buy Ticket
   * after they were gone.
   *
   * Before the availability gate this was only caught inside the booking
   * transaction, fired by Agree — so the guest read the entire Terms &
   * Conditions document, ticked the box, and was refused one press from
   * finishing. The gate has to catch it at the button.
   */
  test("a selection that sold out while choosing is refused before the terms", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-sold-out-gate",
      quota: 2,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);

    // Selected while the seats genuinely existed — this is the whole point. A
    // row that already read "Sold out" could not have been selected at all, so
    // seeding an exhausted quota up front would test nothing.
    await guest.selectQuantity(ticketType.name, 2);

    // Somebody else takes them, through the real booking path.
    await bookAsAnotherGuest(event.id, ticketType.id, 2);
    expect(await quotaOf(ticketType.id)).toBe(0);

    await guest.buyTicket();

    // Assert the refusal is SHOWN before asserting the dialog is not: a bare
    // toBeHidden() would pass on the first poll if it happened to run before the
    // dialog rendered, which is a false green on precisely the bug under test.
    await expect(guest.refusals()).toContainText(/someone was a bit faster/i);
    // FR-013: the shortfall figure the server still reports never reaches them.
    await expect(guest.refusals()).not.toContainText(/fewer than/i);
    await expect(page.getByRole("dialog")).toBeHidden();

    // SC-004 as restated by the amendment: the refusal itself moves nobody and
    // empties nothing. The guest is left on the selection page, with the two
    // tickets they picked, reading a message that asks THEM to reload — which is
    // a different thing from being reloaded.
    expect(page.url()).toContain(`/events/${event.slug}/tickets`);
    await expect(page.getByText("Total 2 Tickets")).toBeVisible();

    // Nothing was held: the check reserves nothing, and the guest never reached
    // the call that would have.
    expect(await quotaOf(ticketType.id)).toBe(0);
  });

  /**
   * The same gate, a different reason. An admin closing a sale window while the
   * guest is mid-selection is indistinguishable, from the guest's side, from the
   * seats running out — and both have to be caught at the button.
   */
  test("a ticket whose sales window closed while choosing is refused before the terms", async ({
    page,
  }) => {
    const event = await createEvent(token, {
      slug: "uat-window-gate",
      name: "UAT Window Gate",
    });
    await putTerms(token, event.id, "<p>terms</p>");
    const open = await createTicketType(token, {
      eventId: event.id,
      name: "Regular",
      price: "150000.00",
      quota: 10,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(open.name, 1);

    // The window shuts behind them — a full replace, as the endpoint requires.
    await updateTicketTypeWindow(token, open.id, {
      eventId: event.id,
      name: open.name,
      price: "150000.00",
      quota: 10,
      salesStart: isoDaysFromNow(-3),
      salesEnd: isoDaysFromNow(-1),
    });

    await guest.buyTicket();

    // The same sentence as the sold-out case: to a guest, a closed window and an
    // exhausted quota are one problem — their selection can no longer be bought.
    await expect(guest.refusals()).toContainText(/someone was a bit faster/i);
    await expect(guest.refusals()).not.toContainText(/not currently on sale/i);
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  /**
   * An event with no authored Terms & Conditions has nothing to agree to.
   * Booking already refused it (409001), but only after the guest had been shown
   * a dialog whose body read "not available yet" and whose Agree button could
   * never usefully be pressed. The check stops that dialog existing.
   */
  test("an event with no authored terms is refused before an empty dialog can render", async ({
    page,
  }) => {
    const event = await createEvent(token, {
      slug: "uat-no-terms-gate",
      name: "UAT No Terms Gate",
    });
    const ticketType = await createTicketType(token, {
      eventId: event.id,
      name: "Regular",
      price: "150000.00",
      quota: 10,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    await guest.buyTicket();

    await expect(guest.refusals()).toContainText(/terms & conditions/i);
    // SC-005's negative half: a carve-out keeps its own sentence and must never
    // borrow the general one, which would send the guest off to reload a page
    // that will refuse them again for exactly the same reason.
    await expect(guest.refusals()).not.toContainText(/someone was a bit faster/i);
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  /**
   * Spec 013 User Story 2. An early refusal is worth little if it is a dead end:
   * the guest keeps their selection, adjusts the offending line, and goes on to
   * a paid ticket without reloading or starting over.
   */
  test("a refused guest can adjust the quantity and complete the purchase", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-refusal-recovery",
      quota: 3,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 3);

    // Another buyer leaves exactly one seat, so 3 no longer fits but 1 does.
    await bookAsAnotherGuest(event.id, ticketType.id, 2);
    expect(await quotaOf(ticketType.id)).toBe(1);

    await guest.buyTicket();
    await expect(guest.refusals()).toContainText(/someone was a bit faster/i);

    // The refusal itself cleared nothing (FR-007 as amended): the guest is still
    // on the selection page with the quantities they entered, so they can adjust
    // in place. What the amendment gave up is the selection surviving a RELOAD,
    // which this scenario deliberately does not perform.
    await guest.setQuantity(ticketType.name, 1);

    const orderNumber = await guest.agreeToTermsAndBook();
    expect(orderNumber).toMatch(/^ORD-/);
    expect(await quotaOf(ticketType.id)).toBe(0);

    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    // settleOrder takes the order number alone. The gateway callback carries no
    // amount — buildNotification emits ri/nti/td/tft/tt and a status, and the API
    // settles against the order's own frozen total — so the gross amount this
    // used to compute and pass was discarded by JS and type-checked as an arity
    // error. Removed rather than plumbed through: there is nothing to plumb it to.
    expect(await settleOrder(orderNumber)).toBe(200);

    await guest.expectConfirmation();
    const codes = await waitFor(
      () => ticketCodesFor(orderNumber),
      (c) => c.length === 1,
      { what: "the recovered purchase's ticket to be issued" },
    );
    expect(codes).toHaveLength(1);
  });

  /**
   * Spec 013 FR-013 and FR-013a, added by the 2026-08-19 amendment.
   *
   * The check is advisory — it reserves nothing — so the last seat can go
   * between a passing answer and the Agree press. When it does, booking refuses,
   * and the guest must read the SAME general message they would have read at the
   * button, on a page they can act on. Not a second, more detailed sentence, and
   * not one stranded inside a dialog still covering the page it tells them to
   * reload.
   */
  test("a seat taken between the check and Agree refuses with the same general message", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-race-at-agree",
      quota: 2,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 2);

    // The check genuinely passes: the seats are there when Buy Ticket is pressed.
    await guest.buyTicket();
    await expect(page.getByRole("dialog")).toBeVisible();

    // And they are gone before Agree — through the real booking path, so quota
    // moves as it does in production and the same write invalidates the cache.
    await bookAsAnotherGuest(event.id, ticketType.id, 2);
    expect(await quotaOf(ticketType.id)).toBe(0);

    await guest.agreeExpectingRefusal();

    // Assert the message BEFORE the dialog's absence. A bare toBeHidden() can
    // pass on the first poll and hand back a false green on exactly the bug
    // under test — the same trap the sold-out scenario above guards against.
    await expect(guest.refusals()).toContainText(/someone was a bit faster/i);
    await expect(guest.refusals()).toContainText(
      /no longer available in this quantity/i,
    );

    // FR-013: no remaining-quota figure reaches the guest at either point.
    await expect(guest.refusals()).not.toContainText(/fewer than/i);

    // FR-013a: the dialog got out of the way, so the message sits on the page
    // the guest is told to reload and adjust.
    await expect(page.getByRole("dialog")).toBeHidden();

    // The refused attempt held nothing.
    expect(await quotaOf(ticketType.id)).toBe(0);
  });

  /**
   * Spec 013 SC-005, added by the 2026-08-19 amendment.
   *
   * Two independently-broken lines still produce two reasons on the wire —
   * FR-006 keeps that — but the guest reads one sentence. The count of faults is
   * not something they can act on differently, and naming lines was what the
   * amendment set out to stop.
   */
  test("several offending lines collapse to a single message", async ({ page }) => {
    const event = await createEvent(token, {
      slug: "uat-collapse-many",
      name: "UAT Collapse Many",
    });
    await putTerms(token, event.id, "<p>terms</p>");
    const first = await createTicketType(token, {
      eventId: event.id,
      name: "Day 1",
      price: "100000.00",
      quota: 1,
    });
    const second = await createTicketType(token, {
      eventId: event.id,
      name: "Day 2",
      price: "100000.00",
      quota: 1,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(first.name, 1);
    await guest.selectQuantity(second.name, 1);

    // Two lines broken two different ways, and deliberately WITHOUT booking:
    // booking is throttled per client at 0.33/s burst 5, and this scenario needs
    // no quota to move — only two refusals in one decision. Spending the shared
    // booking allowance here refuses whatever runs next, which is the hazard
    // Principle IX names and Principle VIII asks the suite to avoid.
    await deleteTicketType(token, first.id);
    await updateTicketTypeWindow(token, second.id, {
      eventId: event.id,
      name: second.name,
      price: "100000.00",
      quota: 1,
      salesStart: isoDaysFromNow(-3),
      salesEnd: isoDaysFromNow(-1),
    });

    await guest.buyTicket();

    const alert = guest.refusals();
    await expect(alert).toContainText(/someone was a bit faster/i);

    // Once, not once per broken line.
    const text = (await alert.textContent()) ?? "";
    expect(text.split("Someone was a bit faster!").length - 1).toBe(1);
    expect(text).not.toMatch(/fewer than/i);

    await expect(page.getByRole("dialog")).toBeHidden();
  });

  /**
   * Spec 013 SC-005 names "item no longer available" as reachable in the suite.
   * Deleting the ticket type is the only way to reach it: an inactive package is
   * not refused today, and PACKAGE_UNAVAILABLE is produced by no code path.
   */
  test("a ticket type deleted while choosing is refused with the same message", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-deleted-type",
      quota: 5,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);

    // No order references it yet, so the delete guard allows this.
    await deleteTicketType(token, ticketType.id);

    await guest.buyTicket();

    await expect(guest.refusals()).toContainText(/someone was a bit faster/i);
    await expect(guest.refusals()).not.toContainText(/does not exist/i);
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("a replayed settlement is idempotent", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-replay",
      quota: 4,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    expect(await settleOrder(orderNumber)).toBe(200);
    await waitFor(
      () => ticketCodesFor(orderNumber),
      (c) => c.length === 1,
      { what: "the ticket to be issued" },
    );

    // Gateways retry. The second delivery must be accepted and do nothing.
    expect(await settleOrder(orderNumber)).toBe(200);

    expect(await orderStatusOf(orderNumber)).toBe("PAID");
    expect(await ticketCodesFor(orderNumber)).toHaveLength(1);
  });

  /**
   * Spec 018. The checkout response gains the gateway's own reference for the
   * session, so a caller can match the order against the gateway's records
   * without a second request.
   *
   * Intercepted off the real response the browser receives, not fetched
   * separately: the point is that the app's own checkout call carries it.
   */
  test("the checkout response carries the gateway's external reference", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-ext-ref",
      quota: 5,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);

    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    // Read through the admin surface rather than from a browser response, and
    // that change is the point rather than a workaround: checkout is a server
    // action now (spec 018 FR-014), so the browser never sees the gateway's
    // answer at all. The contract asserted is unchanged — the reference is
    // recorded against the payment, and it is not shown to the buyer.
    const reference = await paymentExternalReference(token, orderNumber);

    // The stub mints the reference from the order number it was handed, so the
    // expected value is deterministic without reaching into the stub.
    expect(reference).toBe(`stub-eri-${orderNumber}`);

    // Present-and-empty is the contract when a gateway supplies none; present
    // and populated is the contract here.
    expect(typeof reference).toBe("string");

    // And the UI is exactly as it was: this is an internal support identifier,
    // meaningless to a buyer, and "keep the ui just like today" is a
    // requirement of this change rather than a side effect of it.
    const rendered = await page.locator("body").textContent();
    expect(rendered).not.toContain(`stub-eri-${orderNumber}`);
  });

});


/**
 * Spec 022 T053 / FR-044-FR-045. Agreement on the BOOKING surface.
 *
 * Most scenarios here re-seed the terms LONG on purpose. Every other scenario in
 * this file uses the default one-paragraph fixture, which fits inside the dialog
 * — and since FR-014d was reversed (2026-08-26) a document that does not overflow
 * its reading area never ticks the box at all. So the scroll route simply has
 * nothing to happen against a short fixture, and a scenario meaning to test it
 * must seed `putLongTerms`.
 *
 * The one deliberate exception is the last scenario, which seeds the SHORT
 * fixture because the short document IS its subject (R401).
 */
test.describe("Agreeing to the terms", () => {
  test("reaching the end of the document ticks the box and turns Agree up", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "booking-gate",
      quota: 5,
    });
    await putLongTerms(token, event.id);

    const journey = new GuestJourney(page);
    await journey.openTicketSelection(event.slug);
    await journey.selectQuantity(ticketType.name, 1);
    await journey.buyTicket();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/clause 1\./i)).toBeVisible();

    // Before the end is reached, "Agree" is rendered as an aria-disabled span so
    // it stays visible and legible while not being actionable. Asserting on the
    // BUTTON role is what tells the two apart — a text assertion would pass in
    // both states and prove nothing.
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toHaveCount(0);

    await expect(dialog.getByRole("checkbox")).not.toBeChecked();

    await journey.readTermsToTheEnd();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toBeVisible();
    await expect(dialog.getByRole("checkbox")).toBeChecked();
  });

  /**
   * Spec 022 R201 / FR-014c, FR-045 (clarified 2026-08-21).
   *
   * The read-through GATE is gone. A guest who does not want to read may tick
   * the box and proceed, and Agree follows the checkbox rather than the scroll
   * position. This is the scenario that distinguishes the two: it never scrolls,
   * so it can only pass if the checkbox is genuinely a control again.
   *
   * Against the pre-2026-08-21 dialog this fails at the first click — the
   * checkbox carried a no-op `onCheckedChange` and could not be ticked at all.
   */
  test("a guest can agree without reading, by ticking the box", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "booking-tick-unread",
      quota: 5,
    });
    await putLongTerms(token, event.id);

    const journey = new GuestJourney(page);
    await journey.openTicketSelection(event.slug);
    await journey.selectQuantity(ticketType.name, 1);
    await journey.buyTicket();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // Still at the top of a deliberately long document. Nothing has been read,
    // and the assertion below is what proves it: clause 1 is on screen.
    await expect(dialog.getByText(/clause 1\./i)).toBeVisible();
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toHaveCount(0);

    // Tick it deliberately, without scrolling a single pixel.
    await dialog.getByRole("checkbox").click();
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toBeVisible();

    // And it actually books — the guest is carried onward to the holder forms,
    // which is the difference between "the button appeared" and "consent counted".
    await dialog.getByRole("button", { name: /^agree$/i }).click();
    await page.waitForURL(/\/orders\/[^/]+$/, { timeout: 30_000 });
  });

  /**
   * Spec 022 R213 / FR-045a.
   *
   * The automatic tick fires at most once per opening and must never overwrite a
   * deliberate untick. Scrolling away from the end and back is the cheapest way
   * to make a re-syncing implementation show itself: one that tracks the scroll
   * position rather than latching will silently re-tick a box the guest cleared
   * on purpose — an automatic action overriding a deliberate one, about consent.
   */
  test("the automatic tick does not override a deliberate untick", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "booking-tick-latch",
      quota: 5,
    });
    await putLongTerms(token, event.id);

    const journey = new GuestJourney(page);
    await journey.openTicketSelection(event.slug);
    await journey.selectQuantity(ticketType.name, 1);
    await journey.buyTicket();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await journey.readTermsToTheEnd();
    await expect(dialog.getByRole("checkbox")).toBeChecked();

    // The guest changes their mind.
    await dialog.getByRole("checkbox").click();
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toHaveCount(0);

    // Scroll away from the end and back. Nothing about this is the guest
    // agreeing, so nothing about it may tick the box.
    const region = dialog.getByRole("region", { name: /terms and conditions/i });
    await region.evaluate((el) => el.scrollTo({ top: 0 }));
    await region.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));

    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toHaveCount(0);
  });

  test("a guest who reads to the end can complete the booking", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "booking-gate-through",
      quota: 5,
    });
    await putLongTerms(token, event.id);

    const journey = new GuestJourney(page);
    await journey.openTicketSelection(event.slug);
    await journey.selectQuantity(ticketType.name, 1);

    const orderNumber = await journey.agreeToTermsAndBook();
    expect(orderNumber).toMatch(/^ORD-/);
  });

  /**
   * Spec 022 R401 / FR-014d, REVERSED 2026-08-26.
   *
   * The reported defect. FR-014d used to say a document too short to scroll had
   * its end "already reached", so the box ticked itself as the modal opened — a
   * guest shown two lines of text arrived at a pre-agreed checkbox they never
   * touched. It now must stay clear.
   *
   * This is the ONLY scenario covering the amended rule on this surface, and per
   * Principle VIII's bugfix rule it was confirmed RED against the unfixed dialog
   * before the guard landed: it failed at the first `not.toBeChecked()`.
   *
   * Deliberately does not press Agree. The rule under test is about the checkbox,
   * booking would prove nothing extra here, and `POST /ticket/book` is the request
   * the suite has no throttle budget for (R217).
   */
  test("a document too short to scroll does NOT tick the box", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "booking-short-terms",
      quota: 5,
    });
    // Deliberately NO putLongTerms. `createSellableEvent` seeds a one-paragraph
    // document, which is exactly the case under test.

    const journey = new GuestJourney(page);
    await journey.openTicketSelection(event.slug);
    await journey.selectQuantity(ticketType.name, 1);
    await journey.buyTicket();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Guard the premise. If that fixture ever grows past the reading area this
    // scenario would still pass, while testing something else entirely.
    const region = dialog.getByRole("region", { name: /terms and conditions/i });
    await expect(region).toBeVisible();
    const overflows = await region.evaluate(
      (el) => el.scrollHeight > el.clientHeight + 4,
    );
    expect(overflows).toBe(false);

    // The whole document is on screen and there is nothing to scroll. The guest
    // has been SHOWN the text, which is not the same as having agreed to it.
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toHaveCount(0);

    // Give the IntersectionObserver every chance to fire. On a short document the
    // trailing sentinel sits permanently inside the root's viewport, so an
    // implementation that guards `evaluate()` but not `fire()` ticks the box here
    // — the exact half-fix this scenario exists to catch (research.md D22).
    await page.waitForTimeout(750);
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();

    // Acceptance is never impossible in this state, only never automatic.
    await dialog.getByRole("checkbox").click();
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toBeVisible();
  });

  /**
   * Spec 022 R407 / FR-047a, new 2026-08-26.
   *
   * Whether a document overflows is a property of the document AND the reading
   * area, so it changes when the window does — a rotated phone, a resized
   * window, an on-screen keyboard. FR-047a says re-measure on every resize while
   * the tick is pending, in BOTH directions, and never latch the armed state.
   *
   * This is the only coverage that requirement has, and the GROW direction is the
   * half an implementation gets wrong: latching "it overflowed once, so the tick
   * stays armed" reinstates the reported defect backwards — a document that
   * overflows only while the keyboard is up would tick itself the moment the
   * keyboard closes and everything fits on screen.
   *
   * The dialog is `max-h-[calc(100dvh-6rem)]`, so the reading area is
   * viewport-proportional and `setViewportSize` genuinely moves it. Width is held
   * constant on purpose: changing it would re-wrap the text and change the
   * document's height too, leaving the measurement ambiguous.
   */
  test("resizing re-measures overflow in both directions", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "booking-resize",
      quota: 5,
    });
    await putTerms(token, event.id, longTermsHtml(8));

    const journey = new GuestJourney(page);
    await journey.openTicketSelection(event.slug);
    await journey.selectQuantity(ticketType.name, 1);
    await journey.buyTicket();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const region = dialog.getByRole("region", { name: /terms and conditions/i });
    await expect(region).toBeVisible();

    const overflows = () =>
      region.evaluate((el) => el.scrollHeight > el.clientHeight + 4);

    // Short area: the document overflows, and sitting at the top is not the end.
    // POLLED, like the two measurements below. The region is visible from the
    // moment the dialog opens, holding "Loading terms…" until the document
    // arrives, and a placeholder does not overflow. A one-shot read measured
    // whichever it caught. Measured 2026-09-24: with the terms read held back
    // 2s, the one-shot read failed and this poll passed.
    await expect.poll(overflows).toBe(true);
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();

    // GROW until the whole document fits. The guest still has not agreed to
    // anything — they have merely been shown all of it at once, which is exactly
    // the state FR-014d says is manual-only.
    await page.setViewportSize({ width: 900, height: 1600 });
    await expect.poll(overflows).toBe(false);

    // The ResizeObserver has fired and the bottom test now passes trivially, so
    // this is precisely where a latched or unguarded implementation ticks.
    await page.waitForTimeout(750);
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toHaveCount(0);

    // SHRINK back into overflow: the automatic tick must arm again, not stay
    // disabled by having once been disarmed.
    await page.setViewportSize({ width: 900, height: 600 });
    await expect.poll(overflows).toBe(true);
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();

    // And reaching the end now ticks it, as it always did.
    await journey.readTermsToTheEnd();
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toBeVisible();
  });
});


/**
 * Spec 022 T053a / FR-050-FR-051. The "Terms & Conditions changed" refusal.
 *
 * This scenario exists because the refusal was DEAD CODE. `UpsertEventTerms` is
 * `ON CONFLICT (event_id) DO UPDATE` on a UNIQUE `event_id`, so an admin edit
 * overwrites the row in place and PRESERVES its id — and the check compared ids.
 * It could never fire for the case its own doc comment described. The fix
 * compares `updated_at`; this is what holds it fixed.
 *
 * Reverting the comparison back to the id makes this fail, which is how it was
 * verified rather than assumed.
 */
test.describe("Terms republished while the guest is reading them", () => {
  test("agreeing is refused and the guest must accept the new version", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "terms-republished",
      quota: 5,
    });
    await putLongTerms(token, event.id);

    const journey = new GuestJourney(page);
    await journey.openTicketSelection(event.slug);
    await journey.selectQuantity(ticketType.name, 1);
    await journey.buyTicket();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await journey.readTermsToTheEnd();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toBeVisible();

    // The server compares the version to WHOLE-SECOND precision, so a republish
    // inside the same second as the guest's read is not detected. Crossing the
    // boundary is what makes this deterministic — and the wait documents a real
    // if narrow limitation rather than papering over a flaky test.
    await new Promise((r) => setTimeout(r, 1_200));

    // The admin republishes underneath them. Different content, and — crucially —
    // the SAME row id, which is exactly the case an id comparison cannot see.
    await putTerms(token, event.id, longTermsHtml(70));

    await dialog.getByRole("button", { name: /^agree$/i }).click();

    // Refused: the guest is not carried onward to the holder forms.
    await expect(dialog).toBeHidden();
    await expect(page).not.toHaveURL(/\/orders\/[^/]+$/);

    // And re-consenting starts from an unticked box against the CURRENT
    // document, so Agree is not sitting there already available above text the
    // guest has never been shown. They need not read it — but they must agree to
    // it again, deliberately (FR-051).
    await journey.buyTicket();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^agree$/i })).toHaveCount(0);
  });


  /**
   * Eleven guests, eleven networks, and none of them refused (SC-021, FR-005c).
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * This is the check that the address forwarding was actually implemented, and
   * it is here because the failure it catches is invisible any other way.
   *
   * Booking sits behind a per-IP limiter: `bookRate` 0.33/s with a burst of 5.
   * Before frontend-architecture-refactor the browser called the API directly, so the API saw eleven
   * distinct clients and limited each on its own. Now every call is made by the
   * APPLICATION SERVER on the guest's behalf — so unless the server forwards the
   * guest's own address, the API sees eleven bookings from ONE client and
   * refuses everything past the sixth.
   *
   * Nothing in a single-user test can show that. A developer clicking through
   * one purchase is one address either way; the defect appears only under
   * concurrent load, which in practice means in production, on a launch day,
   * against real buyers.
   *
   * Deliberately eleven rather than six: past the burst with enough margin that
   * a passing run cannot be luck.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  test("eleven guests from eleven networks are all served, none rate-limited", async ({
    browser,
  }) => {
    const GUESTS = 11;

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-eleven-networks",
      // One each, and enough for all of them — a quota refusal would be a
      // different failure wearing the same clothes.
      quota: GUESTS,
    });

    // A distinct address per guest, presented the way a reverse proxy would.
    // A browser cannot set this header itself; the suite does it because it is
    // standing in for the proxy in front of the application server, and
    // TRUST_PROXY_HEADERS is set for exactly this run (playwright.config.ts).
    const contexts = await Promise.all(
      Array.from({ length: GUESTS }, (_, i) =>
        browser.newContext({
          extraHTTPHeaders: { "X-Forwarded-For": `203.0.113.${i + 10}` },
        }),
      ),
    );

    try {
      // Concurrently, because a serial run would spread the calls out past the
      // limiter's window and pass without proving anything.
      const outcomes = await Promise.all(
        contexts.map(async (context) => {
          const page = await context.newPage();
          const guest = new GuestJourney(page);
          try {
            await guest.openTicketSelection(event.slug);
            await guest.selectQuantity(ticketType.name, 1);
            const orderNumber = await guest.agreeToTermsAndBook();
            return { ok: true as const, orderNumber };
          } catch (error) {
            return { ok: false as const, reason: String(error) };
          }
        }),
      );

      const refused = outcomes.filter((o) => !o.ok);
      expect(
        refused,
        `${refused.length} of ${GUESTS} guests were refused — the application ` +
          `server is not forwarding each guest's address, so the API sees them ` +
          `all as one client (frontend-architecture-refactor FR-005c)`,
      ).toEqual([]);

      // Eleven DISTINCT orders, not one order eleven times: a helper that
      // silently reused a session would satisfy the count above.
      const orderNumbers = outcomes
        .filter((o) => o.ok)
        .map((o) => (o as { orderNumber: string }).orderNumber);
      expect(new Set(orderNumbers).size).toBe(GUESTS);

      // And the quota agrees. This is the independent check: the browser could
      // be wrong about what it was shown, but the database cannot be wrong about
      // what was taken.
      expect(await quotaOf(ticketType.id)).toBe(0);
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
    }
  });

  /**
   * SC-022 — a forwarded address from an untrusted caller — is NOT tested here,
   * and the reason is worth recording rather than leaving as a gap.
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * This suite runs entirely on loopback. The API trusts `X-Forwarded-For` from
   * loopback and the private ranges precisely because that is where the
   * application server sits — so a spec presenting the header "directly, as a
   * guest" is indistinguishable from the application server presenting it, and
   * the API is right to believe it. A test written here passes or fails on the
   * suite's own network topology rather than on the behaviour under test.
   *
   * It was written, run, and removed: all eight spoofed bookings were accepted,
   * which is correct behaviour being reported as a failure.
   *
   * The requirement is covered where the distinction is real — in Go, against
   * the extractor itself, with the caller's address controlled:
   * `backend/pkg/httpx/realip_test.go`, in particular
   * `TestForwardedAddressIsRefusedFromAnUntrustedCaller` and
   * `TestTrustNoProxyIgnoresTheHeaderEntirely`.
   * ─────────────────────────────────────────────────────────────────────────────
   */

  /**
   * The rule the other six depend on: the browser never talks to the ticketing
   * API (SC-023, SC-024, FR-001).
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * This one is defined by ABSENCE, which is why it needs its own scenario. Every
   * other test here passes whether the browser fetches from the API directly or
   * through the application server — the screens look identical either way. The
   * only way to see the difference is to watch what the browser actually asks
   * for, across a whole purchase.
   *
   * So this drives the complete journey — catalogue, selection, terms, booking,
   * holder forms, QRIS, settlement, issued tickets — with every request the page
   * makes recorded, and then asserts the API's origin appears in none of them.
   *
   * A failure here does not look like a bug in the interface. It looks like the
   * API's address being published to every visitor, its CORS policy becoming
   * load-bearing, and per-address rate limits being applied to the wrong
   * address — none of which shows up on a screen.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  test("the browser never addresses the ticketing API, start to finish", async ({
    page,
  }) => {
    const apiOrigin = new URL(config.apiURL).origin;

    // Every request the PAGE initiates. Playwright reports the browser's own
    // requests here — a fetch made by the application server never appears,
    // which is exactly the distinction under test.
    const addressed: string[] = [];
    const scripts = new Set<string>();
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith(apiOrigin)) addressed.push(url);
      if (request.resourceType() === "script") scripts.add(url);
    });

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-no-browser-api-calls",
      quota: 5,
    });

    const guest = new GuestJourney(page);
    // Straight to the event. Visiting the catalogue first aborted the next
    // navigation (ERR_ABORTED): `goto` resolves on commit, and the second
    // started while the first was still streaming. The catalogue adds nothing
    // here — this test is about which origins the page addresses, and the
    // listener is attached before any of them.
    await guest.openEvent(event.slug);
    await guest.goToTicketSelection();
    await guest.selectQuantity(ticketType.name, 1);

    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    // The QRIS screen: a live status stream, and before frontend-architecture-refactor the most
    // API-chatty surface in the product.
    await guest.expectAwaitingPayment();

    await settleOrder(orderNumber);
    await guest.expectConfirmation();

    expect(
      addressed,
      `the browser addressed the ticketing API ${addressed.length} time(s) ` +
        `— the published address is meant to be gone entirely (frontend-architecture-refactor FR-001)`,
    ).toEqual([]);

    // And the address is absent from what was SHIPPED, not merely unused at
    // runtime. A value baked into the bundle is disclosed to every visitor
    // whether or not any code path happens to read it.
    //
    // The scripts are collected from the responses the page actually loaded
    // rather than by querying the DOM: this suite is a Node program with no DOM
    // types, so `page.evaluate` would not compile.
    const host = new URL(config.apiURL).host;
    const leaking: string[] = [];
    for (const url of scripts) {
      const body = await page.request.get(url).then((r) => r.text());
      if (body.includes(host)) leaking.push(url);
    }
    expect(
      leaking,
      `the API's host appears in JavaScript served to the browser`,
    ).toEqual([]);
  });

  /**
   * The wrong screen is never sent, let alone painted (FR-010f, SC-039).
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * A guest opening a confirmation URL for an order nobody has paid must land on
   * the right step without seeing the wrong one. That used to be impossible: the
   * destination was decided in the browser after the order arrived, so the
   * confirmation screen painted first and was replaced — a guest saw "Payment
   * Successful!" for an order they had not paid for.
   *
   * ASSERTED ON THE BODY, and the reason is a finding worth recording.
   *
   * SC-039 is worded as "arrives as a redirect in the response itself", and two
   * attempts to assert that literally both failed against working code. This
   * framework version answers a server-component `redirect()` with a **200
   * carrying a redirect instruction**, not a 3xx: `redirectedFrom()` is null and
   * the status is 200 even though the server, not the browser, decided. The
   * server log for this scenario reads 200 /success → 200 /orders/{n}.
   *
   * What FR-010f actually forbids is the guest SEEING the wrong screen, and that
   * survives the mechanism change intact: the response for the wrong step
   * carries none of its markup. Asserting on the body is therefore both closer
   * to the requirement and deterministic, where watching for a flash would pass
   * on a fast machine for the wrong reason.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  test("a wrong-step URL never sends the wrong screen's markup", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-redirect-before-paint",
      quota: 3,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    // The order is PENDING with no payment started, so the confirmation screen
    // is the wrong step for it.
    const response = await page.goto(
      `/events/${event.slug}/orders/${orderNumber}/success`,
    );

    // Nothing belonging to the confirmation screen was transmitted. This is the
    // assertion that matters: markup that never arrives cannot flash.
    const body = (await response?.text()) ?? "";
    expect(
      body,
      "the response for the wrong step carried the confirmation screen's " +
        "markup — the guest would see it paint before being moved (FR-010f)",
    ).not.toMatch(/payment successful/i);

    // And the guest ends on the step the order is actually on.
    await page.waitForURL((url) => !url.pathname.endsWith("/success"), {
      timeout: 15_000,
    });
    expect(page.url()).toContain(orderNumber);
    await expect(page.getByText(/payment successful/i)).toHaveCount(0);
  });

  test("a replayed settlement is idempotent", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-replay",
      quota: 4,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();

    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();

    expect(await settleOrder(orderNumber)).toBe(200);
    await waitFor(
      () => ticketCodesFor(orderNumber),
      (c) => c.length === 1,
      { what: "the ticket to be issued" },
    );

    // Gateways retry. The second delivery must be accepted and do nothing.
    expect(await settleOrder(orderNumber)).toBe(200);

    expect(await orderStatusOf(orderNumber)).toBe("PAID");
    expect(await ticketCodesFor(orderNumber)).toHaveLength(1);
  });

  /**
   * Spec 023. The checkout response gains the gateway's own reference for the
   * session, so a caller can match the order against the gateway's records
   * without a second request.
   *
   * Intercepted off the real response the browser receives, not fetched
   * separately: the point is that the app's own checkout call carries it.
   */
  test("the checkout response carries the gateway's external reference", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "uat-ext-ref",
      quota: 5,
    });

    const guest = new GuestJourney(page);
    await guest.openTicketSelection(event.slug);
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);

    await guest.payWithQris();
    await guest.expectAwaitingPayment();

    // Read through the admin surface rather than from a browser response, and
    // that change is the point rather than a workaround: checkout is a server
    // action now (frontend-architecture-refactor FR-014), so the browser never sees the gateway's
    // answer at all. The contract asserted is unchanged — the reference is
    // recorded against the payment, and it is not shown to the buyer.
    const reference = await paymentExternalReference(token, orderNumber);

    // The stub mints the reference from the order number it was handed, so the
    // expected value is deterministic without reaching into the stub.
    expect(reference).toBe(`stub-eri-${orderNumber}`);

    // Present-and-empty is the contract when a gateway supplies none; present
    // and populated is the contract here.
    expect(typeof reference).toBe("string");

    // And the UI is exactly as it was: this is an internal support identifier,
    // meaningless to a buyer, and "keep the ui just like today" is a
    // requirement of this change rather than a side effect of it.
    const rendered = await page.locator("body").textContent();
    expect(rendered).not.toContain(`stub-eri-${orderNumber}`);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * THE EVENT'S OWN MARK, ON THE PAGES A BUYER SEES (spec 031 US1, US4).
 *
 * The header is resolved in the BROWSER — `useCurrentEventSlug` reads the child
 * segment's params from a layout above `events/[slug]`, which is what let the
 * mark become per-event without relocating any route chrome (FR-008a).
 *
 * That has a consequence every assertion here depends on: the server renders the
 * platform mark and the event's logo replaces it once the read lands. SC-006 is
 * written about the SETTLED state for exactly this reason, so these use
 * `toHaveAttribute`, whose auto-retry waits for the outcome. A synchronous read
 * after `goto` would pin the transition instead — and would pass today and fail
 * the day the read got slower.
 * ═══════════════════════════════════════════════════════════════════════════
 */
test.describe("the event's brand mark", () => {
  const markOf = (page: import("@playwright/test").Page) =>
    page.getByRole("banner").getByRole("img").first();

  test("an event's own logo follows the guest through the journey", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "logo-journey",
      name: "Logo Journey",
      quota: 5,
    });
    const logoURL = await attachEventLogo(event.id, token);

    // FR-004: the detail page, which is where a shared link lands.
    await page.goto(`/events/${event.slug}`);
    await expect(markOf(page)).toHaveAttribute("src", signedLinkTo(logoURL));

    // …and it persists into the selection step rather than being a property of
    // one page. The rail and countdown remount around it; the header does not.
    await page.goto(`/events/${event.slug}/tickets`);
    await expect(markOf(page)).toHaveAttribute("src", signedLinkTo(logoURL));
  });

  /*
    FR-005. `/events` shares the `/events` prefix with every event-scoped page
    but names no event, which is precisely why the mark is resolved from
    `useParams` rather than from a pathname test — a `startsWith` would show one
    event's logo over a list of everybody's.
  */
  test("the event listing keeps the platform mark", async ({ page }) => {
    const { event } = await createSellableEvent(token, {
      slug: "logo-listing",
      name: "Logo Listing",
      quota: 5,
    });
    await attachEventLogo(event.id, token);

    await page.goto("/events");

    // The platform mark is Manjo's since spec 033 (FR-005).
    await expect(markOf(page)).toHaveAttribute("src", "/brand/manjo.png");
    await expect(
      page.getByRole("banner").getByRole("img", { name: "Manjo" }),
    ).toBeVisible();
  });

  /*
    Spec 033 FR-006 (amending 031 FR-007). An event that never uploaded a logo
    is ORDINARY, not an error, and it wears the platform's Manjo mark — ALONE.

    It was a ticket glyph beside the event's name until the 2026-11-11
    clarification withdrew the name, so both the name and the glyph are asserted
    ABSENT from the banner: either coming back is the old rule returning. The
    glyph is matched by its lucide class rather than as "any svg", because the
    banner also holds the Help link's WhatsApp icon.
  */
  test("an event with no logo shows the Manjo mark alone", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "logo-absent",
      name: "Unbranded Festival",
      quota: 5,
    });

    await page.goto(`/events/${event.slug}`);

    const banner = page.getByRole("banner");
    await expect(banner.getByRole("img", { name: "Manjo" })).toBeVisible();
    await expect(markOf(page)).toHaveAttribute("src", "/brand/manjo.png");
    await expect(banner.getByText("Unbranded Festival")).toHaveCount(0);
    await expect(banner.locator("svg.lucide-ticket")).toHaveCount(0);
  });

  /*
    SC-005, and the point of the whole degradation design: the mark is
    DECORATION. An event page that cannot resolve one still sells tickets.

    Exercised by pointing the event at a logo and then making the address
    unresolvable, which is what a store outage looks like to a browser — the
    page's own read succeeded, the image's did not.
  */
  test("a logo that cannot be fetched does not break the page", async ({
    page,
  }) => {
    const { event } = await createSellableEvent(token, {
      slug: "logo-unreachable",
      name: "Store Down",
      quota: 5,
    });
    await attachEventLogo(event.id, token);

    // Every request for the stored object fails, the header included. New logos
    // land under event/ (spec 032 FR-025): a pattern naming the old brand/ folder
    // would match nothing, the image would load, and this would test nothing —
    // so the scenario RECORDS what it aborted, and fails if that was nothing.
    const aborted: string[] = [];
    await page.route("**/ticketing/event/**", (route) => {
      aborted.push(route.request().url());
      return route.abort();
    });

    await page.goto(`/events/${event.slug}`);

    // The page is whole: its heading rendered and Buy Ticket is reachable.
    await expect(
      page.getByRole("heading", { name: "Store Down" }).first(),
    ).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();
    // …and the outage really happened: the logo's signed request was refused.
    await expect.poll(() => aborted.length).toBeGreaterThan(0);
    expect(aborted[0]).toContain("X-Amz-Signature=");

    // Spec 033 FR-008: and the header shows the Manjo mark in its place, not a
    // broken image. The page surviving was never the whole promise — a guest
    // looking at a broken-image icon over the event they are buying reads it as
    // a broken site.
    await expect(
      page.getByRole("banner").getByRole("img", { name: "Manjo" }),
    ).toBeVisible();
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * THE BUYER'S DOCUMENTS CARRY THE EVENT'S MARK (spec 031 US2, FR-009, FR-010).
 *
 * Read off the real message, after a real SMTP hop, because that is the only
 * place the property is observable. `orders.email_sent` says a send succeeded
 * and nothing about which logo was in it.
 *
 * The mark travels as an INLINE PART, never as a link (FR-010): mainstream
 * clients block remote images by default, so a linked logo is invisible for a
 * large share of recipients — and a remote fetch from a transactional receipt
 * is shaped exactly like a tracking pixel.
 * ═══════════════════════════════════════════════════════════════════════════
 */
test.describe("the event's mark on the buyer's documents", () => {
  test("the ticket email embeds the event's own logo", async ({ page }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "logo-delivery",
      name: "Logo Delivery",
      quota: 5,
    });
    await putTerms(token, event.id, "<p>Standard terms apply.</p>");

    const chosen = Buffer.from(
      (await import("../support/images")).PNG_64,
      "base64",
    );
    await attachEventLogo(event.id, token, chosen);

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);
    await guest.goToTicketSelection();
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await guest.expectAwaitingPayment();
    expect(await settleOrder(orderNumber)).toBe(200);
    await guest.expectConfirmation();

    const mail = await waitForMail(defaultHolder.email);

    // ONE inline logo part, named for the EVENT's mark rather than the
    // platform's. The platform default is `manjo.png` (spec 033), so this name
    // is itself the evidence that an event logo was resolved.
    const logoPart = mail.Inline.find((part) =>
      part.FileName.startsWith("event-logo."),
    );
    expect(
      logoPart,
      "the event's own mark was not embedded — the platform default was used",
    ).toBeDefined();

    // The bytes are the organiser's image, not a re-render of something else.
    const embedded = await downloadAttachment(mail.ID, logoPart!.PartID);
    expect(embedded.equals(chosen)).toBe(true);

    // FR-010: the body REFERENCES it by content ID, and every cid: in the body
    // resolves to a part that is actually attached. A dangling reference renders
    // as a broken image and raises no error anywhere.
    const referenced = cidReferences(mail.HTML);
    expect(referenced).toContain(logoPart!.FileName);
    for (const cid of referenced) {
      expect(mail.Inline.map((part) => part.FileName)).toContain(cid);
    }

    // And nothing is fetched from the network to render the header.
    expect(mail.HTML).not.toContain("<img src=\"http");

    // Spec 033 FR-015: the event's own mark is described by the EVENT, not by
    // the platform's configured site name.
    expect(mail.HTML).toContain(`alt="${event.name}"`);
  });

  /*
    US4 / FR-016, and the reason FR-016a had to be fixed first: the mark is
    DECORATION. An event with no logo is delivered identically, carrying the
    platform's — a buyer's tickets never depend on branding.
  */
  test("an event with no logo still delivers, carrying the platform mark", async ({
    page,
  }) => {
    const { event, ticketType } = await createSellableEvent(token, {
      slug: "logo-delivery-none",
      name: "Unbranded Delivery",
      quota: 5,
    });
    await putTerms(token, event.id, "<p>Standard terms apply.</p>");

    const guest = new GuestJourney(page);
    await guest.openEvent(event.slug);
    await guest.goToTicketSelection();
    await guest.selectQuantity(ticketType.name, 1);
    const orderNumber = await guest.agreeToTermsAndBook();
    await guest.fillHolder(0, defaultHolder);
    await guest.payWithQris();
    await guest.expectAwaitingPayment();
    expect(await settleOrder(orderNumber)).toBe(200);
    await guest.expectConfirmation();

    const mail = await waitForMail(defaultHolder.email);

    // Both documents arrive, unchanged by the absence of a logo.
    expect(mail.Attachments).toHaveLength(2);
    const platformPart = mail.Inline.find(
      (part) => part.FileName === "manjo.png",
    );
    expect(
      platformPart,
      "the Manjo mark is the fallback, and it must still be embedded",
    ).toBeDefined();
    expect(
      mail.Inline.some((part) => part.FileName.startsWith("event-logo.")),
      "an event with no logo must not produce an event-logo part",
    ).toBe(false);

    // Spec 033 FR-004: the bytes the buyer receives are the SAME artwork the web
    // serves. The API embeds its own copy (separate build contexts — research
    // R3); this is the one place the two copies meet after a real SMTP hop.
    const shipped = readFileSync(
      path.join(import.meta.dirname, "..", "..", "public", "brand", "manjo.png"),
    );
    const embedded = await downloadAttachment(mail.ID, platformPart!.PartID);
    expect(
      embedded.equals(shipped),
      "the email's fallback mark is not the Manjo asset the web serves",
    ).toBe(true);

    // FR-015: and it is described as what it is.
    expect(mail.HTML).toContain('alt="Manjo"');
  });
});
