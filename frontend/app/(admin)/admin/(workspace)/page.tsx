import { redirect } from "next/navigation";

/**
 * The workspace root, which is a signpost rather than a page.
 *
 * Signing in lands a event administrator here: the destination comes from the ROLE, and a
 * role owns a PREFIX — `/admin` — not a screen. Until this existed the prefix
 * resolved to nothing and an administrator was shown a 404 immediately after a
 * successful sign-in. Three of the five workspaces were in that state; the
 * acceptance suite found it on the first scenario that signed in as one.
 *
 * A redirect rather than a copy of the destination: two routes rendering one
 * screen drift, and the address someone bookmarks should be the one they end up
 * on.
 */
export default function AdminLandingPage() {
  redirect("/admin/leaderboard");
}
