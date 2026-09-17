"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  FeeForm,
  trimPercent,
} from "@/components/super-admin/payment/fee-form";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { createColumnHelper } from "@tanstack/react-table";
import { useAdminFees } from "@/hooks/admin/useAdminFees";
import { useFormErrors } from "@/hooks/useFormErrors";
import { formatCurrency } from "@/lib/format";
import type { FeeAdminView } from "@/types/payment/fee";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { deleteFee } from "@/services/payment/save-fee";

/**
 * The fee list and the form beside it.
 *
 * One island rather than two, because picking a row is what decides which fee
 * the form is editing — the two halves share that selection and nothing else
 * needs it. The rows themselves are fetched on the server and handed in, one
 * page at a time (spec 021).
 */
export function FeeManager({ query }: { query: string }) {
  // Read from the cache the server dehydrated into the page (frontend-architecture-refactor
  // FR-005r), not handed down: one source, and one that can renew itself when
  // an operator returns to a tab they left open.
  const { data: fees } = useAdminFees(query);

  const router = useRouter();
  const [editing, setEditing] = useState<FeeAdminView | null>(null);
  // The delete's refusal. It renders no field, so every sentence is unplaced
  // and shown — field errors included, which `message` alone dropped (FR-016b).
  // The form beside the table owns its own refusals.
  const refusal = useFormErrors({ rendered: [] });
  const [pending, startTransition] = useTransition();
  /*
    The fee awaiting confirmation (FR-185). Deleting one changes what every
    FUTURE order is charged, and this had no guard at all — the only destructive
    control in the console that acted on a single click.
  */
  const [confirming, setConfirming] = useState<FeeAdminView | null>(null);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!fees) return null;

  function remove(id: string) {
    setConfirming(null);
    refusal.clear();
    startTransition(async () => {
      const result = await deleteFee(id);
      // The keys the action named (FR-005b-i). A no-op on failure.
      applyInvalidations(result);
      if (result.status === "success") {
        if (editing?.id === id) setEditing(null);
        // Kept BESIDE `applyInvalidations`, not instead of it: invalidation
        // refreshes the hydrated list, and this refreshes what the page still
        // renders as a server prop. The two cover different halves (FR-005b-i).
        router.refresh();
        return;
      }
      refusal.apply({
        ...result,
        message: result.message ?? "The fee could not be deleted.",
      });
    });
  }

  return (
    <>
      <FormErrorAlert errors={refusal.unplaced} />

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <Card>
          <CardContent>
            <ServerDataTable
              columns={feeColumns({
                onEdit: setEditing,
                onDelete: setConfirming,
                pending,
              })}
              page={fees}
              emptyContent="No fees yet — orders are charged the ticket subtotal only."
            />
          </CardContent>
        </Card>

        {/* Remounted per selection, so the form's defaults follow the row. */}
        <FeeForm
          key={editing?.id ?? "new"}
          fee={editing}
          onDone={() => setEditing(null)}
        />
      </div>

      <ConfirmDestructiveDialog
        open={confirming !== null}
        title="Delete this fee?"
        description={
          <>
            <span className="font-medium text-foreground">
              {confirming?.name}
            </span>{" "}
            stops being charged on new orders. Orders that already carry it are
            unchanged.
          </>
        }
        confirmLabel="Yes, delete it"
        pendingLabel="Deleting…"
        pending={pending}
        onConfirm={() => {
          if (confirming) remove(confirming.id);
        }}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}

const column = createColumnHelper<DataTableFeatures, FeeAdminView>();

/**
 * The fee columns, built per render because two of them close over the screen's
 * handlers.
 *
 * A function rather than a module constant: Edit and Delete need `setEditing`
 * and `remove`, and a constant would have to reach for them through a context
 * that exists for no other reason.
 */
function feeColumns({
  onEdit,
  onDelete,
  pending,
}: {
  onEdit: (fee: FeeAdminView) => void;
  /** ASKS. The deletion happens once the dialog is confirmed. */
  onDelete: (fee: FeeAdminView) => void;
  pending: boolean;
}) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-medium">{row.original.name}</span>
      ),
    }),
    column.accessor("fee_type", {
      header: "Type",
      enableSorting: false,
      cell: ({ row }) => (
        <Badge variant="outline">{row.original.fee_type}</Badge>
      ),
    }),
    column.accessor("value", {
      header: "Value",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.fee_type === "PERCENT"
          ? `${trimPercent(row.original.value)}%`
          : formatCurrency(row.original.value),
    }),
    column.accessor("is_active", {
      header: "Active",
      enableSorting: false,
      cell: ({ row }) => (row.original.is_active ? "Yes" : "No"),
    }),
    column.display({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => (
        <span className="space-x-2 text-right">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onEdit(row.original)}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => onDelete(row.original)}
          >
            Delete
          </Button>
        </span>
      ),
    }),
  ]);
}
