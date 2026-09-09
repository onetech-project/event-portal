"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { useAdminAttendees } from "@/hooks/admin/useAdminAttendees";
import { type DataTableFeatures } from "@/lib/data-table/features";
import type { AttendeeSummary } from "@/types/order/order";

/**
 * The admin attendee table, read from the query cache the page dehydrated into
 * it (frontend-architecture-refactor FR-005r).
 *
 * Extracted from the page so the rows have somewhere to be read rather than
 * handed down. The page stays a server component (FR-023): what moved is one
 * region's rendering, not the route.
 *
 * On `ServerDataTable` since FR-183, so every admin list pages the same way.
 *
 * Its search box stays on the PAGE rather than moving into the table header.
 * That page pairs it with an Event filter in one explanatory card, and the
 * lookup carries a hint that earns its place — an operator whose guest says the
 * ticket never arrived needs to know a partial name works. FR-183 consolidates
 * the TABLE and its pager; it is not a reason to demote copy that was written
 * for a reason.
 */
export function AttendeeTable({ query }: { query: string }) {
  const { data } = useAdminAttendees(query);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!data) return null;

  return (
    <ServerDataTable
      columns={columns}
      page={data}
      emptyContent="No attendees match."
    />
  );
}

const column = createColumnHelper<DataTableFeatures, AttendeeSummary>();

const columns = column.columns([
  column.accessor("name", { header: "Name", enableSorting: false }),
  column.accessor("email", {
    header: "Email",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="text-muted-foreground">{row.original.email}</span>
    ),
  }),
  column.accessor("ticket_type_name", {
    header: "Ticket type",
    enableSorting: false,
  }),
  column.accessor("order_number", {
    header: "Order",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="font-mono text-xs">{row.original.order_number}</span>
    ),
  }),
  column.accessor("is_registration", {
    header: "Origin",
    enableSorting: false,
    // Legible before a resend: a registration has no receipt.
    cell: ({ row }) => (
      <span className="text-xs">
        {row.original.is_registration ? "Registered" : "Purchased"}
      </span>
    ),
  }),
]);
