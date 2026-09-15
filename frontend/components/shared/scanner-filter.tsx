"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { AsyncCombobox } from "@/components/ui/async-combobox";
import { useAdminScannerOptions } from "@/hooks/admin/useAdminScannerOptions";

/**
 * The Attendance Overview's Scanner filter (spec 027 FR-268, FR-269).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT OPENS WITH EVERY SCANNER, AND THE EVENT ONLY NARROWS.
 *
 * An earlier draft refused to load until a Super Admin had chosen an event, and
 * showed "Choose an event first" over an empty list. A filter that will not open
 * until another filter is set reads as broken, so with no event this now spans
 * every one — matching the rest of that workspace, where absent means "all".
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT OFFERS PEOPLE WHO HAVE NEVER SCANNED, AND THAT IS THE REQUIREMENT.
 *
 * The options are the STAFF ON THIS EVENT, plus every super admin — not the
 * distinct scanners already on the rows. Deriving them from the rows was offered
 * on 2026-09-14 and declined: an operator asking "has Budi admitted anyone yet?"
 * needs to find Budi and see an empty list, not to have Budi missing.
 *
 * NOT FILTERED BY ROLE either, after two attempts at one. Predicting who CAN
 * reach an admission control goes out of date the moment a role gains a route,
 * and leaves rows whose scanner the filter cannot name.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Nothing is fetched until it is opened, and then a page at a time, searched by
 * the server (FR-208).
 */
export function ScannerFilter({
  scope,
  eventId,
  value,
  selectedLabel,
}: Readonly<{
  scope: "super-admin" | "admin";
  /** The event in view, on the Super Admin's copy. */
  eventId?: string;
  /** The chosen scanner's id from the address; undefined when absent. */
  value: string | undefined;
  /**
   * The chosen scanner's name, when the page already knows it.
   *
   * Without it a filtered view reloads to a trigger reading "Selected scanner"
   * until the control is opened — correct, but less than it could say.
   */
  selectedLabel?: string;
}>) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState(false);

  const scanners = useAdminScannerOptions({
    scope,
    eventId,
    search,
    enabled: asked,
  });

  function choose(next: string) {
    const updated = new URLSearchParams(parameters.toString());
    if (next) {
      updated.set("scanned_by", next);
    } else {
      updated.delete("scanned_by");
    }
    updated.delete("page");

    const query = updated.toString();
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname);
    });
  }

  const rows = scanners.options.map((s) => ({ id: s.id, name: s.name }));
  const offered = value ? [{ id: "", name: "All Scanners" }, ...rows] : rows;

  return (
    <AsyncCombobox
      value={value ?? ""}
      options={offered}
      // `loadingMore` has its own line in the list, so the whole control must
      // not read as "Loading..." while page two arrives under a usable page one.
      loading={
        scanners.isPending || (scanners.isFetching && !scanners.loadingMore)
      }
      placeholder="All Scanners"
      emptyLabel="No scanners match that search."
      // Never the raw id: a UUID names nobody, and a value restored from the
      // address arrives before any page has loaded.
      fallbackLabel={selectedLabel ?? "Selected scanner"}
      hasMore={scanners.hasMore}
      loadingMore={scanners.loadingMore}
      onLoadMore={scanners.loadMore}
      onOpenChange={(open) => open && setAsked(true)}
      onSearch={setSearch}
      onChange={choose}
    />
  );
}
