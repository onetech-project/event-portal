"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/**
 * The one moment a credential is visible (FR-045, FR-125).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS IS SHOWN ONCE AND THE SCREEN MUST SAY SO.
 *
 * The password is not stored in plaintext, not logged, and not retrievable —
 * only replaceable. An admin who closes this panel without writing it down has
 * to issue a reset, which produces a DIFFERENT password and signs the user out
 * of every session.
 *
 * So the warning is not decoration: without it an admin reasonably assumes they
 * can come back for it, and the first time they cannot is with a new employee
 * standing in front of them.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Dismissing is deliberately explicit — a panel that vanished on the next
 * render would take the credential with it before it had been read.
 */
export function IssuedCredential({
  username,
  password,
  displayName,
  onDismiss,
}: Readonly<{
  username: string;
  password: string;
  displayName?: string;
  onDismiss: () => void;
}>) {
  const [acknowledged, setAcknowledged] = useState(false);

  return (
    <Card>
      <CardContent className="space-y-4">
        <div>
          <p className="font-medium">
            {displayName
              ? `${displayName}'s sign-in details`
              : "Sign-in details"}
          </p>
          <p className="text-sm text-muted-foreground">
            Hand these over in person. They are shown once and cannot be looked
            up again — only replaced.
          </p>
        </div>

        <dl className="space-y-2 rounded-md border bg-muted/40 p-3">
          <div>
            <dt className="text-xs text-muted-foreground">Username</dt>
            <dd className="font-mono">{username}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Password</dt>
            <dd className="font-mono text-lg tracking-wide">{password}</dd>
          </div>
        </dl>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          I have written these down
        </label>

        {/*
          Gated on the acknowledgement rather than dismissible immediately. It
          is the cheapest possible guard against the one irreversible mistake
          this screen allows, and it costs a click.
        */}
        <Button type="button" onClick={onDismiss} disabled={!acknowledged}>
          Done
        </Button>
      </CardContent>
    </Card>
  );
}
