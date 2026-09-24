import { VenueGuidelinesCard } from "@/components/visitor/event/venue-guidelines-card";
import { InfoCell } from "@/components/visitor/event/info-cell";
import { CellSeparator } from "@/components/visitor/event/cell-separator";
import {
  CalendarDays,
  Image as ImageIcon,
  MapPin,
  MoveRight,
  Users,
} from "lucide-react";
import Link from "next/link";

import { ContentIcon } from "@/components/icons/content-icon";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatDateRange, formatVisitorCount } from "@/lib/format";
import type { EventDetail } from "@/types/event/event";

/**
 * The guest event detail page's markup (spec 008 US4, Figma 4-5): banner,
 * schedule and venue bar, CMS-authored description and content blocks.
 *
 * Purely presentational, and deliberately not a client component — there is
 * nothing interactive on this screen, so the whole of it renders on the server
 * (frontend-architecture-refactor FR-023). The event arrives already fetched.
 *
 * Tickets are NOT here (clarification 2026-08-05): Buy Tickets leads to
 * /events/[slug]/tickets, which is the only screen paying for live-quota reads.
 */
export function EventDetailView({ event }: { event: EventDetail }) {
  return (
    <div className="flex-1">
      {/* Hero (Figma 4-5): full-bleed square banner. The white content sheet
          below rises over the image's foot with rounded TOP corners — the
          rounding belongs to the sheet, not the image — and the dark info bar
          straddles the sheet's top edge (clarification 2026-08-05). */}
      <section>
        {event.banner_url !== null ? (
          // A signed link to the uploaded banner, or the URL an operator typed
          // (spec 032 FR-021). Either way an ordinary remote image.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={event.banner_url}
            alt=""
            className="h-80 w-full object-cover sm:h-112"
          />
        ) : (
          // No banner authored: gray block + image icon, never a bare gap
          // (clarification 2026-08-05).
          <div
            aria-hidden
            className="flex h-64 w-full items-center justify-center bg-muted sm:h-80"
          >
            <ImageIcon className="size-12 text-muted-foreground/60" />
          </div>
        )}

        {/* pt-px keeps the bar's negative margin from collapsing through this
            sheet and dragging the sheet itself up instead of the bar. */}
        <div className="relative -mt-10 rounded-t-3xl bg-background pt-px">
          <div className="mx-auto w-full max-w-6xl px-6">
            <div className="-mt-10 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-foreground px-6 py-4 text-background shadow-lg">
              <h1 className="sr-only">{event.name}</h1>
              <InfoCell
                icon={<CalendarDays aria-hidden className="size-5" />}
                label="Dates"
              >
                {formatDateRange(event.start_date, event.end_date)}
              </InfoCell>
              {event.scale !== null && event.scale > 0 ? (
                <>
                  <CellSeparator />
                  <InfoCell
                    icon={<Users aria-hidden className="size-5" />}
                    label="Scale"
                  >
                    {formatVisitorCount(event.scale)}+ Visitors
                  </InfoCell>
                </>
              ) : null}
              <CellSeparator />
              <InfoCell
                icon={<MapPin aria-hidden className="size-5" />}
                label="Venue"
              >
                {event.venue}
                <span className="block text-xs opacity-70">
                  {event.address}
                </span>
              </InfoCell>

              {event.has_terms ? (
                <Link
                  href={`/events/${encodeURIComponent(event.slug)}/tickets`}
                  className="flex flex-wrap items-center justify-center gap-2 rounded-lg bg-brand px-6 py-4 text-sm font-bold text-brand-foreground uppercase transition-opacity hover:opacity-90"
                >
                  Buy Tickets <MoveRight aria-hidden className="size-4" />
                </Link>
              ) : (
                // No authored T&C = nothing to agree to = booking closed (409001
                // server-side); the disabled control says why instead of 404ing.
                <span
                  aria-disabled="true"
                  title="Ticket sales open once the organizer publishes the Terms & Conditions."
                  className="flex h-11 items-center rounded-lg bg-muted px-6 text-sm font-bold text-muted-foreground uppercase"
                >
                  Sales not open yet
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      <main className="mx-auto w-full max-w-6xl px-6 pb-14">
        <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
          <div className="space-y-10">
            {event.description !== null && event.description !== "" ? (
              <section aria-label="About the event">
                <h2 className="text-2xl font-bold tracking-tight">
                  About the event
                </h2>
                {/* Sanitized server-side on write (bluemonday); rendered verbatim. */}
                <div
                  className="prose-content mt-3 text-sm leading-6 text-muted-foreground [&_a]:underline [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mb-3 [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:pl-6"
                  dangerouslySetInnerHTML={{ __html: event.description }}
                />
              </section>
            ) : null}

            {event.activities.length > 0 ? (
              <section aria-label="Main event activities">
                <h2 className="text-2xl font-bold tracking-tight">
                  Main event activities
                </h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  {event.activities.map((activity) => (
                    <Card key={activity.id} className="gap-0 bg-muted/20">
                      <CardHeader>
                        <span className="flex size-10 items-center justify-center rounded-full bg-brand-surface text-brand">
                          <ContentIcon
                            name={activity.icon ?? "info"}
                            className="size-5"
                          />
                        </span>
                      </CardHeader>
                      <CardContent>
                        <h3 className="pt-3 font-semibold">{activity.title}</h3>
                        <p className="pt-1 text-sm leading-5 text-muted-foreground">
                          {activity.description}
                        </p>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            ) : null}

            {event.guest_stars.length > 0 ? (
              <section aria-label="Featured guests">
                <h2 className="text-2xl font-bold tracking-tight">
                  Featured guests
                </h2>
                <ul className="mt-4 flex flex-wrap gap-2">
                  {event.guest_stars.map((star) => (
                    <li
                      key={star.id}
                      className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium"
                    >
                      {star.name}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>

          <aside className="space-y-4 lg:sticky lg:top-6">
            <VenueGuidelinesCard event={event} />
          </aside>
        </div>
      </main>
    </div>
  );
}
