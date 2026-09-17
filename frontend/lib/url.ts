/**
 * THE link check — one function for every address this application accepts,
 * renders or warns about (consolidated 2026-09-16).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT WAS WRITTEN TWICE, WITH THE SAME RULE AND TWO NAMES.
 *
 * `lib/social.ts` had `isRenderableUrl` — a guest-page guard, because a stored
 * `javascript:` URL must never reach an `href` — and `schema/points/story.ts`
 * had `isStoryLink`, the mission's field check. Both asked the same question in
 * the same way, and a third caller was about to ask it a third time. One of
 * them relaxing its scheme list without the other is how a `javascript:` URL
 * ends up refused at one field and rendered on another page.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The rule is HTTP or HTTPS with a host, and nothing about the path: what a
 * particular field additionally requires is that field's business, stated where
 * the field is. The scheme list is the security half — `javascript:` and
 * `file:` parse perfectly well as URLs and are neither somewhere a reader may
 * be sent nor something an operator meant to type.
 *
 * `URL` parses rather than a regular expression, deliberately: a pattern with a
 * host in it accepts `https://instagram.com.example.net`, and the whole point
 * of reading a host is to know which one it actually is.
 */

/** True for an address a browser could open and this application may render. */
export function isLink(raw: string): boolean {
  return parseLink(raw) !== null;
}

/**
 * The address's host, lowercased and without a leading `www.`, or null when it
 * is not a link at all.
 *
 * Callers compare hosts — "is this really a TikTok address?" — and each one
 * doing its own `new URL(...).host.replace(...)` is how two screens disagree
 * about whether `WWW.TikTok.com` matches.
 */
export function linkHost(raw: string): string | null {
  const parsed = parseLink(raw);
  if (parsed === null) return null;
  return parsed.hostname.toLowerCase().replace(/^www\./, "");
}

function parseLink(raw: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return parsed.hostname === "" ? null : parsed;
}
