import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { notFound } from "next/navigation";

import {
  EventContentManager,
  type EventContent,
} from "@/components/super-admin/event/content-block-form";
import { EventDangerZone } from "@/components/super-admin/event/event-danger-zone";
import { EventEditor } from "@/components/super-admin/event/event-editor";
import { PackagesSection } from "@/components/super-admin/ticket/packages-section";
import { TicketTypesSection } from "@/components/super-admin/ticket/ticket-types-section";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { API_CODES, ApiError, adminFetch } from "@/lib/server/api";
import type {
  ActivityBlock,
  GuestStarBlock,
  GuidelineBlock,
} from "@/types/event/content-block";
import type {
  EventAdminDetail,
  EventSocialLink,
  EventTerms,
  SocialPlatform,
} from "@/types/event/event";
import type { PackageAdminView } from "@/types/ticket/package";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

/**
 * A server component (frontend-architecture-refactor FR-023).
 *
 * It was 532 lines and five components in one file. The sections below are now
 * separate modules, which FR-033a and FR-033b would have required anyway — and
 * splitting them is what let each become a client island only as far as its own
 * interaction needs, with everything else rendered on the server.
 *
 * Six reads, issued together. They are independent, and awaiting them in
 * sequence would make the page cost their sum for no reason.
 */
export default async function AdminEventDetailPage({
  params,
}: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;

  let event: EventAdminDetail;
  try {
    event = await adminFetch<EventAdminDetail>(`/super-admin/events/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.code === API_CODES.notFound) {
      notFound();
    }
    return (
      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8">
        <StatusAlert>
          {error instanceof ApiError
            ? error.message
            : "Could not load this event."}
        </StatusAlert>
      </main>
    );
  }

  // The inventory is hydrated, the record is not (FR-005r-ii). Quota and the
  // sold buckets move because guests act, so the browser must be able to renew
  // them; the event's own fields move only when this admin writes, and putting
  // them on a focus-refetching query would replace the record that EventEditor
  // and the ticket-type form are open forms OVER.
  const queryClient = getQueryClient();
  const [, content] = await Promise.all([
    prefetchInventory(queryClient, id),
    loadContent(id),
  ]);

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-8 px-6 py-8">
      <PageHeading title={event.name} subtitle={`/${event.slug}`} />
      <EventEditor event={event} />
      {/* CMS content (spec 008 US4): T&C + the guest detail page's blocks. */}
      <EventContentManager eventId={event.id} content={content} />
      <HydrationBoundary state={dehydrate(queryClient)}>
        <TicketTypesSection event={event} />
        <PackagesSection event={event} />
      </HydrationBoundary>
      <EventDangerZone event={event} />
    </main>
  );
}

/**
 * Seeds both inventory lists into the request's query cache, so the first paint
 * already carries them and the browser fetches neither (FR-005r-ii, SC-051).
 *
 * `prefetchQuery`, not `fetchQuery`: this page has already branched on the event
 * read above — a missing event raised `notFound()` before we got here — so these
 * two only seed. `prefetchQuery` never throws, which is what keeps a failed
 * inventory read from turning the whole editor into an error screen (research
 * R14); the sections render their own empty state instead.
 *
 * The ticket types are read from the LIST endpoint rather than out of
 * `event.ticket_types`, and that costs nothing upstream: `GetEventDetail`
 * delegates to the same `ListTicketTypes` this calls, so the embedded array and
 * this endpoint were always one value from one code path (research R20). What it
 * buys is FR-005r's no-two-sources rule — the sections now have exactly one.
 */
async function prefetchInventory(
  queryClient: ReturnType<typeof getQueryClient>,
  eventId: string,
): Promise<void> {
  await Promise.all([
    queryClient.prefetchQuery({
      queryKey: queryKeys.adminTicketTypes(eventId),
      queryFn: () =>
        adminFetch<TicketTypeAdminView[]>(
          `/super-admin/ticket-types?event_id=${encodeURIComponent(eventId)}`,
        ),
    }),
    queryClient.prefetchQuery({
      queryKey: queryKeys.adminPackages(eventId),
      queryFn: () =>
        adminFetch<PackageAdminView[]>(
          `/super-admin/packages?event_id=${encodeURIComponent(eventId)}`,
        ),
    }),
  ]);
}

async function loadContent(eventId: string): Promise<EventContent> {
  const [terms, activities, guestStars, guidelines, socialLinks, platforms] =
    await Promise.all([
      loadTerms(eventId),
      collection<ActivityBlock>(eventId, "activities"),
      collection<GuestStarBlock>(eventId, "guest-stars"),
      collection<GuidelineBlock>(eventId, "guidelines"),
      collection<EventSocialLink>(eventId, "social-media"),
      loadSocialPlatforms(),
    ]);

  return {
    terms,
    activities,
    guestStars,
    guidelines,
    socialLinks,
    // Retired platforms are dropped HERE, once, rather than in the card: the
    // endpoint answers with every row so the master screen can restore one, and
    // authoring must offer only the active ones (spec 024 FR-005).
    socialPlatforms: platforms.filter((platform) => platform.is_active),
  };
}

/**
 * Null while unauthored.
 *
 * "Not written yet" is a state rather than a failure — the API answers 404002
 * for it — and the editor offers the same form either way. Treating it as an
 * error would put a red banner on every new event.
 */
async function loadTerms(eventId: string): Promise<string | null> {
  try {
    const terms = await adminFetch<EventTerms>(
      `/super-admin/events/${eventId}/terms`,
    );
    return terms.content;
  } catch {
    return null;
  }
}

/** Empty rather than an error: a master list that will not load must not put a
 * red banner over an event's whole content surface. */
async function loadSocialPlatforms(): Promise<SocialPlatform[]> {
  try {
    return await adminFetch<SocialPlatform[]>("/super-admin/social-media");
  } catch {
    return [];
  }
}

async function collection<T>(eventId: string, kind: string): Promise<T[]> {
  try {
    return await adminFetch<T[]>(`/super-admin/events/${eventId}/${kind}`);
  } catch {
    return [];
  }
}
