import Link from "next/link";
import { FileQuestionMark } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/ui/status-page";

/**
 * The 404 for a console screen whose record does not exist — an event id that
 * has been deleted, or was never valid.
 *
 * Placed inside the admin segment rather than at the route group, so the
 * console navigation stays on screen. An admin who lands here is mid-task and
 * needs one click back to the list, not a way back to the guest site.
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
      <Link href="/admin/events" className={buttonVariants({ size: "lg" })}>
        Back to events
      </Link>
      <Link
        href="/admin/orders"
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        Go to orders
      </Link>
    </StatusPage>
  );
}
