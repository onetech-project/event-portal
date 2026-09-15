import { type ReactNode } from "react";

import { AdminShell } from "@/components/admin/admin-shell";
import { BrandedWorkspace } from "@/components/auth/branded-workspace";
import { adminFetch } from "@/lib/server/api";

/**
 * The event Admin workspace, wearing its event's colour (FR-119, FR-056).
 *
 * A server component, and it must stay one: `BrandedWorkspace` reads a cookie,
 * and a request-time read in a layout opts every route beneath it out of
 * prerendering. That is correct here — every page in this workspace is behind a
 * session and none could be prerendered anyway — but it is the reason this must
 * never move up into the root layout.
 *
 * ## Why the `(workspace)` group exists
 *
 * `/admin/login` is the one route under `/admin` that is NOT behind a session,
 * so it is the one that could be prerendered — and it was being dragged into
 * dynamic rendering by the cookie read above, as well as being wrapped in a
 * sidebar full of destinations a signed-out visitor cannot reach.
 *
 * The shell used to skip it by comparing the pathname. This group is the
 * structural version of that check: the login route sits OUTSIDE it, so no
 * exception exists to forget. The page is static as a result.
 */
export default async function AdminWorkspaceLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <BrandedWorkspace>
      <AdminShell logoUrl={await loadLogo()}>{children}</AdminShell>
    </BrandedWorkspace>
  );
}

/**
 * The event's logo for the rail (FR-253), through the Admin's own
 * session-scoped route — it carries no event id, because the event comes from
 * the session, which is what keeps another event's branding unaddressable here.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE READ PER NAVIGATION, AND THAT COST IS THE POINT OF THE CHOICE.
 *
 * The brand COLOUR rides the session cookie because it is a six-character value
 * settled at sign-in. A logo URL changes the moment an organiser uploads one, so
 * a cookie would be stale exactly when it matters — the moment after the upload,
 * looking at the rail. This layout is already a dynamic server component reading
 * cookies, so the read opts nothing out of prerendering that was not already.
 *
 * FAILURE IS NULL, NEVER AN ERROR. This wraps every page in the workspace; a
 * missing or unreachable logo must not take all of them down with it. The shell
 * falls back to its generic mark, which is also the ordinary no-logo case.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function loadLogo(): Promise<string | null> {
  try {
    const view = await adminFetch<{ url: string | null }>("/admin/brand/logo");
    return view.url || null;
  } catch {
    return null;
  }
}
