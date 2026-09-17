"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

/**
 * What an operator sees when a booth screen fails to build.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS BOUNDARY IS WHAT LETS A FAILED TICKET READ BE HONEST (spec 026 FR-019b).
 *
 * The ticket page used to turn EVERY failed read into "Ticket not recognised",
 * because there was nowhere else to send a failure: rethrowing with no boundary
 * puts the framework's default error page in front of an operator mid-queue.
 * With this in place, a server fault or an unexpected refusal says the screen
 * could not load — and a real ticket is no longer called a bad one.
 *
 * A client component by requirement: error boundaries have to be.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function BoothWorkspaceError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  /** Re-fetches and re-renders this segment. Named as the framework names it. */
  unstable_retry: () => void;
}) {
  useEffect(() => {
    // The server already recorded this through `onRequestError`; this is the
    // browser's copy, for a developer with the console open.
    console.error(error);
  }, [error]);

  return (
    <StatusPage
      icon={<TriangleAlert />}
      title="This ticket could not be checked"
      description="Nothing was recorded. Try again, or go back and scan the ticket again."
      reference={error.digest}
    >
      <Button size="lg" onClick={() => unstable_retry()}>
        <RotateCw />
        Try again
      </Button>
      {/* A link, not a button — it navigates rather than acting. */}
      <Link
        href="/game-master"
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        Back to scanning
      </Link>
    </StatusPage>
  );
}
