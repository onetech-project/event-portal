import type { SoldBucket } from "@/types/ticket/ticket-type";

/**
 * Did this row's inventory move while a form was open over it?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FR-005u-i. The admin event-detail screen hydrates its inventory, so a focus
 * refetch can replace a row's figures under an admin who is mid-edit. For a
 * read-only row that is a silent refresh and nothing more — FR-005u's default.
 * For a row with its editor open it is not, because the quota field is written
 * **absolutely**: it replaces remaining quota rather than being decremented by
 * sales. An admin who reads 40, computes 50 and submits after guests have taken
 * 8 writes an allocation derived from a number that no longer exists, and
 * nothing anywhere reports it.
 *
 * `ticket_types.quota` is REMAINING quota. That is the whole reason this
 * comparison exists rather than being left to a glance at the screen.
 * ─────────────────────────────────────────────────────────────────────────────
 */
type InventoryRow = {
  /** Ticket types carry remaining quota; packages carry derived availability. */
  quota?: number;
  available_units?: number;
  sold_by_status: SoldBucket[];
};

/**
 * The figures that matter, flattened to a comparable string.
 *
 * Buckets are compared by status and units together, and in order: a status
 * whose units moved and a status that appeared are both movement, and both must
 * read as such. Nothing else about the row is included — renaming a ticket type
 * while its form is open is not what this warns about.
 */
export function inventoryFingerprint(row: InventoryRow): string {
  const available = row.quota ?? row.available_units ?? 0;
  const buckets = row.sold_by_status
    .map((bucket) => `${bucket.status}:${bucket.units}`)
    .join(",");
  return `${available}|${buckets}`;
}

/**
 * True only when a form is open on this row AND its figures have moved since it
 * opened.
 *
 * Both halves are load-bearing. Without the first, every refresh narrates
 * itself — a visible change this refactor does not want (FR-005u). Without the
 * second, opening a form would announce a change that never happened.
 *
 * `opened` is the row as it was when the editor opened; `current` is the row as
 * the query holds it now. A row that has since been deleted returns false:
 * there is no figure to disagree with, and the delete reports itself.
 */
export function inventoryMoved(
  opened: InventoryRow | null,
  current: InventoryRow | null | undefined,
): boolean {
  if (opened === null || current === null || current === undefined) {
    return false;
  }
  return inventoryFingerprint(opened) !== inventoryFingerprint(current);
}
