"use client";

import { useEffect, useState } from "react";

import { TermsDialog } from "@/components/visitor/order/terms-dialog";
import { TicketNotch } from "@/components/ui/ticket-notch";
import {
  type RefusalMessage,
  failureMessage,
  refusalMessages,
} from "@/lib/ticket/availability";
import { formatCurrency } from "@/lib/format";
import { useCheckAvailability } from "@/hooks/ticket/useCheckAvailability";
import { useToastSlot } from "@/hooks/useToastSlot";
import { toastRefusal } from "@/lib/client/toast-refusal";
import {
  checkoutItems,
  selectionTotal,
  totalUnits,
} from "@/lib/ticket/selection";
import type { SelectionLine } from "@/types/ticket/selection";
import TicketIcon from "@/components/icons/ticket";
import { Button } from "@/components/ui/button";

/**
 * Says why this selection cannot be bought (spec 026 FR-016b, amended
 * 2026-09-24).
 *
 * It used to be an alert above Buy Ticket, which pushed the button down under
 * the guest's pointer the moment the answer arrived. A refusal is one message
 * whose two lines are a heading and its explanation (the 2026-08-19
 * amendment), so the heading is the toast's title and the body its description;
 * a message with no heading is titled by its body.
 *
 * `id` is the panel's slot's next one, so a second refusal replaces the first
 * rather than stacking under it.
 */
function sayRefusals(messages: readonly RefusalMessage[], id: string): void {
  toastRefusal(
    messages.flatMap((message) =>
      message.title ? [message.title, message.body] : [message.body],
    ),
    { id },
  );
}

/** Shared by the live trigger and its inert stand-in, so the two cannot drift. */
const BUY_TICKET_CLASS =
  "flex h-10 w-full items-center justify-center rounded-lg bg-brand text-base hover:bg-brand font-bold text-brand-foreground uppercase transition-opacity";

/**
 * The "Selected Ticket" panel.
 *
 * It is always present, showing a placeholder while nothing is selected, because
 * the designs treat it as a fixture of the page rather than something that
 * appears once a selection exists.
 *
 * A selected bundle renders as ONE line under its own name and price — never
 * decomposed into the days inside it. That is what the guest chose and what the
 * order will record.
 */
