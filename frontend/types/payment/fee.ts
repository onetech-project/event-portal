/**
 * The fee master list.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

/**
 * A fee's scope (spec 027 FR-228).
 *
 * Both apply to a booking: the lines are the UNION of the active GLOBAL rows
 * and the event's own, never one overriding the other. An event cannot opt out
 * of a global fee — which is exactly what makes it safe to let an event Admin
 * manage this list at all.
 */
export type FeeScope = "GLOBAL" | "EVENT";

/**
 * One fee row on a fee surface
 * (GET /super-admin/fees, GET /admin/fees).
 */
export type FeeAdminView = {
  id: string;
  name: string;
  /** PERCENT applies value% of the subtotal; FIXED is a flat rupiah amount. */
  fee_type: "PERCENT" | "FIXED";
  /** Decimal string, e.g. "11.00" (percent) or "1200.00" (fixed). */
  value: string;
  position: number;
  is_active: boolean;
  /**
   * GLOBAL applies to every event; EVENT to this one only. Computed by the API
   * from the row's event_id — never sent back on a write.
   */
  scope: FeeScope;
  /** Null for a global fee. */
  event_id: string | null;
  /**
   * Whether THIS viewer may change this row.
   *
   * A GLOBAL row is `false` on an event's Fee tab for EVERY role, the Super
   * Admin included: editing PPN from inside one event's page would reprice
   * every event in the product. `/super-admin/fees` is the one surface that
   * edits them, and there it comes back `true`.
   *
   * Render from this flag rather than from the viewer's role — that is what
   * keeps the Fee tab one component instead of a role-conditional pair.
   */
  editable: boolean;
  created_at: string | null;
  updated_at: string | null;
};

// Icon keys for content blocks are lucide slugs validated server-side against
// the generated catalog (spec 009) — the picker and the backend share
// backend/internal/event/iconkeys/icon_keys.txt, so no key list lives here.
