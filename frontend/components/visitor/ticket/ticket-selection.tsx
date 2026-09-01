"use client";

import { useMemo, useState } from "react";

import { SelectableRow } from "@/components/visitor/ticket/selectable-row";
import { SelectionSummary } from "@/components/visitor/ticket/selection-summary";
import { EmptyState, StatusAlert } from "@/components/ui/feedback";
import { usePackages } from "@/hooks/ticket/usePackages";
import { useTicketTypes } from "@/hooks/ticket/useTicketTypes";
import {
  buildSelectableItems,
  maxQuantityFor,
  nameOf,
  selectionLines,
  type Quantities,
} from "@/lib/ticket/selection";

/**
 * Choosing what to buy.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The one screen that stays substantially client-side (frontend-architecture-refactor T070).
 *
 * It owns a quantity stepper per row, a running selection, an availability check
 * fired on "Buy Ticket", and the terms dialog that opens only if that check
 * comes back clear. None of those survive a navigation, and none of them are
 * reads a server component could have done instead.
 *
 * The ticket types and packages are **not** props (FR-005r). The server
 * prefetched both and dehydrated them into the page's query cache, so the list
 * is still in the first paint — and, unlike a prop, it can renew itself when a
 * guest returns to a tab they left open (FR-005t).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function TicketSelection({
  eventId,
  eventSlug,
  eventName,
}: {
  eventId: string;
  eventSlug: string;
  eventName: string;
}) {
  const { data: ticketTypes = [] } = useTicketTypes(eventSlug);
  const { data: packages = [] } = usePackages(eventSlug);

  const [quantities, setQuantities] = useState<Quantities>({});

  // Read once, in a lazy initializer, so the sales-window checks stay pure and
  // do not shift between renders.
  const [now] = useState(() => Date.now());

  // Tickets and bundles are one list, ordered by price. A bundle is a peer
  // product here, not a section of its own — only its badge sets it apart.
  const items = useMemo(
    () => buildSelectableItems(ticketTypes, packages),
    [ticketTypes, packages],
  );

  /**
   * What the guest asked for, capped by what is actually left (FR-005u).
   *
   * A refreshed list can be smaller than the selection standing against it: the
   * rows say "Sold out" on their own once the new figures arrive, but nothing
   * fixes a quantity chosen while the seats still existed. Left alone, that
   * sends the guest to an availability check which refuses a selection the
   * screen is still showing as valid — which reads as the site being broken
   * rather than the tickets being gone.
   *
   * Derived here rather than written back into state: the cap is a function of
   * the selection and the current list, and storing it would be a third copy
   * that can disagree with both.
   */
  const { effective, reduced } = useMemo(() => {
    const effective: Quantities = {};
    const reduced: string[] = [];

    for (const item of items) {
      const chosen = quantities[item.id] ?? 0;
      if (chosen === 0) continue;

      const max = maxQuantityFor(item);
      effective[item.id] = Math.min(chosen, max);
      if (chosen > max) reduced.push(nameOf(item));
    }

    return { effective, reduced };
  }, [items, quantities]);

  const lines = useMemo(
    () => selectionLines(items, effective),
    [items, effective],
  );

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_362px] lg:items-start">
      <section aria-label="Tickets and bundles" className="space-y-6">
        {reduced.length > 0 ? (
          <StatusAlert>
            {`Availability changed while this page was open: ${reduced.join(", ")}. Your selection has been adjusted to what is left.`}
          </StatusAlert>
        ) : null}

        {items.length === 0 ? (
          <EmptyState>
            No tickets have been published for this event yet.
          </EmptyState>
        ) : null}

        {items.map((item) => (
          <SelectableRow
            key={`${item.kind}:${item.id}`}
            item={item}
            now={now}
            quantity={effective[item.id] ?? 0}
            onChange={(quantity) =>
              setQuantities((current) => ({
                ...current,
                [item.id]: quantity,
              }))
            }
          />
        ))}
      </section>

      <SelectionSummary
        lines={lines}
        eventId={eventId}
        eventSlug={eventSlug}
        eventName={eventName}
      />
    </div>
  );
}
