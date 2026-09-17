import { describe, expect, it } from "bun:test";

import {
  INVALID_STORY_LINK,
  storyLinkSchema,
  storySubmissionSchema,
} from "./story";

describe("storyLinkSchema", () => {
  // FR-045: a visitor may claim the mission without pasting an address.
  it("accepts an empty box", () => {
    expect(storyLinkSchema.safeParse("").success).toBe(true);
    expect(storyLinkSchema.safeParse("   ").success).toBe(true);
  });

  it("accepts a link however it was shared", () => {
    /*
      WHAT THIS NOW ACCEPTS is the change (clarified 2026-09-16). The rule
      refused everything but `https://instagram.com/stories/…`, and a visitor
      pasting what their share sheet gave them — a shortlink, a profile, a
      story on another platform — was told their claim was wrong when it was
      not. Nothing is verified from the link (FR-050).
    */
    for (const link of [
      "https://instagram.com/stories/jive.expo/324",
      "https://www.instagram.com/stories/jive.expo/324/",
      "https://www.instagram.com/stories/jive.expo/324?igsh=MzRlODBiNWFlZA==",
      "  https://instagram.com/stories/jive.expo/324  ",
      "https://l.instagram.com/?u=abc",
      "https://instagram.com/p/Cxyz/",
      "http://instagram.com/stories/jive.expo/324",
      "https://www.tiktok.com/@jive/video/7",
    ]) {
      expect(storyLinkSchema.safeParse(link).success, link).toBe(true);
    }
  });

  /*
    The scheme and host are PARSED rather than matched: `javascript:alert(1)`
    and `file:///etc/passwd` are perfectly well-formed URLs and neither is
    somewhere a link in a page can lead.
  */
  it("refuses what is not a link at all, with the fixed sentence", () => {
    for (const link of [
      "not a url",
      "instagram.com/stories/jive.expo/324",
      "https://",
      "javascript:alert(1)",
      "file:///etc/passwd",
    ]) {
      const parsed = storyLinkSchema.safeParse(link);
      expect(parsed.success, link).toBe(false);
      expect(parsed.error?.issues[0]?.message).toBe(INVALID_STORY_LINK);
    }
  });

  // The predicate itself is `isLink` in `lib/url.ts` since 2026-09-16 — THE
  // link check this application uses, shared with the guest pages' href guard —
  // and it is asserted there. What belongs here is that this FIELD uses it and
  // that an empty box is still fine.
});

describe("storySubmissionSchema", () => {
  const proofs = { follow_event: "u1", follow_platform: "u2", story: "u3" };

  it("takes the three proofs and an optional link", () => {
    expect(
      storySubmissionSchema.safeParse({ story_link: "", ...proofs }).success,
    ).toBe(true);
  });

  // FR-051: the mission is all three proofs, never a subset.
  it("refuses a claim missing a proof", () => {
    for (const missing of [
      "follow_event",
      "follow_platform",
      "story",
    ] as const) {
      const claim: Record<string, string> = { story_link: "", ...proofs };
      claim[missing] = "";
      expect(storySubmissionSchema.safeParse(claim).success, missing).toBe(
        false,
      );
    }
  });
});
