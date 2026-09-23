"use client";

import { useState } from "react";

import { AsyncCombobox } from "@/components/ui/async-combobox";
import { useAdminEventOptions } from "@/hooks/admin/useAdminEventOptions";

/**
 * The event picker: lazy, searched on the server, and paged (spec 027 FR-208).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE CONTROL, TWO CALLERS.
 *
 * The roster's event FILTER and the create wizard's event PICKER were separately
 * built — an `AsyncCombobox` filtering a whole catalogue in the browser, and a
 * plain `Select` that fetched every event eagerly. The same question deserves
 * the same control, and two implementations drift on exactly the parts that
 * matter: when they fetch, what they show for a value they have not loaded, and
 * whether they can reach the hundredth event at all.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * NOTHING IS FETCHED UNTIL IT IS OPENED, and then only a page of ten. Scrolling
 * asks for the next. The endpoint was unpaginated and unsearchable until FR-208;
 * its original callers — the admin order and attendee filters — still send no
 * `limit` and still receive every event, because a truncated plain select would
 * be a filter that quietly lies.
 *
 * It reports the NAME alongside the id because both callers need it: the wizard
 * shows the event on its Confirm summary, and this owns the only list that knows
 * it.
 */
export function EventCombobox({
  value,
  onChange,
  placeholder = "Choose an event",
  clearLabel,
  selectedLabel,
  fullWidth = false,
}: Readonly<{
  /** The chosen event id, or "" for none. */
  value: string;
  onChange: (id: string, name: string) => void;
  placeholder?: string;
  /**
   * When given, a row that CLEARS the choice is offered while one is made.
   *
   * The roster's filter needs it — every row a combobox offers sets a filter, so
   * without one the reader can narrow and never widen again. The wizard's picker
   * does not: an account must be placed on an event, so "no event" is not an
   * answer it may give.
   */
  clearLabel?: string;
  /**
   * What the trigger says for a value chosen but not yet loaded.
   *
   * ── A LAZY PICKER CANNOT NAME ITS OWN VALUE, AND THIS IS THE ANSWER ──
   * Nothing is fetched until the control is opened, so arriving on
   * `?event_id=<uuid>` from a link, a bookmark or a reload leaves it holding an
   * id it has no name for. The old control was a select fed the whole
   * catalogue and could always name the event; that is the one thing lost by
   * going lazy, and the caller resolving the name is what gives it back.
   *
   * Falls back to "Selected event" — never the raw id, which names nothing to
   * an operator and is the defect FR-183 fixed.
   */
  selectedLabel?: string;
  /**
   * Fill the container rather than cap at 10rem.
   *
   * The FILTERS want the cap — they sit in a wrapping row where a control sized
   * to the longest event name pushes its neighbours off the line. The create
   * wizard and the edit dialog want it gone: their picker is a field in a single
   * column under a full width label, beside full width inputs.
   */
  fullWidth?: boolean;
}>) {
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState(false);

  const events = useAdminEventOptions(asked, search);

  const rows = events.options.map((e) => ({
    id: e.id,
    name: e.name,
    code: "",
  }));
  const offered =
    clearLabel && value
      ? [{ id: "", name: clearLabel, code: "" }, ...rows]
      : rows;

  return (
    <AsyncCombobox
      value={value}
      options={offered}
      // `loadingMore` has its own line in the list, so the whole control must not
      // read as "Loading..." while page two arrives under an already-usable page
      // one.
      loading={events.isPending || (events.isFetching && !events.loadingMore)}
      placeholder={placeholder}
      emptyLabel="No events match that search."
      // Never the raw id: a UUID names nothing, and a value restored from the
      // address arrives before any page has loaded.
      fallbackLabel={selectedLabel ?? "Selected event"}
      hasMore={events.hasMore}
      loadingMore={events.loadingMore}
      fullWidth={fullWidth}
      onLoadMore={events.loadMore}
      onOpenChange={(open) => open && setAsked(true)}
      onSearch={setSearch}
      onChange={(id) =>
        onChange(id, events.options.find((e) => e.id === id)?.name ?? "")
      }
    />
  );
}
