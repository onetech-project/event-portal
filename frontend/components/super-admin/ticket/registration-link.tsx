"use client";

import { Check, Copy } from "lucide-react";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";

/**
 * The address an invitation-only ticket type is claimed at, and a button that
 * copies it.
 *
 * Spec 022 FR-004 makes the admin list distinguish registration-only types from
 * purchasable ones; the badge does that. But a type nobody can reach is a type
 * nobody has — such a ticket is obtained ONLY through `/events/[slug]/register/[id]`
 * (FR-001a), an address that appears on no guest surface by construction, so the
 * only way it reaches an invitee is an admin handing it over. Before this the
 * admin had to assemble it from the event slug and a ticket type id shown
 * nowhere on the page. That is the one address FR-046's plural `events` segment
 * was chosen to keep a hand-written link from getting wrong, and hand-writing it
 * was still the only option.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ADDRESS IS SHOWN, NOT ONLY COPIED.
 *
 * `navigator.clipboard` is absent in an insecure context and refusable by
 * permission — the same constraint `GeneratedPasswordField` documents. A copy
 * button as the sole route to the link would leave the value unreachable in a
 * browser that says no, so the text is on screen and selectable by hand, and a
 * refused copy says so rather than failing silently.
 *
 * Nothing here is a secret. The link is unguessable-by-obscurity at best — the
 * registration endpoint re-applies every gate on submit (FR-024) — so showing
 * the address to an admin who can already edit the ticket type gives away
 * nothing the console did not already hold.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The origin arrives AFTER mount, deliberately. This renders on the server too,
 * where `window` does not exist; reading it during render would either throw or
 * make the hydration render disagree with the server's. So the first render is
 * the path alone — correct, just relative — and mounting promotes it to the
 * absolute URL an invitee can actually be sent.
 *
 * `useSyncExternalStore` rather than `useState` + `useEffect`, for the reason
 * `ThemeToggle` records: the effect version sets state synchronously on mount,
 * which `react-hooks` refuses as a cascading render. This is React's own answer
 * to "the server and the client disagree" — the server snapshot is the empty
 * origin, the client's is the real one, and nothing re-renders beyond the
 * hydration pass that was going to happen anyway.
 */
const subscribe = () => () => {};
function useOrigin(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );
}

export function RegistrationLink({
  slug,
  ticketTypeId,
}: Readonly<{ slug: string; ticketTypeId: string }>) {
  const path = `/events/${encodeURIComponent(slug)}/register/${encodeURIComponent(ticketTypeId)}`;
  const origin = useOrigin();
  const { copied, copy } = useCopyToClipboard();

  const url = `${origin}${path}`;

  return (
    <div className="mt-3 basis-full">
      <p className="text-xs font-medium text-muted-foreground">
        Registration link
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-input px-2 py-1.5 font-mono text-xs">
          {url}
        </code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Copy registration link"
          onClick={() => {
            // Read from `window` rather than the rendered value: a click cannot
            // land before mount, but nothing here enforces that, and a copy that
            // silently produced a relative path would be worse than one that
            // refused.
            void copy(`${window.location.origin}${path}`).then((ok) => {
              if (ok) {
                toast.success("Registration link copied", {
                  description: "Send it to the people you are inviting.",
                });
                return;
              }
              toast.error("Could not copy automatically", {
                description: "Select the link and copy it by hand.",
              });
            });
          }}
        >
          {copied ? (
            <Check aria-hidden className="size-3.5" />
          ) : (
            <Copy aria-hidden className="size-3.5" />
          )}
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        This ticket appears on no public page. Only someone given this link can
        register for it.
      </p>
    </div>
  );
}
