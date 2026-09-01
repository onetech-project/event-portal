/**
 * A package (bundle). It owns no inventory — what it can sell is derived from its constituents' remaining quota.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

import type { SoldBucket } from "@/types/ticket/ticket-type";

export type PackageComponentSummary = {
  ticket_type_id: string;
  ticket_type_name: string;
  quantity_per_unit: number;
};

export type PackageSummary = {
  id: string;
  name: string;
  description: string | null;
  /** Money as decimal string, e.g. "50000.00". */
  price: string;
  sales_start: string;
  sales_end: string;
  /** Derived at read time from constituent quota — never cached. */
  available_units: number;
  /** All gates folded: status active, sales window open, availability > 0. */
  purchasable: boolean;
  components: PackageComponentSummary[];
};

/**
 * The administrator's view of a package.
 *
 * It has no quota field, deliberately: a package owns no inventory, and
 * `available_units` is derived from its constituents on every read.
 */
export type PackageAdminView = {
  id: string;
  event_id: string;
  name: string;
  description: string | null;
  price: string;
  sales_start: string;
  sales_end: string;
  /**
   * Availability as a two-state flag (spec 011 FR-029), replacing the
   * ACTIVE|INACTIVE string. The order status deliberately went the other way and
   * keeps its name on the wire — its names come from a master list that has to
   * round-trip, which a package's flag does not.
   */
  is_active: boolean;
  components: PackageComponentSummary[];
  /** Derived, read-only. Whole sets the constituents can still cover. */
  available_units: number;
  /** Derived from order lines, never stored. Same buckets as a ticket type. */
  sold_by_status: SoldBucket[];
  created_at: string | null;
  updated_at: string | null;
};
