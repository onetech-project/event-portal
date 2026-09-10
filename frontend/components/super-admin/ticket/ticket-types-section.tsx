"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { RegistrationLink } from "@/components/super-admin/ticket/registration-link";
import { SoldBreakdown } from "@/components/super-admin/ticket/sold-breakdown";
import { useAdminEventTicketTypes } from "@/hooks/admin/useAdminEventTicketTypes";
import { TicketTypeForm } from "@/components/super-admin/ticket/ticket-type-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, StatusAlert } from "@/components/ui/feedback";
import { strandedTicketTypes } from "@/lib/event/event-window";
import { inventoryMoved } from "@/lib/ticket/inventory-drift";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { EventAdminDetail } from "@/types/event/event";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { deleteTicketType } from "@/services/ticket/save-ticket-type";

/**
 * The event's ticket types, and the forms that maintain them.
 *
 * A client island over server-rendered data (frontend-architecture-refactor FR-030): which form is
 * open, and for which row, is state nobody needs in the address. The rows
 * themselves come from the server component that renders this.
 */
export function TicketTypesSection({
  event,
}: Readonly<{ event: EventAdminDetail }>) {
  const router = useRouter();
  const [editing, setEditing] = useState<TicketTypeAdminView | null>(null);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<TicketTypeAdminView | null>(
    null,
  );

  // From the query the page hydrated, NOT from `event.ticket_types` as well —
  // two sources for one list is two things that can disagree, and the embedded
  // array is the one the cache makes redundant (FR-005r, FR-005r-ii).
  const { data: ticketTypes = [] } = useAdminEventTicketTypes(event.id);

  const stranded = strandedTicketTypes(event, ticketTypes);

  // `editing` is the row as it was when the editor opened; the query holds it
  // as it is now. The comparison between them is the whole of FR-005u-i.
  const editingNow =
    editing === null
      ? null
      : (ticketTypes.find((row) => row.id === editing.id) ?? null);
  const editedRowMoved = inventoryMoved(editing, editingNow);

  function remove(ticketType: TicketTypeAdminView) {
    setConfirming(null);
    setMessage(null);
    startTransition(async () => {
      const result = await deleteTicketType(event.id, ticketType.id);
      // The keys the action named (FR-005b-i). A no-op on failure.
      applyInvalidations(result);
      if (result.status === "success") {
        // Kept BESIDE `applyInvalidations`, not instead of it: invalidation
        // refreshes the hydrated list, and this refreshes what the page still
        // renders as a server prop. The two cover different halves (FR-005b-i).
        router.refresh();
        return;
      }
      setMessage(result.message ?? "The ticket type could not be deleted.");
    });
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-medium">Ticket types</h2>
        <Button
          variant="outline"
          onClick={() => {
            setEditing(null);
            setCreating((open) => !open);
          }}
        >
          {creating ? "Cancel" : "Add ticket type"}
        </Button>
      </div>

      {message ? (
        <div className="mb-4">
          <StatusAlert>{message}</StatusAlert>
        </div>
      ) : null}

      {/* Stranded admission windows (spec 015 FR-005b). Moving or shortening an
          event is deliberately NOT refused — refusing it would deadlock a
          reschedule, since the tickets cannot move ahead of the event either.
          So the save goes through and this names what to fix next. It persists
          until every window is back inside the event's dates. */}
      {stranded.length > 0 ? (
        <div className="mb-4">
          <StatusAlert tone="info">
            {stranded.length === 1
              ? "This ticket type admits"
              : "These ticket types admit"}{" "}
            on days the event no longer runs ({formatDateTime(event.start_date)}{" "}
            — {formatDateTime(event.end_date)}):{" "}
            <strong>{stranded.map((t) => t.name).join(", ")}</strong>. Edit{" "}
            {stranded.length === 1 ? "it" : "each of them"} so the admission
            window falls inside the event.
          </StatusAlert>
        </div>
      ) : null}

      {creating ? (
        <div className="mb-4">
          <TicketTypeForm
            eventId={event.id}
            onDone={() => setCreating(false)}
          />
        </div>
      ) : null}

      {editing ? (
        <div className="mb-4">
          <TicketTypeForm
            eventId={event.id}
            ticketType={editing}
            onDone={() => setEditing(null)}
          />
        </div>
      ) : null}

      {ticketTypes.length === 0 && !creating ? (
        <EmptyState>
          No ticket types yet — add one so this event can sell.
        </EmptyState>
      ) : null}

      <div className="space-y-3">
        {ticketTypes.map((ticketType) => (
          <Card key={ticketType.id}>
            <CardContent className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {ticketType.name}
                  {/*
                    FR-004: an admin must be able to tell at a glance which types
                    are distributed by invitation. The badge says INVITATION
                    rather than "hidden" because hidden understates it — such a
                    type is also free, whatever price sits beside it.
                  */}
                  {ticketType.is_visible ? null : (
                    <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">
                      Invitation only
                    </span>
                  )}
                </p>
                <p className="text-sm text-muted-foreground">
                  {formatCurrency(ticketType.price)}
                  {ticketType.is_visible ? null : (
                    <span className="ml-1 italic">
                      — not charged; this type is registered for, not bought
                    </span>
                  )}
                </p>
                {/* The remark the booking card shows in place of the standard
                    non-refundable notice; absent means that wording stands. */}
                <p className="mt-1 max-w-prose text-xs whitespace-pre-line text-muted-foreground">
                  {ticketType.description ?? (
                    <span className="italic">
                      Standard non-refundable notice
                    </span>
                  )}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Sisa Kuota / Remaining Quota:{" "}
                  <strong>{ticketType.quota}</strong>
                </p>
                {/* Per order status, never one merged figure: a single count blends
                    settled sales with unpaid holds and dead orders, which only ever
                    rises and reads as though every booking were a sale (spec 025). */}
                <p className="mt-1 text-xs text-muted-foreground">
                  <SoldBreakdown buckets={ticketType.sold_by_status} />
                </p>
                {editedRowMoved && ticketType.id === editing?.id ? (
                  /* FR-005u-i. Stated only because a form is open on THIS row:
                     the quota field is written absolutely, so an allocation
                     computed from the figure that was here a moment ago is now
                     computed from a number that is gone. Every other refresh
                     stays silent (FR-005u). */
                  <p
                    role="status"
                    className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-500"
                  >
                    Angka berubah / These figures changed while this form was
                    open. Sisa Kuota / Remaining Quota is now{" "}
                    <strong>{ticketType.quota}</strong>, and the quota you enter
                    replaces it.
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  On sale {formatDateTime(ticketType.sales_start)} —{" "}
                  {formatDateTime(ticketType.sales_end)}
                </p>
                {/* The admission window, kept visually distinct from the sales
                    line above: confusing the two is the whole failure mode this
                    labelling guards against (spec 015 FR-007). */}
                <p className="text-xs text-muted-foreground">
                  Admits {formatDateTime(ticketType.event_start)} —{" "}
                  {formatDateTime(ticketType.event_end)}
                </p>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setCreating(false);
                    setEditing(ticketType);
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  disabled={pending}
                  onClick={() => setConfirming(ticketType)}
                >
                  Delete
                </Button>
              </div>

              {/* The badge above says WHICH types are invitation-only; this says
                  where they are claimed. Such a type is reachable only through
                  its registration address, which appears on no guest surface —
                  so an admin who cannot produce it here has to assemble it from
                  the slug and an id the console shows nowhere. Absent on a
                  purchasable type, which has no such address. */}
              {ticketType.is_visible ? null : (
                <RegistrationLink
                  slug={event.slug}
                  ticketTypeId={ticketType.id}
                />
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/*
        A real dialog, not `window.confirm` (FR-185). Playwright dismisses a
        native one and this suite registers no handler for them, so that guard
        was never exercised by a browser test — a testability fix, not a restyle.
      */}
      <ConfirmDestructiveDialog
        open={confirming !== null}
        title="Delete this ticket type?"
        description={
          <>
            <span className="font-medium text-foreground">
              {confirming?.name}
            </span>{" "}
            is deleted. This is refused if it has already been ordered.
          </>
        }
        confirmLabel="Yes, delete it"
        pendingLabel="Deleting…"
        pending={pending}
        onConfirm={() => {
          if (confirming) remove(confirming);
        }}
        onCancel={() => setConfirming(null)}
      />
    </section>
  );
}
