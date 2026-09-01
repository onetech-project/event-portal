import { z } from "zod";

import { trimmedRequired } from "@/schema/common";

/**
 * The admin event editor's fields.
 *
 * One definition, shared by the `saveEvent` action and the form that calls it
 * (frontend-architecture-refactor FR-022). The server remains the authority — it revalidates
 * everything, and owns the checks this side cannot make, such as whether the
 * slug is already taken.
 */

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const eventFormSchema = z
  .object({
    name: trimmedRequired("Name"),
    slug: z
      .string()
      .trim()
      .min(1, "Slug is required.")
      .regex(
        slugPattern,
        'Use lowercase letters, digits, and single hyphens (e.g. "jazz-night").',
      ),
    description: z.string().optional(),
    venue: trimmedRequired("Venue"),
    address: trimmedRequired("Address"),
    startDate: trimmedRequired("Start date"),
    endDate: trimmedRequired("End date"),
    // A plain URL string: this MVP has no upload endpoint and no object storage.
    bannerUrl: z.union([z.literal(""), z.url("Enter a valid URL.")]).optional(),
    // Expected visitor count for the detail page's info bar; digits only.
    scale: z
      .union([
        z.literal(""),
        z.string().regex(/^\d+$/, "Enter a whole number of visitors."),
      ])
      .optional(),
    status: z.enum(["DRAFT", "PUBLISHED", "COMPLETED"]),
  })
  .superRefine((value, ctx) => {
    if (new Date(value.endDate) < new Date(value.startDate)) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "End date must not be before the start date.",
      });
    }
  });

export type EventForm = z.infer<typeof eventFormSchema>;
