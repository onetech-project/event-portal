"use client";

import {
  BadgeCheck,
  CalendarDays,
  Camera,
  Receipt,
  Share2,
  ShieldCheck,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import { type ReactNode } from "react";

import { SidebarShell } from "@/components/layout/sidebar-shell";
import { StaffTheme } from "@/components/layout/staff-theme";
import { logout } from "@/services/login/logout";
import { useStaffWorkspacePrefix } from "@/hooks/useStaffWorkspacePrefix";

/**
 * The Super Admin console's chrome: the shared sidebar shell, wired to this
 * workspace's destinations and its sign-out action.
 *
 * ## Why this sits between the layout and the shell
 *
 * `SidebarShell` lives in `components/layout/` and must not import one role's
 * services. This file is where the workspace's own facts are supplied — its
 * links and its sign-out — and it is otherwise the SAME arrangement the event
 * Admin's shell uses. Two roles, one layout, different destinations.
 *
 * It no longer reads the pathname. `/super-admin/login` used to share this
 * layout and be excluded by comparing against it; the console's pages now sit
 * in a `(workspace)` route group that the login route is outside of, which is
 * the structural version of the same check — matching what `/admin` already
 * did, and leaving no exception to forget.
 *
 * ## Why the palette is the design system's default
 *
 * A brand colour belongs to an EVENT, and a Super Admin acts on no single one:
 * this console spans every event, so there is nothing to be branded as. It
 * therefore never calls `brandStyleSheet`, which is the same code path as an
 * event with no colour set — one path, not a special case.
 */
export function ConsoleShell({ children }: Readonly<{ children: ReactNode }>) {
  // Where signing out returns to, from the address (spec 030 FR-036).
  const workspace = useStaffWorkspacePrefix();
  return (
    /*
      Wrapped in `StaffTheme`, which is what makes the console DARK.

      The palette is scoped to `body:has(.staff-theme)`, and this workspace
      never carried the marker — so the console rendered in the light design
      system while its Figma frames are dark, and "the layout hasn't changed"
      was exactly right. It also brings the toaster and the theme switch, both
      of which this workspace wants for the same reasons the operator ones do.
    */
    <StaffTheme>
      <SidebarShell
        workspace="Super Admin"
        links={LINKS}
        // The footer card becomes the way to the profile (FR-224). This console
        // passed no href while its rail carried "Your password"; that entry is
        // gone, so without this the Super Admin would have no route to changing
        // their own password at all.
        profileHref="/super-admin/profile"
        signOut={logout.bind(null, workspace)}
      >
        {children}
      </SidebarShell>
    </StaffTheme>
  );
}

/**
 * Where a Super Admin can go.
 *
 * Rendering a link is not granting access — every one of these is refused by
 * the API unless the actor's role holds the route. This list is a convenience,
 * and the authorization model is the seeded permission tree.
 */
const LINKS = [
  { href: "/super-admin/events", label: "Events", icon: <CalendarDays /> },
  // One event's ranking at a time, chosen by a picker (there is no cross-event
  // ranking to show). The bare address opens the newest published event's
  // board, and the prefix match keeps this entry lit on every `/[id]` below it.
  {
    href: "/super-admin/leaderboard",
    label: "Leaderboard",
    icon: <Trophy />,
  },
  { href: "/super-admin/orders", label: "Orders", icon: <Receipt /> },
  {
    href: "/super-admin/attendees",
    label: "Attendance Overview",
    icon: <Users />,
  },
  { href: "/super-admin/validate", label: "Validate", icon: <BadgeCheck /> },
  // The design's second section. Grouping is presentation only — every one of
  // these is refused by the API unless the actor's role holds the route.
  {
    href: "/super-admin/fees",
    label: "Fees",
    icon: <Wallet />,
    group: "System",
  },
  {
    href: "/super-admin/social-media",
    label: "Social",
    icon: <Share2 />,
    group: "System",
  },
  // Replaces the create-only "Admins" screen (spec 027 FR-182): every staff
  // account is made in ONE place, and this surface makes Admins among them
  // (FR-042). A nav entry pointing at the deleted route would be a 404 an admin
  // finds by clicking.
  {
    href: "/super-admin/user-management",
    label: "User Management",
    icon: <ShieldCheck />,
    group: "System",
  },
  // Story Management across every event (spec 029 US4). A Super Admin's view is
  // the one that makes a pattern of abuse VISIBLE — the same visitor claiming
  // at three events is invisible from inside any one of them.
  {
    href: "/super-admin/story-management",
    label: "Story Management",
    icon: <Camera />,
    group: "System",
  },
  // "Your password" was HERE until 2026-09-11 and is deliberately gone
  // (FR-227). It moved under the PROFILE — the footer card already naming the
  // signed-in user — which is where FR-219 put the Admin's a fortnight earlier.
  // Leaving the entry would be a second route to one control, and FR-219's own
  // rule against that is why `/super-admin/password` is deleted rather than
  // redirected.
];
