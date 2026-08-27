/**
 * Wire types mirroring the API contracts under specs/.
 *
 * Money fields arrive as decimal strings (e.g. "150000.00") so no precision is
 * lost in JSON; format them with formatCurrency rather than doing arithmetic.
 */

export type EventSummary = {
  id: string;
  name: string;
  slug: string;
  venue: string;
  address: string;
  start_date: string;
  end_date: string;
  banner_url: string | null;
};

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
 * Content-only detail (clarification 2026-08-05): ticket and package data live
 * behind GET /ticket/:event_id and GET /packages/:event_id, fetched only on
 * the ticket selection page. description carries sanitized HTML.
 */
export type EventDetail = EventSummary & {
  description: string | null;
  /** Expected visitor count, rendered as "{count}+ Visitors"; null hides it. */
  scale: number | null;
  /** CMS content blocks, position-ordered; always arrays, never null. */
  activities: ActivityBlock[];
  guest_stars: GuestStarBlock[];
  guidelines: GuidelineBlock[];
  /**
   * The event's own social channels (spec 024), each already resolved to its
   * platform's name and icon server-side — no guest surface fetches the platform
   * master. Ordered by the master list's own order, so every event presents its
   * channels consistently rather than in save order.
   *
   * Always an array, never null. The footer maps over it without a guard, and an
   * empty array is what renders NO social row at all (FR-022).
   */
  social_links: EventSocialLink[];
  /** False disables Buy Ticket — the event has no authored T&C yet. */
  has_terms: boolean;
};

/** One event's presence on one platform (spec 024). */
export type EventSocialLink = {
  id: string;
  platform_id: number;
  platform_name: string;
  /** Catalog-qualified icon value; a bare key means lucide. */
  icon: string;
  url: string;
};

/**
 * One row of the shared platform master.
 *
 * `is_active` is admin-facing only. The management screen needs retired rows so
 * they can be restored; the authoring dropdown filters them out. Guests never
 * see this shape — a link's platform name and icon are copied onto
 * EventSocialLink server-side.
 */
export type SocialPlatform = {
  id: number;
  name: string;
  icon: string;
  is_active: boolean;
};

export type PackageComponentSummary = {
  ticket_type_id: string;
  ticket_type_name: string;
  quantity_per_unit: number;
};

export type PackageSummary = {
  id: string;
  name: string;
  description: string | null;
  /** Money as decimal string, e.g. "50000.00". */
  price: string;
  sales_start: string;
  sales_end: string;
  /** Derived at read time from constituent quota — never cached. */
  available_units: number;
  /** All gates folded: status active, sales window open, availability > 0. */
  purchasable: boolean;
  components: PackageComponentSummary[];
};

/** One selected line. Exactly one id is set, mirroring the server's XOR. */
export type CheckoutItemInput = (
  | { ticket_type_id: string; package_id?: never }
  | { ticket_type_id?: never; package_id: string }
) & { quantity: number };

/**
 * One row of the booking list. Discriminated so the list can badge bundles and
 * read the right availability ceiling without inspecting shape.
 */
export type SelectableItem =
  | { kind: "ticket"; id: string; ticket: TicketTypeSummary }
  | { kind: "package"; id: string; pkg: PackageSummary };

/** One line of the running Selected Ticket summary. */
export type SelectionLine = {
  kind: "ticket" | "package";
  id: string;
  name: string;
  /** Money as decimal string. */
  unitPrice: string;
  quantity: number;
};

/**
 * One row of GET /ticket/genders — the gender master list the registration
 * forms build their options from. `name` is the canonical stored value.
 *
 * `id` narrowed from a uuid string to a number in migration 0013. Nothing reads
 * it as data — the form's select binds to `name`, which is also what checkout
 * submits — so it survives only as a React key.
 */
export type GenderOption = { id: number; name: string };

