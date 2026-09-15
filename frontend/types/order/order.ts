/**
 * An order and everything it holds.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

import type { PaymentInstruction } from "@/types/payment/payment";

export type OrderStatus = "PENDING" | "PAID" | "CANCELLED" | "EXPIRED";

/** POST /ticket/book 201 data — the held order (1-hour hold, no payment yet). */
export type BookResponse = {
  /** The public order number, used in every later /ticket/... path. */
  order_id: string;
  status: string;
  total_amount: string;
  expires_at: string;
};

export type PublicOrderItem = {
  kind: "ticket" | "package";
  /** Non-null only when kind is "ticket". */
  ticket_type_name: string | null;
  /** Non-null only when kind is "package". */
  package_name: string | null;
  quantity: number;
  unit_price: string;
  subtotal: string;
  /**
   * The days this line admits on, ascending (spec 015 FR-021a): one for a ticket
   * line, one per distinct constituent for a bundle.
   *
   * A list, not a single date — a bundle admits on every day its parts admit,
   * and collapsing that to one value hid the second day. Two lines of one order
   * can differ, which is why this lives here and not on the order's event block.
   */
  admission_starts: string[];
};

/** One attendee slot on the 008 guest order read — details null until checkout. */
export type TicketOrderSlot = {
  id: string;
  ticket_type_name: string;
  package_name: string | null;
  /** Package origin id; null for standalone-ticket slots. */
  package_id: string | null;
  /**
   * Ordinal of the purchased bundle unit this slot belongs to (1-based) —
   * one visitor form fills a whole unit (spec 010). Null for standalone slots
   * and for bundle slots booked before spec 010 (those render one form each).
   */
  package_unit: number | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  /** Date-only, YYYY-MM-DD. */
  dob: string | null;
  /**
   * Both, deliberately (spec 011 FR-035). `gender_id` is what a restored form
   * SUBMITS; `gender` is what it DISPLAYS. A retired entry is absent from the
   * active master list, so neither could be derived from the other.
   */
  gender_id: number | null;
  gender: string | null;
};

/**
 * The 008 guest order read (GET /ticket/order/:order_id) — everything the
 * order screens route on: `payment_started` picks forms vs QR panel,
 * `expires_at` drives the live countdown (hold before payment, 14-minute
 * window after).
 */

/** One frozen fee line on the guest order read, e.g. { name: "PPN (11%)" }. */
export type PublicOrderFee = { name: string; amount: string };

export type TicketOrderDetail = {
  order_id: string;
  status: OrderStatus;
  total_amount: string;
  /** Pre-fee sum of the lines; null on orders that predate fees. */
  subtotal: string | null;
  /** The frozen breakdown between subtotal and total (Figma 32-1366). */
  fees: PublicOrderFee[];
  expires_at: string | null;
  terms_agreed_at: string | null;
  payment_started: boolean;
  /** Venue, address, and dates feed the registration page's event box. */
  event: {
    name: string;
    slug: string;
    venue: string;
    address: string;
    start_date: string;
    end_date: string;
  };
  items: PublicOrderItem[];
  slots: TicketOrderSlot[];
  server_time: string;
  payment: PaymentInstruction | null;
};

export type OrderSummary = {
  id: string;
  order_number: string;
  buyer_name: string;
  buyer_email: string;
  status: string;
  total_amount: string;
  created_at: string | null;
  /**
   * TRUE for a free registration (spec 022 FR-033).
   *
   * Read this, never the status alone. Since spec 022, `PAID` no longer implies
   * money moved — a registration is written directly at PAID with a zero total —
   * so any surface reporting revenue that keys on the status will count free
   * invitations as sales.
   */
  is_registration: boolean;
};

/**
 * One row of the Attendance Overview (spec 027 FR-266, FR-267).
 *
 * EVERY ROW IS AN ISSUED TICKET. It was one attendee SLOT until 2026-09-14,
 * which meant it could describe somebody whose order never settled. Every field
 * here belongs to a ticket, and the surface has no vocabulary for a row holding
 * none — a booking that never settled is on the Orders page.
 *
 * Three fields left with that change: `ticket_type_name`, `order_number` and
 * `is_registration`. Nothing rendered them after FR-267 removed the Ticket type,
 * Order and Origin columns, and a field nothing reads is how the next reader
 * concludes the column is still there.
 */
