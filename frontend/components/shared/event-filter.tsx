"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { EventCombobox } from "./event-combobox";

/**
 * The EVENT filter, on every Super Admin list that has one (spec 027 FR-202,
 * FR-269).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IN `shared/` BECAUSE THREE SURFACES NOW ASK THE SAME QUESTION.
 *
 * It lived in `components/admin/users/` and served the roster alone. The orders
 * and attendee lists each had their own event control — a `SearchParamSelect`
 * fed the WHOLE catalogue eagerly by its page — so the same question was asked
 * three times by two different mechanisms, and only one of them could search or
 * page.
 *
 * Those two are now this. A component reaching across from `super-admin/order/`
 * into `admin/users/` would have been the wrong direction, which is what
 * `shared/` exists to prevent.
 *
 * An event Admin's copies of these lists carry NO event filter at all. Their
 * list is one event by definition (FR-044, FR-231), so the control would have a
 * single option and no effect — and the scope comes from their session rather
 * than from a parameter they could change.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE CONTROL IS `EventCombobox`; this file owns only the ADDRESS — which
 * parameter the choice is written to, and what else that change resets. Nothing
 * is fetched until the control is opened, and then a page at a time (FR-208).
 */
export function EventFilter({
  value,
  alsoClears = [],
  selectedLabel,
}: Readonly<{
  /** The current event id from the address; undefined when absent. */
  value: string | undefined;
  /**
   * Other parameters this choice invalidates.
   *
   * ── THE ROSTER NEEDS IT AND THE LISTS MUST NOT HAVE IT ──
   * The roster passes `["tenant_id", "booth_id"]`: those name organisations
   * belonging to the OLD event, and keeping them leaves the table filtered to a
   * tenant that is not in the event the row now says it is showing — an empty
   * list with three filters all looking answered, and nothing on screen saying
   * which one is wrong.
   *
   * The orders and attendee lists pass NOTHING. Their other filters — status,
   * type, the scanner, a date window — are event-independent, and silently
   * dropping an operator's status choice because they changed event would be a
   * filter resetting another filter for no reason they could see.
   *
   * A LIST rather than a boolean, so a surface that gains a third dependent
   * parameter says so here instead of extending a flag whose name would then
   * describe only two of the three.
   */
  alsoClears?: readonly string[];
  /**
   * The chosen event's name, resolved by the caller.
   *
   * Without it the trigger reads "Selected event" until the control is opened —
   * correct, but less than the select it replaced could say. A page that already
   * knows which event it is filtered to should say so (FR-183).
   */
  selectedLabel?: string;
}>) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [, startTransition] = useTransition();

  function choose(next: string) {
    const updated = new URLSearchParams(parameters.toString());
    if (next) {
      updated.set("event_id", next);
    } else {
      updated.delete("event_id");
    }
    for (const parameter of alsoClears) {
      updated.delete(parameter);
    }
    // ALWAYS. Page 4 of the old filter is rarely page 4 of the new one, and is
    // frequently past the end of it — which serves an empty table that reads as
    // "no results" rather than as "you are past the last page".
    updated.delete("page");

    const query = updated.toString();
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname);
    });
  }

  return (
    <EventCombobox
      value={value ?? ""}
      onChange={choose}
      placeholder="All events"
      clearLabel="All events"
      selectedLabel={selectedLabel}
    />
  );
}
