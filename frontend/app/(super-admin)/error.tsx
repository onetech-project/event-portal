"use client";

import { WorkspaceError } from "@/components/layout/workspace-error";

/**
 * What an admin sees when a console screen fails to build.
 *
 * The markup, the retry and the console report live in `WorkspaceError`, which
 * is where they are tested — this file is the segment's binding to it, and
 * states only what is true of this route group.
 */
export default function AdminError(props: {
  error: Error & { digest?: string };
  /** Re-fetches and re-renders this segment. Named as the framework names it. */
  unstable_retry: () => void;
}) {
  return (
    <WorkspaceError
      {...props}
      title="Something went wrong"
      description="We could not load this screen. Try again, or sign in again if the problem persists."
      homeHref="/super-admin/events"
      homeLabel="Back to events"
    />
  );
}
