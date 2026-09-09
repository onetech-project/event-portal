"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { OrderRowActions } from "@/components/super-admin/order/order-row-actions";
import { Badge } from "@/components/ui/badge";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { useAdminOrders } from "@/hooks/admin/useAdminOrders";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { OrderSummary } from "@/types/order/order";

/**
 * The admin order table, read from the query cache the page dehydrated into it
 * (frontend-architecture-refactor FR-005r).
 *
 * Extracted from the page so the rows have somewhere to be read rather than
 * handed down. This is the list where the refresh earns its keep: orders settle
 * and expire on their own, so an operator returning to a tab they left open
 * should not be reading a status that moved twenty minutes ago (FR-005t).
 *
 * The page stays a server component (FR-023) — what moved is one region's
 * rendering, not the route. On `ServerDataTable` since FR-183; its filters stay
 * on the page, which pairs them in one card.
 */
export function OrderTable({ query }: { query: string }) {
  const { data } = useAdminOrders(query);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!data) return null;

  return (
    <ServerDataTable
      columns={columns}
      page={data}
      emptyContent="No orders match."
    />
  );
}

const column = createColumnHelper<DataTableFeatures, OrderSummary>();

const columns = column.columns([
  column.accessor("order_number", {
    header: "Order",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="font-mono text-xs">{row.original.order_number}</span>
    ),
  }),
  column.accessor("buyer_name", {
    header: "Buyer",
    enableSorting: false,
    cell: ({ row }) => (
      <div>
        <div>{row.original.buyer_name}</div>
        <div className="text-xs text-muted-foreground">
          {row.original.buyer_email}
        </div>
      </div>
    ),
  }),
  column.accessor("status", {
    header: "Status",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="space-y-1">
        <Badge variant="secondary">{row.original.status}</Badge>
        {/*
          FR-033. PAID no longer implies money moved: a registration is written
          straight to PAID with a zero total. Without this the two are
          indistinguishable on the row an operator reads.
        */}
        {row.original.is_registration ? (
          <div>
            <Badge variant="outline">Registration</Badge>
          </div>
        ) : null}
      </span>
    ),
  }),
  column.accessor("total_amount", {
    header: "Total",
    enableSorting: false,
    cell: ({ row }) =>
      row.original.is_registration ? (
        <span className="text-muted-foreground">Free</span>
      ) : (
        formatCurrency(row.original.total_amount)
      ),
  }),
  column.accessor("created_at", {
    header: "Placed",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="text-xs text-muted-foreground">
        {formatDateTime(row.original.created_at)}
      </span>
    ),
  }),
  column.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => (
      <OrderRowActions
        orderId={row.original.id}
        orderNumber={row.original.order_number}
        orderStatus={row.original.status}
        isRegistration={row.original.is_registration}
      />
    ),
  }),
]);
