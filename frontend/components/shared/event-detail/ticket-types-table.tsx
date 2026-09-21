"use client";

import { createColumnHelper } from "@tanstack/react-table";
import { Check, X } from "lucide-react";

import { TicketRowActions } from "@/components/shared/event-detail/ticket-row-actions";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { Card, CardContent } from "@/components/ui/card";
import DataTable from "@/components/ui/data-table/data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { statusColumnsFrom, unitsIn } from "@/lib/event-detail/status-columns";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { useAdminEventTicketTypes } from "@/hooks/admin/useAdminEventTicketTypes";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * The event's ticket types (spec 027 FR-256, FR-257).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ITS OWN TABLE, AND THE `Type` COLUMN IS GONE.
 *
 * This and `packages-table.tsx` were one merged table with a Type column saying
 * which of two records each row was. FR-230 merged them because an organiser
 * thinks in "what can someone buy"; FR-256 gives that up so each kind gets a
 * surface that can filter, page and sort against its own endpoint. A table of
 * one kind needs no column naming its kind.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FILTERING IS CLIENT-SIDE HERE, AND THAT IS COMPLETE RATHER THAN PARTIAL.
 *
 * `/admin/ticket-types` returns the whole set with no paging, so a filter over
 * the rows in hand is a filter over the table. That is NOT true of a paged
 * endpoint, where filtering one page and presenting it as filtering the table
 * is a lie — see the fee tab, which had to resolve that first.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE FILTER PARAMETERS CARRY A PREFIX. The tab is already in the address
 * (FR-230), so a bare `?search=` would be read by whichever table is mounted —
 * switch to Packages and that table would inherit a search meant for tickets.
 */
export function TicketTypesTable({
  eventId,
  eventSlug,
  search,
  offered,
  onEdit,
  onDelete,
}: {
  eventId: string;
  /** The event's public slug, for the registration link a row can copy. */
  eventSlug: string;
  /** From `?tkt_q=`. */
  search?: string;
  /** From `?tkt_offered=`. */
  offered?: string;
  onEdit: (row: TicketTypeAdminView) => void;
  onDelete: (row: TicketTypeAdminView) => void;
}) {
  // From the address, not from a prop (spec 030 FR-029).
  const workspace = useStaffWorkspace();
  const { data: ticketTypes = [] } = useAdminEventTicketTypes(
    eventId,
    workspace,
  );

  const term = (search ?? "").trim().toLowerCase();
  const rows = ticketTypes.filter((t) => {
    if (term && !t.name.toLowerCase().includes(term)) return false;
    if (offered === "yes" && !t.is_visible) return false;
    if (offered === "no" && t.is_visible) return false;
    return true;
  });

  return (
    <Card className="bg-background">
      <CardContent>
        <DataTable
          columns={ticketColumns({
            statuses: statusColumnsFrom(
              ticketTypes.map((t) => ({ soldByStatus: t.sold_by_status })),
            ),
            eventSlug,
            onEdit,
            onDelete,
          })}
          data={rows}
          headerContent={
            <div className="flex flex-wrap items-center gap-3">
              <SearchParamInput
                name="tkt_q"
                value={search}
                placeholder="Search ticket types by name"
                className="min-w-0 flex-1"
              />
              <SearchParamSelect
                name="tkt_offered"
                value={offered}
                allLabel="All ticket types"
                options={[
                  { value: "yes", label: "Visible" },
                  { value: "no", label: "Not visible" },
                ]}
              />
            </div>
          }
          emptyContent="No ticket types match."
        />
      </CardContent>
    </Card>
  );
}

const column = createColumnHelper<DataTableFeatures, TicketTypeAdminView>();

function ticketColumns({
  statuses,
  eventSlug,
  onEdit,
  onDelete,
}: {
  /** Derived from the rows — never a constant. See `statusColumnsFrom`. */
  statuses: string[];
  /** Needed to build a registration link; see `TicketRowActions`. */
  eventSlug: string;
  onEdit: (row: TicketTypeAdminView) => void;
  onDelete: (row: TicketTypeAdminView) => void;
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
    column.accessor("event_start", {
      header: "Admits",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {formatDateTime(row.original.event_start)} —{" "}
          {formatDateTime(row.original.event_end)}
        </span>
      ),
    }),
    column.accessor("quota", {
      header: "Available",
      enableSorting: false,
      // REMAINING, never an allocation — the live counter checkout decrements.
      // It stays the ONLY figure labelled as remaining, and no column below
      // presents a sum of the status columns (FR-243).
      cell: ({ row }) => (
        <span data-testid="remaining-quota" className="tabular-nums">
          {row.original.quota}
        </span>
      ),
    }),
    column.accessor("is_visible", {
      header: "Visible",
      enableSorting: false,
      /*
        ═══════════════════════════════════════════════════════════════════════
        THE HEADER SAYS "Visible" AND THE FLAG MEANS "PURCHASABLE". THAT IS A
        DELIBERATE TRADE, NOT AN OVERSIGHT — DO NOT "FIX" IT BACK.

        `is_visible` is what `registration_service.go` and `demand.go` mirror
        each other on: VISIBLE means the ticket can be BOUGHT, and a
        registration-only ticket refuses purchase while its invitation link is
        the only way in. So a red cross here marks a ticket that works, that an
        organiser chose, and that is the only kind whose Copy link resolves.

        The header was "Offered", which was more accurate. It was given up on
        2026-09-12, with the objection recorded, for a compact scannable column:
        it is read beside the row's name by someone who already knows which of
        their tickets are invitation-only.

        EACH ICON CARRIES TEXT. A cell holding only a glyph announces nothing —
        the same rule the row actions follow.
        ═══════════════════════════════════════════════════════════════════════
      */
      cell: ({ row }) =>
        row.original.is_visible ? (
          <span className="flex items-center gap-1.5 text-success">
            <Check aria-hidden className="size-4" />
            <span className="sr-only">Visible</span>
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-destructive">
            <X aria-hidden className="size-4" />
            <span className="sr-only">Not visible</span>
          </span>
        ),
    }),
    ...statuses.map((status) =>
      column.display({
        id: `status-${status}`,
        header: () => <span className="whitespace-nowrap">{status}</span>,
        // UNITS, not orders. A three-ticket order is one row on the orders page
        // and three units here.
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
      cell: ({ row }) => (
        <TicketRowActions
          row={row.original}
          eventSlug={eventSlug}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      ),
    }),
  ]);
}