/** The current Terms & Conditions document shown by the booking dialog. */
export type EventTerms = {
  id: string;
  /** Sanitized HTML authored in the admin CMS. */
  content: string;
  updated_at: string | null;
};

/**
 * What the free-registration form needs to render (spec 022).
 *
 * Carries NO price, no fee and no quota figure — FR-015 forbids the first two on
 * this surface, and a quota number would be live inventory the page must not
 * display or gate on.
 */
export type RegistrationPrereqs = {
  ticket_type_id: string;
  ticket_type_name: string;
  event: { id: string; name: string; slug: string };
  /** WHICH document was shown. */
  event_terms_id: string;
  /**
   * WHICH VERSION was shown — and the only one of the two that can detect an
   * edit. An admin edit overwrites the terms row in place and preserves its id,
   * so an id comparison could never report a change.
   */
  event_terms_updated_at: string;
  genders: GenderOption[];
};

/** The registration submit body. One holder, one ticket. */
export type RegistrationSubmission = {
  slug: string;
  name: string;
  email: string;
  phone: string;
  /** Date only, YYYY-MM-DD. */
  dob: string;
  /**
   * The gender master entry's IDENTIFIER, not its display name (spec 022
   * FR-022, clarified 2026-08-24). The name remains what the guest is shown.
   */
  gender_id: number;
  agreed: boolean;
  event_terms_updated_at: string;
};

/**
 * One refusal from POST /ticket/availability, addressed to the line that caused
 * it. `item_index` is null for an order-level reason — today only
 * `TERMS_MISSING`, which is a property of the event, not of any one line.
 *
 * `code` is the server's STABLE STRING code, not the numeric envelope code:
 * the numeric registry renders TICKET_TYPE_NOT_ON_SALE, PACKAGE_NOT_ON_SALE and
 * VALIDATION_ERROR all as 400001, so branching on numbers here could not tell
 * those apart.
 */
export type AvailabilityReason = {
  item_index: number | null;
  ticket_type_id: string | null;
  package_id: string | null;
  code: string;
  message: string;
};

/**
 * POST /ticket/availability 200 data — whether the selection can be bought
 * right now, asked before the Terms & Conditions gate opens.
 *
 * Advisory: it reserves nothing, and `available: true` is already a statement
 * about the past by the time this arrives. Booking stays the only authority.
 * A refusal is still a 200 — the question was well formed and correctly
 * answered — so it never surfaces as an ApiError.
 */
export type AvailabilityDecision = {
  available: boolean;
  reasons: AvailabilityReason[];
};

/** POST /ticket/book 201 data — the held order (1-hour hold, no payment yet). */
export type BookResponse = {
  /** The public order number, used in every later /ticket/... path. */
  order_id: string;
  status: string;
  total_amount: string;
  expires_at: string;
};

export type OrderStatus = "PENDING" | "PAID" | "CANCELLED" | "EXPIRED";

