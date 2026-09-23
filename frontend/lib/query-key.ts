/**
 * The one definition of what identifies a piece of cached data
 * (frontend-architecture-refactor FR-005b).
 *
 * A server action's post-write refresh and a client hook's cache entry have to
 * agree about this, and they are written in different files by different people
 * at different times. Two definitions that agree today are two definitions that
 * disagree eventually — and the symptom is a screen that shows stale data after
 * a successful write, with nothing failing anywhere.
 *
 * The set here is deliberately LARGER than the hooks that survive the refactor.
 * A hook only needs a key for data it reads; an action needs one for every piece
 * of data its write invalidates, including data no hook reads any more because
 * the page that used it is now server-rendered.
 */

/**
 * The admin child-collection route shape: `/super-admin/events/{id}/{kind}`.
 *
 * "social-media" (spec 024) joins the three content-block kinds because it is
 * the same shape end to end — same nesting, same 201-on-create, same 200-with-
 * null-data on update and delete — so the hooks serve it verbatim rather than
 * gaining a near-duplicate set.
 */
export type ContentBlockKind =
  "activities" | "guest-stars" | "guidelines" | "social-media";

/**
 * The families a write names, as distinct from the keys a read holds
 * (frontend-architecture-refactor FR-005b-i).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A paged admin list is keyed on the query string it was fetched with, so one
 * screen can hold `["admin","events","list","?page=2"]` while another holds
 * `?page=1&status=DRAFT`. **An action cannot know which of those a browser has
 * cached** — it knows only that it changed an event.
 *
 * So a write names the FAMILY and lets prefix matching reach every member.
 * `invalidateQueries` matches on prefix by default, so naming
 * `["admin","events","list"]` invalidates every page and every filter of it.
 *
 * The alternative — an action naming exact keys — refreshes whichever page the
 * author happened to have open and silently leaves the rest stale. It passes
 * every manual test, because nobody tests page 2.
 *
 * Each family below is the literal prefix of the key built from it, by
 * construction rather than by two spellings agreeing: `adminEvents(query)`
 * spreads `ADMIN_EVENTS`, so the two cannot drift.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const ADMIN_EVENTS = ["admin", "events", "list"] as const;
const ADMIN_FEES = ["admin", "fees", "list"] as const;
const ADMIN_ORDERS = ["admin", "orders", "list"] as const;
const ADMIN_ATTENDEES = ["admin", "attendees", "list"] as const;

/**
 * Named for a write to invalidate. A read never uses these — it needs the exact
 * key, which the functions in `queryKeys` build.
 */
export const queryFamilies = {
  adminEvents: ADMIN_EVENTS,
  adminFees: ADMIN_FEES,
  adminOrders: ADMIN_ORDERS,
  adminAttendees: ADMIN_ATTENDEES,
} as const;

