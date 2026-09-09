import Link from "next/link";
import { FileQuestionMark } from "lucide-react";

import { StatusPage } from "@/components/layout/status-page";
import { buttonVariants } from "@/components/ui/button";

/**
 * The 404 for a booth screen that does not exist.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT EXISTS SO THE GUEST 404 DOES NOT ANSWER FOR THIS WORKSPACE.
 *
 * Next resolves `not-found.tsx` up the segment tree. Without one here, a missing
 * address inside this workspace falls through to `app/not-found.tsx` — the
 * public page, with the site header and footer — so a game master is shown the guest
 * site's chrome and offered links to the event listing. That is the wrong
 * product, and it drops them out of the workspace with no way back in.
 *
 * Inside the `(workspace)` group, so this workspace's own layout wraps it and
 * the operator keeps the bar they came in with.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function GameMasterNotFound() {
  return (
    <StatusPage
      icon={<FileQuestionMark />}
      eyebrow="404"
      title="We couldn't find that page"
      description="The address may be wrong, or the ticket may belong to another event."
    >
      <Link href="/game-master" className={buttonVariants({ size: "lg" })}>
        Back to the booth
      </Link>
    </StatusPage>
  );
}
