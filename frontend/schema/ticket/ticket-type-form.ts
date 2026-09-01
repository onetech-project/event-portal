import { z } from "zod";

import { priceString, trimmedRequired } from "@/schema/common";

/**
 * The admin ticket-type editor's fields.
 *
 * Note `quota` is the REMAINING quota, never an original allocation — zero
 * means sold out, which is a legitimate value rather than an error.
 */
export const ticketTypeFormSchema = z
  .object({
    name: trimmedRequired("Name"),
    // Optional remark shown on the booking card in place of the standard
    // non-refundable notice. Blank keeps the standard wording.
    description: z.string().optional(),
    price: priceString,
    quota: z.number().int().min(0, "Remaining quota must not be negative."),
    salesStart: trimmedRequired("Sales start"),
    salesEnd: trimmedRequired("Sales end"),
    // The admission window, independent of the sales window above (spec 015
    // FR-003). Containment against the parent event's dates is the server's
    // call — this form has no access to them.
    eventStart: trimmedRequired("Event start"),
    eventEnd: trimmedRequired("Event end"),
    // Spec 022 FR-001a. NOT a listing preference: false means the type is
    // obtained by registering rather than by buying — off every guest purchase
    // surface, refused by booking and checkout, and ineligible for packages.
    // Defaults true, matching the column, so a form that never touches it
    // cannot take a ticket off sale.
    isVisible: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (new Date(value.salesEnd) < new Date(value.salesStart)) {
      ctx.addIssue({
        code: "custom",
        path: ["salesEnd"],
        message: "Sales must not end before they start.",
      });
    }
    if (new Date(value.eventEnd) < new Date(value.eventStart)) {
      ctx.addIssue({
        code: "custom",
        path: ["eventEnd"],
        message: "The event must not end before it starts.",
      });
    }
  });

export type TicketTypeForm = z.infer<typeof ticketTypeFormSchema>;
