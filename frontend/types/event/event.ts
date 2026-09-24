/**
 * An event, as the guest list, the guest detail page and the admin editor see it.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

import type {
  ActivityBlock,
  GuestStarBlock,
  GuidelineBlock,
} from "@/types/event/content-block";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

export type EventSummary = {
  id: string;
  name: string;
  slug: string;
  venue: string;
  address: string;
  start_date: string;
  end_date: string;
  /**
   * The banner to show: a signed link to the uploaded banner, else the stored
   * URL, else null (spec 032 FR-021). A signed link expires, so nothing may
   * cache a render carrying it (FR-017).
   */
  banner_url: string | null;
};

/**
 * What the guest chrome needs to draw one event's mark (spec 031 FR-008a).
 *
 * The slice `GET /api/events/[slug]/brand` returns. The NAME travels with the
 * address because FR-007's fallback renders it beside the icon when there is no
 * logo — a payload carrying only the address would leave that unrenderable.
 */
export type EventBrand = {
  name: string;
  logo_url: string | null;
};

/**
 * Content-only detail (clarification 2026-08-05): ticket and package data live
 * behind GET /ticket/:event_id and GET /packages/:event_id, fetched only on
 * the ticket selection page. description carries sanitized HTML.
 */
export type EventDetail = EventSummary & {
  description: string | null;
  /**
   * The event's own brand logo, or null (spec 031 FR-001).
   *
   * Null is an ANSWER, not an error: an event with no logo, a store switched
   * off and a store that could not answer all collapse to it, so a consumer has
   * one case. Every event-scoped surface renders the icon-and-name mark for it
   * (FR-007) rather than an empty box.
   *
   * On EventDetail and NOT on EventSummary, deliberately — FR-005 keeps the
   * event listing on the platform mark.
   */
  logo_url: string | null;
  /** Expected visitor count, rendered as "{count}+ Visitors"; null hides it. */
  scale: number | null;
  /** CMS content blocks, position-ordered; always arrays, never null. */
  activities: ActivityBlock[];
  guest_stars: GuestStarBlock[];
  guidelines: GuidelineBlock[];
  /**
   * The event's own social channels (spec 024), each already resolved to its
   * platform's name and icon server-side — no guest surface fetches the platform
   * master. Ordered by the master list's own order, so every event presents its
   * channels consistently rather than in save order.
   *
   * Always an array, never null. The footer maps over it without a guard, and an
   * empty array is what renders NO social row at all (FR-022).
   */
  social_links: EventSocialLink[];
  /** False disables Buy Ticket — the event has no authored T&C yet. */
  has_terms: boolean;
};

/** One event's presence on one platform (spec 024). */
export type EventSocialLink = {
  id: string;
  platform_id: number;
  platform_name: string;
  /** Catalog-qualified icon value; a bare key means lucide. */
  icon: string;
  url: string;
  /**
   * The account's handle WITHOUT its '@', or "" (spec 029 FR-080). A footer
   * mark needs only a URL, so most links carry none.
   */
  username: string;
  /**
   * Whether the visitor leaderboard's mission asks people to follow THIS
   * account. At most one link per event may carry it, and the database is what
   * enforces that — a second one is refused with a 409.
   */
  leaderboard: boolean;
};

/**
 * One row of the shared platform master.
 *
 * `is_active` is admin-facing only. The management screen needs retired rows so
 * they can be restored; the authoring dropdown filters them out. Guests never
 * see this shape — a link's platform name and icon are copied onto
 * EventSocialLink server-side.
 */
export type SocialPlatform = {
  id: number;
  name: string;
  icon: string;
  is_active: boolean;
};

/** The current Terms & Conditions document shown by the booking dialog. */
export type EventTerms = {
  id: string;
  /** Sanitized HTML authored in the admin CMS. */
  content: string;
  updated_at: string | null;
};

export type EventAdminView = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  venue: string;
  address: string;
  start_date: string;
  end_date: string;
  /**
   * The raw `events.banner_url` column: a URL an operator typed, or null. It
   * never holds a signed link — an uploaded banner reaches the console through
   * the brand route instead (spec 032 FR-021b), and saving a signed link here
   * would store one that expires in a week.
   */
  banner_url: string | null;
  status: "DRAFT" | "PUBLISHED" | "COMPLETED";
  /** Expected visitor count for the detail info bar. */
  scale: number | null;
  /**
   * The event's own colour, or null for "the design system's palette" — a state
   * that has to stay expressible (FR-057).
   *
   * READ-ONLY here. It is written through the brand routes, never by the event
   * editor: that form saves name, dates and status together, and a colour
   * folded into it would repaint every workspace at the event on a save of
   * something else.
   */
  brand_primary_color: string | null;
  created_at: string | null;
  updated_at: string | null;
};

export type EventAdminDetail = EventAdminView & {
  ticket_types: TicketTypeAdminView[];
};

/**
 * An event reduced to what a filter dropdown needs.
 *
 * Deliberately its own read rather than a projection of the paginated admin
 * event list: a filter that could only name the first page of events would be a
 * filter that quietly lies (spec 021 research R6).
 */
export type EventOption = {
  id: string;
  name: string;
};

/**
 * The Super Admin event table's uncached numbers (spec 027 FR-232, FR-233).
 *
 * Read separately from the event list, which is CACHED. Remaining quota moves
 * on every booking and the status counts move on every publish — folding either
 * into the cached payload would attach Principle VII's invalidation duty to a
 * cache that exists because events rarely change.
 */
export type EventTableStats = {
  /**
   * Keyed by event id. An event ABSENT from this map has no ticket types, which
   * is a different state from a quota of zero.
   *
   * The figure is REMAINING quota — the live counter checkout decrements —
   * never an original allocation.
   */
  remaining_quota: Record<string, number>;
  /** Keyed by the STORED status: DRAFT, PUBLISHED, COMPLETED. */
  status_counts: Record<string, number>;
};
