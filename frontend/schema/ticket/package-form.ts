import { z } from "zod";

import { priceString, trimmedRequired } from "@/schema/common";

/**
 * The admin package (bundle) editor's fields.
 *
 * A package grants exactly one of each constituent ticket type per unit. The
 * composition picker therefore only records which ticket types are in the
 * bundle; there is no per-type quantity to enter.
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
    components: z.array(z.guid("Select a valid ticket type.")),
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
