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
 * A ticket as the gate keeper's status screen reads it (FR-151).
 *
 * `admissible` is the SERVER's answer to "would pressing admit succeed right
 * now", not a rule the screen re-derives. A screen that decided for itself
 * would eventually disagree with the refusal it gets back — over the admission
 * window most likely, where a ticket for tomorrow is ACTIVE and still not
 * admissible today.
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
};
