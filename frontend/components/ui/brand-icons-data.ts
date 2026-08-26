/**
 * Brand icon catalog metadata (spec 024).
 *
 * This is the SINGLE SOURCE for which brand keys exist. Three things read it and
 * they must never disagree:
 *
 *   1. `scripts/generate-icon-keys.mjs` parses this file to emit
 *      `backend/internal/event/iconkeys/brand_icon_keys.txt`, which the Go
 *      validator embeds. That is what makes "every key the picker offers is
 *      accepted by the server" mechanical rather than a review convention.
 *   2. `components/ui/brand-icons.tsx` maps each key to a real component. A key
 *      here with no entry there would offer a glyph that cannot render.
 *   3. The picker searches `name` and `tags`.
 *
 * `scripts/generate-icon-keys.test.ts` fails if any of the three drift apart.
 *
 * WHY THIS IS CURATED RATHER THAN GENERATED FROM THE WHOLE PACKAGE, stated
 * plainly because it is the one place spec 024's two catalogs are not symmetric:
 * lucide ships a dynamic import map, so its 2,007 keys cost nothing until one is
 * used. react-icons has no such map, so every renderable brand key must be a
 * STATIC import and therefore real bundle weight. Generating from all ~3,400
 * Simple Icons or every Font Awesome brand would put the entire set in the
 * bundle to serve nine seeded platforms. The list below is bounded on purpose —
 * add a brand when a platform needs it, not speculatively.
 *
 * The source is Font Awesome 6 Brands (`react-icons/fa6`), which is already this
 * app's brand icon source (the pre-spec-024 footer drew from it) and is in
 * Next's default `optimizePackageImports`. Simple Icons was considered and
 * rejected: it no longer ships a LinkedIn mark, so it cannot cover the eight
 * platforms the seed requires.
 */
export const brandIconsData: Array<{ name: string; tags: string[] }> = [
  { name: "whatsapp", tags: ["chat", "message", "support", "help"] },
  { name: "instagram", tags: ["photo", "social", "ig", "meta"] },
  { name: "x-twitter", tags: ["x", "twitter", "tweet", "social"] },
  { name: "youtube", tags: ["video", "channel", "stream"] },
  { name: "tiktok", tags: ["video", "short", "social"] },
  { name: "facebook", tags: ["social", "meta", "fb", "page"] },
  { name: "linkedin", tags: ["professional", "work", "social"] },
  { name: "github", tags: ["code", "repository", "developer"] },
  { name: "discord", tags: ["chat", "community", "server", "voice"] },
  { name: "telegram", tags: ["chat", "message", "channel"] },
  { name: "threads", tags: ["social", "meta", "text"] },
  { name: "spotify", tags: ["music", "audio", "playlist", "podcast"] },
  { name: "soundcloud", tags: ["music", "audio", "track", "dj"] },
  { name: "twitch", tags: ["stream", "live", "gaming", "video"] },
  { name: "pinterest", tags: ["photo", "board", "inspiration"] },
  { name: "snapchat", tags: ["photo", "social", "story"] },
  { name: "reddit", tags: ["forum", "community", "social"] },
  { name: "medium", tags: ["blog", "article", "writing"] },
  { name: "behance", tags: ["portfolio", "design", "creative"] },
  { name: "dribbble", tags: ["portfolio", "design", "creative"] },
  { name: "vimeo", tags: ["video", "film", "stream"] },
  { name: "line", tags: ["chat", "message", "japan", "thailand"] },
  { name: "weibo", tags: ["social", "china", "microblog"] },
  { name: "wechat", tags: ["chat", "message", "china", "weixin"] },
  { name: "tumblr", tags: ["blog", "social", "post"] },
  { name: "flickr", tags: ["photo", "gallery", "album"] },
  { name: "bluesky", tags: ["social", "microblog", "post"] },
  { name: "mastodon", tags: ["social", "fediverse", "microblog"] },
  { name: "slack", tags: ["chat", "workspace", "team"] },
  { name: "vk", tags: ["social", "russia", "vkontakte"] },
];
