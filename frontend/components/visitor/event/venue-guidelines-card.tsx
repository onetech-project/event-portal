import { Image as ImageIcon } from "lucide-react";
import { ContentIcon } from "@/components/icons/content-icon";
import type { EventDetail } from "@/types/event/event";

export function VenueGuidelinesCard({ event }: { event: EventDetail }) {
  if (event.guidelines.length === 0) return null;
  return (
    <section
      aria-label="Event guidelines"
      className="overflow-hidden rounded-xl border bg-card"
    >
      <div className="relative border-b bg-foreground text-background">
        {event.banner_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={event.banner_url}
            alt={event.name}
            className="h-56 w-full object-cover"
          />
        ) : (
          <div
            aria-hidden
            className="flex h-56 w-full items-center justify-center bg-muted"
          >
            <ImageIcon className="size-8 text-muted-foreground/60" />
          </div>
        )}
        <div className="absolute bottom-0 px-5 py-3 w-full bg-linear-to-t from-black to-transparent">
          <p className="font-semibold">{event.venue}</p>
          <p className="text-xs opacity-70">{event.address}</p>
        </div>
      </div>
      <div className="px-5 py-4 bg-muted/20">
        <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
          Event guidelines
        </h2>
        <ul className="mt-3 space-y-3">
          {event.guidelines.map((guideline) => (
            <li
              key={guideline.id}
              className="flex items-start gap-2 text-sm leading-5"
            >
              <span className="mt-0.5 shrink-0 text-brand">
                <ContentIcon
                  name={guideline.icon ?? "info"}
                  className="size-4"
                />
              </span>
              {guideline.description}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
