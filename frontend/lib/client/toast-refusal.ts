import { toast } from "sonner";

/**
 * Says a refusal in a toast (spec 026 FR-016b, amended 2026-09-24).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY ACTION'S FEEDBACK IS A TOAST, NEVER A BLOCK RENDERED INTO THE PAGE.
 *
 * Refusals used to render as an alert inside the form, dialog or row that was
 * submitted. That made every refusal a LAYOUT SHIFT: a row-action's alert pushed
 * the table's next row down under the pointer, a card's pushed its own list, and
 * a dialog grew under the reader's eyes. A toast sits above the page and moves
 * nothing.
 *
 * It is still seen over an open dialog, which is what the in-form alert was
 * protecting: the Toaster outranks every overlay, and Base UI exempts `aria-live`
 * regions — Sonner's is one — from the `aria-hidden` a modal dialog lays over the
 * rest of the page, so it is announced as well as shown. And pressing it does not
 * close the dialog: a modal dismisses only on a press of its own backdrop.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The first sentence is the title and the rest its description — the same order
 * `splitFormErrors` returns them in, where the refusal's own message leads as
 * the heading the specific sentences explain. A caller that can name WHAT
 * failed passes a `title` ("Sale not recorded"), and then every sentence is the
 * description.
 *
 * `id` makes it ONE toast per caller: a second refusal replaces the first rather
 * than stacking beneath it, and the caller can dismiss it by the same name.
 *
 * Returns the toast's id, or `null` when there was nothing to say.
 */
export function toastRefusal(
  sentences: readonly string[],
  options: { id?: string | number; title?: string } = {},
): string | number | null {
  if (sentences.length === 0) return null;
  if (options.title) {
    return toast.error(options.title, {
      id: options.id,
      description: sentences.join(" "),
    });
  }

  const [first, ...rest] = sentences;
  return toast.error(first, {
    id: options.id,
    // Explicitly `undefined` when there is nothing more: an update of an
    // existing toast merges onto it, and an absent key would keep the last
    // refusal's description under this one's title.
    description: rest.length > 0 ? rest.join(" ") : undefined,
  });
}
