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

export type AttendeeSummary = {
  name: string;
  email: string;
  ticket_type_name: string;
  order_number: string;
  /** Registered rather than bought (spec 022) — so there is no receipt to resend. */
  is_registration: boolean;
};
