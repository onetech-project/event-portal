"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

/**
 * What a guest sees when a public screen fails to build.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Without this, a failed fetch leaves the shell up forever (frontend-architecture-refactor FR-026).
 *
 * `loading.tsx` renders until its segment resolves. A segment that THROWS never
 * resolves, so the skeleton animates indefinitely and the page reads as slow
 * rather than broken — the worst of both, because the guest keeps waiting.
 *
 * A client component by requirement: error boundaries have to be.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function PublicError({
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
      description="We could not load this page. It is usually temporary — try again in a moment."
      reference={error.digest}
    >
      {/* Retry first: the failure is most often a timeout, and the guest is one
          click from the page they actually wanted. */}
      <Button size="lg" onClick={() => unstable_retry()}>
        <RotateCw />
        Try again
      </Button>
      {/* A link, not a button — it navigates rather than acting. */}
      <Link
        href="/events"
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        Browse events
      </Link>
    </StatusPage>
  );
}
