import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { formatPeriodLabel } from "@/lib/format/date-time-local";

/**
 * The Attendance Overview's page header (spec 028 FR-264).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THE DATE RANGE LIVES HERE, NOT IN THE TABLE'S HEADER.
 *
 * A deliberate deviation from FR-240, which puts filters inside the table's own
 * header and keeps search, ticket type, scanner and status there. The range is
 * different in kind: it changes what the CAPTION claims. "Total Registrations —
 * MANJO Jakarta — 3 Sep – 10 Sep" is a sentence about the whole page, and a
 * control that rewrites a sentence belongs beside the sentence rather than two
 * sections below it, where the reader would have to connect them.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * A SERVER COMPONENT holding one client child. Nothing here reads the address —
 * the page already did, on the server — so the only thing shipped to the browser
 * is the picker that has to write it back.
 *
 * IT IS NOT `PageHeading`. That component is a title and a subtitle and is used
 * on a dozen screens; giving it an optional slot for an arbitrary control would
 * spread a one-page layout decision across all of them.
 */
export function AttendanceHeading({
  eventName,
  start,
  end,
}: Readonly<{
  /**
   * The event this list is scoped to.
   *
   * ── ABSENT IS A REAL STATE, NOT A MISSING LOOKUP ──
   * A Super Admin who has chosen no event is looking at every event, and the
   * caption drops that segment rather than printing a placeholder. An event
   * Admin always has one, from their session (FR-231).
   */
  eventName?: string;
  /** `YYYY-MM-DD` from the address, or undefined when absent. */
  start?: string;
  end?: string;
}>) {
  // The dashes are EM DASHES, matching the design's caption, and the segments
  // are joined rather than concatenated so an absent event name cannot leave a
  // doubled separator behind.
  const caption = ["Total Registrations", eventName, period(start, end)]
    .filter(Boolean)
    .join(" — ");

  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Attendance Overview
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{caption}</p>
      </div>

      <DateRangeFilter start={start} end={end} />
    </div>
  );
}

/**
 * The applied range, or the current month.
 *
 * The day strings from the address are widened to the `YYYY-MM-DDTHH:mm` shape
 * `formatPeriodLabel` reads, which is the same shape every other caller of that
 * module speaks — the alternative was a second parser for a second date format,
 * over a difference of five characters.
 */
function period(start?: string, end?: string): string {
  return formatPeriodLabel(
    start ? `${start}T00:00` : "",
    end ? `${end}T23:59` : "",
  );
}
