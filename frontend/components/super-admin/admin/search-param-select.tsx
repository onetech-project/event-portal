"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { Field } from "@/components/ui/field";
import { accessibleName } from "@/lib/parameter-name";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** The value meaning "do not filter". Absent from the URL rather than encoded. */
const ALL = "__all__";

type Option = { value: string; label: string };

type Props = {
  /**
   * The visible label. OPTIONAL (FR-183): the tenant list draws this select
   * beside a search box that shows no label of its own, while the orders and
   * attendees pages stand two selects side by side and need each one named.
   *
   * Omitting it removes the label from the PAGE, never from the accessibility
   * tree — see `accessibleName`. A current value is not a label: it changes.
   */
  label?: string;
  /** The search parameter this control owns. */
  name: string;
  value: string | undefined;
  options: Option[];
  allLabel: string;
};

/**
 * A filter that lives in the URL rather than in component state
 * (frontend-architecture-refactor FR-032d).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This is what makes the list pages server components at all.
 *
 * While the selection was React state, the rows had to be fetched in the browser
 * — the server had no way of knowing what was selected, because the selection
 * existed only after hydration. Putting it in the address makes it part of the
 * request, so the page that renders the rows can fetch exactly the rows it is
 * about to render.
 *
 * Three things come free with that, and each was previously absent: the filtered
 * view has a shareable address, the back button steps through filter changes,
 * and a reload keeps the filter instead of silently resetting to "all".
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function SearchParamSelect({
  label,
  name,
  value,
  options,
  allLabel,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [pending, startTransition] = useTransition();

  function choose(next: string | null) {
    const updated = new URLSearchParams(parameters.toString());

    if (!next || next === ALL) {
      updated.delete(name);
    } else {
      updated.set(name, next);
    }

    // A new filter is a new result set, so it starts at the beginning
    // (spec 021 FR-010). Carrying the page over would land the operator on
    // page 3 of something else — the position preserved and its meaning lost,
    // or, more often, an empty table under a page number that no longer exists.
    updated.delete("page");

    const query = updated.toString();
    // A transition, so the current rows stay on screen while the server renders
    // the new ones rather than the table blanking on every change.
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname);
    });
  }

  /**
   * What the TRIGGER says.
   *
   * Base UI renders the raw VALUE of the selected item unless `Select.Value` is
   * given a function — its documentation says so outright — so this component
   * has been showing an event's UUID on the super-admin orders and attendees
   * filters since spec 021. The status filters beside them looked correct only
   * because their value and their label are the same string.
   *
   * An address can name a value this control has no option for: a stale link, a
   * deleted event, a hand-edited query. That shows the value itself rather than
   * the all-label, because something IS filtering the rows and calling it "All"
   * would explain an empty table as an unfiltered one.
   */
  function labelFor(selected: string | null) {
    if (selected === null || selected === ALL) return allLabel;
    return (
      options.find((option) => option.value === selected)?.label ?? selected
    );
  }

  const control = (
    <Select value={value ?? ALL} onValueChange={choose} disabled={pending}>
      <SelectTrigger
        aria-label={label ?? accessibleName(name)}
        className="data-[size=default]:h-auto"
      >
        <SelectValue>{labelFor}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="end">
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  // No `Field` without a label: it exists to draw one, plus a hint and an error
  // this control never passes. The accessible name is on the trigger either way.
  return label ? <Field label={label}>{control}</Field> : control;
}
