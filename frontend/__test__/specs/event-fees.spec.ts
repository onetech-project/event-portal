import { expect, test } from "@playwright/test";

import {
  adminLogin,
  bookAsAnotherGuest,
  createFee,
  createFeeExpectingRefusal,
  createSellableEvent,
  eventFeeList,
  publicOrder,
} from "../support/api";
import { resetDatabase, seedAdmin } from "../support/db";
import { clientIdentity, config } from "../support/env";
import { AdminConsole } from "../support/journey";

// This file's own client identity, so its requests never draw on another
// spec file's throttle allowance (frontend-architecture-refactor FR-038g-i).
test.use(clientIdentity("event-fees"));

/**
 * FEE SCOPE, through the assembled system (spec 027 FR-228, SC-026).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A fee is GLOBAL — applied to every booking on every event — or EVENT-scoped.
 * A booking applies the UNION of both. There is no inheritance and no override:
 * an event cannot opt out of a global fee, which is exactly what makes it safe
 * to hand an event Admin the Fee tab.
 *
 * These run against real bookings rather than against the fee list, because the
 * property that matters is what a GUEST IS CHARGED. A fee list that reads
 * correctly while `computeFeeLines` applies the wrong set is the defect this
 * file exists to catch.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `resetDatabase` TRUNCATES `fees`, so a run starts with neither kind. Migration
 * 000010's seeded PPN and Admin Fee are not present here — every scenario seeds
 * what it means to assert, which is what lets scenario 1 create a global fee
 * BEFORE the event it must reach.
 */
