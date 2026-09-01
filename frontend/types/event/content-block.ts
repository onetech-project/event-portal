/**
 * The three CMS collections shown on an event's detail page.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

/** One activity content block (admin + guest reads share the shape). */
export type ActivityBlock = {
  id: string;
  title: string;
  description: string;
  icon: string | null;
  position: number;
};

/** One guest-star content block. */
export type GuestStarBlock = {
  id: string;
  name: string;
  position: number;
};

/** One guideline content block. */
export type GuidelineBlock = {
  id: string;
  description: string;
  icon: string | null;
  position: number;
};
