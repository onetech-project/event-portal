import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { EventFrame } from "@/components/visitor/event/event-frame";
import { ApiError, apiFetch } from "@/lib/server/api";
import type { EventDetail } from "@/types/event/event";

/**
 * Wraps every screen in one event's purchase journey — selection, checkout,
 * payment, confirmation — in that event's shared chrome.
 *
 * The layout does the fetching (frontend-architecture-refactor FR-005a). The App Router keeps a layout
 * mounted while only the leaf changes, so this read happens once for the whole
 * journey rather than on every hop — and the countdown's interval is never torn
 * down, which is the reset spec 008 SC-001 forbids.
 *
 * What stays client-side is only what has to: the countdown's tick and the
 * pathname the rail is placed from.
 */
export default async function EventLayout({
  children,
  params,
}: Readonly<{ children: ReactNode; params: Promise<{ slug: string }> }>) {
  const { slug } = await params;
  const event = await loadEvent(slug);

  // An event nobody can resolve is a 404, not a frame with a message in it.
  // Raising it here rather than rendering a null-event frame is what routes it
  // to the route group's not-found screen — same chrome as every other dead
  // end, and the right status for a link that was shared and has since gone.
  // It also discards the journey chrome, which is the point: a progress rail
  // around an event that does not exist implies there is something to progress
  // through (spec 007 FR-007).
  if (event === null) notFound();

  return <EventFrame event={event}>{children}</EventFrame>;
}

/**
 * Null for an event nobody can resolve — turned into a 404 by the caller.
 *
 * Doing it here rather than in each page means it cannot be forgotten on one of
 * them (spec 007 FR-007).
 */
async function loadEvent(slug: string): Promise<EventDetail | null> {
  try {
    return await apiFetch<EventDetail>(`/event/${encodeURIComponent(slug)}`);
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}
