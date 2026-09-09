import Link from "next/link";
import { FileQuestionMark } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

/**
 * The 404 for a console screen whose record does not exist — an event id that
 * has been deleted, or was never valid.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ITS PLACEMENT IS THE WHOLE BEHAVIOUR.
 *
 * Next resolves `not-found.tsx` up the segment tree, so a workspace without one
 * falls through to `app/not-found.tsx` — the GUEST page, with the site header
 * and footer. A signed-in admin mid-task is then shown a public marketing
 * chrome offering a sidebar of nothing, and the way back is the browser button.
 *
 * This file sits INSIDE the `(workspace)` group so the console's own layout
 * wraps it. It briefly sat one level up on 2026-09-03 and did exactly the above;
 * the acceptance suite caught it, and nothing else could, because the thing that
 * went wrong was a directory.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function AdminNotFound() {
  return (
    <StatusPage
      icon={<FileQuestionMark />}
      eyebrow="404"
      title="We couldn't find that record"
      description="It may have been deleted since the link was made, or the address may be wrong."
    >
      {/* Links, not buttons: these navigate. The shared Button stamps
          role="button" on whatever it renders, which announces a destination
          as a control to anyone using a screen reader. */}
      <Link
        href="/super-admin/events"
        className={buttonVariants({ size: "lg" })}
      >
        Back to events
      </Link>
      <Link
        href="/super-admin/orders"
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        Go to orders
      </Link>
    </StatusPage>
  );
}
