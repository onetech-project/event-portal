import { type ReactNode } from "react";

import { AdminNav } from "@/components/admin/admin/admin-nav";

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
 */
export default function AdminLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <AdminNav />
      {children}
    </div>
  );
}