export type AttendeeSummary = {
  name: string;
  email: string;
  /**
   * The code printed on the e-ticket and presented at the gate. Rendered beneath
   * the holder's name, and this row's stable identity — which the payload
   * previously had none of.
   */
  ticket_code: string;
  /**
   * Bundle rather than Single (FR-267).
   *
   * A BOOLEAN, NOT A NAME, and that is the requirement rather than a shortcut:
   * the column classifies the row's KIND and does not identify which package or
   * ticket type. That detail stays inside the order.
   */
  is_package: boolean;
  /**
   * When the holder was admitted (FR-263), or null.
   *
   * NULL IN TWO ORDINARY CASES rather than one: a ticket not yet admitted, and a
   * ticket admitted BEFORE the column existed — the migration backfills nothing.
   * Both render a hyphen; neither is a missing row.
   */
  validated_at: string | null;
  /**
   * The display name of whoever admitted the holder (FR-268), empty until then
   * and for admissions predating the column. A NAME, not an id: the column
   * renders words and nothing links from it.
   */
  scanner: string;
  /**
   * The admission state: ACTIVE, USED or REVOKED.
   *
   * NEVER NULL NOW. It carried null for an attendee holding no ticket, and every
   * surface had to render "No ticket yet" for it. FR-266 removes those rows, so
   * the null case and the rendering it forced are both gone. The words on screen
   * come from the shared status module (FR-260); the wire keeps the master name.
   */
  ticket_status: string;
};

/**
 * One bucket of a list summary (spec 027 FR-234, FR-235).
 *
 * ZERO-FILLED by the API from the master list, so a status holding nothing
 * arrives as 0 rather than being absent — a status that vanished from the card
 * row reads as a broken card rather than an empty bucket.
 */
export type StatusCount = {
  /** The master-list NAME, e.g. "PAID" or "USED". Never an id. */
  status: string;
  total: number;
};

/**
 * The orders page's card row (spec 027 FR-234).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT COUNTS ORDERS. `SoldBucket` breaks the SAME four statuses down by UNITS
 * against a ticket type — a three-ticket order is ONE row here and THREE units
 * there. A screen showing both must not label them alike.
 *
 * A FREE REGISTRATION IS COUNTED UNDER `PAID`, which deliberately diverges from
 * the event detail's revenue figures (FR-233). These count transactions and a
 * registration is an order that settled; those count money and a giveaway moved
 * none. An event may truthfully report 48 paid orders and revenue drawn from 42.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The counts respect every filter EXCEPT the status filter, so the cards stay
 * usable for switching between statuses.
 */
export type OrderListSummary = {
  statuses: StatusCount[];
  /**
   * What buyers were CHARGED. Decimal string, e.g. "111200.00".
   *
   * TWO FIGURES, deliberately, and neither may be shown alone: the gap between
   * them is this event's fee lines. A Super Admin reads the platform's take from
   * that gap and an organiser reads their own from the net, so publishing only
   * gross inflates an organiser's revenue by the tax rate and publishing only
   * net hides what the buyer actually paid. A surface rendering one of these
   * must not label it "revenue" unqualified.
   *
   * MOVED HERE FROM `EventDetailSummary` on 2026-09-12 (FR-241, FR-242), which
   * is deleted. Every rule FR-233 set on these figures travelled with them.
   */
  gross_revenue: string;
  /** What the organiser KEEPS, before any fee. Decimal string. */
  net_revenue: string;
  /**
   * The count behind both figures, so Rp0 can be told apart from "no sales".
   *
   * IT IS NOT THE `PAID` BUCKET ABOVE and must never be presented as it: this
   * excludes free registrations and that one includes them. The gap between the
   * two IS the registrations, and both are correct (SC-029).
   */
  settled_orders: number;
};

/**
 * The Attendance Overview's card row (spec 027 FR-235, relabelled by FR-260).
 *
 * `ticket_holders` is the SUM OF THE BUCKETS, and it now EQUALS the list's own
 * row count for any given filter. It was deliberately smaller until 2026-09-14,
 * because a slot was created at BOOKING and the list returned people whose order
 * never settled. FR-266 removes those rows, so the gap the old comment here
 * explained no longer exists.
 *
 * There is still no "total attendees": the cards count tickets, and that is the
 * figure an organiser watching a gate actually needs.
 */
export type AttendeeListSummary = {
  ticket_holders: number;
  statuses: StatusCount[];
};

/**
 * One entry in the Attendance Overview's Scanner filter (spec 027 FR-268).
 *
 * AN ID AND A NAME, AND NOTHING ELSE. The staff row carries a role, an
 * assignment and whether the viewer may edit it — a roster's concerns, none of
 * which a picker renders.
 */
export type ScannerOption = {
  id: string;
  name: string;
};
