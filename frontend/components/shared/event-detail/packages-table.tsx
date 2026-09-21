"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { TicketRowActions } from "@/components/shared/event-detail/ticket-row-actions";
import { Card, CardContent } from "@/components/ui/card";
import DataTable from "@/components/ui/data-table/data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { statusColumnsFrom, unitsIn } from "@/lib/event-detail/status-columns";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { useAdminEventPackages } from "@/hooks/admin/useAdminEventPackages";
import type { PackageAdminView } from "@/types/ticket/package";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * The event's packages (spec 027 FR-256, FR-257).
 *
 * The sibling of `ticket-types-table.tsx`. See there for why the two are no
 * longer one table, and why the status columns are derived rather than listed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO ADMISSION COLUMN, AND THAT IS NOT AN OMISSION.
 *
 * A package has no admission window of its own — it admits through the ticket
 * types it contains, each with theirs. The merged table said so in a cell
 * because the same column had to serve both kinds; a table of packages alone
 * says it once, in the header's place, rather than repeating "through its parts"
 * down every row.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `Available` is DERIVED from the constituents' remaining quota — `packages`
 * carries no quota column (FR-249) — and it stays the only figure labelled as
 * remaining. No column presents a sum of the status columns (FR-243).
 */
export function PackagesTable({
  eventId,
  search,
  active,
  onEdit,
  onDelete,
}: {
  eventId: string;
  /** From `?pkg_q=`. */
  search?: string;
  /** From `?pkg_active=`. */
  active?: string;
  onEdit: (row: PackageAdminView) => void;
  onDelete: (row: PackageAdminView) => void;
}) {
  // Which workspace's API this calls, from the address it is rendered at
  // (spec 030 FR-029). A prop threaded down from the page said the same thing,
  // and a restatement can disagree.
  const workspace = useStaffWorkspace();
  const { data: packages = [] } = useAdminEventPackages(eventId, workspace);

  const term = (search ?? "").trim().toLowerCase();
  const rows = packages.filter((p) => {
    if (term && !p.name.toLowerCase().includes(term)) return false;
    if (active === "yes" && !p.is_active) return false;
    if (active === "no" && p.is_active) return false;
    return true;
  });

  return (
    <Card className="bg-background">
      <CardContent>
        <DataTable
          columns={packageColumns({
            statuses: statusColumnsFrom(
              packages.map((p) => ({ soldByStatus: p.sold_by_status })),
            ),
            onEdit,
            onDelete,
          })}
          data={rows}
          headerContent={
            <div className="flex flex-wrap items-center gap-3">
              <SearchParamInput
                name="pkg_q"
                value={search}
                placeholder="Search packages by name"
                className="min-w-0 flex-1"
              />
              <SearchParamSelect
                name="pkg_active"
                value={active}
                allLabel="All packages"
                options={[
                  { value: "yes", label: "Active" },
                  { value: "no", label: "Inactive" },
                ]}
              />
            </div>
          }
          emptyContent="No packages match."
        />
      </CardContent>
    </Card>
  );
}

const column = createColumnHelper<DataTableFeatures, PackageAdminView>();

function packageColumns({
  statuses,
  onEdit,
  onDelete,
}: {
  statuses: string[];
  onEdit: (row: PackageAdminView) => void;
  onDelete: (row: PackageAdminView) => void;
}) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-medium">{row.original.name}</span>
      ),
    }),
    column.accessor("price", {
      header: "Price",
      enableSorting: false,
      cell: ({ row }) => formatCurrency(row.original.price),
    }),
    column.accessor("sales_start", {
      header: "On sale",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {formatDateTime(row.original.sales_start)} —{" "}
          {formatDateTime(row.original.sales_end)}
        </span>
      ),
    }),
    column.accessor("available_units", {
      header: "Available",
      enableSorting: false,
      cell: ({ row }) => (
        <span data-testid="remaining-quota" className="tabular-nums">
          {row.original.available_units}
        </span>
      ),
    }),
    column.accessor("is_active", {
      header: "Active",
      enableSorting: false,
      cell: ({ row }) => (row.original.is_active ? "Yes" : "No"),
    }),
    ...statuses.map((status) =>
      column.display({
        id: `status-${status}`,
        header: () => <span className="whitespace-nowrap">{status}</span>,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {unitsIn(row.original.sold_by_status, status)}
          </span>
        ),
      }),
    ),
    column.display({
      id: "actions",
      // FROZEN against the horizontal scroll (FR-257): these rows carry more
      // columns than a narrow window fits, so the controls are the first thing
      // to scroll out of reach on the surface where they are most used.
      meta: { frozen: true },
      header: () => <span className="sr-only">Actions</span>,
      // THE SAME MENU THE TICKET TABLE USES, adopted 2026-09-12 so two tables
      // sitting beside each other do not offer the same two actions in two
      // different shapes. No `eventSlug`: a package has no registration page,
      // so the menu renders without Copy link.
      cell: ({ row }) => (
        <TicketRowActions
          row={row.original}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      ),
    }),
  ]);
}
