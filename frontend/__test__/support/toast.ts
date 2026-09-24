import type { Page } from "@playwright/test";

/**
 * Where an action's feedback lands: a toast (spec 026 FR-016b, amended
 * 2026-09-24).
 *
 * Every refusal and confirmation used to render INSIDE the form, dialog, card or
 * table row that was submitted, and scenarios read it there with
 * `getByRole("alert")`. That made each one a layout shift, so they are toasts
 * now — portalled to `<body>`, outside every dialog and form, which is why a
 * locator scoped to the dialog finds nothing.
 *
 * Field errors placed on an input are NOT toasts and are still read from their
 * label.
 *
 * Dismissed toasts linger in the DOM while they animate out, hence the
 * `data-removed` exclusion — the same locator `gate-keeper.spec.ts` and
 * `point-settings.spec.ts` grew on their own. A toast's title and description
 * are SIBLING elements, so match on the toast and assert each half against it
 * rather than expecting one text node to hold the whole sentence pair.
 */
export function toasts(page: Page) {
  return page.locator('[data-sonner-toast]:not([data-removed="true"])');
}

/** The live toast whose text includes `text`. */
export function toastWith(page: Page, text: string | RegExp) {
  return toasts(page).filter({ hasText: text });
}
