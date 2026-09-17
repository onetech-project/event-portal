import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { ApiError, API_CODES, apiFetch } from "@/lib/server/api";
import type { EventDetail } from "@/types/event/event";

/**
 * The visitor leaderboard's frame (spec 029 research R1).
 *
 * A route group of its own, OUTSIDE `(visitor)`, because the design draws none
 * of that group's chrome — no site header or footer, no sales countdown, no
 * booking steps — and a page cannot opt out of a layout it inherits.
 *
 * The event is resolved here so an unpublished or unknown one is a 404 before
 * any board renders (FR-001). The pages below read it again: a layout cannot hand
 * data to its children, and the public event read is cached by the API.
 *
 * The frame is dark whatever the viewer's theme: the board is designed dark,
 * and a venue screen in light mode would be a different product. The palette is
 * `leaderboard-theme` in `app/globals.css`, declared on `body` through `:has` so
 * the portalled dialogs wear it too — a `dark` class here would reach only what
 * renders inside this div.
 */
export default async function LeaderboardLayout({
  children,
  params,
}: Readonly<{ children: ReactNode; params: Promise<{ slug: string }> }>) {
  const { slug } = await params;
  await requirePublishedEvent(slug);

  return (
    <div className="leaderboard-theme flex min-h-full flex-1 flex-col bg-background text-foreground">
      {children}
    </div>
  );
}

/**
 * A 404 for an event nobody can resolve; every other failure is left to the
 * error boundary, because "the API is down" is not "this event does not exist".
 */
async function requirePublishedEvent(slug: string): Promise<void> {
  try {
    await apiFetch<EventDetail>(`/event/${encodeURIComponent(slug)}`);
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.status === 404 || error.code === API_CODES.notFound)
    ) {
      notFound();
    }
    throw error;
  }
}
