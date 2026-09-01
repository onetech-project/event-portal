/**
 * A ticket type. `quota` is REMAINING quota, never an original allocation.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

export type TicketTypeSummary = {
  id: string;
  name: string;
  /**
   * Admin-authored note shown on the booking card in place of the standard
   * non-refundable wording. Null falls back to it.
   */
  description: string | null;
  price: string;
  /** The remaining quota. 0 means sold out. */
  quota_remaining: number;
  /** When this type may be BOUGHT — gates row availability, prints nowhere. */
  sales_start: string;
  sales_end: string;
  /** When a ticket of this type ADMITS its holder (spec 015). */
  event_start: string;
  event_end: string;
};

/**
 * One order status's share of the units ordered against a ticket type or package.
 *
 * Filed in the **ticket** domain rather than the order one: the buckets are cut
 * along order statuses, but what they describe is ticket-type and package
 * inventory, and both fields that carry them are declared here
 * (frontend-architecture-refactor FR-031a).
 *
 * Derived at read time, never stored. It is a count of UNITS, never money:
 * registration-originated units are free and still counted, and whether money
 * was involved is `is_visible` on the ticket type, not anything in here
 * (spec 025).
 */
export type SoldBucket = {
  /** The master-list status NAME, e.g. "PAID". Never an id. */
  status: string;
  /** Units in this bucket. Present and zero rather than omitted when empty. */
  units: number;
  /**
   * Whether these units currently reserve quota. True for PENDING and PAID.
   * This is what stops a reader subtracting released units from the remaining
   * quota a second time — expired and cancelled seats are already back in it.
   */
  holds_inventory: boolean;
};

export type TicketTypeAdminView = {
  id: string;
  event_id: string;
  name: string;
  /** Remark shown on the booking card in place of the standard notice. */
  description: string | null;
  price: string;
  /** The remaining quota — the same live counter checkout decrements. */
  quota: number;
  /**
   * Derived, read-only, one bucket per order status in master-list order.
   *
   * NOT summable against `quota`: quota is what remains, and the buckets whose
   * `holds_inventory` is false already handed their seats back. It replaced a
   * single `sold` figure that counted holds and dead orders as sales.
   */
  sold_by_status: SoldBucket[];
  /** When this type may be BOUGHT. */
  sales_start: string;
  sales_end: string;
  /**
   * When a ticket of this type ADMITS its holder (spec 015). event_start is the
   * instant admission opens, not showtime — validation admits no tolerance.
   * Must sit inside the parent event's own dates; the admin event page derives
   * its stranded-window warning by comparing the two.
   */
  event_start: string;
  event_end: string;
  /**
   * FALSE means REGISTRATION-ONLY, not merely unlisted (spec 022 FR-001a).
   *
   * Such a type is hidden from every guest purchase surface, refused by booking
   * and checkout, ineligible for packages, and obtained through
   * /events/[slug]/register/[id] instead. There is no way to only hide a type:
   * clearing this also makes it free to register for, which is why the admin
   * form says so at the point of use rather than labelling it "visible".
   *
   * The admin projection is deliberately UNFILTERED — containment applies to the
   * purchase path, not to administration — so this arrives false on rows that no
   * guest list will ever show.
   */
  is_visible: boolean;
};
