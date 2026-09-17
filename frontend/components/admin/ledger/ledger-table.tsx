"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { formatDateTime } from "@/lib/format";
import { initialsOf } from "@/lib/points/visitor-name";
import type { Page } from "@/types/common/paging";
import type { LedgerEntry, LedgerSource } from "@/types/points/admin";

/**
 * Visitor History: every point movement on the event, READ-ONLY (FR-221).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOTHING ON THIS SCREEN WRITES, AND NOTHING ON IT IS A ROW ACTION.
 *
 * It used to carry both: an Adjust dialog in the page header and a per-row
 * button that minted a presigned proof link. Both moved to where the thing they
 * act on lives — voiding a sale is the tenant Overview's (FR-184), removing a
 * booth award is the booth Activity list's (FR-186), and a sale's proof opens
 * from the tenant Overview through the same `/admin/ledger/:id/proofs` route
 * (FR-094). The endpoints are untouched; what changed is who offers them.
 *
 * The one capability with no console surface at all is FR-110's arbitrary
 * adjustment. That is deliberate and is NOT a gap awaiting a screen: a
 * free-hand balance edit detached from the sale or award that went wrong is the
 * one correction nothing can be checked against.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * NO MONETARY FIGURE APPEARS HERE, AND NONE COULD. The amount was discarded
 * before the transaction row existed (FR-090), so a dispute is settled by the
 * proof image rather than by arithmetic against a stored sum (A-28). The rule
 * shown beneath a sale is the CONFIGURATION in force when the figure was
 * produced (FR-104) — something an admin typed, not anybody's takings.
 */
export function LedgerTable({
  entries,
  query,
}: Readonly<{ entries: Page<LedgerEntry>; query: string }>) {
  return (
    <ServerDataTable
      columns={columns}
      page={entries}
      header={
        <div className="flex justify-end">
          {/*
            The placeholder NAMES what the box matches (FR-174). The design
            reads "Search By Name Or Transaction ID" and is not built: no column
            here shows a transaction id, so nothing on the page could be pasted
            back into the box.
          */}
          <SearchParamInput
            name="query"
            placeholder="Search by name or email"
            value={query}
            className="w-full sm:w-85.75"
          />
        </div>
      }
      // Names the ROLE that fills it rather than reporting emptiness. A history
      // is empty on day one because nobody has earned anything yet, and an
      // admin who has just opened their event needs to know the list is waiting
      // on tills and booths rather than on them.
      emptyContent="No movements yet. They appear here as tenants record sales and booths credit visitors."
    />
  );
}

/** How each source reads to an admin (FR-221). */
const SOURCE_LABELS: Record<LedgerSource, string> = {
  TENANT_SALE: "Shopping",
  BOOTH_AWARD: "Game",
  ADMIN_ADJUSTMENT: "Adjustment",
  // The design's "Story" value, rendered now that its source exists (spec 029
  // FR-051): a visitor's own Instagram Story submission.
  VISITOR_SUBMISSION: "Story",
};

/**
 * The one fact this row type carries under its label, or nothing.
 *
 * The three sources are disjoint in exactly the right way: a sale applied a
 * rule and has no reason, an adjustment carries a reason and applied no
 * per-amount rule, a booth award has neither. So ONE slot serves both facts
 * without ever having to choose between them, which is what keeps US6
 * scenarios 5 and 8 standing without a seventh column or a row action.
 *
 * Returning null for a booth award is load-bearing: rendered unconditionally,
 * a second line looks correct against any fixture built from one source.
 */
function detailOf(entry: LedgerEntry): string | null {
  if (entry.source === "ADMIN_ADJUSTMENT") {
    return entry.reason.trim() || null;
  }
  if (entry.applied_step_amount && entry.applied_points_per_step) {
    return `${entry.applied_points_per_step} per ${entry.applied_step_amount}`;
  }
  return null;
}

const column = createColumnHelper<DataTableFeatures, LedgerEntry>();

/*
  Defined at module scope, unlike `booth-activity-table`'s: that one is built by
  a function because its row action needs the caller's handler and pending flag.
  This table has no row action, so there is nothing to close over.
*/
const columns = column.columns([
  column.accessor("created_at", {
    header: "Time",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {formatDateTime(row.original.created_at)}
      </span>
    ),
  }),
  column.accessor("username", {
    header: "Username",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary"
        >
          {initialsOf(row.original.username || row.original.email)}
        </span>
        <span className="truncate font-medium">{row.original.username}</span>
      </span>
    ),
  }),
  column.accessor("email", {
    header: "Email",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="truncate text-muted-foreground">
        {row.original.email}
      </span>
    ),
  }),
  column.accessor("source", {
    header: "Activity",
    enableSorting: false,
    cell: ({ row }) => {
      const detail = detailOf(row.original);
      return (
        <span className="flex flex-col gap-0.5">
          <span>
            {SOURCE_LABELS[row.original.source] ?? row.original.source}
          </span>
          {detail ? (
            <span className="text-xs text-muted-foreground">{detail}</span>
          ) : null}
        </span>
      );
    },
  }),
  column.accessor("created_by", {
    header: "Created by",
    enableSorting: false,
    // The STAFF MEMBER's full name, never the organisation — despite the
    // design's placeholder string, which reads as a tenant. The tenant or booth
    // is not a column here: an organisation's own movements are read on its own
    // page (FR-184, FR-188).
    // A story submission has NO staff author — its author is the visitor the
    // row already names (spec 029, Principle XI) — so it reads "Visitor" rather
    // than a blank that looks like missing data.
    cell: ({ row }) => (
      <span className="truncate">{row.original.created_by ?? "Visitor"}</span>
    ),
  }),
  column.accessor("delta", {
    header: "Points",
    enableSorting: false,
    // The event's brand accent, NEVER `destructive`. A negative delta is an
    // ordinary correction — an admin fixing a mis-keyed award — and colouring
    // it as a refusal would tell an organiser something went wrong every time
    // one is put right.
    cell: ({ row }) => {
      const delta = row.original.delta.trim();
      return (
        <span className="font-bold tabular-nums text-primary">
          {delta.startsWith("-") ? "" : "+"}
          {delta}
        </span>
      );
    },
  }),
]);
