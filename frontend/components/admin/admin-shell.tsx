"use client";

import {
  Award,
  Building2,
  History,
  KeyRound,
  Palette,
  Store,
  Trophy,
  UsersRound,
} from "lucide-react";
import { type ReactNode } from "react";

import { SidebarShell } from "@/components/layout/sidebar-shell";
import { StaffTheme } from "@/components/layout/staff-theme";
import { logout } from "@/services/login/logout";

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
export function AdminShell({ children }: Readonly<{ children: ReactNode }>) {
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
        signOut={logout.bind(null, "/admin")}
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
  { href: "/admin/brand", label: "Branding", icon: <Palette /> },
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
    label: "Points",
    icon: <Award />,
    group: "System",
  },
  {
    href: "/admin/ledger",
    label: "Points history",
    icon: <History />,
    group: "System",
  },
  {
    href: "/admin/password",
    label: "Your password",
    icon: <KeyRound />,
    group: "System",
  },
];
