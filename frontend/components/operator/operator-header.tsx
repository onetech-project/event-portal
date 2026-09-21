"use client";

import { useRef } from "react";

import { ThemeToggle } from "@/components/layout/theme-toggle";
import { SignOutButton } from "@/components/shared/sign-out-button";
import { logout } from "@/services/login/logout";
import { useStaffWorkspacePrefix } from "@/hooks/useStaffWorkspacePrefix";

/**
 * The bar every operator workspace wears (spec 027 FR-149).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT NAMES THE ORGANISATION, NOT THE PERSON.
 *
 * "Booth Vape Saber", not the game master's own name — because an operator acts
 * AS their booth or tenant, and what a visitor is owed points by is the
 * organisation. The person is still carried on the session and still attributed
 * on every ledger entry; it simply is not what this bar is for.
 *
 * The name arrives on the session (`organisation_name`), resolved by the same
 * query every authenticated request already runs.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A server component: it renders a string and a form, and neither needs the
 * browser.
 */
export function OperatorHeader({
  icon,
  organisation,
  role,
}: Readonly<{
  /**
   * The icon to the left of the name. Required, and different per workspace —
   * a store for the till, a gamepad for the booth, a shield for the gate. It is
   * the only thing distinguishing three otherwise identical bars at a glance,
   * which is why there is no default to fall back to.
   */
  icon: React.ReactNode;
  /** The tenant or booth. Falls back to the role when there is none. */
  organisation: string | null;
  /** The small caps line beneath, e.g. "TENANT CASHIER AREA". */
  role: string;
}>) {
  /*
    Which workspace this bar belongs to, so signing out returns to the RIGHT
    sign-in screen.

    From the ADDRESS since spec 030 (FR-036). It was a literal passed by each
    layout, and the note here used to say deriving it was impossible — true of
    the workspace COOKIE, which `logout` deletes through `endSession`, so
    reading it would race our own teardown. The pathname has no such problem: it
    is known before the action runs and nothing deletes it.
  */
  const workspace = useStaffWorkspacePrefix();
  /*
    THE FORM STAYS, and the dialog submits it: a server action invoked from a
    form is the POST the framework's origin check covers, which is what this
    header has always relied on (see `logout`).
  */
  const signOutForm = useRef<HTMLFormElement>(null);

  return (
    <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-8 items-center justify-center rounded-sm bg-primary/10 border border-primary/50 text-primary"
        >
          {icon}
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-sm font-bold text-foreground">
            {organisation ?? role}
          </span>
          <span className="text-[10px] font-medium uppercase tracking-[0.6px] text-muted-foreground">
            {role}
          </span>
        </span>
      </div>

      {/*
        The theme switch sits beside sign-out, in that order: the destructive
        control stays at the edge where it has always been, so adding a second
        button does not move the one an operator reaches for without looking.
      */}
      <div className="flex items-center gap-1">
        <ThemeToggle />

        {/*
          THE DIALOG SUBMITS THE FORM (clarified 2026-09-16). This icon sits at
          thumb height beside the theme toggle, and a cashier mid-transaction
          who caught it was back at a sign-in screen with the till's state gone.
        */}
        <form ref={signOutForm} action={logout.bind(null, workspace)}>
          <SignOutButton
            label="Sign out"
            title="Sign out?"
            description="You will be returned to the sign-in screen."
            confirmLabel="Yes, sign out"
            onConfirm={() => signOutForm.current?.requestSubmit()}
          />
        </form>
      </div>
    </header>
  );
}
