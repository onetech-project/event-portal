"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReceiptText } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

/**
 * The 404 for an order that does not exist, or that belongs to another event
 * (frontend-architecture-refactor FR-026c, spec 007 FR-013).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Placed on the order segment, not on the route group, and the difference is
 * what a visitor sees. A boundary replaces everything below it, so this one
 * renders INSIDE the event's chrome — the banner, the countdown and the booking
 * rail survive, because the event is real and only the order is not. The group
 * boundary above stays right for the opposite case, an event that does not
 * exist at all, where framing a "not found" message with a progress rail would
 * claim there is something to progress through.
 *
 * A client component for one reason: a boundary receives no route params, and
 * "back to the event" needs the slug. The address is where it is, so the
 * pathname is where it comes from.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function OrderNotFound() {
  const pathname = usePathname();
  const slug = pathname.split("/")[2] ?? "";

  return (
    <StatusPage
      icon={<ReceiptText />}
      eyebrow="404"
      title="We couldn't find that order"
      description="Check the link from your confirmation email — order links are specific to the event they were made under. If the order was never completed, you can start a new one."
    >
      {slug !== "" ? (
        <Link
          href={`/events/${slug}`}
          className={buttonVariants({ size: "lg" })}
        >
          Back to the event
        </Link>
      ) : null}
      <Link
        href="/events"
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        Browse events
      </Link>
    </StatusPage>
  );
}
