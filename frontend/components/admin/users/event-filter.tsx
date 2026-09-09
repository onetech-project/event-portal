"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { EventCombobox } from "./event-combobox";

/**
 * The EVENT filter, on the Super Admin's roster only (spec 027 FR-202).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT NARROWS THE TWO FILTERS BESIDE IT, AND GATES NEITHER.
 *
 * Choosing an event scopes the booth and tenant options to it. Choosing none
 * leaves them searching every event, each option qualified by the event it
 * belongs to (FR-203) — so the row reads narrow-then-refine without ever
 * requiring the first question to be answered.
 *
 * An event Admin's roster carries no such control. Their list is one event by
 * definition (FR-044), so the filter would have a single option and no effect.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE CONTROL IS `EventCombobox`, shared with the create wizard's placement
 * picker (FR-208). This file owns only the ADDRESS: which parameter the choice
 * is written to, and what else that change resets. It filtered a whole catalogue
 * in the browser until 2026-09-08; the endpoint takes `query`, `page` and
 * `limit` now, so the search and the paging are the server's.
 */
export function EventFilter({
  value,
}: Readonly<{
  /** The current event id from the address; undefined when absent. */
  value: string | undefined;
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
    /*
      The organisations named in the address belong to the OLD event. Keeping
      them would leave the roster filtered to a tenant that is not in the event
      the row now says it is showing — an empty table with three filters all
      looking answered, and nothing on screen explaining which one is wrong.
    */
    updated.delete("tenant_id");
    updated.delete("booth_id");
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
    />
  );
}
