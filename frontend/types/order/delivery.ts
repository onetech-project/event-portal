/**
 * Sending a buyer their tickets again — the guest form and the admin form, which deliberately differ.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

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

export type ResendResponse = {
  message: string;
  /** The buyer's address — the order's sole delivery recipient (spec 011 FR-012). */
  sent_to: string;
};
