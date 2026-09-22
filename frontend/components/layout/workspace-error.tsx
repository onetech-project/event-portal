"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

/**
 * The body of every route group's `error.tsx`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Without a boundary, a failed fetch leaves the shell up forever
 * (frontend-architecture-refactor FR-026).
 *
 * `loading.tsx` renders until its segment resolves. A segment that THROWS never
 * resolves, so the skeleton animates indefinitely and the page reads as slow
 * rather than broken — the worst of both, because the reader keeps waiting.
 *
 * On the staff side the same boundary is what lets a failed ticket read be
 * honest (spec 026 FR-019b). The ticket page used to turn EVERY failed read
 * into "Ticket not recognised", because there was nowhere else to send a
 * failure. With a boundary in place, a server fault says the screen could not
 * load — and a real ticket is no longer called a bad one.
 *
 * ONLY THE WORDS AND THE WAY OUT DIFFER between the five route groups, which is
 * why they are parameters and everything else is not. Five copies of this
 * markup drifted apart once already; each wrapper now states its four strings
 * and inherits the rest.
 *
 * A client component by requirement: error boundaries have to be.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function WorkspaceError({
  error,
  unstable_retry,
  title,
  description,
  homeHref,
  homeLabel,
}: Readonly<{
  error: Error & { digest?: string };
  /** Re-fetches and re-renders this segment. Named as the framework names it. */
  unstable_retry: () => void;
  title: string;
  description: string;
  /** Where the reader goes if retrying is not what they want. */
  homeHref: string;
  homeLabel: string;
}>) {
  useEffect(() => {
    // The server already recorded this through `onRequestError` — see
    // instrumentation.ts. This is the browser's copy, for a developer with the
    // console open.
    console.error(error);
  }, [error]);

  return (
    <StatusPage
      icon={<TriangleAlert />}
      title={title}
      description={description}
      reference={error.digest}
    >
      {/* Retry first: the failure is most often a timeout, and the reader is
          one click from the page they actually wanted. */}
      <Button size="lg" onClick={() => unstable_retry()}>
        <RotateCw />
        Try again
      </Button>
      {/* A link, not a button — it navigates rather than acting. */}
      <Link
        href={homeHref}
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        {homeLabel}
      </Link>
    </StatusPage>
  );
}
