"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

/**
 * What an admin sees when a console screen fails to build.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Without this, a failed fetch leaves the shell up forever (frontend-architecture-refactor FR-026).
 *
 * `loading.tsx` renders until its segment resolves. A segment that THROWS never
 * resolves, so the skeleton animates indefinitely and the page reads as slow
 * rather than broken — the worst of both, because the admin keeps waiting.
 *
 * A client component by requirement: error boundaries have to be.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function AdminError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  /** Re-fetches and re-renders this segment. Named as the framework names it. */
  unstable_retry: () => void;
}) {
  useEffect(() => {
    // The server already recorded this through `onRequestError` — see
    // instrumentation.ts. This is the browser's copy, for a developer with the
    // console open.
    console.error(error);
  }, [error]);

  return (
    <StatusPage
      icon={<TriangleAlert />}
      title="Something went wrong"
      description="We could not load this screen. Try again, or sign in again if the problem persists."
      reference={error.digest}
    >
      <Button size="lg" onClick={() => unstable_retry()}>
        <RotateCw />
        Try again
      </Button>
      {/* A link, not a button — it navigates rather than acting. */}
      <Link
        href="/super-admin/events"
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        Back to events
      </Link>
    </StatusPage>
  );
}