export const queryKeys = {
  // --- Guest ---------------------------------------------------------------
  events: ["events"] as const,
  event: (slug: string) => ["events", slug] as const,
  eventTicketTypes: (slug: string) => ["events", slug, "ticket-types"] as const,
  eventPackages: (slug: string) => ["events", slug, "packages"] as const,
  eventTerms: (slug: string) => ["events", slug, "terms"] as const,
  eventSocialLinks: (slug: string) => ["events", slug, "social"] as const,
  eventBrand: (slug: string) => ["events", slug, "brand"] as const,
  registrationPrereqs: (slug: string, ticketTypeId: string) =>
    ["registration", slug, ticketTypeId] as const,
  ticket: (code: string) => ["tickets", code] as const,
  order: (orderNumber: string) => ["orders", orderNumber] as const,
  genders: ["genders"] as const,
  socialPlatforms: ["admin", "social-media"] as const,

  // --- Admin ---------------------------------------------------------------
  /**
   * A paged admin list is keyed on **the query string it is fetched with**
   * (frontend-architecture-refactor FR-005b, FR-005r-i).
   *
   * Not on an enumerated set of parameters, and the difference matters now that
   * these lists are hydrated: the key has to carry everything that changes the
   * answer, and the query string is that set by construction — it is what the
   * page actually sends. An enumerated key omits whatever filter is added next,
   * and the symptom is page 1's rows served as the answer to page 2, out of the
   * client cache, with the server never consulted. That reads as a working list.
   *
   * Build it with `buildListQuery` from `lib/admin/list-params.ts`, which is
   * also what builds the request, so the two cannot diverge.
   */
  adminEvents: (query: string) => [...ADMIN_EVENTS, query] as const,
  /**
   * The organisation pickers in the staff wizard and edit dialog (FR-198).
   *
   * Keyed on the query STRING, like `adminEvents` and for the same reason: the
   * key has to carry everything that changes the answer, and the query string is
   * that set by construction. It carries the search term AND the `event_id` a
   * Super Admin chose, so two events' options can never share a cache entry.
   */
  adminTenantOptions: (query: string) =>
    ["admin", "tenants", "options", query] as const,
  adminBoothOptions: (query: string) =>
    ["admin", "booths", "options", query] as const,
  /** The whole catalogue in selector form — not a page, so it has no paging key. */
  adminEventOptions: ["admin", "events", "options"] as const,
  /**
   * The Attendance Overview's Scanner options (spec 027 FR-268).
   *
   * KEYED ON THE SCOPE as well as the search: the Admin's copy is their own
   * event and the Super Admin's is whichever event is filtered, so one cache
   * entry serving both would offer an operator the wrong event's keepers.
   */
  adminScannerOptions: (scope: string, eventId: string) =>
    ["admin", "attendees", "scanners", scope, eventId] as const,
  adminEvent: (id: string) => ["admin", "events", id] as const,
  adminTicketTypes: (eventId: string) =>
    ["admin", "ticket-types", eventId] as const,
  adminPackages: (eventId: string) => ["admin", "packages", eventId] as const,
  adminFees: (query: string) => [...ADMIN_FEES, query] as const,
  adminOrders: (query: string) => [...ADMIN_ORDERS, query] as const,
  adminAttendees: (query: string) => [...ADMIN_ATTENDEES, query] as const,
  adminOrderNotifications: (orderId: string) =>
    ["admin", "payment", orderId, "notifications"] as const,
  adminOrderHolds: (orderId: string) =>
    ["admin", "payment", orderId, "holds"] as const,

  /**
   * The two admin keys that were never members of this map.
   *
   * Both were spelled out at their call sites — `[...adminEvent(id), "terms"]`
   * and `[...adminEvent(id), "content", kind]` — in four places between the read
   * and the invalidation. That is exactly the divergence this module exists to
   * prevent, and it is the kind that survives review because each spelling is
   * individually correct.
   */
  adminEventTerms: (eventId: string) =>
    ["admin", "events", eventId, "terms"] as const,
  adminEventContent: (eventId: string, kind: ContentBlockKind) =>
    ["admin", "events", eventId, "content", kind] as const,

  // --- Visitor leaderboard (spec 029) --------------------------------------
  /**
   * The recognised visitor's own standing, per event.
   *
   * Keyed by EVENT ID rather than slug, like the visitor cookie it is read
   * with: two events' identities are independent, and a custom slug edited
   * mid-event must not orphan a cache entry.
   *
   * Re-read only when a stream frame says this visitor's own entry changed
   * (research R9) — rank and gaps are derived from the board's entries, which
   * arrive with every frame.
   */
  visitorStanding: (eventId: string) => ["visitor-standing", eventId] as const,
};

/**
 * A key or family an action names as affected (FR-005b-i).
 *
 * Deliberately narrow: an action returns members of `queryKeys` or
 * `queryFamilies`, never a hand-written array. The whole point of this module is
 * that a write and a read cannot disagree about what identifies a piece of data,
 * and an action free to invent its own key reopens exactly that.
 */
export type InvalidatedKey = readonly (string | number)[];
