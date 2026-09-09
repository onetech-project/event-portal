/**
 * The till's wire types.
 *
 * Money and points arrive as decimal STRINGS, not numbers. That is the
 * backend's `decimal.Decimal` marshalling, and it is deliberate everywhere on
 * this wire: JSON numbers are IEEE doubles, and a balance that rounds is a
 * balance that stops reconciling against the ledger.
 */

/** What a scan resolves to (`GET /api/v1/tenant/scan/:ticket_code`). */
export type TicketScan = {
  ticket_id: string;
  ticket_code: string;
  visitor_name: string;
  /**
   * Canonical holder address, or a placeholder the API generated because the
   * ticket carries none. `email_is_placeholder` is the only safe way to tell —
   * the string itself is a well-formed address either way.
   */
  email: string;
  email_is_placeholder: boolean;
  /** The event's floor, for FR-079's disabled submit. The API enforces it. */
  min_transaction_amount: string;
};

/** A minted direct-to-object-store upload (`POST /tenant/upload-credential`). */
export type UploadCredential = {
  upload_id: string;
  url: string;
  /**
   * Policy fields. EVERY ONE must be appended to the form BEFORE the file —
   * S3 ignores any field that appears after `file`, so a form built the other
   * way round uploads an object with none of its constraints attached.
   */
  fields: Record<string, string>;
  expires_at: string;
  max_bytes: number;
};

/**
 * A recorded sale (`POST /tenant/transaction`).
 *
 * Note what is absent and cannot be added: the amount. It was discarded before
 * this shape existed (FR-090), so there is nowhere for it to come from.
 */
export type SaleRecorded = {
  transaction_id: string;
  visitor_name: string;
  points_awarded: string;
  balance_after: string;
};
