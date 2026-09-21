"use client";

import { useState, useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { TicketFormDialog } from "@/components/shared/event-detail/ticket-form-dialog";
import { TicketTypesTable } from "@/components/shared/event-detail/ticket-types-table";
import { Button } from "@/components/ui/button";
import { StatusAlert } from "@/components/ui/feedback";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { strandedTicketTypes } from "@/lib/event/event-window";
import { formatDateTime } from "@/lib/format";
import { inventoryMoved } from "@/lib/ticket/inventory-drift";
import { useAdminEventTicketTypes } from "@/hooks/admin/useAdminEventTicketTypes";
import { useFormErrors } from "@/hooks/useFormErrors";
import { deleteTicketType } from "@/services/ticket/save-ticket-type";
import type { EventAdminDetail } from "@/types/event/event";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * The Tickets tab (spec 027 FR-256): the ticket-type table and what writes to it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BOTH WARNINGS BELONG HERE, AND BOTH HAVE BEEN LOST BEFORE.
 *
 * The stranded-ticket notice and the FR-005u-i drift notice are about TICKET
 * TYPES — admission windows and remaining quota — so neither has anything to say
 * on the packages tab. They were both lost once already when FR-236 deleted the
 * card sections that rendered them, and splitting a component is exactly the
 * shape of change that drops them a second time.
 *
 * Their computations live in `lib/` (`strandedTicketTypes`, `inventoryMoved`),
 * which is precisely why the loss was silent last time: the logic kept compiling
 * and nothing rendered it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function TicketsPanel({
  event,
  search,
  offered,
}: {
  event: EventAdminDetail;
  search?: string;
  offered?: string;
}) {
  // Which workspace's API this panel calls, from the address it is rendered at
  // (spec 030 FR-029). It was threaded down from the page until then; the URL
  // already said it, and a value restated can disagree.
  const workspace = useStaffWorkspace();
  const eventId = event.id;
  const [editing, setEditing] = useState<TicketTypeAdminView | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState<TicketTypeAdminView | null>(
    null,
  );
  // The delete's refusal. It renders no field, so every sentence is unplaced
  // and shown — field errors included, which `message` alone dropped (FR-016b).
  const refusal = useFormErrors({ rendered: [] });
  const [pending, startTransition] = useTransition();

  const { data: ticketTypes = [] } = useAdminEventTicketTypes(
    eventId,
    workspace,
  );

  const stranded = strandedTicketTypes(event, ticketTypes);

  /*
    FR-005u-i. THE FIGURES CAN MOVE WHILE THE FORM IS OPEN.

    `editing` is the row as it was when the dialog opened; `editingNow` is that
    row as the hydrated list currently has it. If a guest took seats in between,
    the quota the organiser is about to submit was computed from a number that is
    gone — and the quota field is written ABSOLUTELY, so the difference is an
    overwrite rather than a rounding error.
  */
  const editingNow =
    editing === null
      ? null
      : (ticketTypes.find((row) => row.id === editing.id) ?? null);
  const editedRowMoved = inventoryMoved(editing, editingNow);

  function remove(row: TicketTypeAdminView) {
    setConfirming(null);
    refusal.clear();
    startTransition(async () => {
      const result = await deleteTicketType(eventId, row.id, workspace);
      applyInvalidations(result);
      if (result.status === "success") return;
      /*
        THE REFUSAL MATTERS MORE THAN THE SUCCESS (FR-019).
        `order_items.ticket_type_id` restricts the delete once anything has been
        ordered, and the API explains that in its own words.
      */
      refusal.apply({
        ...result,
        message: result.message ?? "It could not be deleted.",
      });
    });
  }

  return (
    <div className="space-y-4">
      {/*
        RESCHEDULING WARNS RATHER THAN REFUSING. Moving an event's dates can
        leave a ticket type admitting on days the event no longer runs; the save
        goes through and this names what to fix next.
      */}
      {stranded.length > 0 ? (
        <StatusAlert tone="info">
          {stranded.length === 1
            ? "This ticket type admits"
            : "These ticket types admit"}{" "}
          on days the event no longer runs ({formatDateTime(event.start_date)} —{" "}
          {formatDateTime(event.end_date)}):{" "}
          <strong>{stranded.map((t) => t.name).join(", ")}</strong>. Edit{" "}
          {stranded.length === 1 ? "it" : "each of them"} so the admission
          window falls inside the event.
        </StatusAlert>
      ) : null}

      <FormErrorAlert errors={refusal.unplaced} />

      {editedRowMoved && editingNow ? (
        <StatusAlert tone="info">
          Angka berubah / These figures changed while this form was open. Sisa
          Kuota / Remaining Quota is now <strong>{editingNow.quota}</strong>,
          and the quota you enter replaces it.
        </StatusAlert>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" onClick={() => setCreating(true)}>
          New ticket type
        </Button>
      </div>

      <TicketTypesTable
        eventId={eventId}
        eventSlug={event.slug}
        search={search}
        offered={offered}
        onEdit={setEditing}
        onDelete={setConfirming}
      />

      <TicketFormDialog
        key={editing?.id ?? (creating ? "new" : "none")}
        event={event}
        ticketType={editing ?? undefined}
        open={creating || editing !== null}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />

      {/* A REAL dialog, never `window.confirm` (FR-185). */}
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
    </div>
  );
}
