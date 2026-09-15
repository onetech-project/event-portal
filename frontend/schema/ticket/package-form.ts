import { z } from "zod";

import { priceString, trimmedRequired } from "@/schema/common";

/**
 * The admin package (bundle) editor's fields.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A COMPONENT CARRIES A QUANTITY (spec 027 FR-249), AND IT USED NOT TO.
 *
 * This recorded membership alone and `savePackage` sent `quantity_per_unit: 1`
 * for every component. `package_tickets.quantity` has always existed with
 * `CHECK (quantity > 0)`, so a package of two adult tickets was expressible in
 * the database and NOT through this form — and editing such a row here silently
 * rewrote it to 1, with the loss surfacing only when the seats were consumed.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A bundle owns no inventory — what it can sell is derived from its
 * constituents' remaining quota (spec 011 FR-036).
 */
export const packageFormSchema = z
  .object({
    name: trimmedRequired("Name"),
    description: z.string().optional(),
    price: priceString,
    salesStart: trimmedRequired("Sales start"),
    salesEnd: trimmedRequired("Sales end"),
    // A package's availability is a two-state flag, not a word (spec 011
    // FR-029). Unlike the order status — whose names come from a master list
    // and must round-trip — this one has no list behind it, so a boolean says
    // everything the ACTIVE/INACTIVE strings did.
    isActive: z.boolean(),
    components: z.array(
      z.object({
        ticketTypeId: z.guid("Select a valid ticket type."),
        // Matches the column's own CHECK rather than inventing a second rule.
        quantity: z
          .number()
          .int()
          .min(1, "A package must contain at least one of each ticket."),
      }),
    ),
  })
  .superRefine((value, ctx) => {
    if (new Date(value.salesEnd) < new Date(value.salesStart)) {
      ctx.addIssue({
        code: "custom",
        path: ["salesEnd"],
        message: "Sales must not end before they start.",
      });
    }

    if (value.components.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["components"],
        message:
          "Select at least one ticket type — a bundle needs constituents.",
      });
    }
  });

export type PackageForm = z.infer<typeof packageFormSchema>;
