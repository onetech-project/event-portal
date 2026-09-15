import { ProfileView } from "@/components/shared/profile/profile-view";
import { adminFetch } from "@/lib/server/api";
import type { Profile } from "@/types/auth/profile";

/**
 * The event Admin's profile (spec 027 FR-224).
 *
 * A SERVER component: this is a read, and a read renders its page (Principle X).
 * The browser never addresses the ticketing API.
 *
 * It is reached from the sidebar's FOOTER CARD and from nowhere else — FR-218
 * keeps the profile out of the rail. This page is what FR-219's "Your password
 * MUST move ... to the profile" assumed already existed, and did not: the footer
 * card pointed at `/admin/password` until FR-227 deleted it.
 *
 * The account is never named in the request. `GET /auth/me` takes its subject
 * from the session, so there is no other account this page could render.
 *
 * DELIBERATELY NOT CACHED, and that is Principle XIII rather than an oversight:
 * `password_changed_at` changes during a session — the form in the card below
 * changes it — so a cached page would show the old date immediately after the
 * change that produced it. `ChangePasswordForm` calls `router.refresh()` on
 * success, which re-runs this component.
 */
export default async function AdminProfilePage() {
  const profile = await adminFetch<Profile>("/auth/me");
  return <ProfileView profile={profile} />;
}
