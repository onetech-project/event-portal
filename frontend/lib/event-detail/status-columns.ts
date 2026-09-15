import type { SoldBucket } from "@/types/ticket/ticket-type";

/**
 * The per-status columns a sellable table shows, DERIVED from its rows
 * (spec 027 FR-243, FR-256).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IN `lib/`, AND SHARED, BECAUSE THE SPLIT IS WHEN THIS GETS LOST.
 *
 * `SoldBreakdown`'s second rule: the status set comes from the DATA, never from
 * a list of names written into a component. A status added to the master list
 * appears as a further column with no code change — hard-code the four and the
 * table silently drops a fifth whose units exist, are reserved, and are
 * invisible.
 *
 * FR-256 splits one table into two (tickets and packages), which duplicates the
 * code around this rule. Keeping the rule itself in one place is what stops one
 * copy drifting into a constant — and it is testable here without a DOM.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Order comes from the first row carrying a bucket, which is the API's own
 * ordering (`ORDER BY master_ticket_status.id`), so the columns read the same
 * way on every event.
 */
export function statusColumnsFrom(
  rows: readonly { soldByStatus: SoldBucket[] }[],
): string[] {
  const seen: string[] = [];
  for (const row of rows) {
    for (const bucket of row.soldByStatus) {
      if (!seen.includes(bucket.status)) seen.push(bucket.status);
    }
  }
  return seen;
}

/**
 * One row's units in a named status.
 *
 * ABSENT MEANS NONE, NOT UNKNOWN — so 0, never a blank cell. A row missing a
 * bucket another row has has sold none in that status.
 */
export function unitsIn(buckets: SoldBucket[], status: string): number {
  return buckets.find((b) => b.status === status)?.units ?? 0;
}