export type PaymentInstruction = {
  method: string;
  provider: string;
  amount: string;
  /** Server-owned deadline; the countdown is rendered against it. */
  expires_at: string;
  /** Path the QR image is rendered from, on demand. */
  qr_image_path: string;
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

/**
 * The body of POST /ticket/resend-email.
 *
 * Deliberately says nothing else: the endpoint is unauthenticated, so it names
 * neither the recipient nor whether the order exists, and answers the same way
 * either side of both.
 */
export type PublicResendResponse = {
  message: string;
  /**
   * Whole seconds before another resend for this order will be accepted. Present
   * on the acceptance too, so the countdown starts from a send rather than from
   * a refusal (spec 012 FR-021j). The screen never computes this locally: a
   * guessed wait re-enables the button whenever the two clocks disagree, which
   * turns the next press into a second refusal.
   */
  retry_after_seconds: number;
};

/** The 429's detail payload, carried in the envelope's data field. */
export type ResendRetryAfter = { retry_after_seconds: number };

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

/**
 * POST /ticket/checkout/:order_id 200 data.
 *
 * `qr_refresh_after_seconds` is gone: one order gets one code for one window,
 * and `expires_at` is now the gateway's own deadline rather than a figure this
 * system computed and hoped the gateway would honour.
 */
export type CheckoutQRResponse = {
  order_id: string;
  qr_string: string;
  expires_at: string;
  qr_image_url: string;
  /**
   * The gateway's own reference for this payment session.
   *
   * Always present, empty when the gateway supplied none. Carried for callers
   * that need to match an order against the gateway's records — and deliberately
   * rendered on NO guest-facing surface. It is an internal support identifier,
   * meaningless to a buyer and not something the payment screen should show.
   */
  ext_ref_id: string;
};

/** One SSE frame from GET /ticket/checkout/:order_id/status (unenveloped). */
export type CheckoutStatusEvent = {
  order_id: string;
  status: string;
  expires_at?: string;
};

/**
 * One row of GET /admin/payment/order/:order_id/notifications.
 *
 * Accepted and refused notifications both appear, newest first. A refused one is
 * often the whole explanation, so a history that showed only what was accepted
 * would hide the reason an order is stuck.
 */
export type PaymentNotification = {
  id: string;
  provider: string;
  transaction_id: string;
  /** The gateway's raw status, or one of this system's own markers. */
  status: string;
  /** Separates this system's own conclusions from what the gateway said. */
  is_marker: boolean;
  payment_type: string;
  raw_payload: unknown;
  /**
   * The gateway's own reference for the payment session.
   *
   * Non-empty on the SESSION_OPENED marker row and empty on every other: the
   * gateway supplies it once, on the answer that issues the code, and never on a
   * callback. So the order-level value is the one non-empty entry in the list —
   * read it once for the order rather than rendering a column that would be
   * blank on all but one row.
   */
  ext_ref_id: string;
  received_at: string;
};

/**
 * One row of GET /admin/payment/order/:order_id/holds — what the order holds of
 * a ticket type against what that type has left.
 *
 * Both numbers matter: the top-up an operator needs before asking the gateway to
 * resend is the difference, and `remaining` alone looks reassuring right up
 * until it is smaller than `held`.
 */
export type PaymentOrderHold = {
  ticket_type_id: string;
  ticket_type_name: string;
  held: number;
  remaining: number;
};

export type PublicTicket = {
  ticket_code: string;
  status: "ACTIVE" | "USED" | "REVOKED";
  event_name: string;
  attendee_name: string;
};

export type LoginResponse = {
  token: string;
  expires_at: string;
};

export type EventAdminView = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  venue: string;
  address: string;
  start_date: string;
  end_date: string;
  banner_url: string | null;
  status: "DRAFT" | "PUBLISHED" | "COMPLETED";
  /** Expected visitor count for the detail info bar. */
  scale: number | null;
  created_at: string | null;
  updated_at: string | null;
};

/**
 * One order status's share of the units ordered against a ticket type or package.
 *
 * Derived at read time, never stored. It is a count of UNITS, never money:
 * registration-originated units are free and still counted, and whether money was
 * involved is `is_visible` on the ticket type, not anything in here (spec 025).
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

export type EventAdminDetail = EventAdminView & {
  ticket_types: TicketTypeAdminView[];
};

/**
 * The administrator's view of a package.
 *
 * It has no quota field, deliberately: a package owns no inventory, and
 * `available_units` is derived from its constituents on every read.
 */
export type PackageAdminView = {
  id: string;
  event_id: string;
  name: string;
  description: string | null;
  price: string;
  sales_start: string;
  sales_end: string;
  /**
   * Availability as a two-state flag (spec 011 FR-029), replacing the
   * ACTIVE|INACTIVE string. The order status deliberately went the other way and
   * keeps its name on the wire — its names come from a master list that has to
   * round-trip, which a package's flag does not.
   */
  is_active: boolean;
  components: PackageComponentSummary[];
  /** Derived, read-only. Whole sets the constituents can still cover. */
  available_units: number;
  /** Derived from order lines, never stored. Same buckets as a ticket type. */
  sold_by_status: SoldBucket[];
  created_at: string | null;
  updated_at: string | null;
};

