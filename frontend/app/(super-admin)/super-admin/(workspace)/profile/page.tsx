import { connection } from "next/server";

import { ProfileView } from "@/components/shared/profile/profile-view";
import { adminFetch } from "@/lib/server/api";
import type { Profile } from "@/types/auth/profile";

/**
 * The Super Admin's profile (spec 027 FR-224).
 *
 * THE SAME COMPONENT AS `/admin/profile`, and the same endpoint. `GET /auth/me`
 * lives in the permission folder every role holds, so nothing here is scoped to
 * a workspace — which is why this file is three lines rather than a second
 * implementation.
 *
 * What differs is the DATA, not the code: a Super Admin is scoped GLOBAL and
 * acts on no single event (FR-134), so `event_name` is null and the card renders
 * no scope sub-line at all — rather than a blank where a value is expected.
 *
 * It replaced the `/super-admin/password` page AND that workspace's "Your
 * password" rail entry (FR-227). The rail carried the entry because this console
 * had no footer-card link; it has one now.
 */
export default async function SuperAdminProfilePage() {
  // ───────────────────────────────────────────────────────────────────────────
  // THE REQUEST-TIME DEPENDENCY HAS TO BE STATED, AND A COOKIE READ DOES NOT
  // STATE IT. `user-management/page.tsx` carries the full reasoning and ends
  // with "Any future super-admin page reading through `adminFetch` needs the
  // same line." This is that page.
  //
  // In short: `readSessionToken` CATCHES the "outside a request scope" error and
  // returns null, so nothing marks this route dynamic — Next prerenders it, the
  // API answers 401, and the BUILD dies. It did, on the first attempt at this
  // page.
  //
  // `/admin/profile` needs no such line and is not an inconsistency: its layout
  // wraps `BrandedWorkspace`, which reads a cookie WITHOUT a catch and opts the
  // whole subtree out. A Super Admin acts on no event and has no colour to
  // wear, so this console has no such wrapper.
  // ───────────────────────────────────────────────────────────────────────────
  await connection();

  const profile = await adminFetch<Profile>("/auth/me");
  return <ProfileView profile={profile} />;
}
