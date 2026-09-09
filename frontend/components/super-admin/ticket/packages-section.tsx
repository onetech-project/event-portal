"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { PackageForm } from "@/components/super-admin/ticket/package-form";
import { SoldBreakdown } from "@/components/super-admin/ticket/sold-breakdown";
import { useAdminEventPackages } from "@/hooks/admin/useAdminEventPackages";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, StatusAlert } from "@/components/ui/feedback";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { inventoryMoved } from "@/lib/ticket/inventory-drift";
import type { EventAdminDetail } from "@/types/event/event";
import type { PackageAdminView } from "@/types/ticket/package";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { deletePackage } from "@/services/ticket/save-package";

/**
 * Packages (bundles) for this event.
 *
 * They live on the event page rather than under their own route because the
 * composition picker needs that event's ticket types in scope — a bundle can
 * only be built from them.
 *
 * There is no quota column here, and none in the form: availability is derived
 * from the constituents on every read, so it is shown as a read-only "available"
 * figure alongside the composition that produced it.
 */
export function PackagesSection({
  event,
}: Readonly<{ event: EventAdminDetail }>) {
  // From the hydrated query rather than a prop, for the same reason the ticket
  // types are: availability is derived per request from live constituent quota,
  // so it is precisely the kind of figure that moves while the page is open.
  const { data: packages = [] } = useAdminEventPackages(event.id);

  const router = useRouter();
  const [editing, setEditing] = useState<PackageAdminView | null>(null);

  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<PackageAdminView | null>(null);

  // Same rule as the ticket-type rows above (FR-005u-i). A package owns no
  // inventory of its own, so its availability moves whenever a constituent
  // does — which makes an open form here just as exposed.
  const editingNow =
    editing === null
      ? null
      : (packages.find((row) => row.id === editing.id) ?? null);
  const editedRowMoved = inventoryMoved(editing, editingNow);

  function remove(pkg: PackageAdminView) {
    setConfirming(null);
    setMessage(null);
    startTransition(async () => {
      const result = await deletePackage(event.id, pkg.id);
      // The keys the action named (FR-005b-i). A no-op on failure.
      applyInvalidations(result);
      if (result.status === "success") {
        // Kept BESIDE `applyInvalidations`, not instead of it: invalidation
        // refreshes the hydrated list, and this refreshes what the page still
        // renders as a server prop. The two cover different halves (FR-005b-i).
        router.refresh();
        return;
      }
      setMessage(result.message ?? "The package could not be deleted.");
    });
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-medium">Packages</h2>
        <Button
          variant="outline"
          onClick={() => {
            setEditing(null);
            setCreating((open) => !open);
          }}
        >
          {creating ? "Cancel" : "Add package"}
        </Button>
      </div>

      {message ? (
        <div className="mb-4">
          <StatusAlert>{message}</StatusAlert>
        </div>
      ) : null}

      {creating ? (
        <div className="mb-4">
          <PackageForm
            eventId={event.id}
            ticketTypes={event.ticket_types}
            onDone={() => setCreating(false)}
          />
        </div>
      ) : null}

      {editing ? (
        <div className="mb-4">
          <PackageForm
            eventId={event.id}
            ticketTypes={event.ticket_types}
            pkg={editing}
            onDone={() => setEditing(null)}
          />
        </div>
      ) : null}

      {packages.length === 0 && !creating ? (
        <EmptyState>
          No packages yet — bundle existing ticket types to sell them as one
          item.
        </EmptyState>
      ) : null}

      <div className="space-y-3">
        {packages.map((pkg) => (
          <Card key={pkg.id}>
            <CardContent className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-medium">{pkg.name}</p>
                <p className="text-sm text-muted-foreground">
                  {formatCurrency(pkg.price)}
                </p>
                <p className="mt-1 max-w-prose text-xs whitespace-pre-line text-muted-foreground">
                  {pkg.description ?? (
                    <span className="italic">
                      Standard non-refundable notice
                    </span>
                  )}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Contains{" "}
                  {pkg.components
                    .map(
                      (component) =>
                        `${component.quantity_per_unit}× ${component.ticket_type_name}`,
                    )
                    .join(" + ")}
                </p>
                {/* Derived from the constituents' remaining quota — a package
                    stores no inventory of its own. */}
                <p className="mt-1 text-xs text-muted-foreground">
                  Available: <strong>{pkg.available_units}</strong> bundle(s) ·{" "}
                  {pkg.is_active ? "Active" : "Inactive"}
                </p>
                {/* Same buckets and labels as the ticket-type rows — two
                    accounting rules on one page would be worse than one wrong one. */}
                <p className="mt-1 text-xs text-muted-foreground">
                  <SoldBreakdown buckets={pkg.sold_by_status} />
                </p>
                {editedRowMoved && pkg.id === editing?.id ? (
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
                    open. Available is now{" "}
                    <strong>{pkg.available_units}</strong> bundle(s).
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  On sale {formatDateTime(pkg.sales_start)} —{" "}
                  {formatDateTime(pkg.sales_end)}
                </p>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setCreating(false);
                    setEditing(pkg);
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  disabled={pending}
                  onClick={() => setConfirming(pkg)}
                >
                  Delete
                </Button>
              </div>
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
    </section>
  );
}