export type OrderSummary = {
  id: string;
  order_number: string;
  buyer_name: string;
  buyer_email: string;
  status: string;
  total_amount: string;
  /**
   * TRUE for a free registration (spec 022 FR-033).
   *
   * Read this, never the status alone. Since spec 022, `PAID` no longer implies
   * money moved — a registration is written directly at PAID with a zero total —
   * so any surface reporting revenue that keys on the status will count free
   * invitations as sales.
   */
  is_registration: boolean;
  created_at: string | null;
};

export type AttendeeSummary = {
  name: string;
  email: string;
  ticket_type_name: string;
  order_number: string;
  /** Registered rather than bought (spec 022) — so there is no receipt to resend. */
  is_registration: boolean;
};

export type ValidationResult = {
  /**
   * NOT_YET_VALID / EXPIRED are the admission-window outcomes (spec 015). The
   * server decides which — the not-yet/passed call must never be derived here by
   * comparing the window to the gate device's own clock.
   */
  result: "VALID" | "ALREADY_USED" | "INVALID" | "NOT_YET_VALID" | "EXPIRED";
  ticket_code: string;
  attendee_name: string | null;
  ticket_type_name: string | null;
  event_name: string | null;
  /** The window this ticket does apply to. Null on INVALID, which discloses nothing. */
  event_start: string | null;
  event_end: string | null;
};

export type MarkUsedResponse = {
  ticket_code: string;
  status: string;
};

export type ResendResponse = {
  message: string;
  /** The buyer's address — the order's sole delivery recipient (spec 011 FR-012). */
  sent_to: string;
};

/** One fee master row on the admin panel (GET /admin/fees). */
export type FeeAdminView = {
  id: string;
  name: string;
  /** PERCENT applies value% of the subtotal; FIXED is a flat rupiah amount. */
  fee_type: "PERCENT" | "FIXED";
  /** Decimal string, e.g. "11.00" (percent) or "1200.00" (fixed). */
  value: string;
  position: number;
  is_active: boolean;
  created_at: string | null;
  updated_at: string | null;
};

// Icon keys for content blocks are lucide slugs validated server-side against
// the generated catalog (spec 009) — the picker and the backend share
// backend/internal/event/iconkeys/icon_keys.txt, so no key list lives here.

/** One activity content block (admin + guest reads share the shape). */
export type ActivityBlock = {
  id: string;
  title: string;
  description: string;
  icon: string | null;
  position: number;
};

/** One guest-star content block. */
export type GuestStarBlock = {
  id: string;
  name: string;
  position: number;
};

/** One guideline content block. */
export type GuidelineBlock = {
  id: string;
  description: string;
  icon: string | null;
  position: number;
};

// --- Pagination (spec 021) --------------------------------------------------

/**
 * One page of an admin list, as returned inside the standard envelope's `data`.
 *
 * `page` and `page_size` are what the server actually served, not what was
 * asked for: an out-of-range page is corrected to the last one rather than
 * refused, so a caller that echoes its own request would display a position the
 * rows do not come from.
 */
export type Page<T> = {
  items: T[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
};

/** Page sizes the admin console offers. The server caps at the largest of these. */
export const PAGE_SIZES = [20, 50, 100] as const;

/** Applied when no page size has been chosen. */
export const DEFAULT_PAGE_SIZE = 20;

/** Paging state a list page holds, and sends on every list request. */
export type ListParams = {
  page: number;
  pageSize: number;
};

/**
 * An event reduced to what a filter dropdown needs.
 *
 * Deliberately its own read rather than a projection of the paginated admin
 * event list: a filter that could only name the first page of events would be a
 * filter that quietly lies (spec 021 research R6).
 */
export type EventOption = {
  id: string;
  name: string;
};
