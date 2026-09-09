import { type ReactNode } from "react";

import { AdminShell } from "@/components/admin/admin-shell";
import { BrandedWorkspace } from "@/components/auth/branded-workspace";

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
export default function AdminWorkspaceLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <BrandedWorkspace>
      <AdminShell>{children}</AdminShell>
    </BrandedWorkspace>
  );
}
