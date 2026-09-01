"use client";

/**
 * The browser's half of a post-write refresh
 * (frontend-architecture-refactor FR-005b-i).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The action names what it changed. This applies it. Neither half can do the
 * other's job.
 *
 * A server action executes on the server; the query cache is an object in the
 * browser. Nothing an action can call reaches it — `revalidatePath` invalidates
 * the framework's own cache, `router.refresh()` re-renders server components.
 * So the action returns `invalidates` and this consumes it, and that is the
 * whole mechanism.
 *
 * ── Why this is one function and not a line at each call site ────────────────
 *
 * FR-015c's rule against six copies applies here for a sharper reason than
 * tidiness. A key added to an action later is applied everywhere the moment it
 * is named — but only if every caller routes through here. A codebase where
 * some callers invalidate and others do not is worse than one where none do:
 * it works on whichever screen the author happened to test, and the screens
 * that do not are indistinguishable from screens with nothing to refresh.
 *
 * ── Why it takes a client rather than calling a hook ─────────────────────────
 *
 * Forms cannot use a hook here. FR-015b gives form state to React Hook Form and
 * forbids layering the action hook on top, so a form's write happens inside a
 * submit handler where hooks may not be called. `getQueryClient()` returns the
 * browser singleton — the same object `QueryProviders` hands to the tree — so
 * both shapes reach one cache without one of them needing a hook.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { ActionResult } from "@/lib/action-state";
import { getQueryClient } from "@/lib/query-client";

/**
 * Invalidates everything the result names, or does nothing.
 *
 * A failed write invalidates nothing on purpose: it changed nothing, and
 * discarding cached reads on a refusal would make every rejected form submission
 * refetch the screen behind it.
 *
 * Invalidation is fire-and-forget. `invalidateQueries` resolves when the refetch
 * settles, and awaiting that would hold a form's submitting state open for the
 * length of a network round trip after the write has already succeeded — the
 * button stays disabled while the screen is, visibly, already correct.
 */
export function applyInvalidations(result: ActionResult | null | undefined) {
  if (!result || result.status !== "success") return;
  if (!result.invalidates?.length) return;

  const client = getQueryClient();

  for (const queryKey of result.invalidates) {
    // Prefix matching is the default and is the point: an action names a family
    // like ["admin","events","list"], which reaches every page and filter of it
    // that this browser happens to hold.
    void client.invalidateQueries({ queryKey: [...queryKey] });
  }
}
