"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { OrderRowActions } from "@/components/super-admin/order/order-row-actions";
import { EventFilter } from "@/components/shared/event-filter";
import { StatusBadge } from "@/components/shared/status-badge";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { Card, CardContent } from "@/components/ui/card";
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
 * rendering, not the route.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE CARD, AND THE FILTERS LIVE IN THE TABLE'S OWN HEADER (spec 027 FR-240).
 *
 * They used to sit in a SECOND card above this one, with a label on each
 * control. That is the card FR-240 removes: this list now wears the same shape
 * as `TenantList`, which is the pattern being copied rather than approximated.
 *
 * NO `label` ON THE CONTROLS, AND THAT COSTS NO ACCESSIBLE NAME.
 * `SearchParamSelect` derives its name from the search parameter it owns, so a
 * screen reader still announces "Status" while the design draws nothing. A
 * control that does NOT derive a name this way must carry one.
 *
 * Every control still owns a URL parameter, so a filtered view survives a
 * reload and a shared link, and the page stays server-rendered (Principle X).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function OrderTable({
  query,
  scope = "super-admin",
  status,
  eventId,
  search,
  showEventFilter = false,
  selectedEventName,
}: {
  query: string;
  /**
   * Which workspace is reading (spec 027 FR-231). `admin` is the caller's
   * own event, scoped upstream from their session; `super-admin` spans every
   * event and is the default this table has always had.
   */
  scope?: "super-admin" | "admin";
  /**
   * The current filters from the address. UNDEFINED when absent, never the
   * empty string: `SearchParamSelect` falls back to its "all" sentinel only on
   * a nullish value, so `""` would leave the trigger showing nothing at all.
   */
  status?: string;
  eventId?: string;
  search?: string;
  /**
   * Every event, for the event filter. OMITTED on the Admin's copy, which is
   * single-event by definition and scoped from the session (FR-231) — the
   * filter is absent rather than disabled, because a control offering one
   * choice is a control that needs explaining.
   */
  /**
   * Whether to offer the event filter at all.
   *
   * The Admin's copy does not: their list is single-event by definition and
   * scoped from the session, so a filter would have one option and no effect
   * (FR-231). It was a LIST of events until 2026-09-14 — the page fetched the
   * whole catalogue and handed it down — which is what FR-269 replaced with a
   * control that fetches on open and pages as the reader scrolls.
   */
  showEventFilter?: boolean;
  /**
   * The chosen event's name, resolved by the page.
   *
   * The filter fetches nothing until opened, so on a shared link it would
   * otherwise read "Selected event" over a narrowed list (FR-183, FR-269).
   */
  selectedEventName?: string;
}) {
  const { data } = useAdminOrders(query, scope);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!data) return null;

  return (
    <Card className="bg-background">
      <CardContent>
        <ServerDataTable
          columns={columns}
          page={data}
          header={
            <div className="flex flex-wrap items-center gap-3">
              {/* FR-053: partial name, email or order number — the operator's
                  lookup, and the reason an undelivered e-ticket can be found at
                  all. It flexes so the filters keep their natural width. */}
              <SearchParamInput
                name="search"
                value={search}
                placeholder="Order number, buyer name, or part of an email"
                className="min-w-0 flex-1 basis-64"
              />
              <SearchParamSelect
                name="status"
                value={status}
                allLabel="All statuses"
                options={STATUSES.map((value) => ({ value, label: value }))}
              />
              {/*
                THE EVENT FILTER IS A LAZY COMBOBOX (FR-269), not a select fed
                the whole catalogue by the page above.

                `showEventFilter` rather than a list of events: the Admin's copy
                of this list has no event control at all — their scope comes from
                the session and there is no parameter to widen (FR-231) — so what
                the caller decides is WHETHER to offer one, not what goes in it.
              */}
              {showEventFilter ? (
                // WRAPPED, and the wrapper is what sizes it — same as the
                // roster's filter row. The combobox trigger is `w-full`, so as a
                // bare flex child beside a greedy search box it is pushed to its
                // own line and then spans it. The search PREFERS 16rem
                // (`basis-64`) and grows; the filters keep their natural width.
                <div className="w-full sm:w-auto">
                  <EventFilter
                    value={eventId}
                    selectedLabel={selectedEventName}
                  />
                </div>
              ) : null}
            </div>
          }
          emptyContent="No orders match."
        />
      </CardContent>
    </Card>
  );
}

/**
 * The order statuses the filter offers, in the order an operator reads them.
 *
 * Moved here from the page when the filters did (FR-240). It is a FILTER list,
 * not a source of truth: the counts on the cards above are zero-filled by the
 * API from `order_statuses`, so a status added there appears in the summary
 * whether or not it is listed here.
 */
const STATUSES = ["PENDING", "PAID", "CANCELLED", "EXPIRED"] as const;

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
        {/*
          Through the shared component (FR-244), so PAID here is the same green
          as PAID on the attendees list and PUBLISHED on the events list — and
          so EXPIRED and CANCELLED cannot look alike, which is the distinction
          an operator working a list of failed orders acts on.
        */}
        <StatusBadge status={row.original.status} />
        {/*
          FR-033. PAID no longer implies money moved: a registration is written
          straight to PAID with a zero total. Without this the two are
          indistinguishable on the row an operator reads.
        */}
        {row.original.is_registration ? (
          <div>
            {/* NOT a StatusBadge: this marks an ORIGIN, not a state, and
                colouring it as a status would put it in the same vocabulary as
                PAID and PENDING, which it is not part of. */}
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
    // FROZEN against the horizontal scroll (FR-257): these rows carry more
    // columns than a narrow window fits, so the controls are the first thing
    // to scroll out of reach on the surface where they are most used.
    meta: { frozen: true },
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
