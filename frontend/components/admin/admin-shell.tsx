"use client";

import {
  Award,
  Building2,
  CalendarCog,
  Camera,
  History,
  Receipt,
  Store,
  Trophy,
  Users,
  UsersRound,
} from "lucide-react";
import { type ReactNode } from "react";

import { SidebarShell } from "@/components/layout/sidebar-shell";
import { StaffTheme } from "@/components/layout/staff-theme";
import { logout } from "@/services/login/logout";
import { useStaffWorkspacePrefix } from "@/hooks/useStaffWorkspacePrefix";

/**
 * The event Admin's chrome: the shared sidebar shell wired to this workspace's
 * destinations and its sign-out (FR-119).
 *
 * ## How this differs from the Super Admin's console
 *
 * It is BRANDED. An Admin acts on exactly one event, so there is a colour to
 * wear, and the layout above wraps this in `BrandedWorkspace`. The Super Admin's
 * console deliberately does not — that role spans every event and has nothing to
 * be branded as.
 *
 * Everything else is the same arrangement and for the same reasons:
 * `SidebarShell` lives in `components/layout/` and must not reach into one
 * role's services, so the links and the sign-out action are supplied here.
 *
 * It stays a client component because `SidebarShell` is one and `logout` is a
 * server action passed to it. It no longer reads the pathname: that was here to
 * exclude `/admin/login` from the chrome, and the five per-workspace login
 * screens were replaced by one generic `/login` that sits outside every
 * workspace group — so this layout never wraps it and there is no exception
 * left to make.
 */
export function AdminShell({
  children,
  logoUrl = null,
}: Readonly<{
  children: ReactNode;
  /**
   * The event's own logo, worn by the rail (FR-253).
   *
   * Read by the LAYOUT above and passed down rather than fetched here: this is
   * a client component, and the read belongs on the server beside the session
   * it is scoped by. Null is the ordinary case — an event that has not uploaded
   * one — and the shell falls back to its generic mark.
   *
   * NOT carried on the session beside the brand COLOUR, deliberately. That
   * colour is a six-character value settled at sign-in; a logo URL changes the
   * moment someone uploads, and a cookie would be stale exactly then.
   */
  logoUrl?: string | null;
}>) {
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
        workspace="Event Admin"
        links={LINKS}
        logoUrl={logoUrl}
        // "Your password" left the rail with FR-218 and lives under the PROFILE
        // instead (FR-219). Until 2026-09-11 this pointed at `/admin/password`,
        // a bare form wearing the word "profile" in a comment — FR-224 built the
        // page that sentence described, and FR-227 deleted the old route.
        //
        // The Super Admin's console now passes one too: the asymmetry that
        // justified its rail entry is gone with the page it pointed at.
        profileHref="/admin/profile"
        signOut={logout.bind(null, workspace)}
      >
        {children}
      </SidebarShell>
    </StaffTheme>
  );
}

/**
 * Where an event Admin can go.
 *
 * Rendering a link is not granting access — every one is refused by the API
 * unless the actor's role holds the route, and every one is scoped to the
 * caller's own event by a WHERE clause rather than by this list.
 */
const LINKS = [
  {
    href: "/admin/leaderboard",
    label: "Leaderboard Management",
    icon: <Trophy />,
  },
  { href: "/admin/tenants", label: "Tenant Management", icon: <Store /> },
  { href: "/admin/booths", label: "Booth Management", icon: <Building2 /> },
  /*
    STORY MANAGEMENT ARRIVED WITH ITS SCREEN (spec 029 US4, 2026-09-16).

    It was absent here while the design drew it, because FR-218 forbids a nav
    entry with no screen behind it — a link to a route that does not exist is a
    dead end an admin discovers by pressing it. The screen exists now: the
    Instagram Story mission grants points on trust, and this is where an
    abusive claim is looked at and taken back.
  */
  {
    href: "/admin/story-management",
    label: "Story Management",
    icon: <Camera />,
  },
  {
    href: "/admin/event",
    label: "Event Management",
    icon: <CalendarCog />,
  },
  /*
    ORDERS AND ATTENDEES ARE PAGES, NOT TABS ON THE EVENT DETAIL (FR-231).

    They were tabs for part of 2026-09-11 and the decision was reversed the same
    afternoon. Both are SINGLE-EVENT BY DEFINITION here — an Admin holds one
    event — so neither renders an event column or an event filter, and the
    scoping comes from the session rather than from anything on screen.

    Rendering these links is not what grants access: the API refuses each route
    unless the role holds it (FR-218), and their permissions were seeded by
    migration 000042.
  */
  { href: "/admin/orders", label: "Orders", icon: <Receipt /> },
  { href: "/admin/attendees", label: "Attendance Overview", icon: <Users /> },
  // The design's second section. Grouping is presentation only — every one of
  // these is refused by the API unless the actor's role holds the route.
  // User Management (spec 027 FR-182, FR-191). The 2026-09-04 clarification
  // deferred this entry until the screen existed — "User Management arrives with
  // FR-182" — and it now does. It is the ONE place a staff account is made.
  {
    href: "/admin/user-management",
    label: "User Management",
    icon: <UsersRound />,
    group: "System",
  },
  {
    href: "/admin/point-settings",
    label: "Point Management",
    icon: <Award />,
    group: "System",
  },
  {
    href: "/admin/ledger",
    label: "Visitor History",
    icon: <History />,
    group: "System",
  },
  /*
    "BRANDING" AND "YOUR PASSWORD" ARE BOTH GONE FROM THIS LIST (FR-218), and
    neither screen was deleted — deleting a nav entry takes away the only route
    to a working screen, which is the rule that governed the 2026-09-04 menu and
    still governs this one.

    Branding was re-parented into Event Management above: same controls, same
    rules (FR-059 to FR-064), one route in.

    "Your password" moved under the PROFILE card, which is what `profileHref`
    above wires up.
  */
];
