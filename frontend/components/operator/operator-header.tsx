import { LogOut } from "lucide-react";

import { type WorkspacePrefix } from "@/lib/staff/workspace";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { logout } from "@/services/login/logout";
import { Button } from "@/components/ui/button";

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
  workspace,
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
  /**
   * Which workspace this bar belongs to, so signing out returns to the RIGHT
   * sign-in screen.
   *
   * Passed rather than derived: this is a server component with no pathname,
   * and the layout that renders it knows its own prefix as a literal. Reading
   * the workspace cookie instead would mean racing `endSession`, which deletes
   * it — see `logout`.
   */
  workspace: WorkspacePrefix;
}>) {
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

        <form action={logout.bind(null, workspace)}>
          <Button
            type="submit"
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground"
          >
            <LogOut aria-hidden className="size-4" />
            <span className="sr-only">Sign out</span>
          </Button>
        </form>
      </div>
    </header>
  );
}
