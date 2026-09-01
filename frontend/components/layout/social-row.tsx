"use client";

import { ContentIcon } from "@/components/icons/content-icon";
import { useCurrentEventSlug } from "@/hooks/event/useCurrentEventSlug";
import { useEventSocialLinks } from "@/hooks/event/useEventSocialLinks";
import { footerLinks } from "@/lib/social";

/**
 * The footer's social row (spec 024 US1/US3).
 *
 * A `"use client"` LEAF so SiteFooter stays a server component and keeps
 * evaluating `new Date().getFullYear()` on the server. The `<ul>` markup and
 * classes are byte-identical to the hardcoded row they replace (FR-024).
 *
 * Returns null — not an empty `<ul>` — in four cases, which are one case: there
 * is nothing to show. On a non-event page there is no slug (FR-023); on an event
 * with no links there is no data (FR-022); while the query is in flight there is
 * nothing yet; and on an event whose only channel is WhatsApp everything has
 * been filtered out (FR-021a). An empty `<ul>` would still occupy its flex slot
 * and shift the copyright line, which is exactly the "no empty placeholder" the
 * spec forbids.
 *
 * WhatsApp is excluded by `footerLinks`, not here — see lib/social.ts for why.
 */
export function SocialRow() {
  const slug = useCurrentEventSlug();
  const { data } = useEventSocialLinks(slug);

  const links = footerLinks(data);
  if (links.length === 0) return null;

  return (
    <ul className="flex items-center gap-4.5">
      {links.map((link) => (
        <li key={link.id}>
          <a
            href={link.url}
            target="_blank"
            rel="noreferrer"
            aria-label={link.platform_name}
            className="block text-white transition-opacity hover:opacity-70"
          >
            {/* size-6 matches the size={24} the hardcoded react-icons marks used. */}
            <ContentIcon name={link.icon} className="size-6" />
          </a>
        </li>
      ))}
    </ul>
  );
}
