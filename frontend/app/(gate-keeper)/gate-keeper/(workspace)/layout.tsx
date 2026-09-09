import { type ReactNode } from "react";

import { BrandedWorkspace } from "@/components/auth/branded-workspace";
import { OperatorHeader } from "@/components/operator/operator-header";
import { StaffTheme } from "@/components/layout/staff-theme";
import { readOrganisationName } from "@/lib/server/session";
import { FaShield } from "react-icons/fa6";

/**
 * The gate keeper's workspace (spec 027 FR-149, FR-151).
 *
 * Identical in shape to the tenant's and the booth's — the gate keeper is an
 * operator too, and an evening where the same person works a till and a gate
 * should not ask them to learn two arrangements.
 *
 * A Gate Keeper is scoped to an EVENT rather than to an organisation, so
 * `readOrganisationName` returns null and the header falls back to naming the
 * role. That is the intended reading, not a gap.
 */
export default async function GateKeeperWorkspaceLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <BrandedWorkspace>
      <StaffTheme>
        <div className="flex min-h-dvh flex-col">
          <OperatorHeader
            icon={<FaShield aria-hidden className="size-4" />}
            workspace="/gate-keeper"
            organisation={await readOrganisationName()}
            role="Gate Keeper"
          />
          {children}
        </div>
      </StaffTheme>
    </BrandedWorkspace>
  );
}
