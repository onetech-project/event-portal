import type { SoldBucket } from "@/types/ticket/ticket-type";

/*
 * ═══════════════════════════════════════════════════════════════════════════════
 * NOTHING RENDERS THIS AS OF 2026-09-12, AND IT IS KEPT ON PURPOSE.
 *
 * Its last caller was the ticket-type edit form, deleted when FR-246 replaced it
 * with `TicketFormDialog` — a dialog that shows fields and nothing else. Before
 * that, FR-243 had already replaced the inventory table's expandable row with
 * flat per-status columns.
 *
 * So the QUOTA-HOLDING SPLIT this component draws — the line between buckets
 * that still reserve inventory and buckets that returned it — is no longer shown
 * anywhere. That split exists because an operator subtracted released seats from
 * remaining quota a SECOND time (spec 025 FR-007). Retiring it was the accepted
 * trade of the clarifications of 2026-09-12, recorded in spec 027.
 *
 * The file and its tests stay because the REASONING is the valuable part. If the
 * split is ever wanted back, this is what it looked like and why — and rewriting
 * it from scratch would mean rediscovering FR-007 the same way it was learned.
 *
 * It is deliberately NOT in `eslint-rules/untested-baseline.json`: it has its own
 * tests, and they still pass.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

/**
 * The per-status breakdown of units ordered against a ticket type or package.
 *
 * It replaced a single "N sold" figure that was derived without any order-status
 * filter, so it counted unpaid holds, expiries and cancellations as sales and only
 * ever rose (spec 025).
 *
 * Four rules this component exists to keep:
 *
 *  - Every bucket renders, zeros included. A missing bucket and an empty one must
 *    never look the same (FR-009).
 *  - The status set comes from the data, never from a constant here. A status added
 *    to the master list appears with no change to this file (FR-010).
 *  - Only the settled bucket may be called "sold" unqualified (FR-008).
 *  - Buckets that still reserve quota are kept visually apart from those that do
 *    not (FR-007). Without that split the breakdown invites a new wrong inference —
 *    that the four numbers should sum against remaining quota. They must not:
 *    expired and cancelled seats went back to the pool and are already counted in
 *    it. That is why the split is driven by the server's `holds_inventory` flag
 *    rather than by a list of status names kept here.
 */

/**
 * Bucket labels, Indonesian / English, matching the convention the surrounding
 * admin rows already use ("Sisa Kuota / Remaining Quota").
 *
 * Presentation only — this map never decides which buckets exist. A status with no
 * entry falls back to its own name, so an unrecognised status is rendered rather
 * than dropped.
 */
const STATUS_LABELS: Record<string, string> = {
  PAID: "Terjual / Sold",
  PENDING: "Menunggu / Pending",
  EXPIRED: "Kedaluwarsa / Expired",
  CANCELLED: "Dibatalkan / Cancelled",
};

function labelFor(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

function BucketList({ buckets }: { buckets: SoldBucket[] }) {
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
      {buckets.map((bucket) => (
        <span key={bucket.status}>
          {labelFor(bucket.status)}: <strong>{bucket.units}</strong>
        </span>
      ))}
    </span>
  );
}

export function SoldBreakdown({ buckets }: { buckets: SoldBucket[] }) {
  if (buckets.length === 0) {
    return null;
  }

  const holding = buckets.filter((bucket) => bucket.holds_inventory);
  const released = buckets.filter((bucket) => !bucket.holds_inventory);

  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
      {holding.length > 0 ? (
        <span className="inline-flex flex-wrap items-baseline gap-x-2">
          <span className="text-muted-foreground/80">
            Memakai kuota / Holds quota:
          </span>
          <BucketList buckets={holding} />
        </span>
      ) : null}

      {holding.length > 0 && released.length > 0 ? (
        <span aria-hidden="true" className="text-muted-foreground/50">
          ·
        </span>
      ) : null}

      {released.length > 0 ? (
        <span className="inline-flex flex-wrap items-baseline gap-x-2">
          <span className="text-muted-foreground/80">
            Kuota dikembalikan / Quota returned:
          </span>
          <BucketList buckets={released} />
        </span>
      ) : null}
    </span>
  );
}
