/**
 * A payment: the instruction, the QR, the live status, and what the gateway recorded.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

export type PaymentInstruction = {
  method: string;
  provider: string;
  amount: string;
  /** Server-owned deadline; the countdown is rendered against it. */
  expires_at: string;
  /** Path the QR image is rendered from, on demand. */
  qr_image_path: string;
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
