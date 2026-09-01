import Link from "next/link";
import { notFound } from "next/navigation";

import { EventDetailView } from "@/components/visitor/event/event-detail-view";
import { StatusAlert } from "@/components/ui/feedback";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { EventDetail } from "@/types/event/event";

/**
 * A server component (frontend-architecture-refactor FR-023, FR-005a).
 *
 * The whole screen is content — a banner, a schedule bar, CMS-authored blocks —
 * with nothing on it that reacts to anything. So there is no client hook, no
 * loading state, and the page arrives complete rather than as a spinner that
 * fills in.
 *
 * That also makes it readable without JavaScript, which for the public face of
 * an event is the difference between a shareable page and a blank one.
 */
export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  let event: EventDetail;
  try {
    event = await apiFetch<EventDetail>(`/event/${encodeURIComponent(slug)}`);
  } catch (error) {
    // An address that names no event is a 404, not an error banner: it is the
    // framework's own not-found, and it answers with the right status for a
    // link that was shared and has since gone.
    if (
      error instanceof ApiError &&
      (error.status === 404 || error.code === API_CODES.notFound)
    ) {
      notFound();
    }

    return (
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-10">
        <StatusAlert>
          {error instanceof ApiError
            ? error.message
            : "We could not load this event right now. Please try again in a moment."}
        </StatusAlert>
        <p className="mt-4 text-sm">
          <Link href="/events" className="underline">
            Back to all events
          </Link>
        </p>
      </main>
    );
  }

  return <EventDetailView event={event} />;
}
