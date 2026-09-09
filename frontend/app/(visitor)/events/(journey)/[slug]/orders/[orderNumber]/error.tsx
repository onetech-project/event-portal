"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

/**
 * What a guest sees when their order cannot be READ (frontend-architecture-refactor FR-026, FR-026d).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Declared once for the segment, rather than hand-rolled by the pages inside it.
 *
 * The order screen and the confirmation screen each carried a byte-identical
 * "we could not load this order right now" panel, caught inside the page. Two
 * copies of one screen is two places for it to drift, and it also meant a
 * failure never reached the boundary the framework already provides — so the
 * retry a guest actually wants had nowhere to come from.
 *
 * A **missing** order is a different outcome and does not arrive here: the page
 * raises it, and `not-found.tsx` beside this file answers it (FR-026c).
 *
 * The way back is to this event, not to the site root — a guest who lands here
 * is mid-journey. A boundary receives no route params, so the slug comes from
 * the address, which is where it is.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function OrderError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  /** Re-fetches and re-renders this segment. Named as the framework names it. */
  unstable_retry: () => void;
}) {
  const pathname = usePathname();
  const slug = pathname.split("/")[2] ?? "";

  useEffect(() => {
    // The server already recorded this through `onRequestError` — see
    // instrumentation.ts. This is the browser's copy, for a developer with the
    // console open.
    console.error(error);
  }, [error]);

  return (
    <StatusPage
      icon={<TriangleAlert />}
      title="We could not load this order"
      description="It is usually temporary — your order is safe. Try again in a moment."
      reference={error.digest}
    >
      <Button size="lg" onClick={() => unstable_retry()}>
        <RotateCw />
        Try again
      </Button>
      {slug !== "" ? (
        <Link
          href={`/events/${slug}`}
          className={buttonVariants({ size: "lg", variant: "outline" })}
        >
          Back to the event
        </Link>
      ) : null}
    </StatusPage>
  );
}
