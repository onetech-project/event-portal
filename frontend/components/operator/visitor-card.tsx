"use client";

import { Ticket } from "lucide-react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

/**
 * Who the operator is about to act on (spec 027 FR-077, FR-097).
 *
 * Shared by the till, the booth and the gate: all three resolve a ticket and
 * all three show this card, so it lives in `operator/` rather than being
 * written three times and drifting on the part that matters — WHICH visitor is
 * about to be credited or admitted.
 *
 * ## Why shadcn's Accordion rather than a button and a boolean
 *
 * It was hand-rolled first. The accordion brings the parts that are easy to
 * leave out and hard to notice missing: `aria-expanded` on the trigger,
 * `aria-controls` pointing at the panel, the panel's own labelling, arrow-key
 * handling, and an open/close transition that respects reduced motion. A
 * disclosure is a solved problem and this is the project's solution to it.
 *
 * ## Why the email is behind that disclosure
 *
 * An operator holds a phone at chest height in a crowd. The name and the ticket
 * are what they check against the person in front of them; a stranger's address
 * does not need to be readable over their shoulder to complete a sale. It stays
 * reachable because a mismatched ticket is exactly the dispute it settles.
 */
export function VisitorCard({
  name,
  code,
  email,
  emailIsPlaceholder,
}: Readonly<{
  name: string;
  code: string;
  email: string;
  /** A placeholder address is not worth revealing — it identifies nobody. */
  emailIsPlaceholder: boolean;
}>) {
  return (
    <Accordion
      // The card is one item and opens on its own, so there is no set to
      // coordinate and nothing to collapse when it opens.
      //
      // The glow is the design's, and it is the reason this is not just a
      // border: a 15px cyan halo at 10% is what lifts the card off the near
      // black ground. Written through the token so it tracks `--highlight`
      // rather than freezing one hex into the markup.
      className="rounded-[16px] border border-highlight/30 bg-linear-168 from-highlight/10 to-transparent shadow-[0_0_15px_color-mix(in_srgb,var(--highlight)_10%,transparent)]"
    >
      <AccordionItem value="visitor" className="border-none">
        <AccordionTrigger
          className="items-center p-4 hover:no-underline **:data-[slot=accordion-trigger-icon]:text-highlight"
          // The name and the ticket are the label; "expand" describes the
          // control, not what is behind it.
          aria-label={`${name}, ticket ${code}`}
        >
          <span className="flex items-center gap-4">
            <span
              aria-hidden
              className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-highlight text-[18px] font-extrabold text-background"
            >
              {initialsOf(name)}
            </span>

            <span className="flex min-w-0 flex-col items-start">
              <span className="truncate text-[16px] font-bold text-foreground">
                {name}
              </span>
              <span className="flex items-center gap-1 pt-1 text-[12px] text-highlight">
                <Ticket aria-hidden className="size-3" />
                <span className="truncate">{code}</span>
              </span>
            </span>
          </span>
        </AccordionTrigger>

        {/*
          A darker well below a DASHED divider, both from the design. The dash
          is what says "there is more here" while the card is shut, and the
          darker ground is what separates the detail from the identity above it
          rather than letting the two read as one block.
        */}
        <AccordionContent className="rounded-b-[16px] border-t border-dashed border-highlight/20 bg-black/20 p-4">
          <span className="flex items-center justify-between gap-3 text-[13px]">
            <span className="font-medium text-muted-foreground">Email</span>
            <span className="truncate text-right font-semibold text-foreground">
              {emailIsPlaceholder ? "Not provided" : email}
            </span>
          </span>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

/**
 * Up to two initials, from the first and last word of the name.
 *
 * Uppercased from the ORIGINAL rather than from a lowercased copy, so a name
 * already written in caps is unchanged. Falls back to a single character so the
 * avatar is never an empty square — a visitor recorded with a one-word name is
 * ordinary, not an error.
 */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}
