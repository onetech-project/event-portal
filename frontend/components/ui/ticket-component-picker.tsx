"use client";

import { ChevronDown, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Checkbox } from "./checkbox";

export type TicketComponent = {
  ticketTypeId: string;
  quantity: number;
};

export type TicketOption = {
  id: string;
  name: string;
  /** Remaining quota, shown so an organiser can see what limits the bundle. */
  quota: number;
};

/**
 * Which ticket types a package contains (spec 027 FR-249). Every component is
 * exactly one of its ticket type — a package never contains more than one of
 * the same type.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BARE CHIPS.
 *
 * The collapsed field shows one chip per selected ticket type with a remove
 * control, and an overflow count standing in for the rest — so the field stays
 * one line however many components a package has.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY NOT `components/ui/select.tsx` WITH `multiple`? IT WAS TRIED AND MEASURED.
 *
 * That component does support multi-selection — the package form used it before
 * this — and it would give the trigger, the checkable items and the keyboard
 * handling for free. It cannot hold the QUANTITY.
 *
 * Measured 2026-09-12: an `<input>` rendered inside a `SelectItem` renders fine,
 * and clicking it fires the select's `onValueChange` with `reason: "item-press"`
 * — Base UI treats the click as pressing the option, so typing a quantity
 * DESELECTS the ticket it belongs to. Arrow keys move between options rather
 * than stepping the number, and digits drive the select's typeahead.
 *
 * Those are the primitive's own semantics working correctly; an option is a
 * thing you choose, not a thing you edit. Fighting them with `stopPropagation`
 * in the one place an operator needs to type would leave a control that behaves
 * unlike every other select in the console.
 *
 * So the membership half is deliberately re-implemented rather than the quantity
 * half being moved somewhere the drawing does not put it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * QUANTITY IS ALWAYS 1.
 *
 * `package_tickets.quantity` carries `CHECK (quantity > 0)`; this picker always
 * writes 1, so there is nothing left in the UI to edit or clamp.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const CHIPS_SHOWN = 2;

export function TicketComponentPicker({
  options,
  value,
  onChange,
  label = "Tickets",
}: {
  options: TicketOption[];
  value: TicketComponent[];
  onChange: (next: TicketComponent[]) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  const chosen = (id: string) => value.find((c) => c.ticketTypeId === id);
  const nameOf = (id: string) =>
    options.find((o) => o.id === id)?.name ?? "Unknown ticket";

  function toggle(id: string) {
    onChange(
      chosen(id)
        ? value.filter((c) => c.ticketTypeId !== id)
        : // A newly added component starts at one of it — the smallest value
          // the column admits, never zero.
          [...value, { ticketTypeId: id, quantity: 1 }],
    );
  }

  const shown = value.slice(0, CHIPS_SHOWN);
  const overflow = value.length - shown.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            aria-label={label}
            className="h-auto w-full justify-between gap-2 py-1.5 font-normal"
          >
            <span className="flex flex-wrap items-center gap-1.5">
              {value.length === 0 ? (
                <span className="text-muted-foreground">
                  Select ticket types…
                </span>
              ) : null}

              {shown.map((component) => (
                <span
                  key={component.ticketTypeId}
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs"
                >
                  {nameOf(component.ticketTypeId)}
                  {/*
                    A SPAN, not a nested <button>: this trigger is already a
                    button, and a button inside a button is invalid markup that
                    browsers resolve by dropping one of them.
                  */}
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={`Remove ${nameOf(component.ticketTypeId)}`}
                    className="rounded-full p-0.5 hover:bg-muted"
                    onClick={(event) => {
                      // Or the popover opens on the way past.
                      event.stopPropagation();
                      toggle(component.ticketTypeId);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      event.stopPropagation();
                      toggle(component.ticketTypeId);
                    }}
                  >
                    <X aria-hidden className="size-3" />
                  </span>
                </span>
              ))}

              {overflow > 0 ? (
                <span className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground">
                  + {overflow} More
                </span>
              ) : null}
            </span>

            <ChevronDown aria-hidden className="size-4 shrink-0 opacity-60" />
          </Button>
        }
      />

      <PopoverContent align="start" className="max-w-full p-2">
        {options.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">
            This event has no ticket types yet. Add one before creating a
            package.
          </p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {options.map((option) => {
              const component = chosen(option.id);
              return (
                <li key={option.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={component !== undefined}
                    onClick={() => toggle(option.id)}
                    className={cn(
                      "flex flex-1 items-center gap-2 cursor-pointer rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent",
                      component && "font-medium",
                    )}
                  >
                    <Checkbox
                      checked={component !== undefined}
                      aria-hidden
                      tabIndex={-1}
                      className="size-4 shrink-0 rounded border"
                    />
                    <span className="flex-1">{option.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {option.quota} left
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
