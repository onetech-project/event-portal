"use client";

import { WorkspaceError } from "@/components/layout/workspace-error";

/**
 * What an operator sees when a gate screen fails to build.
 *
 * The markup, the retry and the console report live in `WorkspaceError`, which
 * is where they are tested — this file is the segment's binding to it, and
 * states only what is true of this route group.
 */
export default function GateWorkspaceError(props: {
  error: Error & { digest?: string };
  /** Re-fetches and re-renders this segment. Named as the framework names it. */
  unstable_retry: () => void;
}) {
  return (
    <WorkspaceError
      {...props}
      title="This ticket could not be checked"
      description="Nothing was recorded. Try again, or go back and scan the ticket again."
      homeHref="/gate-keeper"
      homeLabel="Back to scanning"
    />
  );
}
