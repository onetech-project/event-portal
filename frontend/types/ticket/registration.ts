import type { GenderOption } from "@/types/order/visitor";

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
