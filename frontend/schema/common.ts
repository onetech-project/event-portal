import { z } from "zod";

import { parseRupiah } from "@/lib/format/rupiah";

/**
 * Field builders shared by more than one domain's schema (frontend-architecture-refactor FR-033e).
 *
 * Cross-cutting, so it sits at the root of `schema/` rather than under a domain
 * — filing it under `event/` because that happens to be the first caller would
 * destroy the ownership signal the grouping exists to give (directory contract
 * §2).
 */

/**
 * A required string, trimmed, with the message worded from the field's own
 * label rather than a generic "required".
 */
export const trimmedRequired = (label: string) =>
  z.string().trim().min(1, `${label} is required.`);

/**
 * A money amount AS THE PRICE BOX DISPLAYS IT — `150.000,00`, id-ID grouping
 * with a comma decimal (spec 027 FR-246, FR-249).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * IT USED TO VALIDATE `Number(value)`, AND THAT IS NOT WHAT THE FIELD HOLDS.
 *
 * The ticket and package price fields now use `CurrencyInput`, which reformats
 * on every keystroke. `Number("150.000,00")` is `NaN`, so the old rule refused
 * every well-formed price the moment the box started grouping them.
 *
 * ZERO IS VALID AND EMPTY IS NOT. A free ticket is priced `0.00` — free
 * registration is a shipped product concept — so the refusal is for a box that
 * is blank or unparseable, never for a price that happens to be nothing. The
 * two must stay distinguishable: reading a blank box as zero would silently
 * make an unfilled form a free ticket.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Kept as a STRING all the way to the server, which owns the conversion — a
 * float would round. The action converts the display form to the API's decimal
 * at the boundary; nothing downstream sees the separators.
 */
export const priceString = z
  .string()
  .trim()
  .min(1, "Enter a price.")
  .refine((value) => parseRupiah(value) !== null, "Enter a valid amount.");

/**
 * `end` must not precede `start`, reported against the `end` field.
 *
 * Both windows in this system — sales and admission — are validated this way,
 * and a same-instant window is legitimate rather than an edge case: a ticket
 * type may open and close sales at one moment.
 */
export function refineOrderedWindow<T>(
  ctx: z.RefinementCtx,
  start: string,
  end: string,
  endPath: keyof T & string,
  message: string,
) {
  if (new Date(end) < new Date(start)) {
    ctx.addIssue({ code: "custom", path: [endPath], message });
  }
}
