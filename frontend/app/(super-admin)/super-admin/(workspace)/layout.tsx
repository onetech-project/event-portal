import { type ReactNode } from "react";

import { ConsoleShell } from "@/components/super-admin/admin/console-shell";

/**
 * The admin chrome.
 *
 * A server component, and notably no longer a guard (frontend-architecture-refactor FR-007). The
 * client guard that used to live here — read the session after mount, hold a
 * "loading" state through the server and hydration renders, redirect from an
 * effect — is the gatekeeper's job now, decided before this component is built
 * at all.
 *
 * That is the point of the move rather than a tidy-up. The old arrangement had
 * to render *something* while it worked out whether it was allowed to, which is
 * why a signed-out visitor saw a spinner where the admin console should be.
 * A redirect issued before render carries no admin markup whatsoever.
 *
 * Spec 027 replaced the horizontal nav with the shared sidebar shell every staff
 * workspace wears (FR-133), and this workspace now wears exactly the arrangement
 * `/admin` does — the same shell, differing only in where its links point.
 *
 * ## Why the `(workspace)` group exists
 *
 * `/super-admin/login` is the one route under `/super-admin` that is NOT behind
 * a session, and it used to be excluded by comparing the pathname inside the
 * chrome — which is what forced that chrome to be a client component. The group
 * is the structural version of the check: the login route sits OUTSIDE it, so
 * no exception exists to forget, and it is the same move `/admin` already made.
 */
export default function AdminLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return <ConsoleShell>{children}</ConsoleShell>;
}
