/**
 * What an unlabelled filter control answers to (FR-183).
 *
 * `label` is optional on both `SearchParamSelect` and `SearchParamInput`, and
 * neither may end up anonymous — a control that shows a value but never says
 * what it filters leaves a screen-reader user knowing the setting and not the
 * question. The parameter it owns already names the axis: `status` → "Status",
 * `event_id` → "Event", `visitor_email` → "Visitor email".
 *
 * The `_id` is dropped because the control filters by EVENT; the id is how, not
 * what.
 *
 * A select uses this as its fallback. A search box uses its PLACEHOLDER first
 * and reaches this only when it has none — every search box in the console owns
 * `query`, so this rule alone would call three different boxes "Query".
 */
export function accessibleName(name: string) {
  const words = name.replace(/_id$/, "").replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
