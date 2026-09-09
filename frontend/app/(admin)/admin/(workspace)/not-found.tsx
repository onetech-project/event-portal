import Link from "next/link";
import { FileQuestionMark } from "lucide-react";

import { StatusPage } from "@/components/layout/status-page";
import { buttonVariants } from "@/components/ui/button";

/**
 * The 404 for an event Admin screen whose record does not exist.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT EXISTS SO THE GUEST 404 DOES NOT ANSWER FOR THIS WORKSPACE.
 *
 * Next resolves `not-found.tsx` up the segment tree. Without one here, a missing
 * address inside this workspace falls through to `app/not-found.tsx` — the
 * public page, with the site header and footer — so an admin mid-task is shown the guest
 * site's chrome and offered links to the event listing. That is the wrong
 * product, and it drops them out of the workspace with no way back in.
 *
 * Inside the `(workspace)` group, so this workspace's own layout wraps it and
 * the operator keeps the bar they came in with.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function EventAdminNotFound() {
  return (
    <StatusPage
      icon={<FileQuestionMark />}
      eyebrow="404"
      title="We couldn't find that page"
      description="It may have been deleted since the link was made, or the address may be wrong."
    >
      <Link
        href="/admin/leaderboard"
        className={buttonVariants({ size: "lg" })}
      >
        Back to the leaderboard
      </Link>
    </StatusPage>
  );
}
