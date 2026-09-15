import type { Profile } from "@/types/auth/profile";

import { PasswordSecurityCard } from "./password-security-card";
import { ProfileInformationCard } from "./profile-information-card";

/**
 * The profile page, shared by the Admin and Super Admin workspaces
 * (design node `1603-3433`; spec 027 FR-224).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE COMPONENT, TWO MOUNTS, AND THAT IS WHAT `GET /auth/me` BUYS.
 *
 * The endpoint sits in the permission folder every role already holds, so both
 * workspaces read the same payload and render the same page. Reusing
 * `GET /admin/users/:id` instead would have given one page two data sources
 * chosen by workspace — a management payload behind the Staff-management
 * permission for one, a different path for the other.
 *
 * Tenant, Game Master and Gate Keeper have no profile page: they are scanning
 * surfaces with no sidebar, so there is no footer card to reach one from
 * (FR-224). `/auth/me` is shaped to serve them if that changes.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE HEADING READS "PROFILE". The Figma frame's breadcrumb says "Visitor
 * history" — a copy-paste artefact of the drawing, since the frame reuses the
 * console shell. It is not a requirement.
 *
 * NO `"use client"`: the cards receive their data from the server component
 * above. Only `PasswordSecurityCard` crosses the boundary, for its own
 * open/closed state.
 */
export function ProfileView({ profile }: Readonly<{ profile: Profile }>) {
  return (
    <div className="w-full p-4">
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <ProfileInformationCard profile={profile} />
        <PasswordSecurityCard passwordChangedAt={profile.password_changed_at} />
      </div>
    </div>
  );
}
