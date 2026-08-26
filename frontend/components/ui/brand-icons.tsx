import type { IconType } from "react-icons";
import {
  FaBehance,
  FaBluesky,
  FaDiscord,
  FaDribbble,
  FaFacebookF,
  FaFlickr,
  FaGithub,
  FaInstagram,
  FaLine,
  FaLinkedin,
  FaMastodon,
  FaMedium,
  FaPinterest,
  FaReddit,
  FaSlack,
  FaSnapchat,
  FaSoundcloud,
  FaSpotify,
  FaTelegram,
  FaThreads,
  FaTiktok,
  FaTumblr,
  FaTwitch,
  FaVimeo,
  FaVk,
  FaWeibo,
  FaWeixin,
  FaWhatsapp,
  FaXTwitter,
  FaYoutube,
} from "react-icons/fa6";

/**
 * Brand key -> renderable mark (spec 024).
 *
 * These are STATIC imports on purpose, and it is the one asymmetry between the
 * two icon catalogs: lucide resolves a key through `DynamicIcon`, which gives
 * per-icon lazy chunks, so its 2,007 keys cost nothing until used. react-icons
 * ships no dynamic import map, so a brand key can only be resolved by having
 * imported its component. Every entry here is therefore bundle weight — which is
 * exactly why `brandIconsData` is curated rather than generated from the whole
 * package.
 *
 * The keys MUST match `brandIconsData` exactly, in both directions:
 *   - a key here with no metadata entry is unsearchable in the picker;
 *   - a metadata entry with no key here would offer a glyph that cannot render.
 * `scripts/generate-icon-keys.test.ts` asserts both.
 */
export const BRAND_ICONS: Record<string, IconType> = {
  whatsapp: FaWhatsapp,
  instagram: FaInstagram,
  // `x-twitter`, not `x`: lucide already has an `x` (the close mark), and a key
  // that alone identifies a mark is worth more than a shorter one. The
  // cross-catalog collision test in generate-icon-keys.test.ts enforces this.
  "x-twitter": FaXTwitter,
  youtube: FaYoutube,
  tiktok: FaTiktok,
  // FaFacebookF is the bare "f" glyph the existing footer design used, not the
  // rounded-square badge FaFacebook draws.
  facebook: FaFacebookF,
  linkedin: FaLinkedin,
  github: FaGithub,
  discord: FaDiscord,
  telegram: FaTelegram,
  threads: FaThreads,
  spotify: FaSpotify,
  soundcloud: FaSoundcloud,
  twitch: FaTwitch,
  pinterest: FaPinterest,
  snapchat: FaSnapchat,
  reddit: FaReddit,
  medium: FaMedium,
  behance: FaBehance,
  dribbble: FaDribbble,
  vimeo: FaVimeo,
  line: FaLine,
  weibo: FaWeibo,
  // WeChat's Font Awesome glyph is named after its Chinese product name, Weixin.
  wechat: FaWeixin,
  tumblr: FaTumblr,
  flickr: FaFlickr,
  bluesky: FaBluesky,
  mastodon: FaMastodon,
  slack: FaSlack,
  vk: FaVk,
};
