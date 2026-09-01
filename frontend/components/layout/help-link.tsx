"use client";

import { FaWhatsapp } from "react-icons/fa6";

import { useCurrentEventSlug } from "@/hooks/event/useCurrentEventSlug";
import { useEventSocialLinks } from "@/hooks/event/useEventSocialLinks";
import { resolveHelpHref } from "@/lib/social";

/**
 * The header's Help link (spec 024 US2).
 *
 * A `"use client"` LEAF, so SiteHeader stays a server component — the same shape
 * SiteNav already uses. The markup and classes below are byte-identical to what
 * site-header.tsx rendered inline before, because FR-024 keeps the layout
 * unchanged; only the destination moved.
 *
 * On an event page it points at that event's WhatsApp; everywhere else, and
 * whenever the event has no WhatsApp or an unusable one, at the operator's
 * number.
 *
 * NOTE the deliberate absence of a loading branch. `useEventSocialLinks("")` is
 * `enabled: false` on every non-event page, and a disabled query in TanStack
 * Query v5 sits at `status: "pending"` forever — so a component that rendered a
 * spinner or a disabled link while `isPending` would break the Help link on the
 * homepage permanently. The href resolves from DATA presence alone, and its
 * fallback is total, so there is nothing to wait for: the server render and the
 * first client render both show the operator's number, and an event's own
 * WhatsApp swaps in once the query lands.
 */
export function HelpLink() {
  const slug = useCurrentEventSlug();
  const { data: links } = useEventSocialLinks(slug);

  return (
    <a
      href={resolveHelpHref(links)}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-2 text-base font-bold tracking-[0.4px] text-white transition-opacity hover:opacity-80"
    >
      {/* WhatsApp green, straight from the design. */}
      <FaWhatsapp aria-hidden size={24} className="text-[#25d366]" />
      Help
    </a>
  );
}
