"use client";

import { Copy, EllipsisVertical, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
/**
 * What this menu needs of a row: an id, a name to announce, and — for a ticket —
 * the visibility flag that decides whether a registration link exists.
 */
type RowLike = { id: string; name: string; is_visible?: boolean };

/**
 * One ticket row's actions, behind an ellipsisVertical (spec 027 FR-257).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * ONE MENU SHAPE FOR TICKETS AND PACKAGES.
 *
 * Tickets earned it first — a third action, Copy link, in the narrowest column
 * is where a row of icon buttons stops being scannable. Packages adopted the
 * same control on 2026-09-12 so the two tables beside each other do not offer
 * the same two actions in two different shapes.
 *
 * COPY LINK IS TICKET-ONLY, and stays that way: it is a registration link, and
 * a package has no registration page to link to. `eventSlug` absent means the
 * item is not offered, which is how a package renders the same menu without it.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * The trigger NAMES ITS ROW. A column of identical ellipses announces itself
 * identically to a screen reader, and the one thing a reader must be sure of
 * before opening it is which ticket is about to change.
 */
export function TicketRowActions<TRow extends RowLike>({
  row,
  eventSlug,
  onEdit,
  onDelete,
}: Readonly<{
  row: TRow;
  /** Absent for a package: there is no registration link to copy. */
  eventSlug?: string;
  onEdit: (row: TRow) => void;
  onDelete: (row: TRow) => void;
}>) {
  /*
    Only `copy` is read. Its boolean chooses between the success toast and the
    refusal toast that carries the address; `copied` is deliberately ignored —
    see the item's label below (FR-259, 2026-09-15).
  */
  const { copy } = useCopyToClipboard();

  /*
    ═══════════════════════════════════════════════════════════════════════════
    COPY LINK APPEARS ONLY WHEN `is_visible` IS FALSE, AND THE FIELD'S NAME
    READS LIKE THE OPPOSITE OF ITS MEANING. DO NOT "CORRECT" THIS.

    In this system VISIBLE MEANS PURCHASABLE. `registration_service.go` refuses
    the registration link outright when the type is visible — "ticket type is
    purchasable, not registration-only" — and `demand.go` refuses the PURCHASE
    when it is not. The two are deliberate mirrors of one seam.

    So `/events/<slug>/register/<id>` resolves for a registration-only ticket
    and for nothing else. Offering it on a purchasable one would copy a link
    that always refuses — and FR-012 makes that refusal indistinguishable from
    "no such ticket", so the organiser could not tell a bad link from a
    withdrawn one.
    ═══════════════════════════════════════════════════════════════════════════
  */
  const registrationOnly = Boolean(eventSlug) && row.is_visible === false;

  return (
    <span className="flex items-center justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={(props) => (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Actions for ${row.name}`}
              {...props}
            >
              <EllipsisVertical aria-hidden className="size-4" />
            </Button>
          )}
        />
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => onEdit(row)}>
            <Pencil aria-hidden className="size-4" />
            Edit
          </DropdownMenuItem>

          {registrationOnly ? (
            <DropdownMenuItem
              onClick={() => {
                // THE BROWSER'S OWN ORIGIN, not a configured base: the copy
                // happens client-side and the console is served from the same
                // origin as the guest pages.
                const url = `${window.location.origin}/events/${eventSlug}/register/${row.id}`;
                void copy(url).then((ok) => {
                  if (ok) {
                    /*
                      BOTH OUTCOMES ARE REPORTED, and the TOAST is the only report
                      of this one (FR-259).

                      Success used to set `copied`, rendering "Link copied" on the
                      item below — inside a menu that CLOSES on click, so it was
                      never read as the report of the copy. And nothing reset it,
                      so every later opening of the menu still said "Link copied",
                      describing a clipboard that may since hold anything else.
                      The item keeps no copied state now (2026-09-15).

                      NO ADDRESS IN THE DESCRIPTION, unlike the refusal below.
                      There the toast is the last remaining copy of the value;
                      here the clipboard holds it, and repeating a registration
                      URL in a toast would put it on a surface containment keeps
                      it off (spec 022 FR-006).
                    */
                    toast.success("Ticket link copied");
                    return;
                  }
                  /*
                    ═══════════════════════════════════════════════════════════
                    THE REFUSAL CARRIES THE ADDRESS, and that is the whole
                    point of this branch.

                    `navigator.clipboard` is absent in an insecure context and
                    refusable by permission, and `useCopyToClipboard` reports
                    that as `false` rather than throwing. This menu CLOSES on
                    click, so the `copied` label below is never read — without
                    this the admin gets no signal at all, and containment keeps
                    the address off every other surface by construction (spec
                    022 FR-006), so there is nowhere else to go and read it.

                    `Infinity` because the admin must SELECT this by hand. A
                    timer that removes the only copy of the address mid-
                    selection reproduces the failure being reported. The
                    console's Toaster mounts `closeButton` (staff-theme.tsx),
                    which is what makes an indefinite toast dismissable.
                    ═══════════════════════════════════════════════════════════
                  */
                  toast.error("Could not copy automatically", {
                    description: url,
                    duration: Infinity,
                  });
                });
              }}
            >
              <Copy aria-hidden className="size-4" />
              Copy link
            </DropdownMenuItem>
          ) : null}

          <DropdownMenuItem variant="destructive" onClick={() => onDelete(row)}>
            <Trash2 aria-hidden className="size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
