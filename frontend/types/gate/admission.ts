/**
 * What the API returns when a ticket is admitted (spec 027 FR-141).
 *
 * Deliberately thin: the code echoed back and the status it now holds.
 */
export type TicketAdmitted = {
  ticket_code: string;
  status: string;
};

/**
 * Why the gate cannot admit a ticket right now (spec 028 FR-151), in the API's
 * own words. `null` when it can.
 */
export type GateRefusal =
  "ALREADY_USED" | "REVOKED" | "NOT_YET_VALID" | "EXPIRED";

/**
 * A ticket as the gate keeper's read returns it (FR-151).
 *
 * `admissible` is the SERVER's answer to "would pressing admit succeed right
 * now", not a rule the screen re-derives — and it is exactly `refusal === null`.
 * A screen that decided for itself would eventually disagree with the refusal it
 * gets back: over the admission window most likely, where a ticket for tomorrow
 * is ACTIVE and still not admissible today.
 */
export type GateTicket = {
  ticket_code: string;
  status: string;
  attendee_name: string;
  event_name: string;
  ticket_type_name: string;
  /** Only set when the status is USED. */
  used_at: string | null;
  admissible: boolean;
  /** Why it cannot be admitted, or null. The page redirects on it. */
  refusal: GateRefusal | null;
  /** The ticket TYPE's admission window, RFC3339, inclusive at both ends. */
  admits_from: string;
  admits_until: string;
};
