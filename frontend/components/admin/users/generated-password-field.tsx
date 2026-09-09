"use client";

import { Check, Copy, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";

import { WizardField } from "./wizard-field";

/**
 * The create wizard's Account Settings step (design node 1439-3886; spec 027
 * FR-045 as revised 2026-09-08).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * READONLY, WITH TWO CONTROLS: REROLL AND COPY.
 *
 * The credential is SYSTEM-generated and shown before the account exists. The
 * creator never types it — there is no editable field here — which is the half
 * of FR-045 that survived the reversal from "issued by the server and disclosed
 * once after creation".
 *
 * COPYING IS WHAT UNLOCKS THE STEP. The password is shown once and is not
 * recoverable, so advancing without taking it creates an account nobody can sign
 * into: recoverable only by a reset, which is a different password and a second
 * conversation with the person waiting for it.
 *
 * A REFUSED clipboard unlocks anyway, and says so. `navigator.clipboard` is
 * absent in an insecure context and refusable by permission, and this is the
 * only step of the only screen that creates a staff account — blocking on it
 * would make the console unusable in a browser that says no. The value is on
 * screen and can be selected by hand. The gate is against walking PAST the
 * password without noticing, not against a hostile operator; nothing here is a
 * security control and treating it as one would trade a real dead end for an
 * imagined threat.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * REROLLING RE-LOCKS, which the caller does by clearing `taken`: copying one
 * password and then generating another would hand over a credential the account
 * does not have — the same failure, arrived at from the other direction.
 */
export function GeneratedPasswordField({
  password,
  taken,
  error,
  onReroll,
  onTaken,
}: Readonly<{
  password: string;
  /** Whether the admin has been given it — see `onTaken` for what counts. */
  taken: boolean;
  error?: string;
  onReroll: () => void;
  /** Fired once the password has been taken, successfully copied or not. */
  onTaken: () => void;
}>) {
  const { copied, copy, reset } = useCopyToClipboard();

  return (
    <WizardField label="System generated password" error={error} group>
      <div className="flex items-center gap-2 rounded-md border border-input px-3 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-sm">
          {password || "Loading…"}
        </span>
        <button
          type="button"
          aria-label="Generate a different password"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => {
            reset();
            onReroll();
          }}
        >
          <RefreshCw aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          aria-label="Copy password"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => {
            void copy(password).then((ok) => {
              onTaken();
              if (ok) {
                toast.success("Password copied", {
                  description: "Hand it over — it will not be shown again.",
                });
                return;
              }
              toast.error("Could not copy automatically", {
                description:
                  "Select the password above and copy it by hand before continuing.",
              });
            });
          }}
        >
          {copied ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
        </button>
      </div>
      <p className="pt-1 text-xs text-muted-foreground">
        A secure password has been generated for this user.
        {taken ? null : " Copy it to continue."}
      </p>
    </WizardField>
  );
}
