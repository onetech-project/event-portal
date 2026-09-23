import { Ticket } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * An event's brand mark: its uploaded logo, or a mark that still says whose
 * event this is (spec 031 FR-007, FR-008).
 *
 * ## One rule, one file
 *
 * FR-008 requires the resolve rule to exist ONCE. Three surfaces wear it — the
 * guest purchase journey's header, the visitor leaderboard's board, and the
 * board's mission page — and before this component they disagreed: the header
 * hardcoded the platform mark, and the board fell back to the event's name as
 * bare text with no mark at all.
 *
 * ## The fallback is a mark, not an absence
 *
 * An event that has not uploaded a logo is ORDINARY, not an error, so it gets
 * the tinted square `SidebarShell` already uses — plus the event's NAME, which
 * is the difference from the sidebar's version. The sidebar deliberately shows
 * the icon alone, because the workspace and its event are named again in its
 * footer card and rendering the name twice produced an ambiguous query its own
 * test caught. Nothing names the event beside these three surfaces, so here the
 * name belongs. `showName` exists so the sidebar could adopt this component
 * without inheriting that.
 *
 * ## Why a plain <img>
 *
 * `next/image` was specified for this and withdrawn (spec 031, research R8).
 * Four reasons, all verified: Next 16's optimizer refuses to fetch from a
 * loopback address without `dangerouslyAllowLocalIP`, so every logo would 400
 * across local development and the whole acceptance run; `images.remotePatterns`
 * is build-time only, which `frontend/Dockerfile` explicitly refuses ("no
 * NEXT_PUBLIC_* build args… promote the UAT image to prod"); a production build
 * renders a broken image rather than throwing when a host is unconfigured; and
 * the optimizer fetches server-side, where the browser-facing store address is
 * not necessarily reachable. The object store serves these directly instead.
 *
 * A SERVER component. The surfaces that already have the event render it
 * directly; the guest header, whose layout has no event, wraps it in a client
 * leaf that resolves one (`HeaderEventMark`). That split is the same one
 * `SiteFooter`/`SocialRow` and `SiteHeader`/`HelpLink` already use.
 */
export function EventMark({
  name,
  logoUrl,
  className,
  showName = true,
  icon = <Ticket className="size-5" />,
}: Readonly<{
  /** The event's name: the logo's alt text, and the visible label without one. */
  name: string;
  /** The uploaded logo's public address. Null or "" takes the fallback — the
   *  API answers both, so neither may be treated as a bug. */
  logoUrl: string | null;
  /** Sizes the logo. Each surface caps HEIGHT and leaves width free: spec 016
   *  FR-023b, after a 200px mark in a 130px bar was tried on 2026-08-19 and
   *  reversed for taking too much of the viewport before any content showed. */
  className?: string;
  showName?: boolean;
  icon?: ReactNode;
}>) {
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt={name}
        className={cn("w-auto object-contain", className)}
      />
    );
  }

  return (
    <span className="flex items-center gap-2.5">
      {/* aria-hidden: the glyph is decoration, and the name beside it is what
          carries the meaning. Without this a screen reader announces a generic
          ticket icon before the event it belongs to. */}
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary"
      >
        {icon}
      </span>
      {/* NO COLOUR CLASS: the name INHERITS it. This mark renders on two very
          different grounds — the guest header's dark brand band and the
          leaderboard's own themed surface — and a fixed `text-foreground` would
          be dark-on-dark in the light theme's header. Each caller sets the
          colour it needs. */}
      {showName ? <span className="text-lg font-extrabold">{name}</span> : null}
    </span>
  );
}