export function SelectionSummary({
  lines,
  eventId,
  eventSlug,
  eventName,
}: {
  lines: SelectionLine[];
  /** The event's UUID, which the booking call identifies the event by. */
  eventId: string;
  /** The event's slug, used by the terms read and the order route. */
  eventSlug: string;
  /** Named in the Terms & Conditions the guest must accept to go on. */
  eventName: string;
}) {
  const isEmpty = lines.length === 0;
  const total = selectionTotal(lines);
  const units = totalUnits(lines);

  // The gate lives here rather than in TermsDialog because this is the
  // component that awaits the server's answer, and the answer is what decides
  // whether the dialog opens at all (spec 013 FR-001/FR-002).
  const [termsOpen, setTermsOpen] = useState(false);
  const check = useCheckAvailability();

  // A refusal describes ONE selection at one moment. The moment the guest
  // changes what they picked it is talking about something that no longer
  // exists, so its toast is taken down rather than left naming a shortfall for
  // a selection the guest has already abandoned.
  const selectionKey = lines
    .map((line) => `${line.kind}:${line.id}:${line.quantity}`)
    .join("|");
  const slot = useToastSlot();
  useEffect(() => {
    slot.dismiss();
  }, [selectionKey, slot]);

  async function handleBuyTicket() {
    // FR-008: one check at a time. A guest pressing twice must not fire two.
    if (check.isPending) return;

    // FR-009: a decision is never reused. Clearing here also means a refusal
    // from the previous press cannot linger next to a fresh answer.
    slot.dismiss();

    try {
      const decision = await check.mutateAsync({
        event_id: eventId,
        items: checkoutItems(lines),
      });

      if (decision.available) {
        setTermsOpen(true);
        return;
      }
      // FR-012: however many lines the server reports, the guest reads one
      // general message. The per-line detail is diagnostic and stays server-side
      // (FR-006). FR-007 is satisfied by omission — nothing here touches the
      // guest's quantities.
      sayRefusals(refusalMessages(decision.reasons), slot.next());
    } catch (error) {
      // Not a refusal: the check never got an answer, so the gate stays shut
      // rather than guessing in either direction (FR-002, FR-012).
      sayRefusals([failureMessage(error)], slot.next());
    }
  }

  // No `overflow-hidden` on the panel: the notches straddle the border by 1px
  // and would be clipped, leaving the arc off the card edge, not cut into it.
  return (
    <aside className="sticky top-6 rounded-xl border bg-card">
      <header className="border-b px-4 py-4">
        <h2 className="text-2xl font-semibold">Selected Ticket</h2>
      </header>

      <div className="px-4.5 pt-3">
        {isEmpty ? (
          <div className="flex flex-col gap-2 items-center py-5">
            <TicketIcon />
            <p className="text-center text-sm text-muted-foreground">
              Selected ticket will appear here
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-4 border-b pb-2">
              <h3 className="text-lg font-bold text-ticket-ink">
                Booking Detail
              </h3>

              <ul className="space-y-3">
                {lines.map((line) => (
                  <li key={`${line.kind}:${line.id}`} className="space-y-1">
                    <p className="flex items-start gap-1 text-base leading-5 text-ticket-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/icons/ticket.svg"
                        alt=""
                        width={16}
                        height={16}
                        className="mt-0.5 size-4 shrink-0"
                      />
                      {line.name}
                    </p>
                    <div className="flex items-center justify-between gap-4 text-sm leading-5">
                      <span className="text-ticket-muted">
                        {line.quantity}{" "}
                        {/* A bundle counts as itself, not as the days inside it —
                            the same reason it renders as one line at its own
                            price rather than decomposed. The unit noun stays
                            "Ticket(s)" for every kind of line, so this count and
                            the panel's own "Total N Tickets" below are counting
                            the same things in the same words. */}
                        {`Ticket${line.quantity > 1 ? "s" : ""}`}
                      </span>
                      <span className="font-bold text-ticket-ink">
                        {/* Presentational only: the server recomputes what is charged. */}
                        {formatCurrency(
                          String(Number(line.unitPrice) * line.quantity),
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center justify-between gap-4 pt-3 text-base leading-5">
              <span className="text-ticket-muted">
                Total {units} {`Ticket${units > 1 ? "s" : ""}`}
              </span>
              <span className="font-bold text-ticket-ink">
                {formatCurrency(String(total))}
              </span>
            </div>
          </>
        )}
      </div>

      {/* The stub tear: a dashed rule notched into both edges of the panel. */}
      <div className="relative my-3 px-6">
        <TicketNotch side="left" />
        <TicketNotch side="right" />
        <hr className="border-t border-dashed" />
      </div>

      <div className="flex flex-col gap-1 px-4.5 pb-4">
        {isEmpty ? (
          <span
            aria-disabled="true"
            className={`${BUY_TICKET_CLASS} opacity-50`}
          >
            Buy Ticket
          </span>
        ) : (
          <>
            {/* Booking is gated twice over: this press confirms the selection is
                still buyable, and only then does the Terms & Conditions dialog
                open. Agreement is what actually books the order. */}
            <Button
              type="button"
              onClick={handleBuyTicket}
              disabled={check.isPending}
              className={`${BUY_TICKET_CLASS} hover:opacity-90 disabled:opacity-60`}
            >
              {check.isPending ? "Checking…" : "Buy Ticket"}
            </Button>

            <TermsDialog
              eventId={eventId}
              eventSlug={eventSlug}
              eventName={eventName}
              lines={lines}
              open={termsOpen}
              onOpenChange={setTermsOpen}
              // FR-013a: the dialog closes itself and hands the refusal here, so
              // an Agree-time race reads the same sentence in the same place as
              // one caught at the button.
              onAvailabilityRefusal={(message) =>
                sayRefusals([message], slot.next())
              }
            />
          </>
        )}
      </div>
    </aside>
  );
}
