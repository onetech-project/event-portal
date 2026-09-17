"use client";

import { createColumnHelper } from "@tanstack/react-table";
import { Receipt, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";

import { ReceiptDialog } from "@/components/admin/tenant/receipt-dialog";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { Button } from "@/components/ui/button";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { useFormErrors } from "@/hooks/useFormErrors";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { formatCurrency } from "@/lib/format";
import { initialsOf } from "@/lib/points/visitor-name";
import { proofsForEntry } from "@/services/admin/ledger";
import { voidSale } from "@/services/points/void-sale";
import type { Page } from "@/types/common/paging";
import type { ProofLink, TenantSale } from "@/types/points/admin";

/**
 * A tenant's Overview tab: its sales, one row each (design node 1148-59).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE ROW PER SALE, AND IT CARRIES THE AMOUNT.
 *
 * This REPLACED an aggregated one-row-per-visitor table that showed points and
 * no money. A tenant's Overview is the merchant's till roll, not a standings
 * table: aggregating hid the thing an admin opens it to check — which sale, for
 * how much, backed by which receipt — and left no single sale for the void
 * action to point at.
 *
 * Constitution Principle XI v8.0.0 admits exactly ONE reader for the transaction
 * amount and this screen is it. What still keeps merchant takings invisible is
 * that every figure here belongs to ONE row: there is no total, no average and
 * no running sum anywhere on this screen, and adding one is the thing the
 * principle continues to forbid. Reading what a tenant earned means adding the
 * rows up by hand.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function TenantSalesTable({
  tenantID,
  sales,
  query,
}: Readonly<{ tenantID: string; sales: Page<TenantSale>; query: string }>) {
  const [pending, startTransition] = useTransition();
  /*
    WHY A RECEIPT OR A VOID WAS REFUSED, IN FULL (FR-016b).

    This read the message alone, so a refusal carrying only field errors
    showed nothing at all. A row action has no inputs, so no name is rendered
    and every sentence the refusal carries is this table's alert.
  */
  const refusal = useFormErrors({ rendered: [] });
  // Not a refusal: the API answered, and there was nothing stored to show.
  const [receiptGone, setReceiptGone] = useState(false);

  const [receipt, setReceipt] = useState<ProofLink[] | null>(null);
  /*
    The sale awaiting confirmation (FR-185). A VOID reverses points, and the
    only way back is to append yet another adjustment — so a bin icon that fired
    on one click was the least reversible action on this screen with the least
    protection.
  */
  const [voiding, setVoiding] = useState<TenantSale | null>(null);

  const openReceipt = (entryID: string) => {
    refusal.clear();
    setReceiptGone(false);
    startTransition(async () => {
      // Minted WHEN ASKED, for this one row (FR-094). A presigned read is
      // time-limited by design, so issuing one per row of a page would hand out
      // dozens that expire before anyone clicks.
      const result = await proofsForEntry(entryID);
      if (result.status === "error") {
        refusal.apply(result);
        return;
      }
      const proofs = result.proofs ?? [];
      if (proofs.length === 0) {
        setReceiptGone(true);
        return;
      }
      // EVERY proof, not the first (FR-180). A sale may carry several photos of
      // one payment, and showing one of them makes a partial record look
      // complete — there would be nothing on screen to say more exists.
      setReceipt(proofs);
    });
  };

  const reverse = (saleID: string) => {
    refusal.clear();
    setReceiptGone(false);
    startTransition(async () => {
      const result = await voidSale(tenantID, saleID);
      setVoiding(null);
      // A second void arrives here as the API's own sentence, saying the first
      // one worked. Showing it verbatim is the point (FR-184) — and no sentence
      // is invented for a refusal that carries none: that is a bug in the
      // action, and reassuring copy here would hide it.
      if (result.status === "error") refusal.apply(result);
    });
  };

  return (
    <div className="space-y-4">
      <FormErrorAlert
        errors={
          receiptGone
            ? ["That sale's receipt is no longer stored."]
            : refusal.unplaced
        }
      />
      <ReceiptDialog proofs={receipt} onClose={() => setReceipt(null)} />
      <ConfirmDestructiveDialog
        open={voiding !== null}
        title="Void this sale?"
        description={
          <>
            This reverses the{" "}
            <span className="font-medium text-foreground">
              {voiding ? Number(voiding.points).toLocaleString("en-US") : ""}
            </span>{" "}
            points it awarded{" "}
            <span className="font-medium text-foreground">
              {voiding?.username || voiding?.email}
            </span>
            . The sale and its receipt are kept, and the reversal is recorded in
            the point history.
          </>
        }
        confirmLabel="Yes, void it"
        pendingLabel="Voiding…"
        pending={pending}
        onConfirm={() => {
          if (voiding) reverse(voiding.id);
        }}
        onCancel={() => setVoiding(null)}
      />
      <ServerDataTable
        columns={columns({
          onReceipt: openReceipt,
          onVoid: setVoiding,
          pending,
        })}
        page={sales}
        header={
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-foreground">
                Live overview
              </h2>
              <p className="pt-1 text-sm text-muted-foreground">
                Super Admin view of team currently interacting with this tenant.
              </p>
            </div>
            <SearchParamInput
              name="query"
              placeholder="Search visitors by name or email"
              value={query}
              className="w-full sm:w-85.75"
            />
          </div>
        }
        emptyContent="No sales recorded at this tenant yet."
      />
    </div>
  );
}

const column = createColumnHelper<DataTableFeatures, TenantSale>();

const columns = ({
  onReceipt,
  onVoid,
  pending,
}: {
  onReceipt: (entryID: string) => void;
  /** ASKS. The reversal itself happens once the dialog is confirmed. */
  onVoid: (sale: TenantSale) => void;
  pending: boolean;
}) =>
  column.columns([
    column.accessor("username", {
      header: "Username",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary"
          >
            {initialsOf(row.original.username || row.original.email)}
          </span>
          <span className="truncate font-medium">{row.original.username}</span>
        </span>
      ),
    }),
    column.accessor("email", {
      header: "Email",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground">
          {row.original.email}
        </span>
      ),
    }),
    column.accessor("amount", {
      header: "Amount",
      enableSorting: false,
      // THIS ROW'S OWN FIGURE. Not summed with any other, here or anywhere.
      cell: ({ row }) => (
        <span className="font-medium tabular-nums text-emerald-500">
          {formatCurrency(row.original.amount)}
        </span>
      ),
    }),
    column.accessor("points", {
      header: "Points",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-primary">
          +{Number(row.original.points).toLocaleString("en-US")}
        </span>
      ),
    }),
    column.display({
      id: "receipt",
      header: "Actions",
      cell: ({ row }) =>
        row.original.has_receipt ? (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={pending}
            onClick={() => onReceipt(row.original.entry_id)}
          >
            <Receipt aria-hidden className="size-3.5" />
            View receipt
          </Button>
        ) : (
          // A sale with no proof says so rather than offering a dead button —
          // an operator may record one without attaching anything.
          <span className="text-xs text-muted-foreground">No receipt</span>
        ),
    }),
    column.display({
      id: "void",
      header: "",
      cell: ({ row }) => (
        <Button
          variant="outline"
          size="icon"
          disabled={pending}
          onClick={() => onVoid(row.original)}
          // The label says VOID, not delete: nothing is removed, and an admin
          // pressing this needs to know the points come back rather than that
          // the record disappears (FR-184).
          aria-label={`Void the sale of ${row.original.username || row.original.email}`}
        >
          <Trash2 aria-hidden className="size-4" />
        </Button>
      ),
    }),
  ]);
