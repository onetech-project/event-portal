"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { Field } from "@/components/ui/field";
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
  label: string;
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

  return (
    <Field label={label}>
      <Select value={value ?? ALL} onValueChange={choose} disabled={pending}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
