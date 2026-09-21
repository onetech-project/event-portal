"use client";

/**
 * Which staff workspace a screen is in, as its ROUTE prefix (spec 030 FR-029 to
 * FR-038). See `useStaffWorkspace.ts` for why the address rather than a prop,
 * and for why that hook is a separate question rather than this one narrowed.
 */

import { usePathname } from "next/navigation";

import { workspaceForPath, type WorkspacePrefix } from "@/lib/staff/workspace";

/**
 * The workspace this screen is in, as its shared prefix.
 *
 * It is BOTH the route prefix and the API prefix — a scan destination, a
 * sign-out destination, and the first segment of the API path this screen
 * calls. That is only true while the two agree; see `StaffWorkspace` in
 * `lib/staff/workspace.ts` for what has to stay true for it to keep being one
 * value.
 *
 * Throws outside every workspace, rather than guessing. A visible failure is
 * the requirement: a default would send a scan or a sign-out somewhere
 * plausible and wrong (FR-038).
 */
export function useStaffWorkspacePrefix(): WorkspacePrefix {
  const pathname = usePathname();
  const prefix = workspaceForPath(pathname ?? "");
  if (!prefix) {
    throw new Error(
      `useStaffWorkspacePrefix: ${pathname ?? "(no path)"} is not a staff workspace`,
    );
  }
  return prefix;
}
