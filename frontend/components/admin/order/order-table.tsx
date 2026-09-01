"use client";

import { ListPagination } from "@/components/admin/admin/list-pagination";
import { OrderRowActions } from "@/components/admin/order/order-row-actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAdminOrders } from "@/hooks/admin/useAdminOrders";
import { formatCurrency, formatDateTime } from "@/lib/format";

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
 * rendering, not the route.
 */
export function OrderTable({ query }: { query: string }) {
  const { data } = useAdminOrders(query);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!data) return null;

  return (
    <>
      {data.items.length === 0 ? (
        <EmptyState>No orders match.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Placed</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((order) => (
                <TableRow key={order.id}>
                  <TableCell className="font-mono text-xs">
                    {order.order_number}
                  </TableCell>
                  <TableCell>
                    <div>{order.buyer_name}</div>
                    <div className="text-xs text-muted-foreground">
                      {order.buyer_email}
                    </div>
                  </TableCell>
                  <TableCell className="space-y-1">
                    <Badge variant="secondary">{order.status}</Badge>
                    {/*
                FR-033. PAID no longer implies money moved: a registration
                is written straight to PAID with a zero total. Without this
                the two are indistinguishable on the row an operator reads.
              */}
                    {order.is_registration ? (
                      <div>
                        <Badge variant="outline">Registration</Badge>
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {order.is_registration ? (
                      <span className="text-muted-foreground">Free</span>
                    ) : (
                      formatCurrency(order.total_amount)
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(order.created_at)}
                  </TableCell>
                  <TableCell>
                    <OrderRowActions
                      orderId={order.id}
                      orderNumber={order.order_number}
                      orderStatus={order.status}
                      isRegistration={order.is_registration}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <ListPagination
        page={data.page}
        pageSize={data.page_size}
        total={data.total}
        totalPages={data.total_pages}
      />
    </>
  );
}
