"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FeeScopeBadge } from "@/components/shared/event-detail/fee-scope-badge";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { trimPercent } from "@/components/super-admin/payment/fee-form";
import { Pencil, Trash2 } from "lucide-react";

import { feeTypeVariant } from "@/components/shared/status-badge";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { StatusAlert } from "@/components/ui/feedback";
import { createColumnHelper } from "@tanstack/react-table";
import { useFormErrors } from "@/hooks/useFormErrors";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { formatCurrency } from "@/lib/format";
import { deleteEventFee } from "@/services/payment/save-event-fee";
import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";
import { useStaffEventSurface } from "@/hooks/useStaffEventSurface";

/**
 * An event's Fee tab (spec 027 FR-228).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE COMPONENT FOR BOTH ROLES, AND THAT IS THE DESIGN RATHER THAN A SHORTCUT.
 *
 * The list is the UNION of the platform's GLOBAL fees and this event's own. The
 * global rows are read-only here for EVERY viewer — an event Admin and a Super
 * Admin see exactly the same thing — because editing PPN from inside one
 * event's page would reprice every other event in the product, and a screen
 * scoped to one event cannot honestly present a control with that reach.
 * `/super-admin/fees` is where a global fee is edited.
 *
 * So the role difference on this tab is whether the tab is REACHABLE, not what
 * it contains. Render from `row.editable`, never from the viewer's role: the
 * API is what decides, and a second answer computed here would be the one that
 * drifts.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function FeeTab({
  fees,
  search,
  scope,
  feeType,
  onEdit,
}: {
  fees: Page<FeeAdminView>;
  /** From `?fee_q=`. Prefixed, because the tab is already in the address. */
  search?: string;
  /** From `?fee_scope=`. */
  scope?: string;
  /** From `?fee_type=`. */
  feeType?: string;
  /** Opens this event's fee form. Never called for a global row. */
  onEdit: (fee: FeeAdminView) => void;
}) {
  // The surface this writes, from the address it is rendered at (spec 030
  // FR-029). It was threaded down as a prop until then; the URL already said
  // it, and a restatement can disagree.
  const surface = useStaffEventSurface();
  const router = useRouter();
  const [confirming, setConfirming] = useState<FeeAdminView | null>(null);
  // The delete's refusal. It renders no field, so every sentence is unplaced
  // and shown — field errors included, which `message` alone dropped (FR-016b).
  const refusal = useFormErrors({ rendered: [] });
  const [pending, startTransition] = useTransition();

  function remove(id: string) {
    setConfirming(null);
    refusal.clear();
    startTransition(async () => {
      const result = await deleteEventFee(surface, id);
      // The keys the action named (FR-005b-i). A no-op on failure.
      applyInvalidations(result);
      if (result.status === "success") {
        // Kept BESIDE `applyInvalidations`: invalidation refreshes the hydrated
        // list, this refreshes what the page renders as a server prop.
        router.refresh();
        return;
      }
      refusal.apply({
        ...result,
        message: result.message ?? "The fee could not be deleted.",
      });
    });
  }

  const ownFees = fees.items.filter((fee) => fee.scope === "EVENT");

  /*
    ─────────────────────────────────────────────────────────────────────────────
    THE FILTER RUNS OVER WHAT WAS LOADED, AND THE PAGE LOADS EVERY FEE.

    `ListFeesForEvent` carries LIMIT/OFFSET and NO search predicate, so filtering
    here is a filter over the table only while the whole table is in hand. The
    pages ask for `?limit=100` — the maximum the API accepts — and an event's fee
    list is a handful of rows, so in practice it always is.

    `incomplete` is the honest guard for when it is not: rather than quietly
    filtering page one and presenting it as the table, the surface says so. If
    that notice is ever seen, the fix is a predicate on the query, not a larger
    limit.
    ─────────────────────────────────────────────────────────────────────────────
  */
  const incomplete = fees.total > fees.items.length;

  const term = (search ?? "").trim().toLowerCase();
  const visible = fees.items.filter((fee) => {
    if (term && !fee.name.toLowerCase().includes(term)) return false;
    if (scope && fee.scope !== scope) return false;
    if (feeType && fee.fee_type !== feeType) return false;
    return true;
  });
  const filtered: Page<FeeAdminView> = {
    ...fees,
    items: visible,
    total: visible.length,
  };

  return (
    <>
      <FormErrorAlert errors={refusal.unplaced} />

      {incomplete ? (
        <StatusAlert tone="info">
          This event has more fees than one page holds, so the search above
          covers only the fees shown. Narrowing by scope or type is unaffected
          for the rows listed.
        </StatusAlert>
      ) : null}

      <Card>
        <CardContent>
          <ServerDataTable
            columns={feeTabColumns({
              onEdit,
              onDelete: setConfirming,
              pending,
            })}
            page={filtered}
            header={
              <div className="flex flex-wrap items-center gap-3">
                <SearchParamInput
                  name="fee_q"
                  value={search}
                  placeholder="Search fees by name"
                  className="min-w-0 flex-1"
                />
                <SearchParamSelect
                  name="fee_scope"
                  value={scope}
                  allLabel="All fees"
                  options={[
                    { value: "GLOBAL", label: "Platform" },
                    { value: "EVENT", label: "This event" },
                  ]}
                />
                <SearchParamSelect
                  name="fee_type"
                  value={feeType}
                  allLabel="All types"
                  options={[
                    { value: "PERCENT", label: "Percent" },
                    { value: "FIXED", label: "Fixed" },
                  ]}
                />
              </div>
            }
            // An EMPTY event-fee list is a PRICED STATE, not a misconfiguration
            // (FR-228). A free or invitation-only event legitimately has one,
            // and the platform fees above still apply — so this must not read
            // as "nothing is set up yet".
            emptyContent="This event charges the platform fees only."
          />
        </CardContent>
      </Card>

      {ownFees.length === 0 && fees.items.length > 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          This event adds no fees of its own. Buyers are charged the ticket
          price plus the platform fees above.
        </p>
      ) : null}

      <ConfirmDestructiveDialog
        open={confirming !== null}
        title="Delete this fee?"
        description={
          <>
            <span className="font-medium text-foreground">
              {confirming?.name}
            </span>{" "}
            stops being charged on this event&rsquo;s new orders. Orders that
            already carry it are unchanged.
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
 * The Fee tab's columns.
 *
 * A function rather than a module constant, matching `feeColumns` on the
 * platform page: the action cells close over the screen's handlers.
 */
function feeTabColumns({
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
    column.accessor("scope", {
      header: "Applies to",
      enableSorting: false,
      cell: ({ row }) => <FeeScopeBadge scope={row.original.scope} />,
    }),
    column.accessor("fee_type", {
      header: "Type",
      enableSorting: false,
      // Through the shared mapping (FR-258). PERCENT and FIXED both rendered
      // `outline` before — the same chip twice — and neither may borrow a
      // status colour's meaning: a fee type is a classification, not a state.
      cell: ({ row }) => (
        <Badge variant={feeTypeVariant(row.original.fee_type)}>
          {row.original.fee_type}
        </Badge>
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
      // FROZEN against the horizontal scroll (FR-257): these rows carry more
      // columns than a narrow window fits, so the controls are the first thing
      // to scroll out of reach on the surface where they are most used.
      meta: { frozen: true },
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        // ABSENT, not disabled. A disabled Edit on a platform fee advertises a
        // capability this surface will never offer, and would need its own
        // explanation on every row.
        if (!row.original.editable) {
          return (
            <span className="block text-right text-sm text-muted-foreground">
              Managed platform-wide
            </span>
          );
        }
        return (
          <span className="flex items-center justify-end gap-1">
            {/* Icons naming their row (FR-257). */}
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Edit ${row.original.name}`}
              onClick={() => onEdit(row.original)}
            >
              <Pencil aria-hidden className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              aria-label={`Delete ${row.original.name}`}
              onClick={() => onDelete(row.original)}
            >
              <Trash2 aria-hidden className="size-4" />
            </Button>
          </span>
        );
      },
    }),
  ]);
}
