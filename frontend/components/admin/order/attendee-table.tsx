"use client";

import { ListPagination } from "@/components/admin/admin/list-pagination";
import { EmptyState } from "@/components/ui/feedback";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAdminAttendees } from "@/hooks/admin/useAdminAttendees";

/**
 * The admin attendee table, read from the query cache the page dehydrated into
 * it (frontend-architecture-refactor FR-005r).
 *
 * Extracted from the page so the rows have somewhere to be read rather than
 * handed down. The page stays a server component (FR-023): what moved is one
 * region's rendering, not the route.
 */
export function AttendeeTable({ query }: { query: string }) {
  const { data } = useAdminAttendees(query);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!data) return null;

  return (
    <>
      {data.items.length === 0 ? (
        <EmptyState>No attendees match.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Ticket type</TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Origin</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((attendee) => (
                <TableRow
                  key={`${attendee.order_number}-${attendee.email}-${attendee.name}`}
                >
                  <TableCell>{attendee.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {attendee.email}
                  </TableCell>
                  <TableCell>{attendee.ticket_type_name}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {attendee.order_number}
                  </TableCell>
                  {/* Legible before a resend: a registration has no receipt. */}
                  <TableCell className="text-xs">
                    {attendee.is_registration ? "Registered" : "Purchased"}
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
