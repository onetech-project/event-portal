"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";

import { StatusBadge } from "@/components/shared/status-badge";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { createColumnHelper } from "@tanstack/react-table";
import { useAdminEvents } from "@/hooks/admin/useAdminEvents";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { formatDateTime } from "@/lib/format";
import type { EventAdminView } from "@/types/event/event";

/**
 * The Super Admin's event table (spec 027 FR-232).
 *
 * Replaces the card list, which had no room for a quota figure and paged
 * through `ListPagination`. `ServerDataTable` carries its own pager — and with
 * the card list gone, `ListPagination` had no callers left and was DELETED in
 * this change, which spec 027 had been waiting for.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO DESTINATIONS SHARE EACH ROW, AND THEY MUST BE TELLABLE APART BEFORE
 * CLICKING.
 *
 * "Manage" goes to the console detail; the arrow goes to the event's PUBLIC
 * page, in a new tab. FR-232 requires the second and requires it to be distinct
 * from the row's own navigation — an operator checking how an event looks to a
 * buyer should not have to guess which control does that.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function EventTable({
  query,
  quotas,
  status,
  search,
}: {
  query: string;
  /**
   * The current filters from the address (spec 027 FR-240). UNDEFINED when
   * absent, never the empty string: `SearchParamSelect` falls back to its "all"
   * sentinel only on a nullish value, so `""` would leave the trigger blank.
   */
  status?: string;
  search?: string;
  /**
   * Remaining quota per event id. An event ABSENT from this map has no ticket
   * types — which is a different state from a quota of zero, and the column
   * says so.
   *
   * Passed in rather than fetched here because it is read UNCACHED while the
   * rows themselves come from the read cache: quota moves on every booking, and
   * putting it in the cached payload would invalidate the event list on every
   * purchase.
   */
  quotas: Record<string, number>;
}) {
  const { data } = useAdminEvents(query);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!data) return null;

  return (
    <Card className="bg-background">
      <CardContent>
        <ServerDataTable
          columns={eventColumns(quotas, query)}
          page={data}
          /*
            The filters live in the table's own header, unlabelled, copying
            `TenantList` (spec 027 FR-240). This list had NO filters at all
            before — the header is new here rather than moved from a card above,
            and the API gained `status` and `search` in the same change.

            No `label` costs no accessible name: `SearchParamSelect` derives one
            from the parameter it owns, so a screen reader still announces
            "Status" while the design draws nothing.
          */
          header={
            <div className="flex flex-wrap items-center gap-3">
              <SearchParamInput
                name="search"
                value={search}
                placeholder="Search by event name or venue"
                className="min-w-0 flex-1"
              />
              {/*
                The STORED status, and only the three values `events_status_chk`
                admits. Nothing here derives one from a date: an event whose
                end_date has passed while its status still reads PUBLISHED is
                not COMPLETED, and the cards above count the stored value the
                same way (FR-233).
              */}
              <SearchParamSelect
                name="status"
                value={status}
                allLabel="All statuses"
                options={[
                  { value: "DRAFT", label: "Draft" },
                  { value: "PUBLISHED", label: "Published" },
                  { value: "COMPLETED", label: "Completed" },
                ]}
              />
            </div>
          }
          emptyContent="No events match."
        />
      </CardContent>
    </Card>
  );
}

const column = createColumnHelper<DataTableFeatures, EventAdminView>();

function eventColumns(quotas: Record<string, number>, listQuery: string) {
  return column.columns([
    column.accessor("name", {
      header: "Event",
      enableSorting: false,
      cell: ({ row }) => (
        <div>
          <span className="font-medium">{row.original.name}</span>
          <p className="text-xs text-muted-foreground">
            /{row.original.slug} · {row.original.venue}
          </p>
        </div>
      ),
    }),
    column.display({
      id: "quota",
      // NOT "Quota". `ticket_types.quota` is what REMAINS — the live counter
      // checkout decrements — and a column headed "Quota" showing it will be
      // read as an allocation by everyone who sees it (FR-232).
      header: "Remaining",
      cell: ({ row }) => {
        const remaining = quotas[row.original.id];
        if (remaining === undefined) {
          // Absent, not zero: this event has no ticket types at all.
          return <span className="text-muted-foreground">No tickets</span>;
        }
        return <span className="tabular-nums">{remaining}</span>;
      },
    }),
    column.accessor("start_date", {
      header: "Runs",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-sm">
          {formatDateTime(row.original.start_date)}
          {" — "}
          {formatDateTime(row.original.end_date)}
        </span>
      ),
    }),
    column.accessor("status", {
      header: "Status",
      enableSorting: false,
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    }),
    column.display({
      id: "actions",
      // FROZEN against the horizontal scroll (FR-257): these rows carry more
      // columns than a narrow window fits, so the controls are the first thing
      // to scroll out of reach on the surface where they are most used.
      meta: { frozen: true },
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => (
        <span className="flex items-center justify-end gap-2">
          <Button
            /*
              THE LIST'S OWN QUERY TRAVELS WITH THE LINK (spec 027 FR-250).

              `from` is what the detail page's Back control returns to, so an
              operator working a filtered, paged list comes back to the page they
              left rather than to page 1 unfiltered.

              Encoded whole rather than merged into these params: the detail has
              its own `tab` parameter, and two sets of list state sharing one
              query string would collide the moment the detail gained a `page`.
            */
            render={
              <Link
                href={`/super-admin/events/${row.original.id}${
                  listQuery ? `?from=${encodeURIComponent(listQuery)}` : ""
                }`}
              />
            }
            size="sm"
          >
            Manage
          </Button>
          <Button
            render={
              <Link
                href={`/events/${row.original.slug}`}
                target="_blank"
                rel="noreferrer"
              />
            }
            variant="ghost"
            size="sm"
            aria-label={`Open ${row.original.name} public page`}
          >
            <ExternalLink className="size-4" aria-hidden />
          </Button>
        </span>
      ),
    }),
  ]);
}
