import { z } from "zod";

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
 * A money amount as it comes off a text input: digits, no currency, no
 * separators. Kept as a string all the way to the server, which owns the
 * conversion — a float would round.
 */
export const priceString = z
  .string()
  .trim()
  .refine(
    (value) => value !== "" && !Number.isNaN(Number(value)),
    "Enter a valid amount.",
  )
  .refine((value) => Number(value) >= 0, "Price must not be negative.");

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
