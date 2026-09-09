"use client";

import { createColumnHelper } from "@tanstack/react-table";
import { ChevronRight, Plus, Tent } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { BoothForm } from "@/components/admin/organisation/booth-form";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { StatusAlert } from "@/components/ui/feedback";
import { type DataTableFeatures } from "@/lib/data-table/features";
import type { Page } from "@/types/common/paging";
import type { BoothRow } from "@/types/points/admin";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * The booth list (design nodes 1115-11802 and 1197-2445; spec 027 FR-124, FR-188).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT IS THE TENANT LIST WITH BOOTH WORDS, AND THAT IS THE REQUIREMENT.
 *
 * FR-188 says so in those terms rather than leaving the resemblance to taste.
 * The two screens sit one nav item apart in the same workspace and answer the
 * same question about two kinds of organisation, so an admin who has learned
 * one has learned the other — the identity, the number, the status badge, the
 * way in, in that order, with the search and the status filter in the same
 * place. Divergence here would be a second convention for one idea, which is
 * how two screens end up disagreeing about what a status filter defaults to.
 *
 * The wording is where they must NOT agree. FR-188 names three pieces of copy
 * in the Figma design that are tenant text left inside a booth screen — a title
 * bar reading "Tenant Management", a description ending "interacting with this
 * tenant", and a name field labelled "Tenant Booth" — and none of them is built.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT SHOWS NO AWARD, NO LIMIT AND NO TOTAL (FR-124, revised 2026-09-07).
 *
 * The screen this replaces put three figures on every row: the award in force,
 * the limit with its period, and the booth's accumulated points. All three are
 * gone, and their absence is load-bearing rather than a layout that ran out of
 * width.
 *
 *   - The awarded-point TOTAL is withdrawn, not relocated. The API stopped
 *     computing one, so `BoothRow` no longer carries a `points` field and there
 *     is nothing here to render by accident. The Activity tab lists each award
 *     with its own figure, which is what an organiser actually reads.
 *   - The award and the limit are settings, and a list is not where a setting is
 *     read. "10, inherited" and "10, set here" render identically as a number,
 *     so a column of numbers cannot say the thing an admin needs to know; the
 *     detail header carries a FLAG for the fact of an override and the editor
 *     carries the values.
 *
 * A row is therefore an IDENTITY and a way in, exactly as a tenant row is.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function BoothList({
  booths,
  query,
  status,
}: Readonly<{
  booths: Page<BoothRow>;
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
    // new booth — there is no client query here to invalidate.
    router.refresh();
  };

  return (
    <div className="space-y-6">
      {/* Title, description and the one action, on one line (FR-188). */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {/*
            "Booth management", not the design's "Tenant Management" and not the
            "Super Admin view" framing beside it (FR-188). This is the event
            Admin's own workspace: a Super Admin never reaches `/admin/booths`,
            because `proxy.ts` refuses a workspace the signed-in role does not
            own before any of its markup is transmitted.
          */}
          <h1 className="text-xl font-bold tracking-[-0.5px] text-foreground">
            Booth management
          </h1>
          <p className="pt-1 text-sm text-muted-foreground">
            Click a booth to view details, activity, and team access
          </p>
        </div>
        <Button type="button" onClick={() => setCreating(true)}>
          <Plus aria-hidden className="size-4" />
          Add booth
        </Button>
      </div>

      {message ? <StatusAlert>{message}</StatusAlert> : null}

      {/*
        Mounted only while creating, and unmounted on cancel rather than left
        open with `open={false}`. Remounting is what resets the switch and the
        two controls inside it (FR-187) — a form kept alive between openings
        would offer the second booth whatever was typed for the first.
      */}
      {creating ? (
        <BoothForm
          open
          booth={null}
          onSaved={done}
          onCancel={() => setCreating(false)}
          onFailed={setMessage}
        />
      ) : null}

      <Card className="bg-background">
        <CardContent>
          <ServerDataTable
            columns={columns}
            page={booths}
            // Search and filter alone: this screen's title, description and Add
            // button sit OUTSIDE the card entirely, as the tenant list's do.
            header={
              <div className="flex flex-wrap items-center gap-3">
                <SearchParamInput
                  name="query"
                  placeholder="Search by booth name or booth number"
                  value={query}
                  className="min-w-0 flex-1"
                />
                {/*
                  The status filter, beside the search (FR-188).

                  `SearchParamSelect` puts the choice in the ADDRESS rather than
                  component state, so a filtered view is shareable and survives a
                  reload — the same property the search box has (FR-174). The
                  filter is applied in SQL alongside the search, never by dropping
                  rows from a page the server already counted, which would leave
                  the pager describing rows that are not on screen.

                  "All" is the component's own `allLabel`, not a hand-rolled
                  option with an empty value. Defaulting to Active instead would
                  make a booth vanish from the page an admin lands on the moment
                  it is deactivated, reappearing only if they noticed a filter
                  they never set.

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
            emptyContent="No booths yet. Add the first activity running at this event."
          />
        </CardContent>
      </Card>
    </div>
  );
}

const column = createColumnHelper<DataTableFeatures, BoothRow>();

const columns = column.columns([
  column.accessor("name", {
    header: "Booth",
    // Sorting is off across these lists: the order is the server's, and a
    // control that reordered only the rows on screen would be a lie about the
    // other pages. (@tanstack/react-table 9.2.4 does not sort anyway.)
    enableSorting: false,
    cell: ({ row }) => (
      <span className="flex items-center gap-3">
        {/*
          A tent, where the tenant list draws a shopfront. The chip is the same
          shape in both places on purpose — it is what makes a row scannable as
          an organisation — and the glyph is the one thing that says which kind.
        */}
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary"
        >
          <Tent className="size-4" />
        </span>
        <span className="font-medium">{row.original.name}</span>
      </span>
    ),
  }),
  column.accessor("is_active", {
    header: "Status",
    enableSorting: false,
    /*
      A BADGE in BOTH states, not the "(deactivated)" suffix this replaced.

      That suffix said nothing at all for an ACTIVE booth, so a list of running
      activities carried no status information and an admin could not tell
      "active" from "the column forgot to render". A badge in both states is
      readable down the column, which is how a list is actually used — and a
      deactivated booth is exactly the row someone is hunting for when a game
      master reports that an award will not go through.
    */
    cell: ({ row }) =>
      row.original.is_active ? (
        <Badge variant="success">Active</Badge>
      ) : (
        <Badge variant="destructive">Inactive</Badge>
      ),
  }),
  column.accessor("code", {
    /*
      The CODE, shown as stored (FR-188). It is GENERATED by the API from the
      name plus a random suffix and is not editable afterwards, which is why the
      Create dialog has no field for one — the same convention a tenant's code
      already follows, and inventing a second one for the same idea is how they
      end up disagreeing.
    */
    header: "Booth number",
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

        The booth's name is repeated as screen-reader-only text: eight "View"
        links that all announce themselves as "View" are eight identical links.
      */
      <Link
        href={`/admin/booths/${row.original.id}`}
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
