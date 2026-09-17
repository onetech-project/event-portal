import type { ReactNode } from "react";

/**
 * The board's top bar: the event's logo on the left, and whatever the visitor's
 * state calls for on the right (design node 1493-53).
 *
 * The RIGHT side is a slot rather than a decision made here. Anonymous, it holds
 * "COME JOIN US!"; recognised, the visitor's chip. Both are client components
 * with their own event handlers, and taking them as children keeps this one
 * free of the directive.
 *
 * An event with no brand logo gets its NAME instead of an empty box: the header
 * still says whose board this is.
 */
export function LeaderboardHeader({
  event,
  right,
}: Readonly<{
  event: { name: string; logo_url: string };
  right?: ReactNode;
}>) {
  return (
    <header className="flex items-center justify-between gap-4">
      {event.logo_url ? (
        // A plain <img>: the logo is served by the object store under an
        // address `next/image` would have to be configured to trust, and it is
        // a small brand asset rather than a picture worth optimising.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={event.logo_url}
          alt={event.name}
          className="h-12 w-auto max-w-40 object-contain sm:h-15.5"
        />
      ) : (
        <span className="text-lg font-extrabold text-foreground">
          {event.name}
        </span>
      )}
      {right}
    </header>
  );
}
