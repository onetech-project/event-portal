"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * THE way out — for every surface that has one (clarified 2026-09-16).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT ASKS FIRST, AND THAT IS THE WHOLE REASON THIS EXISTS.
 *
 * Every one of these used to be a bare submit: one press of a small icon at the
 * top right and a cashier mid-transaction, or a gate keeper mid-queue, was back
 * at a sign-in screen with the till's state gone. The icon sits beside a theme
 * toggle at thumb height on a phone. A confirmation is the difference between a
 * mis-tap and an interruption somebody has to recover from in front of a
 * customer.
 *
 * One component rather than a dialog per shell: there are five surfaces with a
 * way out — the console, the Admin shell, three operator headers — plus the
 * visitor board, and "does ours ask?" must not be a per-screen answer.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE COPY IS THE CALLER'S, and that is not decoration. Staff genuinely sign in,
 * so theirs says so. The visitor board's identity is an ASSERTION — no password,
 * no proof of possession — and Constitution Principle XII forbids calling it a
 * login, a session or an account in any UI string, so its words are about the
 * DEVICE forgetting rather than a session ending. The icon is shared; the
 * sentence is not.
 */
export function SignOutButton({
  onConfirm,
  label,
  title,
  description,
  confirmLabel,
  pending = false,
  className,
}: Readonly<{
  /** What confirming does. The caller owns it: a POST here, local state there. */
  onConfirm: () => void;
  /** The button's accessible name — it has no visible text. */
  label: string;
  title: string;
  description: string;
  confirmLabel: string;
  pending?: boolean;
  className?: string;
}>) {
  const [asking, setAsking] = useState(false);

  return (
    <>
      <Button
        // NOT a submit. The form (where there is one) is submitted by the
        // dialog's confirmation, so the icon itself can never end a session on
        // its own — which is the point.
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        onClick={() => setAsking(true)}
        className={cn("text-muted-foreground hover:text-foreground", className)}
      >
        <LogOut aria-hidden className="size-4" />
      </Button>

      <ConfirmDestructiveDialog
        open={asking}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        pendingLabel="Please wait…"
        pending={pending}
        onConfirm={onConfirm}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
