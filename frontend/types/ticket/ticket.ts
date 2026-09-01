/**
 * An issued ticket, and the door's verdict on it.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

export type PublicTicket = {
  ticket_code: string;
  status: "ACTIVE" | "USED" | "REVOKED";
  event_name: string;
  attendee_name: string;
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
