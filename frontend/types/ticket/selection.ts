/**
 * What a guest has chosen, and whether it can still be bought.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

import type { PackageSummary } from "@/types/ticket/package";
import type { TicketTypeSummary } from "@/types/ticket/ticket-type";

/** One selected line. Exactly one id is set, mirroring the server's XOR. */
export type CheckoutItemInput = (
  | { ticket_type_id: string; package_id?: never }
  | { ticket_type_id?: never; package_id: string }
) & { quantity: number };

/**
 * One row of the booking list. Discriminated so the list can badge bundles and
 * read the right availability ceiling without inspecting shape.
 */
export type SelectableItem =
  | { kind: "ticket"; id: string; ticket: TicketTypeSummary }
  | { kind: "package"; id: string; pkg: PackageSummary };

/** One line of the running Selected Ticket summary. */
export type SelectionLine = {
  kind: "ticket" | "package";
  id: string;
  name: string;
  /** Money as decimal string. */
  unitPrice: string;
  quantity: number;
};

/**
 * One refusal from POST /ticket/availability, addressed to the line that caused
 * it. `item_index` is null for an order-level reason — today only
 * `TERMS_MISSING`, which is a property of the event, not of any one line.
 *
 * `code` is the server's STABLE STRING code, not the numeric envelope code:
 * the numeric registry renders TICKET_TYPE_NOT_ON_SALE, PACKAGE_NOT_ON_SALE and
 * VALIDATION_ERROR all as 400001, so branching on numbers here could not tell
 * those apart.
 */
export type AvailabilityReason = {
  item_index: number | null;
  ticket_type_id: string | null;
  package_id: string | null;
  code: string;
  message: string;
};

/**
 * POST /ticket/availability 200 data — whether the selection can be bought
 * right now, asked before the Terms & Conditions gate opens.
 *
 * Advisory: it reserves nothing, and `available: true` is already a statement
 * about the past by the time this arrives. Booking stays the only authority.
 * A refusal is still a 200 — the question was well formed and correctly
 * answered — so it never surfaces as an ApiError.
 */
export type AvailabilityDecision = {
  available: boolean;
  reasons: AvailabilityReason[];
};
