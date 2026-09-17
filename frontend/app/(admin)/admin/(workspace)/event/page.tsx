import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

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
import { ApiError, adminFetch } from "@/lib/server/api";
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
 * Event Management for an event Admin (spec 027 FR-230, FR-232).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT LANDS STRAIGHT ON THE DETAIL. NO LIST, NO EVENT PICKER.
 *
 * An Admin holds exactly one event, so a list of one is a wasted navigation —
 * and `/admin` redirects here (FR-222), which makes this the first screen of
 * the workspace rather than a page inside it.
 *
 * NO EVENT ID APPEARS ANYWHERE, in the path or in a query. Every read below
 * goes to an `/admin/event…` route whose event is forced from the session, so
 * there is no parameter for a client to change. That is the scoping; the shell
 * below just renders it.
 *
 * TWO THINGS ARE ABSENT AND BOTH ARE DELIBERATE: there is no delete control in
 * the header (FR-229), and the page has no route to create an event. Each is
 * withheld by the API independently — absence from this file is presentation,
 * never the guarantee (FR-218).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * This page was the brand-colour form alone until 2026-09-11. The colour is now
 * the Brand tab, and the visitor-handle prefix — the gap FR-219 recorded and
 * accepted — is the Prefix tab.
 */
export default async function EventManagementPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const query = await searchParams;
  const tab = resolveEventTab(query.tab, { isAdmin: true });
  // Each table's filters carry a PREFIX (FR-257): the tab is already in the
  // address, so a bare `?search=` would be read by whichever table is mounted.
  const one = (key: string) =>
    typeof query[key] === "string" ? (query[key] as string) : undefined;

  let event: EventAdminDetail;
  try {
    event = await adminFetch<EventAdminDetail>("/admin/event");
  } catch (error) {
    return (
      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8">
        <StatusAlert>
          {error instanceof ApiError
            ? error.message
            : "Could not load your event."}
        </StatusAlert>
      </main>
    );
  }

  const queryClient = getQueryClient();
  const [, content, fees, prefix, logoUrl] = await Promise.all([
    prefetchInventory(queryClient, event.id),
    loadContent(),
    loadFees(),
    loadPrefix(),
    loadLogo(),
  ]);

  return (
    <EventDetailShell
      title={event.name}
      subtitle={`/${event.slug}`}
      basePath="/admin/event"
      active={tab}
      isAdmin
      status={event.status}
    >
      {tab === "edit" ? (
        <EventDetailsTab event={event} workspace="admin" content={content} />
      ) : null}
      {tab === "content" ? (
        <EventContentTab
          eventId={event.id}
          workspace="admin"
          content={content}
        />
      ) : null}
      {tab === "social" ? (
        <EventSocialTab
          eventId={event.id}
          workspace="admin"
          content={content}
        />
      ) : null}
      {/*
        TWO TABS NOW (FR-256). Both keep the HydrationBoundary: the ticket-type
        and package queries are prefetched on the server, and the panels read
        them from that cache rather than refetching on mount (FR-005r-ii).
      */}
      {tab === "tickets" ? (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <TicketsPanel
            event={event}
            workspace="admin"
            search={one("tkt_q")}
            offered={one("tkt_offered")}
          />
        </HydrationBoundary>
      ) : null}
      {tab === "packages" ? (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <PackagesPanel
            event={event}
            workspace="admin"
            search={one("pkg_q")}
            active={one("pkg_active")}
          />
        </HydrationBoundary>
      ) : null}
      {tab === "fees" ? (
        // The platform's global fees appear here READ-ONLY, alongside this
        // event's own. They are not this organiser's to change — which is
        // precisely what makes handing them the tab safe (FR-228).
        <FeeTabPanel
          fees={fees}
          surface={{ workspace: "admin" }}
          search={one("fee_q")}
          scope={one("fee_scope")}
          feeType={one("fee_type")}
        />
      ) : null}
      {tab === "others" ? (
        <OthersTab
          eventId={event.id}
          workspace="admin"
          color={event.brand_primary_color}
          logoUrl={logoUrl}
          prefix={prefix}
        />
      ) : null}
    </EventDetailShell>
  );
}

