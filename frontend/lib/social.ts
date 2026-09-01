import type { EventSocialLink } from "@/types/event/event";

/**
 * The operator's own WhatsApp, and the header Help link's destination whenever
 * the current event has not supplied one of its own.
 *
 * Extracted from site-header.tsx rather than left inline so a test can pin THIS
 * value instead of duplicating the literal — a duplicated number would drift the
 * moment the real one changed, and the test would keep passing against the stale
 * copy.
 */
export const OPERATOR_WHATSAPP_URL = "https://wa.me/6285894311174";

/**
 * The seeded id of the WhatsApp platform (migration 000018).
 *
 * Resolving by ID, never by name, is deliberate and is the reason the seeded ids
 * are a documented schema contract: an admin renaming the row — "WhatsApp" to
 * "WhatsApp Business", say — must not silently break the Help link on every
 * event. The same reasoning already governs `order_statuses.id = 1 = PENDING`.
 */
export const WHATSAPP_PLATFORM_ID = 1;

/**
 * Whether a stored URL is safe to put in an href.
 *
 * A link whose URL is malformed must fall back rather than render a dead target
 * (FR-020). The scheme check is also an XSS guard: `javascript:` is refused at
 * write time, but a value already in the database from any other route must not
 * reach an href on a guest page.
 */
export function isRenderableUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.host !== ""
    );
  } catch {
    return false;
  }
}

/**
 * The header Help link's destination.
 *
 * Total by construction: every branch returns a real URL, so the link is never
 * absent, never inert, and never dead — which is what FR-020 requires, including
 * while the event is still loading and on every non-event page.
 *
 * Pass `undefined` for links whenever there is no event in hand. Do NOT pass a
 * loading flag: `useEventSocialLinks("")` is disabled on non-event pages, and a
 * disabled query in TanStack Query v5 reports `pending` FOREVER — branching on
 * that would leave the Help link in a permanent loading state on the homepage.
 */
export function resolveHelpHref(links: EventSocialLink[] | undefined): string {
  const whatsapp = links?.find((l) => l.platform_id === WHATSAPP_PLATFORM_ID);
  if (whatsapp && isRenderableUrl(whatsapp.url)) return whatsapp.url;
  return OPERATOR_WHATSAPP_URL;
}

/** Every link with a usable URL, whatever platform it is on. */
export function renderableLinks(
  links: EventSocialLink[] | undefined,
): EventSocialLink[] {
  return (links ?? []).filter((l) => isRenderableUrl(l.url));
}

/**
 * The links the FOOTER should draw.
 *
 * WhatsApp is deliberately excluded: on an event page it is already the
 * header's Help destination, so drawing it again in the footer puts the same
 * channel on screen twice and makes the Help link look like one of several
 * equal choices rather than the support route. The header wins because it is
 * the one a guest looks for when they need help.
 *
 * This is a display rule, not a storage rule. The WhatsApp link is still stored,
 * still returned on the event detail read, and still what resolves the Help
 * href — it is only omitted from the footer row.
 *
 * An event whose ONLY link is WhatsApp therefore renders no footer row at all,
 * which is the correct reading of "nothing to show" rather than a special case.
 */
export function footerLinks(
  links: EventSocialLink[] | undefined,
): EventSocialLink[] {
  return renderableLinks(links).filter(
    (l) => l.platform_id !== WHATSAPP_PLATFORM_ID,
  );
}
