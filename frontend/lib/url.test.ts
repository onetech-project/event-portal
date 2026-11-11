import { describe, expect, it } from "vitest";

import { isLink, linkHost } from "./url";

/**
 * THE link check, consolidated 2026-09-16.
 *
 * It was written twice — `isRenderableUrl` guarding guest-page hrefs and
 * `isStoryLink` guarding the mission's field — with the same rule under two
 * names. These assertions belong to both callers at once, which is the point of
 * there being one function: a scheme list relaxed here cannot be relaxed for
 * one surface and not the other.
 */
describe("isLink", () => {
  it("takes an address a browser could open", () => {
    for (const raw of [
      "https://instagram.com/stories/manjo.expo/324",
      "http://instagram.com/stories/manjo.expo/324",
      "https://l.instagram.com/?u=abc",
      "https://wa.me/6285894311174",
      "  https://example.com/a  ",
      "https://example.com",
    ]) {
      expect(isLink(raw), raw).toBe(true);
    }
  });

  it("refuses what is not an address at all", () => {
    for (const raw of [
      "",
      "   ",
      "not a url",
      "instagram.com/stories/a",
      "https://",
    ]) {
      expect(isLink(raw), raw).toBe(false);
    }
  });

  it("refuses schemes a reader must not be sent to", () => {
    /*
      THE SECURITY HALF, and the reason the scheme list is a list rather than
      "anything `URL` parses". Both of these are perfectly well-formed URLs. A
      stored `javascript:` value reaching an `href` on a guest page is exactly
      what the guard in `lib/social.ts` exists for (spec 024 FR-020).
    */
    for (const raw of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "mailto:someone@example.com",
      "tel:+6281234567890",
    ]) {
      expect(isLink(raw), raw).toBe(false);
    }
  });
});

describe("linkHost", () => {
  it("lowercases the host and drops a leading www.", () => {
    // Callers compare hosts — "is this really a TikTok address?" — and each one
    // doing its own trimming is how two screens come to disagree about whether
    // `WWW.TikTok.com` matches.
    expect(linkHost("https://WWW.TikTok.com/@manjo")).toBe("tiktok.com");
    expect(linkHost("https://instagram.com/manjo")).toBe("instagram.com");
  });

  it("keeps a subdomain that is not www", () => {
    // `l.instagram.com` is a DIFFERENT host from `instagram.com`, and a warning
    // that folded them would stop telling an operator where their link points.
    expect(linkHost("https://l.instagram.com/?u=a")).toBe("l.instagram.com");
  });

  it("answers null for something that is not a link", () => {
    expect(linkHost("not a url")).toBeNull();
    expect(linkHost("javascript:alert(1)")).toBeNull();
  });
});
