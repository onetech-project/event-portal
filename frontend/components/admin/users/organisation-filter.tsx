"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { AsyncCombobox } from "@/components/ui/async-combobox";
import { useAdminOrganisationOptions } from "@/hooks/admin/useAdminOrganisationOptions";

/**
 * A tenant or booth FILTER on the roster (spec 027 FR-202, FR-203).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT SEARCHES ACROSS EVENTS, AND AN EVENT NARROWS IT.
 *
 * A Super Admin can filter by a booth without naming its event first (FR-203);
 * choosing an event narrows the options rather than unlocking them. So this is
 * NEVER disabled — the opposite of the PLACEMENT picker beside it, which is
 * scoped by an event chosen first (FR-199), because placing an account WRITES
 * and an unscoped list there would let one be put on another event's tenant.
 *
 * A filter writes nothing, so the guard that protects that write buys nothing
 * here and costs the ability to answer "where does this person work" without
 * already knowing.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The choice goes in the ADDRESS, like every other control on this row, so a
 * filtered view is shareable and survives a reload (FR-174). Clearing it removes
 * the parameter rather than setting it blank, and any change resets the page —
 * `SearchParamSelect`'s rules, because a roster with two kinds of filter that
 * disagree about either would be worse than one with neither.
 */
export function OrganisationFilter({
  kind,
  value,
  eventID,
  superAdmin,
  selectedLabel,
}: Readonly<{
  kind: "tenants" | "booths";
  /** The current id from the address; undefined when the parameter is absent. */
  value: string | undefined;
  /** The event filter's current choice, which NARROWS this one (FR-203). */
  eventID?: string;
  /** Which surface is asking, which selects the upstream list (FR-203). */
  superAdmin: boolean;
  /**
   * The chosen organisation's name, when a row on screen happens to carry it.
   * The options are searched, not prefetched, so a filter restored from the
   * address usually names something this component has not loaded.
   */
  selectedLabel?: string;
}>) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  // Nothing is fetched until the reader OPENS this, which is what FR-198 asks
  // for. Three filters that each loaded a list on mount would be the bounded
  // prefetch this row exists to replace, three times over.
  const [asked, setAsked] = useState(false);

  const options = useAdminOrganisationOptions({
    kind,
    search,
    eventID,
    superAdmin,
    enabled: asked,
  });

  const parameter = kind === "tenants" ? "tenant_id" : "booth_id";
  const noun = kind === "tenants" ? "tenant" : "booth";

  function choose(next: string) {
    const updated = new URLSearchParams(parameters.toString());
    if (next) {
      updated.set(parameter, next);
    } else {
      updated.delete(parameter);
    }
    // A new filter is a new result set, so it starts at the beginning: page 3 of
    // something else is either the wrong rows or a number that no longer exists.
    updated.delete("page");

    const query = updated.toString();
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname);
    });
  }

  /*
    THE WAY BACK OUT (FR-174).

    A combobox offers only what the search returned, and every returned row sets
    a filter. Without this there is no option that CLEARS one — the reader can
    narrow the roster and then cannot widen it again except by editing the
    address, which is not a control.

    Prepended only while something is chosen, so a search that matched nothing
    still says so rather than answering with a row that is not a result.
  */
  const rows = options.options;
  const offered = value ? [{ id: "", name: `All ${kind}` }, ...rows] : rows;

  return (
    <AsyncCombobox
      value={value ?? ""}
      options={offered}
      // `isPending` covers the gap between the open and the request actually
      // starting, which `isLoading` does not — a disabled query is not fetching,
      // so for one render the picker would say "no tenants" about a search it
      // had not begun.
      loading={
        options.isPending || (options.isFetching && !options.loadingMore)
      }
      hasMore={options.hasMore}
      loadingMore={options.loadingMore}
      onLoadMore={options.loadMore}
      placeholder={`All ${kind}`}
      emptyLabel={`No ${kind} match that search.`}
      // Never the raw id: a UUID over a narrowed table says as little as the
      // placeholder would, and takes longer to say it.
      fallbackLabel={selectedLabel ?? `Selected ${noun}`}
      onOpenChange={(open) => open && setAsked(true)}
      onSearch={setSearch}
      onChange={choose}
    />
  );
}
