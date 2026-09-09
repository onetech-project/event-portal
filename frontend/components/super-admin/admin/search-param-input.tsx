"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { accessibleName } from "@/lib/parameter-name";
import { Search } from "lucide-react";

type Props = {
  /**
   * The visible label. OPTIONAL (FR-183), as it is on `SearchParamSelect`.
   *
   * The designs draw these boxes with a magnifier and a placeholder and no
   * label text — the tenant list, the leaderboard and the tenant Overview all
   * do — so those three pass none. Omitting it removes the label from the PAGE,
   * never from the accessibility tree: see `nameFor`.
   */
  label?: string;
  /** The search parameter this control owns. */
  name: string;
  value: string | undefined;
  placeholder?: string;
  /** Rendered inside the `Field`, so it needs a `label` to appear at all. */
  hint?: ReactNode;
  className?: string;
};

/**
 * What the box is CALLED when it draws no label — the only case it is asked.
 *
 * A labelled box is named by the `Field` that wraps it, so this takes no
 * `label` argument: a `label ??` first branch here would be unreachable, and a
 * mutation swapping it for the placeholder passed every test precisely because
 * nothing can reach it.
 *
 * The PLACEHOLDER, not the parameter — which is where this diverges from
 * `SearchParamSelect`, deliberately. A select's parameter names the axis it
 * filters (`status` → "Status"), but every search box in the console owns
 * `query`, so that rule would call three different boxes "Query", one of them
 * beside a select called "Status". Each placeholder is already a written
 * description of what to type, and differs per screen. `accessibleName` is the
 * last resort, for a box carrying neither.
 *
 * Set EXPLICITLY rather than left to the accessible-name algorithm, which does
 * fall back to `placeholder` on its own. Belt and braces, because the reason
 * this app keeps names in the accessibility tree at all is that a placeholder
 * is not reliably announced. The cost, stated rather than discovered: an
 * `aria-label` matching the placeholder can be read twice, once as the name and
 * once as the description. A name read twice beats one never produced.
 */
function nameWithoutLabel({
  placeholder,
  name,
}: Pick<Props, "placeholder" | "name">) {
  return placeholder ?? accessibleName(name);
}

/**
 * A free-text filter that lives in the URL rather than in component state
 * (spec 017 FR-032d), for the operator's order lookup (spec 011 FR-053).
 *
 * The sibling of `SearchParamSelect`, with one difference that matters: a select
 * changes once per decision, a text box changes once per keystroke. Since the
 * address is now what the server reads to decide which rows to fetch, writing it
 * on every keystroke would mean a server render per character. So the typing is
 * settled first and the address written after a pause — the box stays responsive
 * because it holds the draft locally, while the *filter* is still nowhere but the
 * URL, and remains shareable and reloadable.
 *
 * Changing a filter returns to the first page (spec 021 FR-010): page 3 of a
 * different result set is a position whose meaning was lost.
 */
const SETTLE_MS = 300;

export function SearchParamInput({
  label,
  name,
  value,
  placeholder,
  hint,
  className,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [, startTransition] = useTransition();

  const [draft, setDraft] = useState(value ?? "");

  // The address is authoritative: a Back, a shared link, or the page clamp
  // rewriting the query has to be reflected in the box, not overwritten by it.
  const applied = value ?? "";
  const lastApplied = useRef(applied);
  useEffect(() => {
    if (lastApplied.current !== applied) {
      lastApplied.current = applied;
      setDraft(applied);
    }
  }, [applied]);

  useEffect(() => {
    const next = draft.trim();
    if (next === applied) return;

    const timer = setTimeout(() => {
      const updated = new URLSearchParams(parameters.toString());
      if (next === "") {
        updated.delete(name);
      } else {
        updated.set(name, next);
      }
      // A new search is a new result set, so it starts at the beginning.
      updated.delete("page");
      lastApplied.current = next;

      const query = updated.toString();
      // A transition, so the current rows stay on screen while the server
      // renders the new ones rather than the table blanking on every search.
      startTransition(() => {
        router.replace(query ? `${pathname}?${query}` : pathname, {
          scroll: false,
        });
      });
    }, SETTLE_MS);

    return () => clearTimeout(timer);
  }, [draft, applied, name, parameters, pathname, router]);

  const input = (
    <span className="relative">
      <Search className="size-4 absolute inset-0 left-3" />
      <Input
        type="search"
        placeholder={placeholder}
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
        aria-label={label ? undefined : nameWithoutLabel({ placeholder, name })}
        className="border-border pl-10 rounded-sm h-auto py-2"
      />
    </span>
  );

  if (!label) {
    // No `Field`: it exists to draw a label, a hint and an error, and this
    // variant shows none of them. The accessible name is on the input itself.
    return <div className={className}>{input}</div>;
  }

  return (
    <Field label={label} hint={hint} className={className}>
      {input}
    </Field>
  );
}
