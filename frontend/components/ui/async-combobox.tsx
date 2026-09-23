"use client";

import { Check, ChevronDown, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useDebounce } from "@/hooks/useDebounce";
import { cn } from "@/lib/utils";

/** One selectable option. */
export type ComboboxOption = { id: string; name: string };

/**
 * A select whose options are FETCHED as the reader types (spec 027 FR-198).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS RATHER THAN ANOTHER `Select`.
 *
 * `components/ui/select.tsx` renders a fixed list handed to it. That is right
 * for a role picker, whose five options are a closed set, and wrong for a tenant
 * picker on an event with three hundred merchants: the caller would have to load
 * them all to render a control most opens never touch, and a bounded slice
 * silently stops offering the one being looked for.
 *
 * So the OWNER of the options is the caller's query hook, and this owns the
 * search box, the debounce, the loading state and the empty state — the four
 * things that would otherwise differ between the create wizard and the edit
 * dialog, which are its first two callers (FR-198).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It is DELIBERATELY not told how to fetch. The caller passes `options`,
 * `loading` and an `onSearch`, so this component has no opinion about TanStack
 * Query, route handlers or scoping — and a third caller reading from somewhere
 * else needs no change here.
 */
export function AsyncCombobox({
  value,
  options,
  loading = false,
  placeholder,
  emptyLabel,
  fallbackLabel,
  disabled = false,
  fullWidth = false,
  onSearch,
  onChange,
  onOpenChange,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: Readonly<{
  /** The chosen id, or "" for none. */
  value: string;
  options: ComboboxOption[];
  loading?: boolean;
  placeholder: string;
  /** What to say when the search matched nothing, in the caller's own words. */
  emptyLabel: string;
  /**
   * What the trigger says when something IS chosen but is not in the loaded
   * page — a filter restored from the address, whose organisation is not in the
   * first twenty by name.
   *
   * Without it the trigger would fall back to the placeholder, and a placeholder
   * reading "All tenants" over a list narrowed to one explains a nearly empty
   * table as an unfiltered one. `SearchParamSelect` shows the raw value in that
   * situation; here that would be a UUID, so the caller supplies words instead.
   */
  fallbackLabel?: string;
  disabled?: boolean;
  /**
   * Let the trigger fill its container instead of capping at 10rem.
   *
   * ── THE CAP IS FOR FILTER BARS, AND A FORM IS NOT ONE ──
   * The default `max-w-40` is what keeps the roster's wrapping filter row
   * compact AND is what makes the trigger's `truncate` bite: without an upper
   * bound a long event name simply widens the control, and a row of filters
   * sized to their longest option is a row that no longer wraps predictably.
   *
   * Inside a dialog the same cap is wrong. A field sits under a full width
   * label in a single column, so a 160px trigger reads as a stray control
   * beside the full width inputs above it — and truncates an event name the
   * dialog has ample room to show. Opt in there; leave it off in a toolbar.
   */
  fullWidth?: boolean;
  onSearch: (term: string) => void;
  onChange: (id: string) => void;
  /**
   * Fired when the popover opens or closes, so a caller can defer its fetch
   * until the reader actually asks (FR-198). Without it the only lazy gate is
   * `enabled` on the caller's query, which cannot see an open it is not told
   * about.
   */
  onOpenChange?: (open: boolean) => void;
  /**
   * Whether another page exists, and how to ask for it (spec 027 FR-208).
   *
   * The list fetches the next page when the reader scrolls near the bottom, so
   * every option is reachable without typing. Omit both and the control behaves
   * as it always did: one page, and search is the only way deeper.
   */
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}>) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");

  // Debounced so a request is not sent per keystroke. The DISPLAYED term stays
  // immediate — a search box that lags the typist reads as broken, and it is
  // only the fetch that should wait.
  const settled = useDebounce(term, 250);

  // The callback is held in a REF, updated in its own effect and never during
  // render — `react-hooks/refs` refuses the latter, and rightly: a ref written
  // while rendering is a mutation React cannot see.
  //
  // The firing effect then depends on the settled term ALONE. Depending on
  // `onSearch` itself would re-fire on every render that passed a fresh arrow
  // function, which is every render — turning a debounce into a request loop.
  const search = useRef(onSearch);
  useEffect(() => {
    search.current = onSearch;
  });
  useEffect(() => {
    search.current(settled);
  }, [settled]);

  const chosen = options.find((o) => o.id === value);
  // Something is chosen, but this page of options does not contain it. That is
  // ordinary — the id came from the address and the default search returns the
  // first twenty by name — so it must not read as "nothing chosen".
  const label =
    chosen?.name ?? (value ? (fallbackLabel ?? value) : placeholder);

  return (
    <Popover
      open={open}
      onOpenChange={(next: boolean) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-expanded={open}
        className={cn(
          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm disabled:opacity-50",
          !fullWidth && "max-w-40",
        )}
      >
        <span
          className={cn(!value && "text-muted-foreground", "min-w-0 truncate")}
        >
          {label}
        </span>
        <ChevronDown aria-hidden className="size-4 opacity-50 shrink-0" />
      </PopoverTrigger>
      {/*
        MATCHES THE TRIGGER'S WIDTH. Base UI's positioner publishes the anchor's
        measurements as CSS variables, so the popup can size itself to the
        control that opened it rather than to a constant — `w-72` left a full
        width field with a popover visibly narrower than itself.

        `min-w-56` is the floor, and it is not decoration: the roster's tenant
        and booth filters are around 117px wide, and an organisation list at that
        width could not show a name and its code. Matching a WIDE trigger is the
        request; shrinking to a narrow one was never part of it.
      */}
      <PopoverContent
        className="w-(--anchor-width) min-w-56 p-0 gap-0 rounded"
        align="start"
      >
        <div className="border-b p-2">
          <Input
            autoFocus
            value={term}
            placeholder={placeholder}
            onChange={(e) => setTerm(e.target.value)}
            aria-label={placeholder}
            className="h-8 py-1 px-2"
          />
        </div>

        {/*
          The scroll container is where paging happens: within 32px of the
          bottom, ask for the next page. A threshold rather than an exact
          equality, because a fractional scrollTop on a zoomed or high-DPI
          display never lands on the exact bottom and the list would simply stop
          loading.
        */}
        <div
          className="max-h-60 overflow-y-auto p-1"
          onScroll={(e) => {
            if (!hasMore || loadingMore || !onLoadMore) return;
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 32) {
              onLoadMore();
            }
          }}
        >
          {/*
            Loading and empty are DIFFERENT states and say so. A picker that
            renders "no matches" while its request is still in flight tells the
            reader their organisation does not exist.
          */}
          {loading ? (
            <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="size-4 animate-spin" />
              Loading...
            </p>
          ) : options.length === 0 ? (
            <p className="p-3 text-sm text-center text-muted-foreground">
              {emptyLabel}
            </p>
          ) : (
            options.map((option) => (
              <button
                key={option.id}
                type="button"
                className="flex cursor-pointer w-full min-w-0 items-center gap-2 rounded-sm px-3 py-2 text-left text-sm hover:bg-accent"
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                }}
              >
                <span className="flex-1 truncate min-w-0">{option.name}</span>
                {/*
                  THE TICK SITS ON THE RIGHT, and it is rendered at zero opacity
                  rather than omitted on the rows that are not chosen. Removing
                  it would let every other name run to the edge while the chosen
                  one stops short, so the whole column shifts as the choice moves
                  — held in the layout, hidden from the eye.
                */}
                <Check
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0",
                    option.id === value ? "opacity-100" : "opacity-0",
                  )}
                />
              </button>
            ))
          )}

          {/*
            Said out loud rather than left to a spinner nobody sees: a reader who
            has scrolled to the end of a page needs to know whether that is the
            end of the list.
          */}
          {hasMore && options.length > 0 ? (
            <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
              {loadingMore ? (
                <Loader2 aria-hidden className="size-4 animate-spin" />
              ) : null}
              {loadingMore ? "Loading more…" : "Scroll for more"}
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
