"use client";

/**
 * Which staff workspace a screen is in, read from the address it is displayed
 * at (spec 030 FR-029 to FR-038).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE ADDRESS RATHER THAN A PROP.
 *
 * These values used to be hand-written literals threaded down the component
 * tree: `workspace="admin"` for an API choice, `destination="/tenant"` for
 * where a scan lands, `logout.bind(null, "/admin")` for where signing out
 * returns to. Every one of them restates something the URL already says, and a
 * restatement can disagree — a panel handed the wrong literal calls the other
 * workspace's API, is refused, and reads as a permissions bug.
 *
 * NOT A GRANT. The address decides which API is ASKED; the API decides what is
 * allowed. Editing `/admin` to `/super-admin` in the bar changes the question,
 * never the answer.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO HOOKS, AND THEY ANSWER DIFFERENT QUESTIONS.
 *
 * `useStaffWorkspacePrefix` names WHERE TO NAVIGATE, for all five workspaces.
 * `useStaffWorkspace` (here) names WHICH ROUTE SHAPE TO CALL, for the two that
 * share screens.
 *
 * They were nearly merged once the Gate Keeper's API was renamed to match its
 * screens (migration 000060) — that removed the hazard of interpolating a
 * prefix into a path, but not the reason for the split. The two shared
 * workspaces do not differ by prefix; they differ by SHAPE:
 *
 *     admin       →  /admin/event/${kind}
 *     super-admin →  /super-admin/events/${eventId}/${kind}
 *
 * An Admin's route carries no event id, because their event comes from their
 * session — which is what keeps another event's data unaddressable from that
 * workspace rather than merely unlinked. A value used to pick between those two
 * is a discriminant, not a path fragment, and one hook returning "the prefix"
 * could not express it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { usePathname } from "next/navigation";

import {
  staffWorkspaceForPath,
  type StaffWorkspace,
} from "@/lib/staff/workspace";

/**
 * Which of the two SHARED workspaces this screen belongs to.
 *
 * Narrower than the prefix above and not interchangeable with it: only the
 * Admin and Super Admin workspaces share screens, so the other three throw. A
 * till or a scanner reaching this is a component rendered somewhere it was
 * never designed for, and a plausible-looking default would hide that.
 */
export function useStaffWorkspace(): StaffWorkspace {
  const pathname = usePathname();
  const workspace = staffWorkspaceForPath(pathname ?? "");
  if (!workspace) {
    throw new Error(
      `useStaffWorkspace: ${pathname ?? "(no path)"} is not an Admin or Super Admin screen`,
    );
  }
  return workspace;
}