/**
 * Seeds both inventory lists into the request's query cache (FR-005r-ii).
 *
 * The event id is needed as a QUERY KEY — the hydrated hooks key on it — but
 * not as a scope: the `/admin/ticket-types` and `/admin/packages` reads force
 * the event from the session, and the id sent here is the caller's own anyway.
 */
async function prefetchInventory(
  queryClient: ReturnType<typeof getQueryClient>,
  eventId: string,
): Promise<void> {
  await Promise.all([
    queryClient.prefetchQuery({
      queryKey: queryKeys.adminTicketTypes(eventId),
      queryFn: () => adminFetch<TicketTypeAdminView[]>("/admin/ticket-types"),
    }),
    queryClient.prefetchQuery({
      queryKey: queryKeys.adminPackages(eventId),
      queryFn: () => adminFetch<PackageAdminView[]>("/admin/packages"),
    }),
  ]);
}

async function loadFees(): Promise<Page<FeeAdminView>> {
  try {
    return await adminFetch<Page<FeeAdminView>>("/admin/fees?limit=100");
  } catch {
    return { items: [], page: 1, limit: 100, total: 0, total_pages: 0 };
  }
}

/**
 * The event's current logo, or null. Read through the Admin's own
 * session-scoped route, which carries no event id — the event comes from the
 * session, which is what keeps another event's branding unaddressable here.
 *
 * Failure is NULL rather than an error: a missing logo must not stop the tab
 * rendering.
 */
async function loadLogo(): Promise<string | null> {
  try {
    const view = await adminFetch<{ url: string | null }>("/admin/brand/logo");
    return view.url ?? null;
  } catch {
    return null;
  }
}

async function loadPrefix(): Promise<string> {
  try {
    const view = await adminFetch<{ username_prefix: string }>(
      "/admin/event/prefix",
    );
    return view.username_prefix;
  } catch {
    return "";
  }
}

async function loadContent(): Promise<EventContent> {
  const [terms, activities, guestStars, guidelines, socialLinks, platforms] =
    await Promise.all([
      loadTerms(),
      collection<ActivityBlock>("activities"),
      collection<GuestStarBlock>("guest-stars"),
      collection<GuidelineBlock>("guidelines"),
      collection<EventSocialLink>("social-media"),
      loadSocialPlatforms(),
    ]);

  return {
    terms,
    activities,
    guestStars,
    guidelines,
    socialLinks,
    // Retired platforms are dropped HERE, once (spec 024 FR-005).
    socialPlatforms: platforms.filter((platform) => platform.is_active),
  };
}

/** Null while unauthored — a state, not a failure (the API answers 404002). */
async function loadTerms(): Promise<string | null> {
  try {
    const terms = await adminFetch<EventTerms>("/admin/event/terms");
    return terms.content;
  } catch {
    return null;
  }
}

/**
 * The PLATFORM's social-media master list, which an event Admin reads but does
 * not own — creating, renaming and retiring a platform stays the Super Admin's.
 *
 * `/admin/social-platforms`, NOT `/super-admin/social-media`. The Super Admin's
 * route is permissioned to role 5 alone, so an Admin reaching it is refused —
 * and because this read falls back to `[]` on any failure, the refusal would be
 * SILENT: the Social tab would render with an empty platform dropdown and no
 * explanation. That fallback is right (a master list that will not load must
 * not put a red banner over the whole content surface), which is exactly why
 * the Admin needed a route of their own rather than a `catch` that hides a 403.
 */
async function loadSocialPlatforms(): Promise<SocialPlatform[]> {
  try {
    return await adminFetch<SocialPlatform[]>("/admin/social-platforms");
  } catch {
    return [];
  }
}

async function collection<T>(kind: string): Promise<T[]> {
  try {
    return await adminFetch<T[]>(`/admin/event/${kind}`);
  } catch {
    return [];
  }
}
