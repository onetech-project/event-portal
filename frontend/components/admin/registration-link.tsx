"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useCallback, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

/**
 * `true` once this is running in the browser.
 *
 * The origin cannot be read during render: this component is reached through a
 * server render too, where `window` does not exist, and a value read at render
 * time would either throw there or make the hydration render disagree with the
 * server's markup.
 *
 * `useSyncExternalStore` rather than `useState` + `useEffect` because it is
 * React's own answer to "the server and the client disagree" — the server
 * snapshot is the empty string, the client's is the real origin, and nothing
 * re-renders beyond the hydration pass that was going to happen anyway. The
 * effect version sets state synchronously on mount, which renders this twice.
 */
const subscribe = () => () => {};
function useOrigin(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );
}

/**
 * The address an invitation-only ticket type is claimed at, and a button that
 * copies it.
 *
 * Spec 022 FR-004 makes the admin list distinguish registration-only types from
 * purchasable ones, and the "Invitation only" badge does that. But a type nobody
 * can reach is a type nobody has: such a ticket is obtained ONLY through
 * `/events/[slug]/register/[id]`, an address FR-006 keeps off every guest
 * surface by construction. So this console is the only place it can come from,
 * and until now an admin had to assemble it by hand from the event slug and a
 * ticket type id displayed nowhere on the page.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ADDRESS IS SHOWN, NOT ONLY COPIED.
 *
 * `navigator.clipboard` is absent in an insecure context and refusable by
 * permission. A copy button as the only route to the value would leave the link
 * unreachable in a browser that says no — so the text is on screen and can be
 * selected by hand, and a refusal says so rather than looking like a copy that
 * worked.
 *
 * Nothing here is a secret. The registration endpoint re-applies every gate on
 * submit, so showing the address to an admin who can already edit the ticket
 * type discloses nothing the console did not already hold.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function RegistrationLink({
  slug,
  ticketTypeId,
}: Readonly<{ slug: string; ticketTypeId: string }>) {
  const path = `/events/${encodeURIComponent(slug)}/register/${encodeURIComponent(ticketTypeId)}`;
  const origin = useOrigin();
  const [state, setState] = useState<"idle" | "copied" | "refused">("idle");

  const url = `${origin}${path}`;

  /**
   * Never rejects, and that is deliberate. `navigator.clipboard?.writeText(v)`
   * on an ABSENT clipboard yields `undefined`, so calling `.then()` on it throws
   * a TypeError in exactly the insecure contexts the optional chain was meant to
   * protect against. Both refusals — absent and denied — land on one branch.
   */
  const copy = useCallback(async () => {
    // Read the origin from `window` rather than from the rendered value: a click
    // cannot land before mount, but nothing here enforces that, and silently
    // copying a relative path would be worse than refusing.
    const value = `${window.location.origin}${path}`;
    try {
      const written = navigator.clipboard?.writeText(value);
      if (!written) {
        setState("refused");
        return;
      }
      await written;
      setState("copied");
    } catch {
      setState("refused");
    }
  }, [path]);

  return (
    <div className="mt-3 basis-full">
      <p className="text-xs font-medium text-muted-foreground">Registration link</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-input px-2 py-1.5 font-mono text-xs">
          {url}
        </code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Copy registration link"
          onClick={() => void copy()}
        >
          {state === "copied" ? (
            <CheckIcon aria-hidden className="size-3.5" />
          ) : (
            <CopyIcon aria-hidden className="size-3.5" />
          )}
          {state === "copied" ? "Copied" : "Copy link"}
        </Button>
      </div>
      {/* `role="status"` so the outcome is announced rather than only shown:
          the control it describes is a button whose visible effect is a changed
          icon, which a screen reader user would otherwise never learn about. */}
      <p role="status" className="mt-1 text-xs text-muted-foreground">
        {state === "refused"
          ? "Could not copy automatically — select the link above and copy it by hand."
          : "This ticket appears on no public page. Only someone given this link can register for it."}
      </p>
    </div>
  );
}
