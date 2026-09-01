"use client";

import { useParams } from "next/navigation";

/**
 * The current event's slug, or "" when no single event is identified.
 *
 * This is the ONE place that answers "is this page scoped to an event?", and it
 * exists so the guest header and footer can answer it from inside
 * `app/(public)/layout.tsx` — a layout that sits ABOVE `events/[slug]/` and
 * therefore has no `params` of its own.
 *
 * WHY useParams WORKS FROM A PARENT LAYOUT, since it looks like it should not:
 * Next provides `PathParamsContext` once, at the AppRouter root, with the params
 * of the currently-selected route tree. A client leaf rendered by an ancestor
 * layout therefore reads the CHILD segment's params. Verified against the
 * installed Next 16.
 *
 * WHY NOT A PATHNAME PREFIX RULE, which is the obvious alternative and is wrong
 * here: `/events` — the event LIST — shares the `/events` prefix with every
 * event-scoped page but identifies no event. A `startsWith("/events")` test
 * would show one event's social row on the listing page. `useParams` returns
 * `{}` there and gets it right by construction.
 *
 * Returns "" rather than undefined so callers can pass it straight to
 * `useEventSocialLinks`, whose `enabled: slug !== ""` guard expects a string.
 */
export function useCurrentEventSlug(): string {
  const params = useParams<{ slug?: string | string[] }>();
  const slug = params?.slug;

  if (typeof slug === "string") return slug;
  // A catch-all segment would hand back an array; no route does today, but
  // taking the first entry is the sane reading rather than rendering "[object
  // Object]" into an href.
  if (Array.isArray(slug) && slug.length > 0) return slug[0];
  return "";
}
