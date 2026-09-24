import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { notFound } from "next/navigation";

import { DeleteEventButton } from "@/components/shared/event-detail/delete-event-button";
import { EventDetailShell } from "@/components/shared/event-detail/event-detail-shell";
import { FeeTabPanel } from "@/components/shared/event-detail/fee-tab-panel";
import { PackagesPanel } from "@/components/shared/event-detail/packages-panel";
import { TicketsPanel } from "@/components/shared/event-detail/tickets-panel";
import { OthersTab } from "@/components/shared/event-detail/others-tab";
import { resolveEventTab } from "@/lib/event-detail/tabs";
import { type EventContent } from "@/components/super-admin/event/content-block-form";
import { EventContentTab } from "@/components/super-admin/event/event-content-tab";
import { EventDetailsTab } from "@/components/super-admin/event/event-details-tab";
import { EventSocialTab } from "@/components/super-admin/event/event-social-tab";
import { StatusAlert } from "@/components/ui/feedback";
import { getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { API_CODES, ApiError, adminFetch } from "@/lib/server/api";
import type { BrandKind } from "@/services/event/brand-upload";
import type { Page } from "@/types/common/paging";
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
import type { FeeAdminView } from "@/types/payment/fee";
import type { PackageAdminView } from "@/types/ticket/package";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

/**
 * The Super Admin's event detail, as summary cards over a tab set
 * (spec 027 FR-230, FR-233).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT WAS ONE LONG PAGE: editor, content, ticket types, packages, danger zone,
 * all stacked. The tabs are not decoration — the page grew a Fee tab, a brand
 * tab and a prefix tab in this change, and eight sections in one column is a
 * page an organiser scrolls rather than uses.
 *
 * THE ACTIVE TAB COMES FROM `searchParams`, so it is linkable, reloadable and
 * reachable by the back button (FR-230). That is also what lets an acceptance
 * scenario `goto` a tab rather than clicking through to it.
 *
 * ONLY THE ACTIVE TAB'S BODY IS RENDERED. The reads below are still issued
 * together because they are independent and cheap; what is avoided is mounting
 * six editors' worth of client islands to show one.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A server component (frontend-architecture-refactor FR-023).
 */
export default async function AdminEventDetailPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const { id } = await params;
  const query = await searchParams;
  const tab = resolveEventTab(query.tab, { isAdmin: false });

  /*
    Where Back returns to (spec 027 FR-250). `from` is the list's own query
    string, carried on the link the row rendered.

    A STRING, and only ever used as a query on the events list — so the worst a
    crafted value can do is produce a list URL with junk parameters, which
    `readListParams` already corrects rather than rejects. It can never redirect
    anywhere else, because the path is written here and not taken from the
    parameter.
  */
  const from = typeof query.from === "string" ? query.from : "";
  // Prefixed per table (FR-257) — see the Admin page for why.
  const one = (key: string) =>
    typeof query[key] === "string" ? (query[key] as string) : undefined;
  const backHref = from ? `/super-admin/events?${from}` : "/super-admin/events";

  let event: EventAdminDetail;
  try {
    event = await adminFetch<EventAdminDetail>(`/super-admin/events/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.code === API_CODES.notFound) {
      notFound();
    }
    return (
      <main className="mx-auto w-full flex-1 px-6 py-8">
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
  // them on a focus-refetching query would replace the record that EventForm
  // and the ticket-type form are open forms OVER.
  const queryClient = getQueryClient();
  const [, content, fees, prefix, logoUrl, bannerUrl] = await Promise.all([
    prefetchInventory(queryClient, id),
    loadContent(id),
    loadFees(id),
    loadPrefix(id),
    loadBrandAsset(id, "logo"),
    loadBrandAsset(id, "banner"),
  ]);

  return (
    <EventDetailShell
      title={event.name}
      subtitle={`/${event.slug}`}
      basePath={`/super-admin/events/${id}`}
      active={tab}
      isAdmin={false}
      status={event.status}
      backHref={backHref}
      headerAction={
        <DeleteEventButton
          eventId={event.id}
          eventName={event.name}
          ticketTypeCount={event.ticket_types.length}
        />
      }
    >
      {tab === "edit" ? (
        <EventDetailsTab
          event={event}
          content={content}
          bannerPreviewUrl={bannerUrl}
        />
      ) : null}
      {tab === "content" ? (
        <EventContentTab eventId={event.id} content={content} />
      ) : null}
      {tab === "social" ? (
        <EventSocialTab eventId={event.id} content={content} />
      ) : null}
      {/*
        TWO TABS NOW (FR-256), replacing the single merged table. Both keep the
        HydrationBoundary: the ticket-type and package queries are prefetched on
        the server and the panels read them from that cache (FR-005r-ii).
      */}
      {tab === "tickets" ? (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <TicketsPanel
            event={event}
            search={one("tkt_q")}
            offered={one("tkt_offered")}
          />
        </HydrationBoundary>
      ) : null}
      {tab === "packages" ? (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <PackagesPanel
            event={event}
            search={one("pkg_q")}
            active={one("pkg_active")}
          />
        </HydrationBoundary>
      ) : null}
      {tab === "fees" ? (
        <FeeTabPanel
          fees={fees}
          search={one("fee_q")}
          scope={one("fee_scope")}
          feeType={one("fee_type")}
        />
      ) : null}
      {tab === "others" ? (
        <OthersTab
          eventId={id}
          color={event.brand_primary_color}
          logoUrl={logoUrl}
          prefix={prefix}
        />
      ) : null}
    </EventDetailShell>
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

async function loadFees(eventId: string): Promise<Page<FeeAdminView>> {
  try {
    return await adminFetch<Page<FeeAdminView>>(
      `/super-admin/fees?event_id=${encodeURIComponent(eventId)}&limit=100`,
    );
  } catch {
    return { items: [], page: 1, limit: 100, total: 0, total_pages: 0 };
  }
}

async function loadPrefix(eventId: string): Promise<string> {
  try {
    const view = await adminFetch<{ username_prefix: string }>(
      `/super-admin/events/${eventId}/prefix`,
    );
    return view.username_prefix;
  } catch {
    return "";
  }
}

/**
 * The event's current uploaded logo or banner, as a signed link, or null.
 *
 * The event payload carries neither object key, so without this read (which the
 * Super Admin did not have until migration 000050) the logo control could offer
 * no current value, and the form's banner preview showed `events.banner_url` —
 * the old text column — rather than the banner just uploaded through it (spec
 * 032 FR-021b). Failure is NULL rather than an error: a missing image must not
 * stop the tab rendering, and the banner preview then falls back to the column.
 *
 * `||`, not `??`, and the difference is the fallback. The API answers `null` for
 * an event with no asset — but a reader that only rejects nullish would pass an
 * empty string through, and `""` short-circuits the `?? event?.banner_url`
 * chain this feeds, so the typed column would never be previewed. Both guards
 * agree now; neither alone is load-bearing.
 */
async function loadBrandAsset(
  eventId: string,
  kind: BrandKind,
): Promise<string | null> {
  try {
    const view = await adminFetch<{ url: string | null }>(
      `/super-admin/events/${eventId}/brand/${kind}`,
    );
    return view.url || null;
  } catch {
    return null;
  }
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
