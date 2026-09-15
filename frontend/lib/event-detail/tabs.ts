/**
 * The event detail's tab set (spec 027 FR-230).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE LIST, TWO WORKSPACES. The Super Admin reaches these at
 * `/super-admin/events/[id]`, an event Admin at `/admin/event`, and the tabs,
 * their order and their gating are identical but for one entry.
 *
 * THE ORDER IS THE REQUIREMENT, not a layout preference — FR-230 fixes it, so a
 * later "tidy" reordering changes the spec rather than the CSS.
 *
 * AS IT STANDS, EVERY TAB IS HELD BY BOTH ROLES. `adminHolds` is kept anyway,
 * because the thing that differs between the workspaces is a HEADER CONTROL —
 * deleting the event (FR-229) — not a tab, and the next withheld tab should have
 * somewhere to be declared rather than being expressed as a condition sprinkled
 * through the nav.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Orders and attendees are deliberately NOT here. Both are standalone pages in
 * both workspaces (FR-231); they were tabs for part of one day and the decision
 * was reversed the same afternoon.
 */
export type EventTabId =
  "edit" | "content" | "social" | "tickets" | "packages" | "fees" | "others";

export type EventTab = {
  id: EventTabId;
  label: string;
  /**
   * False for a tab the event Admin does not hold. A withheld tab is ABSENT,
   * never disabled (FR-229): a disabled control advertises a capability the
   * role will never have, and needs its own explanation on a page every Admin
   * sees.
   *
   * This is presentation only. The API refuses the route independently
   * (FR-218), and rendering a link was never what granted access.
   */
  adminHolds: boolean;
};

export const EVENT_TABS: readonly EventTab[] = [
  { id: "edit", label: "Event details", adminHolds: true },
  { id: "content", label: "Terms", adminHolds: true },
  { id: "social", label: "Social media", adminHolds: true },
  /*
    ─────────────────────────────────────────────────────────────────────────
    TWO TABS, NOT ONE (spec 027 FR-256). `inventory` is retired.

    FR-230 merged ticket types and packages into one table with a Type column,
    on the reasoning that an organiser thinks in "what can someone buy" rather
    than in the two tables the schema keeps. That reading is given up: one list
    built from TWO endpoints could not filter, page or sort properly without a
    UNION, and each kind now gets a surface that can.

    A stale `?tab=inventory` link falls back to the default rather than erroring
    — `resolveEventTab` below is what makes that true, and this change is what
    makes it load-bearing rather than theoretical.
    ─────────────────────────────────────────────────────────────────────────
  */
  { id: "tickets", label: "Tickets", adminHolds: true },
  { id: "packages", label: "Packages", adminHolds: true },
  // HELD BY BOTH, and that is the second answer rather than the first. The Fee
  // tab was withheld from the Admin for part of 2026-09-11, on the grounds that
  // an organiser could delete the PPN line and keep selling. The two-scope model
  // (FR-228) removed that exposure instead of guarding it — PPN is a GLOBAL row
  // and is not theirs to delete — so the tab came back, with the global rows
  // read-only for EVERY role including the Super Admin.
  { id: "fees", label: "Fees", adminHolds: true },
  /*
    ─────────────────────────────────────────────────────────────────────────
    ONE TAB, NOT TWO (spec 027 FR-253). `brand` and `prefix` are retired.

    They were a tab each for one control each — a colour picker and a text
    field — and a tab whose whole content is one input is a tab that costs more
    to find than to use. The logo upload would have been a third.

    What they have in common is that they are the event's IDENTITY rather than
    its schedule or its contents, so they sit together under a name that admits
    it. Each still SAVES ON ITS OWN; combining the tabs did not combine the
    writes.

    A stale `?tab=brand` or `?tab=prefix` link falls back to the default rather
    than erroring — `resolveEventTab` below is what makes that true, and this
    change is what makes that fallback load-bearing rather than theoretical.
    ─────────────────────────────────────────────────────────────────────────
  */
  { id: "others", label: "Others", adminHolds: true },
] as const;

/** The tab a workspace opens on when the URL names none. */
export const DEFAULT_EVENT_TAB: EventTabId = "edit";

/**
 * Resolves `?tab=` to a tab this viewer actually holds.
 *
 * An unknown or withheld value falls back to the default rather than erroring:
 * a stale bookmark, or a link pasted by someone whose role differs, must land
 * somewhere usable instead of on a broken page.
 */
export function resolveEventTab(
  raw: string | string[] | undefined,
  opts: { isAdmin: boolean },
): EventTabId {
  const wanted = Array.isArray(raw) ? raw[0] : raw;
  const match = EVENT_TABS.find((tab) => tab.id === wanted);
  if (!match) return DEFAULT_EVENT_TAB;
  if (opts.isAdmin && !match.adminHolds) return DEFAULT_EVENT_TAB;
  return match.id;
}

/** The tabs this viewer sees, in FR-230's order. */
export function visibleEventTabs(opts: { isAdmin: boolean }): EventTab[] {
  return EVENT_TABS.filter((tab) => !opts.isAdmin || tab.adminHolds);
}
