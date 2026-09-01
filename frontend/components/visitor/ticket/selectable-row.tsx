"use client";
import { Stepper } from "@/components/visitor/ticket/stepper";

import { TicketNotch } from "@/components/ui/ticket-notch";
import { formatCurrency } from "@/lib/format";
import {
  availabilityOf,
  maxQuantityFor,
  nameOf,
  noticeOf,
  priceOf,
} from "@/lib/ticket/selection";
import type { SelectableItem } from "@/types/ticket/selection";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * One row of the booking list, drawn as a ticket stub: dashed rules with a notch
 * bitten out of each edge between them.
 *
 * Tickets and bundles share this component deliberately. The spec requires
 * identical selection mechanics for both, and a shared row is what stops them
 * drifting apart; only the Bundle badge tells them apart visually.
 */
export function SelectableRow({
  item,
  now,
  quantity,
  onChange,
}: {
  item: SelectableItem;
  now: number;
  quantity: number;
  onChange: (quantity: number) => void;
}) {
  const availability = availabilityOf(item, now);
  const max = maxQuantityFor(item);
  const isBundle = item.kind === "package";
  const name = nameOf(item);
  const notice = noticeOf(item);
  const selected = quantity > 0;

  // Selected stubs fill with the brand tint and carry the brand rule colour;
  // unselected ones stay on the neutral card surface.
  const surface = selected
    ? "border-brand-line bg-brand-surface"
    : "border-border bg-card";
  const rule = selected ? "border-brand-line" : "border-border";

  return (
    <article
      data-selected={selected ? "true" : undefined}
      className={`relative rounded-xl border px-6 py-5 transition-colors ${surface}`}
    >
      {isBundle ? (
        <p className="mb-2 inline-flex items-center rounded-md border border-destructive bg-destructive/5 px-2 py-1 text-[10px] font-bold tracking-[0.25px] text-destructive">
          Bundle
        </p>
      ) : null}

      <h3 className="text-xl font-bold tracking-tight text-ticket-title sm:text-2xl">
        {name}
      </h3>

      <hr className={`my-4 border-t border-dashed ${rule}`} />

      {/* The notches sit on this band, level with the notice line. */}
      <div className="relative -mx-6 px-6">
        <TicketNotch side="left" className={rule} />
        <TicketNotch side="right" className={rule} />

        {/* The organiser's own remark. No description, no notice line at all. */}
        {notice ? (
          <p className="flex items-center gap-1 text-xs whitespace-pre-line text-ticket-muted">
            <Info className="size-4" />
            {notice}
          </p>
        ) : null}
      </div>

      <hr className={`my-4 border-t border-dashed ${rule}`} />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xl font-extrabold tracking-[-0.5px] text-ticket-ink">
            {formatCurrency(priceOf(item))}
          </p>

          {!availability.available ? (
            <p className="mt-1 text-xs font-medium text-ticket-muted">
              {availability.label}
            </p>
          ) : null}
        </div>

        {selected ? (
          <Stepper
            name={name}
            quantity={quantity}
            max={max}
            onChange={onChange}
          />
        ) : (
          <Button
            type="button"
            disabled={!availability.available}
            onClick={() => onChange(1)}
            aria-label={`Add ${name}`}
            className="rounded-lg bg-brand px-4 text-sm font-bold text-brand-foreground transition-opacity hover:opacity-90 hover:bg-brand disabled:pointer-events-none disabled:opacity-50"
          >
            Add <span aria-hidden>+</span>
          </Button>
        )}
      </div>
    </article>
  );
}
