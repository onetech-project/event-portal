"use client";

import { ChevronRight, Lock, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { ChangePasswordForm } from "@/components/shared/change-password-form";
import { Card, CardContent } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The profile's right card: the state of this account's credential, and the one
 * control that changes it (design node `1603-3433`; spec 027 FR-224, FR-225).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * "CHANGE PASSWORD" IS A COLLAPSIBLE TRIGGER, NOT A LINK.
 *
 * The design draws it as a row with a chevron, which reads like navigation. It
 * is not: FR-225 requires the form to open IN PLACE, and the row must never
 * navigate. The chevron turns with the open state — a chevron that stays put
 * makes the row read as a link that failed.
 *
 * It replaced two standalone pages, `/admin/password` and
 * `/super-admin/password`, which are DELETED rather than kept (FR-227): two
 * addresses for one control is how the next reader fixes a bug on the page
 * nobody uses.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function PasswordSecurityCard({
  passwordChangedAt,
}: Readonly<{
  /** RFC3339, or null meaning NEVER CHANGED SINCE ISSUE — not unknown. */
  passwordChangedAt: string | null;
}>) {
  const [open, setOpen] = useState(false);

  return (
    <Card>
      <CardContent className="space-y-6">
        <div>
          <h2 className="text-lg font-semibold">Password &amp; Security</h2>
          <p className="text-sm text-muted-foreground">
            Manage your account protection
          </p>
        </div>

        <div className="flex gap-3 rounded-lg border border-border bg-muted/30 p-4">
          <span className="inline-flex items-center justify-center h-fit bg-indigo-500/20 p-2 rounded-full border border-indigo-500/50">
            <ShieldCheck
              aria-hidden
              className="size-5 shrink-0 text-indigo-500"
            />
          </span>
          <div>
            <p className="text-sm font-semibold">Account Password</p>
            <p className="text-sm text-muted-foreground">
              Ensure your password is secure to protect sensitive event data,
              tenant operations, and the visitor leaderboard.
            </p>
          </div>
        </div>

        <dl className="divide-y divide-border">
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-sm text-muted-foreground">Current password</dt>
            {/*
              Fixed dots. There is nothing to reveal: the API stores a bcrypt
              hash and no surface in this system can recover a password (FR-020).
              A reveal control here would imply one exists.
            */}
            <dd
              aria-label="hidden"
              className="text-sm font-medium tracking-widest"
            >
              ••••••••
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-sm text-muted-foreground">Last changed</dt>
            <dd className="text-sm font-medium">
              {/*
                "Never changed" is a FACT, not a blank (FR-226). It says the
                account still holds the password its creator generated and handed
                over (FR-043). `formatDate` would render "—" for null, which
                reads as missing data; and filling it from `created_at` would
                erase the signal while looking tidier.
              */}
              {passwordChangedAt
                ? formatDate(passwordChangedAt)
                : "Never changed"}
            </dd>
          </div>
        </dl>

        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger
            className={cn(
              "flex w-full items-center gap-3 rounded-lg cursor-pointer border border-indigo-500/50 bg-indigo-500/10 p-4 text-left text-indigo-500",
              "hover:bg-indigo-500/20 transition-colors",
            )}
          >
            <Lock aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 text-sm font-semibold">
              Change Password
            </span>
            <ChevronRight
              aria-hidden
              className={cn(
                "size-4 shrink-0 transition-transform",
                open && "rotate-90",
              )}
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-4">
            <ChangePasswordForm onDone={() => setOpen(false)} />
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  );
}
