"use client";

import { useState, useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { PackageFormDialog } from "@/components/shared/event-detail/package-form-dialog";
import { PackagesTable } from "@/components/shared/event-detail/packages-table";
import { Button } from "@/components/ui/button";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { useAdminEventTicketTypes } from "@/hooks/admin/useAdminEventTicketTypes";
import { useFormErrors } from "@/hooks/useFormErrors";
import { deletePackage } from "@/services/ticket/save-package";
import type { EventAdminDetail } from "@/types/event/event";
import type { PackageAdminView } from "@/types/ticket/package";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * The Packages tab (spec 027 FR-256): the package table and what writes to it.
 *
 * The sibling of `tickets-panel.tsx`, and deliberately NOT the same component
 * switching on a kind: `order_items_line_kind_chk` refuses a line carrying both
 * ids, each kind is created and deleted through its own endpoint, and a package
 * is composed FROM ticket types so its form needs a list theirs does not.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NEITHER WARNING FROM THE TICKETS PANEL BELONGS HERE, AND THAT IS DELIBERATE.
 *
 * The stranded-ticket notice is about admission windows, which a package has
 * none of — it admits through its parts. The FR-005u-i drift notice is about
 * remaining quota being overwritten absolutely, and `packages` carries no quota
 * column at all (FR-249). Copying either here would be a warning that can never
 * fire.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function PackagesPanel({
  event,
  search,
  active,
}: {
  event: EventAdminDetail;
  search?: string;
  active?: string;
}) {
  // Which workspace's API this calls, from the address it is rendered at
  // (spec 030 FR-029). A prop threaded down from the page said the same thing,
  // and a restatement can disagree.
  const workspace = useStaffWorkspace();
  const eventId = event.id;
  const [editing, setEditing] = useState<PackageAdminView | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState<PackageAdminView | null>(null);
  // The delete's refusal. It renders no field, so every sentence is unplaced
  // and shown — field errors included, which `message` alone dropped (FR-016b).
  const refusal = useFormErrors({ rendered: [] });
  const [pending, startTransition] = useTransition();

  // A package is composed FROM ticket types, so its form needs the list. Read
  // from the same hydrated query the tickets tab uses rather than a second fetch.
  const { data: ticketTypes = [] } = useAdminEventTicketTypes(
    eventId,
    workspace,
  );

  function remove(row: PackageAdminView) {
    setConfirming(null);
    refusal.clear();
    startTransition(async () => {
      const result = await deletePackage(eventId, row.id, workspace);
      applyInvalidations(result);
      if (result.status === "success") return;
      // The API's own sentence, unchanged (FR-019).
      refusal.apply({
        ...result,
        message: result.message ?? "It could not be deleted.",
      });
    });
  }

  return (
    <div className="space-y-4">
      <FormErrorAlert errors={refusal.unplaced} />

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" onClick={() => setCreating(true)}>
          New package
        </Button>
      </div>

      <PackagesTable
        eventId={eventId}
        search={search}
        active={active}
        onEdit={setEditing}
        onDelete={setConfirming}
      />

      <PackageFormDialog
        key={editing?.id ?? (creating ? "new" : "none")}
        event={event}
        ticketTypes={ticketTypes}
        pkg={editing ?? undefined}
        open={creating || editing !== null}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />

      <ConfirmDestructiveDialog
        open={confirming !== null}
        title="Delete this package?"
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
