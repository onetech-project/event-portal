import { z } from "zod";

import {
  dobSchema,
  genderSchema,
  holderEmailSchema,
  holderNameSchema,
  phoneSchema,
} from "@/lib/holder-fields";

/**
 * The ticket holder forms' shape (spec 011, superseding 008 US5).
 *
 * ONE visitor card per slot GROUP: a bundle unit's slots collapse into a single
 * card whose values fan out to one payload entry per slot on submit, so every
 * ticket in the unit stores the same visitor while the wire contract stays
 * per-slot.
 *
 * The field rules themselves are IMPORTED, not restated. Free registration
 * (spec 022) collects the same holder identity on a second surface, and FR-020
 * and FR-025 require the identical input to fail identically on both, with the
 * identical message — a copy here would drift the first time either is tuned,
 * and that rule has already been tuned twice.
 *
 * The server revalidates all of it — this is what saves the guest a round trip,
 * not what decides whether the order is accepted.
 */
export const visitorSchema = z.object({
  /** The slot ids this card fills (a whole bundle unit, or one standalone slot). */
  slot_ids: z.array(z.string()).min(1),
  name: holderNameSchema,
  email: holderEmailSchema,
  phone: phoneSchema,
  dob: dobSchema,
  gender: genderSchema,
});

export const formsSchema = z.object({
  attendees: z.array(visitorSchema),
});

export type OrderFormsValues = z.infer<typeof formsSchema>;
