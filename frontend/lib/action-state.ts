/**
 * What every server action returns to the form that called it
 * (frontend-architecture-refactor FR-016, FR-019).
 *
 * The form itself is owned by React Hook Form (FR-015) — values, validation
 * display, submitting state — so this carries only what the *server* learned:
 * whether the write happened, which fields it objected to, and what to say if it
 * refused for a reason the person can act on.
 *
 * Notably absent is any echo of the submitted values. Under a form-action
 * binding the action had to send them back or the form would clear itself; with
 * the library holding them, a rejected submission simply leaves them where they
 * are (FR-017). One less thing for twenty actions to remember.
 */

import type { InvalidatedKey } from "@/lib/query-key";

export type ActionStatus = "success" | "error";

export type ActionResult<TValues = Record<string, never>> = {
  status: ActionStatus;
  /**
   * Keyed by the submitted field name, so the form can hand each one straight to
   * the library's error API and a server-reported error renders exactly like a
   * client-reported one (FR-016).
   */
  fieldErrors?: Partial<Record<keyof TValues & string, string>>;
  /** The failure's own message, or a confirmation worth showing. */
  message?: string;
  /**
   * The API's numeric envelope code on a failure.
   *
   * Carried because callers branch on it rather than on message text — that is
   * the contract (FR-003), and it is what lets the terms dialog tell "the
   * document changed while you were reading it" from any other refusal, or the
   * checkout screen tell "you are already paying" from a real error.
   */
  code?: number;
  /**
   * The failure's detail payload, where the contract attaches one — a validation
   * field map, or the current QR payload on an already-started payment.
   */
  data?: unknown;
  /**
   * The keys and families this write affected (FR-005b-i).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE ACTION NAMES THEM; THE BROWSER APPLIES THEM. That split is not a
   * preference, it is the only arrangement available.
   *
   * An action runs on the server. The query cache is a browser object. Nothing
   * an action can call reaches it — `revalidatePath` invalidates the framework's
   * own cache, `router.refresh()` re-renders server components, and neither
   * touches a `QueryClient`. So the action supplies the one thing only it knows,
   * which is *what changed*, and `applyInvalidations` does the one thing only
   * the browser can do.
   *
   * Before this existed, a hydrated admin screen refreshed after a write only by
   * accident: re-rendering re-ran the page's prefetch and the hydration boundary
   * adopted entries whose timestamp was newer. Nothing asserted it, and it
   * reached only the keys that render happened to dehydrate — so an operator on
   * page 2 of a list kept looking at stale rows.
   *
   * Name a FAMILY (`queryFamilies.adminEvents`) for anything paged or filtered,
   * not an exact key: an action cannot know which query strings a browser has
   * cached. Naming an exact key refreshes one page and leaves the rest stale.
   * ───────────────────────────────────────────────────────────────────────────
   */
  invalidates?: readonly InvalidatedKey[];
};