test.describe("Fee scope", () => {
  test.beforeEach(async () => {
    await resetDatabase();
    await seedAdmin();
  });

  /**
   * THE CASE FOR THE TWO-SCOPE MODEL, over the per-event-copy model it
   * superseded.
   *
   * The fee is created FIRST and the event second. Under the superseded model
   * this event would have been created with an empty fee list and charged its
   * subtotal alone — the accepted cost recorded and then removed on 2026-09-11.
   * No pre-existing scenario can catch this, because none creates a fee before
   * an event.
   */
  test("a global fee reaches an event created afterwards", async () => {
    const token = await adminLogin();

    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "10.00" });

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "fees-later-event",
      price: "100000.00",
      quota: 10,
    });

    const booked = await bookAsAnotherGuest(event.id, ticketType.id, 1);
    const order = await publicOrder(booked.order_id);

    expect(order.subtotal).toBe("100000.00");
    expect(order.total_amount).toBe("110000.00");
    expect(order.fees.map((f) => f.name)).toContain("PPN (10%)");
  });

  /**
   * An event with NO fees of its own is priced `subtotal + globals`, NOT at its
   * subtotal. The assertion a reader is most likely to assume is already
   * covered, and the one that would have failed under the superseded model.
   */
  test("an event with no fees of its own still charges the platform fees", async () => {
    const token = await adminLogin();

    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "10.00" });
    await createFee(token, {
      name: "Admin Fee",
      feeType: "FIXED",
      value: "1200.00",
      position: 2,
    });

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "fees-globals-only",
      price: "100000.00",
      quota: 10,
    });

    // Its own list is empty — a PRICED state, not a misconfiguration.
    const ownFees = (await eventFeeList(token, event.id)).filter(
      (f) => f.scope === "EVENT",
    );
    expect(ownFees).toHaveLength(0);

    const booked = await bookAsAnotherGuest(event.id, ticketType.id, 1);
    const order = await publicOrder(booked.order_id);

    expect(order.total_amount).toBe("111200.00");
  });

  /**
   * Two events, two answers, and neither sees the other's row. An event fee is
   * ADDED to the globals rather than replacing them.
   */
  test("two events with different fees price the same basket differently", async () => {
    const token = await adminLogin();

    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "10.00" });

    const a = await createSellableEvent(token, {
      slug: "fees-event-a",
      price: "100000.00",
      quota: 10,
    });
    const b = await createSellableEvent(token, {
      slug: "fees-event-b",
      price: "100000.00",
      quota: 10,
    });

    await createFee(token, {
      name: "Service",
      feeType: "FIXED",
      value: "5000.00",
      position: 2,
      eventId: a.event.id,
    });

    const orderA = await publicOrder(
      (await bookAsAnotherGuest(a.event.id, a.ticketType.id, 1)).order_id,
    );
    const orderB = await publicOrder(
      (await bookAsAnotherGuest(b.event.id, b.ticketType.id, 1)).order_id,
    );

    // A: 100000 + 10% + 5000. B: 100000 + 10%.
    expect(orderA.total_amount).toBe("115000.00");
    expect(orderB.total_amount).toBe("110000.00");

    // And neither carries the other's line.
    expect(orderA.fees.map((f) => f.name)).toEqual(["PPN (10%)", "Service"]);
    expect(orderB.fees.map((f) => f.name)).toEqual(["PPN (10%)"]);
  });

  /**
   * GLOBALS FIRST on the frozen lines, whatever the positions say. Presentation
   * only — no fee is computed on another fee — but it is what every receipt
   * reads, so it is pinned rather than left to chance.
   */
  test("platform fees are listed before the event's own", async () => {
    const token = await adminLogin();

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "fees-ordering",
      price: "100000.00",
      quota: 10,
    });

    // The event fee takes position 1 and the global position 9, so position
    // alone would put them the other way round.
    await createFee(token, {
      name: "Service",
      feeType: "FIXED",
      value: "5000.00",
      position: 1,
      eventId: event.id,
    });
    await createFee(token, {
      name: "PPN",
      feeType: "PERCENT",
      value: "10.00",
      position: 9,
    });

    const order = await publicOrder(
      (await bookAsAnotherGuest(event.id, ticketType.id, 1)).order_id,
    );

    expect(order.fees.map((f) => f.name)).toEqual(["PPN (10%)", "Service"]);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE MOST CONSEQUENTIAL ASSERTION IN THIS FILE.
   *
   * A second GLOBAL fee of one name must be refused. Against the tidy-looking
   * composite index `UNIQUE (event_id, name)` this INSERT SUCCEEDS, because
   * PostgreSQL treats NULL as distinct from NULL — and from that moment every
   * event in the product applies PPN twice, silently, on every order. Only the
   * partial index `UNIQUE (name) WHERE event_id IS NULL` refuses it.
   *
   * Verified RED against a composite index before the partial ones shipped:
   * the create answered 201 instead of 409, and the duplicate rows then made
   * the correct index impossible to install without deleting data.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  /**
   * Spec 026 FR-019b, SC-064. A VALUE THE API CANNOT READ IS REFUSED UNDER ITS
   * FIELD, IN WORDS.
   *
   * "1,5" is how a percentage is written wherever a comma is the decimal mark.
   * The money type failed to decode it, the handler threw the decode error away,
   * and the operator read "Invalid request body." at the top of the form —
   * nothing naming the field, nothing saying what shape was wanted.
   */
  test("a fee value written with a comma is refused under the value", async ({
    page,
  }) => {
    const admin = new AdminConsole(page);
    await admin.signIn(config.admin.username, config.admin.password);
    await page.goto("/super-admin/fees");

    await page.getByLabel("Name", { exact: true }).fill("Service");
    await page.getByLabel("Percentage").fill("1,5");
    await page.getByRole("button", { name: "Add fee" }).click();

    await expect(
      page.locator("label").filter({ hasText: "Percentage" }).getByRole("alert"),
    ).toHaveText("Enter a number, like 1.5.");
  });

  test("a second platform fee of one name is refused", async () => {
    const token = await adminLogin();

    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "11.00" });

    const refusal = await createFeeExpectingRefusal(token, {
      name: "PPN",
      feeType: "PERCENT",
      value: "5.00",
      position: 2,
    });

    expect(refusal.status).toBe(409);
  });

  /**
   * A COLLISION NO INDEX CAN REFUSE. An event fee named for an active global
   * fee is two legitimately distinct rows — they differ in `event_id` — so the
   * partial indexes accept both, and the order then carries two "PPN" lines and
   * charges twice. `order_fees` freezes that, so nothing downstream can undo it.
   */
  test("an event fee may not take a platform fee's name", async () => {
    const token = await adminLogin();

    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "11.00" });

    const { event } = await createSellableEvent(token, {
      slug: "fees-name-clash",
      price: "100000.00",
      quota: 10,
    });

    const refusal = await createFeeExpectingRefusal(token, {
      name: "PPN",
      feeType: "FIXED",
      value: "1000.00",
      position: 2,
      eventId: event.id,
    });

    expect(refusal.status).toBe(409);
  });

  /**
   * The list separates the two scopes, and marks the platform rows as ones this
   * surface does not edit — for a SUPER ADMIN as much as for an event Admin.
   * Editing PPN from inside one event's page would reprice every event.
   */
  test("an event's fee list marks the platform rows read-only", async () => {
    const token = await adminLogin();

    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "11.00" });

    const { event } = await createSellableEvent(token, {
      slug: "fees-read-only",
      price: "100000.00",
      quota: 10,
    });
    await createFee(token, {
      name: "Service",
      feeType: "PERCENT",
      value: "5.00",
      position: 2,
      eventId: event.id,
    });

    const rows = await eventFeeList(token, event.id);
    const byName = new Map(rows.map((row) => [row.name, row]));

    expect(byName.get("PPN")?.scope).toBe("GLOBAL");
    expect(byName.get("PPN")?.editable).toBe(false);
    expect(byName.get("PPN")?.event_id).toBeNull();

    expect(byName.get("Service")?.scope).toBe("EVENT");
    expect(byName.get("Service")?.editable).toBe(true);
    expect(byName.get("Service")?.event_id).toBe(event.id);
  });

  /**
   * Editing a fee never reprices an order already booked: `order_fees` is a
   * per-order snapshot and deliberately not a foreign key onto the master row
   * (migration 0010). The scope change did not weaken that, and this is the
   * assertion that says so.
   */
  test("changing a fee leaves an existing order's total where it was", async () => {
    const token = await adminLogin();

    await createFee(token, { name: "PPN", feeType: "PERCENT", value: "10.00" });

    const { event, ticketType } = await createSellableEvent(token, {
      slug: "fees-frozen",
      price: "100000.00",
      quota: 10,
    });

    const booked = await bookAsAnotherGuest(event.id, ticketType.id, 1);
    expect((await publicOrder(booked.order_id)).total_amount).toBe("110000.00");

    // Add an event fee AFTER the booking.
    await createFee(token, {
      name: "Service",
      feeType: "FIXED",
      value: "5000.00",
      position: 2,
      eventId: event.id,
    });

    const after = await publicOrder(booked.order_id);
    expect(after.total_amount).toBe("110000.00");
    expect(after.fees.map((f) => f.name)).toEqual(["PPN (10%)"]);
  });
});
