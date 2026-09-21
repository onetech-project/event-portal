"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { AttendeeRowActions } from "@/components/super-admin/order/attendee-row-actions";
import { EventFilter } from "@/components/shared/event-filter";
import { ListFilterCombobox } from "@/components/shared/list-filter-combobox";
import { ScannerFilter } from "@/components/shared/scanner-filter";
import { statusLabel } from "@/components/shared/status-badge";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { Card, CardContent } from "@/components/ui/card";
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
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE CARD, FILTERS IN THE TABLE'S OWN HEADER, NO LABELS (spec 027 FR-240).
 *
 * This replaces an argument that used to sit here — that the search box should
 * stay on the page, because its card paired it with the Event filter and its
 * HINT earned its place. FR-240 supersedes the placement; it does not supersede
 * the reason the copy existed.
 *
 * SO THE HINT'S CONTENT SURVIVES IN THE PLACEHOLDER. Spec 022 FR-053 makes this
 * search a RECOVERY route rather than a convenience: a free registrant is never
 * shown the address their e-ticket went to, so an operator taking the call has a
 * name and at best a guess at the address. They have to know a partial match
 * works, or they have nothing to try. A hint block cannot live in a one-line
 * toolbar; the placeholder can say the same thing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function AttendeeTable({
  query,
  scope = "super-admin",
  eventId,
  search,
  type,
  status,
  scannedBy,
  selectedScannerName,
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
   * empty string — `SearchParamSelect` falls back to its "all" sentinel only on
   * a nullish value.
   */
  eventId?: string;
  search?: string;
  /** The type filter's current value: `package`, `single`, or absent. */
  type?: string;
  /** The status filter's current value: a master_ticket_status NAME. */
  status?: string;
  /** The scanner filter's current value: a user id. */
  scannedBy?: string;
  /**
   * The chosen scanner's name, when the page knows it.
   *
   * The filter fetches nothing until opened, so a filtered view would otherwise
   * reload to a trigger reading "Selected scanner" (FR-268).
   */
  selectedScannerName?: string;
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
  const { data } = useAdminAttendees(query, scope);

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!data) return null;

  return (
    <Card className="bg-background">
      <CardContent>
        <ServerDataTable
          columns={columns({ eventId })}
          page={data}
          header={
            <div className="flex flex-wrap items-center gap-3">
              <SearchParamInput
                name="search"
                value={search}
                placeholder="Search attendee name or ticket ID..."
                className="min-w-0 flex-1 basis-64"
              />
              {/*
                FOUR FILTERS, ONE CONTROL (FR-269). Two are closed sets handed in
                with no request behind them; two fetch on open and page as the
                reader scrolls. They look and behave alike, which is the point —
                a row of four triggers that open differently reads as four
                different mechanisms.

                EACH IS WRAPPED, and the wrapper is what sizes it, same as the
                roster's filter row. The combobox trigger is `w-full`, so as a
                bare flex child beside a greedy search box it is pushed onto its
                own line and then spans it. The search PREFERS 16rem
                (`basis-64`) and grows; the filters keep their natural width.

                ON A PHONE THEY TAKE THE WHOLE ROW (`w-full sm:w-auto`). Once the
                row wraps, a control sized to its own text leaves a ragged column
                of differently-sized triggers down the left of the screen — and
                "All Scanners" and "All Statuses" are not the same width.
              */}
              <div className="w-full sm:w-auto">
                <ListFilterCombobox
                  name="type"
                  value={type}
                  allLabel="All Tickets"
                  // The URL values stay `package` and `single` while the screen
                  // reads Bundle and Day Pass: the schema and the console's
                  // Packages tab call the thing a package, and renaming a
                  // parameter for a display change breaks every saved link
                  // (FR-272).
                  options={[
                    { value: "package", label: "Bundle" },
                    { value: "single", label: "Day Pass" },
                  ]}
                />
              </div>
              <div className="w-full sm:w-auto">
                <ListFilterCombobox
                  name="status"
                  value={status}
                  allLabel="All Statuses"
                  // The stored master names on the wire, the shared module's
                  // words on screen (FR-260). A fourth value would have to exist
                  // in `master_ticket_status` first.
                  options={[
                    { value: "USED", label: statusLabel("USED") },
                    { value: "ACTIVE", label: statusLabel("ACTIVE") },
                    { value: "REVOKED", label: statusLabel("REVOKED") },
                  ]}
                />
              </div>
              <div className="w-full sm:w-auto">
                <ScannerFilter
                  scope={scope}
                  eventId={eventId}
                  value={scannedBy}
                  selectedLabel={selectedScannerName}
                />
              </div>
              {showEventFilter ? (
                <div className="w-full sm:w-auto">
                  <EventFilter
                    value={eventId}
                    selectedLabel={selectedEventName}
                  />
                </div>
              ) : null}
            </div>
          }
          emptyContent="No attendees match."
        />
      </CardContent>
    </Card>
  );
}

const column = createColumnHelper<DataTableFeatures, AttendeeSummary>();

/**
 * The design's six columns (spec 027 FR-267, node 2460-1445).
 *
 * REMOVED with the redesign: Order, Origin, Ticket type (as a NAME), Purchase
 * date and Phone. The first two went with FR-261; the rest with FR-267.
 */
