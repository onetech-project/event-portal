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

type Props = {
  label: string;
  /** The search parameter this control owns. */
  name: string;
  value: string | undefined;
  placeholder?: string;
  hint?: ReactNode;
  className?: string;
};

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

  return (
    <Field label={label} hint={hint} className={className}>
      <Input
        type="search"
        placeholder={placeholder}
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
    </Field>
  );
}
