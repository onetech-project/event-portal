"use client";

import { createColumnHelper } from "@tanstack/react-table";
import { ChevronRight, Plus, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { TenantForm } from "@/components/admin/organisation/tenant-form";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { StatusAlert } from "@/components/ui/feedback";
import { type DataTableFeatures } from "@/lib/data-table/features";
import type { Page } from "@/types/common/paging";
import type { TenantRow } from "@/types/points/admin";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * The tenant list (design node 1109-9594; spec 027 FR-180, FR-183).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT SHOWS NO AGGREGATE, AND THAT IS THE POINT RATHER THAN AN OMISSION.
 *
 * The design carried a TOTAL VISITOR SCANNED column and the previous version of
 * this screen showed each tenant's accumulated points. Both are gone: FR-180
 * says neither this list nor the detail page shows a summary figure, which is
 * what lets FR-090 ("no screen may display the amount") and FR-122 ("points
 * only") stand unamended rather than being argued with.
 *
 * A row is therefore an IDENTITY and a way in.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function TenantList({
  tenants,
  query,
  status,
}: Readonly<{
  tenants: Page<TenantRow>;
  query: string;
  /**
   * The current status filter from the address. UNDEFINED when absent, not the
   * empty string: `SearchParamSelect` falls back to its "all" sentinel only on
   * a nullish value, so `""` would leave the trigger showing nothing at all.
   */
  status: string | undefined;
}>) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const done = () => {
    setCreating(false);
    setMessage(null);
    // The list is a server component read, so re-running it is what shows the
    // new tenant — there is no client query here to invalidate.
    router.refresh();
  };

  return (
    <div className="space-y-6">
      {/* Title, description and the one action, on one line (FR-183). */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-[-0.5px] text-foreground">
            Tenant management
          </h1>
          <p className="pt-1 text-sm text-muted-foreground">
            Click a tenant to view details, transactions, and team access
          </p>
        </div>
        <Button type="button" onClick={() => setCreating(true)}>
          <Plus aria-hidden className="size-4" />
          Add tenant
        </Button>
      </div>

      {message ? <StatusAlert>{message}</StatusAlert> : null}

      {creating ? (
        <TenantForm
          open
          tenant={null}
          onSaved={done}
          onCancel={() => setCreating(false)}
          onFailed={setMessage}
        />
      ) : null}

      <Card className="bg-background">
        <CardContent>
          <ServerDataTable
            columns={columns}
            page={tenants}
            // Search alone: this screen's title, description and Add button sit
            // OUTSIDE the card entirely (node 1109-9594).
            header={
              <div className="flex flex-wrap items-center gap-3">
                <SearchParamInput
                  name="query"
                  placeholder="Search by tenant name or tenant number"
                  value={query}
                  className="min-w-0 flex-1"
                />
                {/*
                  The status filter, beside the search (FR-183).

                  `SearchParamSelect` puts the choice in the ADDRESS rather than
                  component state, so a filtered view is shareable and survives a
                  reload — the same property the search box has (FR-174).

                  "All" is the component's own `allLabel`, not a hand-rolled
                  option with an empty value — `SearchParamSelect` already owns
                  that concept, and it clears the parameter rather than setting
                  it blank. `readListParams` drops `?status=` anyway ("an empty
                  box, not a filter"), but two mechanisms for one idea is how
                  they end up disagreeing. Defaulting to Active instead would make a tenant vanish
                  from the page an admin lands on the moment it is deactivated,
                  reappearing only if they noticed a filter they never set.

                  No `label`: it sits beside a search box that shows none either,
                  and the design draws neither. It is still called "Status" for a
                  screen reader — the component derives that from the parameter
                  it owns, so leaving the prop off costs no accessible name.
                */}
                <SearchParamSelect
                  name="status"
                  value={status}
                  allLabel="All statuses"
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                />
              </div>
            }
            emptyContent="No tenants yet. Add the first merchant operating at this event."
          />
        </CardContent>
      </Card>
    </div>
  );
}

const column = createColumnHelper<DataTableFeatures, TenantRow>();

const columns = column.columns([
  column.accessor("name", {
    header: "Tenant",
    // Sorting is off across these lists: the order is the server's, and a
    // control that reordered only the rows on screen would be a lie about the
    // other pages. (@tanstack/react-table 9.2.4 does not sort anyway.)
    enableSorting: false,
    cell: ({ row }) => (
      <span className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary"
        >
          <Store className="size-4" />
        </span>
        <span className="font-medium">{row.original.name}</span>
      </span>
    ),
  }),
  column.accessor("is_active", {
    header: "Status",
    enableSorting: false,
    /*
      A BADGE, not the "(deactivated)" suffix this replaced (FR-183).

      That suffix said nothing at all for an ACTIVE tenant, so a list of healthy
      merchants carried no status information and an admin could not tell
      "active" from "the column forgot to render". A badge in both states is
      readable down the column, which is how a list is actually used — and a
      deactivated merchant is exactly the row someone is hunting for when
      something has stopped working.
    */
    cell: ({ row }) =>
      row.original.is_active ? (
        <Badge variant="success">Active</Badge>
      ) : (
        <Badge variant="destructive">Inactive</Badge>
      ),
  }),
  column.accessor("code", {
    // The CODE, shown as it is (FR-183). A code is whatever the organiser
    // typed — there is no sequential numbering, and inventing one here would
    // be a label the data cannot back up.
    header: "Tenant number",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="font-mono text-muted-foreground">
        {row.original.code}
      </span>
    ),
  }),
  column.display({
    id: "open",
    header: () => <span className="sr-only">Open</span>,
    cell: ({ row }) => (
      /*
        A LINK, not a row click. A clickable row cannot be reached by keyboard
        or announced by a screen reader, and it swallows text selection.

        The tenant's name is repeated as screen-reader-only text: eight "View"
        links that all announce themselves as "View" are eight identical links.
      */
      <Link
        href={`/admin/tenants/${row.original.id}`}
        className={cn(
          buttonVariants({ variant: "ghost" }),
          "flex items-center justify-end gap-1 text-sm font-medium text-primary hover:bg-primary/80 hover:text-primary w-fit ml-auto",
        )}
      >
        View
        <span className="sr-only"> {row.original.name}</span>
        <ChevronRight aria-hidden className="size-4" />
      </Link>
    ),
  }),
]);