// `scope` used to be a parameter here and is not any more: no column's
// rendering depends on which console is asking. The surface above still needs
// it — for the query and for the event filter — so it stays there rather than
// being threaded down to a function that ignores it.
const columns = ({ eventId }: { eventId?: string }) =>
  column.columns([
    column.accessor("name", {
      header: "Attendee",
      enableSorting: false,
      /*
      The ticket CODE beneath the name, not the visitor handle.

      FR-261 put `attendees.username` here and FR-267 replaced it: the handle is
      the visitor's public name on the leaderboard and the ledger, while on a
      ticket list the operator needs the code they can scan, type or read back
      off a screenshot. It is also what search matches (FR-270).
    */
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span>{row.original.name}</span>
          <span className="text-xs text-muted-foreground">
            {row.original.ticket_code}
          </span>
        </div>
      ),
    }),
    column.accessor("is_package", {
      header: "Ticket",
      enableSorting: false,
      /*
      THE KIND, NOT THE PRODUCT — and the label now looks like a product, which
      is exactly why this comment has to say so (FR-272).

      "Day Pass" is a FIXED WORD for any non-bundle row, not the ticket type's
      name. The partition is `attendees.package_id IS NOT NULL` and the payload
      carries no name at all, so an event selling a "VIP" or a "Weekend Pass"
      single will read "Day Pass" here. That cost was accepted on the record;
      reaching for `ticket_types.name` to "fix" it reverses FR-267 and puts a
      join back into a query that no longer makes one.

      SUCCESS for a bundle, OUTLINE for a single, and a smaller radius than the
      status pills beside them — `badge.tsx` keeps its pill default and is not
      given a shape prop (FR-273).
    */
      cell: ({ row }) => (
        <Badge
          variant={row.original.is_package ? "success" : "outline"}
          className="rounded"
        >
          {row.original.is_package ? "Bundle" : "Day Pass"}
        </Badge>
      ),
    }),
    column.accessor("validated_at", {
      header: "Scan Time",
      enableSorting: false,
      /*
      Date over time, and a hyphen when the holder has not been admitted.

      NULL IS ORDINARY IN TWO WAYS: not yet admitted, and admitted before the
      column existed (migration 000051 backfills nothing). Neither is missing
      data, so the hyphen carries an accessible label rather than leaving an
      empty cell (FR-205).
    */
      cell: ({ row }) => <ScanTime at={row.original.validated_at} />,
    }),
    column.accessor("email", {
      header: "Email",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.email || <Absent what="No email recorded" />}
        </span>
      ),
    }),
    column.accessor("scanner", {
      header: "Scanner",
      enableSorting: false,
      /*
      Who admitted the holder (FR-268). A NAME, never an id, and a hyphen before
      admission.

      The design shows a "System (Auto)" scanner here. It is NOT built: every
      admission is a person's action, and no automated path marks a ticket used.
    */
      cell: ({ row }) =>
        row.original.scanner || <Absent what="Not yet scanned" />,
    }),
    column.accessor("ticket_status", {
      header: "Status",
      enableSorting: false,
      /*
      Through the shared module, which owns the words as well as the colour since
      FR-260 — so this badge and the card above it cannot disagree.

      No `emptyLabel`: every row is an issued ticket now (FR-266), so the "No
      ticket yet" case this column used to carry no longer exists.
    */
      cell: ({ row }) => <StatusBadge status={row.original.ticket_status} />,
    }),
    column.display({
      id: "actions",
      header: "",
      // FROZEN against the horizontal scroll, as the leaderboard's is (FR-257):
      // seven columns outrun a narrow window, and the control is the first thing
      // to leave the screen.
      meta: { frozen: true },
      /*
      NO ACTION FOR A ROW WITH NO ADDRESS, rather than a disabled one.

      A free registrant may hold a ticket with no email (FR-077), and a username
      reset names the visitor by address — there is no visitor to name here, and
      nothing the reader could do to change that. The menu is omitted entirely,
      which is the same judgement `order-row-actions` makes about a receipt for
      a registration.
    */
      cell: ({ row }) =>
        row.original.email ? (
          <AttendeeRowActions
            name={row.original.name}
            email={row.original.email}
            eventId={eventId}
          />
        ) : null,
    }),
  ]);

/** A value nobody recorded: a plain hyphen, named for assistive technology. */
function Absent({ what }: { what: string }) {
  return (
    <span className="text-muted-foreground">
      <span aria-hidden>-</span>
      <span className="sr-only">{what}</span>
    </span>
  );
}

function ScanTime({ at }: { at: string | null }) {
  if (!at) return <Absent what="Not yet scanned" />;

  const when = new Date(at);
  return (
    <div className="flex flex-col">
      <span>
        {when.toLocaleDateString(undefined, {
          day: "numeric",
          month: "short",
          year: "numeric",
        })}
      </span>
      <span className="text-xs text-muted-foreground">
        {when.toLocaleTimeString(undefined, {
          hour: "2-digit",
          minute: "2-digit",
        })}
      </span>
    </div>
  );
}
