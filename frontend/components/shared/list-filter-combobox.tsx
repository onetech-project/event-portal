"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { AsyncCombobox } from "@/components/ui/async-combobox";

/**
 * A filter whose options are a CLOSED SET, rendered through the same control as
 * the fetching ones (spec 027 FR-269).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A COMBOBOX FOR THREE FIXED OPTIONS.
 *
 * `SearchParamSelect` would do the job and is what these filters would have
 * been. FR-269 puts every filter on the Attendance Overview through one control
 * so the row reads as one row: four triggers that open the same way, clear the
 * same way and are reached the same way by a keyboard.
 *
 * The options are handed in rather than fetched — there is no request behind
 * Bundle/Day Pass — so `onSearch` is a no-op and the list never pages. That is
 * the whole difference between this and the event or scanner filters.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * IT OWNS THE ADDRESS, like every filter on this page: the choice lives in the
 * URL so a filtered view survives a reload and can be shared (FR-240).
 */
export function ListFilterCombobox({
  name,
  value,
  options,
  allLabel,
}: Readonly<{
  /** The search parameter this control owns. */
  name: string;
  /** The current value from the address; undefined when absent. */
  value: string | undefined;
  /** The closed set, in the order it should read. */
  options: readonly { value: string; label: string }[];
  /** What the trigger says when nothing is chosen, and the row that clears it. */
  allLabel: string;
}>) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [, startTransition] = useTransition();

  function choose(next: string) {
    const updated = new URLSearchParams(parameters.toString());
    if (next) {
      updated.set(name, next);
    } else {
      updated.delete(name);
    }
    // Page 4 of the old filter is rarely page 4 of the new one, and is
    // frequently past its end — which serves an empty table reading as "no
    // results" rather than as "you are past the last page".
    updated.delete("page");

    const query = updated.toString();
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname);
    });
  }

  const rows = options.map((o) => ({ id: o.value, name: o.label }));
  // Every row a combobox offers SETS a filter, so clearing one needs its own.
  const offered = value ? [{ id: "", name: allLabel }, ...rows] : rows;

  return (
    <AsyncCombobox
      value={value ?? ""}
      options={offered}
      placeholder={allLabel}
      emptyLabel="No options."
      // The set is closed and already loaded, so a chosen value is always among
      // the options and this can never be reached — supplied anyway, so the
      // trigger can never fall back to rendering a raw value.
      fallbackLabel={allLabel}
      onSearch={() => {}}
      onChange={choose}
    />
  );
}
