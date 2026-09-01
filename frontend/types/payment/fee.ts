/**
 * The fee master list.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

/** One fee master row on the admin panel (GET /admin/fees). */
export type FeeAdminView = {
  id: string;
  name: string;
  /** PERCENT applies value% of the subtotal; FIXED is a flat rupiah amount. */
  fee_type: "PERCENT" | "FIXED";
  /** Decimal string, e.g. "11.00" (percent) or "1200.00" (fixed). */
  value: string;
  position: number;
  is_active: boolean;
  created_at: string | null;
  updated_at: string | null;
};

// Icon keys for content blocks are lucide slugs validated server-side against
// the generated catalog (spec 009) — the picker and the backend share
// backend/internal/event/iconkeys/icon_keys.txt, so no key list lives here.
