import { type ReactNode } from "react";

import { BrandedWorkspace } from "@/components/auth/branded-workspace";
import { OperatorHeader } from "@/components/operator/operator-header";
import { StaffTheme } from "@/components/layout/staff-theme";
import { readOrganisationName } from "@/lib/server/session";
import { FaStore } from "react-icons/fa6";

/**
 * The tenant till workspace (spec 027 FR-149).
 *
 * `BrandedWorkspace` reads a cookie, which is why this whole group renders at
 * request time and why the login screen sits OUTSIDE it — see the
 * `(workspace)` group's own note.
 *
 * Order matters between the two wrappers, though not for the reason it looks:
 * `StaffTheme` only carries a marker class, and the tokens it opts into are
 * declared inside `@layer base`. `BrandedWorkspace` injects an UNLAYERED rule
 * on `body`, which beats a layered one whatever the nesting — so an event's
 * colour still wins over the theme's crimson default.
 */
export default async function TenantWorkspaceLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <BrandedWorkspace>
      <StaffTheme>
        <div className="flex min-h-dvh flex-col">
          <OperatorHeader
            icon={<FaStore aria-hidden className="size-4" />}
            workspace="/tenant"
            organisation={await readOrganisationName()}
            role="Tenant Cashier Area"
          />
          {children}
        </div>
      </StaffTheme>
    </BrandedWorkspace>
  );
}
