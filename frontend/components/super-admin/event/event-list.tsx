"use client";

import Link from "next/link";

import { ListPagination } from "@/components/super-admin/admin/list-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { useAdminEvents } from "@/hooks/admin/useAdminEvents";
import { formatDateTime } from "@/lib/format";

/**
 * The admin event list, read from the query cache the page dehydrated into it
 * (frontend-architecture-refactor FR-005r).
 *
 * Extracted from the page so the rows have somewhere to be read rather than
 * handed down: the page still fetches them on the server and the first paint is
 * still server-produced markup, but an operator who leaves this tab open and
 * comes back to it gets a list that has caught up, without a navigation
 * (FR-005t).
 *
 * The page it belongs to remains a server component (FR-023): what moved is the
 * rendering of one region, not the route.
 */
export function EventList({ query }: { query: string }) {
  const { data } = useAdminEvents(query);

  if (!data) return null;

  return (
    <>
      {data.items.length === 0 ? (
        <EmptyState>No events yet. Create one to start selling.</EmptyState>
      ) : (
        <div className="space-y-3">
          {data.items.map((event) => (
            <Card key={event.id}>
              <CardContent className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-medium">{event.name}</p>
                  <p className="text-sm text-muted-foreground">
                    /{event.slug} · {event.venue}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatDateTime(event.start_date)} —{" "}
                    {formatDateTime(event.end_date)}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <Badge variant="secondary">{event.status}</Badge>
                  <Button
                    render={<Link href={`/super-admin/events/${event.id}`} />}
                    variant="outline"
                  >
                    Manage
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <ListPagination
        page={data.page}
        pageSize={data.limit}
        total={data.total}
        totalPages={data.total_pages}
      />
    </>
  );
}
