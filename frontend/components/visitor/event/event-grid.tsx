"use client";

import Link from "next/link";
import { Image as ImageIcon } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { useEvents } from "@/hooks/event/useEvents";
import { formatDateTime } from "@/lib/format";

/**
 * The event listing (spec 008 US3): every published event as a card linking to
 * its detail page.
 *
 * The rows are **not** a prop (frontend-architecture-refactor FR-005r). The server prefetched them and
 * dehydrated them into the page's query cache, and this reads them back through
 * the shared key — so the first paint is still server-produced markup, and the
 * grid can renew itself when a guest returns to a tab they left open. Passing
 * them as a prop as well would be two sources for one list, and the prop is the
 * one the cache makes redundant.
 */
export function EventGrid() {
  const { data: events = [] } = useEvents();

  if (events.length === 0) {
    return (
      <EmptyState>No events are on sale right now. Check back soon.</EmptyState>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {events.map((event) => (
        <Link key={event.id} href={`/events/${event.slug}`} className="block">
          {/* pt-0 + overflow-hidden: the card's flush-media treatment only
              auto-applies to a first-child <img>; the gray placeholder div
              needs the same, or it floats below the card's top padding. */}
          <Card className="h-full overflow-hidden pt-0 transition hover:ring-foreground/25">
            {event.banner_url !== null ? (
              // Either a signed link to the uploaded banner or the URL an
              // operator typed (spec 032 FR-021) — an ordinary remote image
              // both ways. A signed link expires, so this render is never
              // cached (FR-017).
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={event.banner_url}
                alt={event.name}
                className="h-36 w-full object-cover"
              />
            ) : (
              // No banner authored: a gray placeholder keeps every card the
              // same shape instead of collapsing the image area
              // (clarification 2026-08-05).
              <div
                aria-hidden
                className="flex h-36 w-full items-center justify-center bg-muted"
              >
                <ImageIcon className="size-8 text-muted-foreground/60" />
              </div>
            )}
            <CardContent>
              <h2 className="text-lg font-semibold">{event.name}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {event.venue}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {formatDateTime(event.start_date)}
              </p>
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}
