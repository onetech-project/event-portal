"use client";

import { Check, Copy, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";

/**
 * The control itself, without a label wrapper — the readonly value, the reroll,
 * the copy and FR-210's warning (spec 027 FR-196).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LIFTED OUT SO THE PROFILE PAGE CAN REUSE IT RATHER THAN FORK IT (FR-225).
 *
 * FR-225 calls the profile's change-password collapsible "FR-196's mechanism,
 * now its third caller". The mechanism is this; what did not fit is the wrapper.
 * `WizardField` draws the CREATE WIZARD's label treatment — small, uppercase,
 * letter-spaced — and deliberately differs from `Field`, which the rest of the
 * console uses. Reusing the whole component on a profile page would import a
 * dialog's typography into a settings screen.
 *
 * So the label wrapper is the caller's and the control is shared. A second copy
 * of the reroll-and-copy row is how the two would drift on the one sentence
 * that must not: FR-210's warning below.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function GeneratedPasswordControl({
  password,
  onReroll,
  onTaken,
}: Readonly<{
  password: string;
  onReroll: () => void;
  /** Fired once the password has been taken, successfully copied or not. */
  onTaken: () => void;
}>) {
  const { copied, copy, reset } = useCopyToClipboard();

  return (
    <>
      <div className="flex items-center gap-2 rounded-md border border-input px-3 py-2 bg-background">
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
        <Button
          type="button"
          aria-label="Copy password"
          className="text-muted-foreground hover:text-foreground"
          variant="ghost"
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
            <span className="flex items-center gap-1">
              <Copy aria-hidden className="size-4" /> Copy
            </span>
          )}
        </Button>
      </div>
      {/*
        THE WARNING, not a caption (design node 1439-3886, FR-210). It reads in
        `destructive` because it is the only place the reader is told the
        password is unrecoverable — until 2026-09-09 that sentence lived on a
        screen shown AFTER the account was written, where it reported a fact
        nobody could still act on.

        It also carries the gate's reason. The neutral caption this replaces
        appended " Copy it to continue." while the step was locked, and removing
        the caption without folding that in would leave a disabled Next button
        explaining nothing. One sentence does both jobs: it says to copy, and it
        says why copying is the last chance.
      */}
      <p className="pt-1 text-xs text-destructive">
        Warning: Ensure you copy this password. It will not be shown again.
      </p>
    </>
  );
}
