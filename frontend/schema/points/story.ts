import { z } from "zod";

import { isLink } from "@/lib/url";

/**
 * What the mission form may submit (spec 029 FR-045, FR-051, FR-061).
 *
 * The link is OPTIONAL and the three proofs are not, which is the mission's
 * shape: a visitor may claim without pasting an address, but never without the
 * three images the claim is made of.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ANY VALID LINK, NOT ONLY AN INSTAGRAM STORY (clarified 2026-09-16).
 *
 * This refused anything that was not `https://instagram.com/stories/…`, and
 * that rule is withdrawn: a visitor pastes what their phone's share sheet gives
 * them — a shortlink as often as a story address — and a claim turned away for
 * the SHAPE of a link is a claim turned away for nothing, since nothing is
 * verified from it (FR-050). What remains is that it has to be a link.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The rule here mirrors `normaliseStoryLink` in `internal/points/story.go` on
 * purpose, and the server remains the enforcement. What this buys is a refusal
 * at the field, before three images are uploaded over a venue's signal.
 *
 * The check itself is `isLink` in `lib/url.ts` — THE one this application uses,
 * shared with the guest pages' href guard (consolidated 2026-09-16).
 */

/** The one sentence a bad link produces, fixed by contracts/frontend.md §7. */
export const INVALID_STORY_LINK = "Please enter a valid link.";

/** Empty is fine — the link is optional (FR-045). Anything else must be one. */
export const storyLinkSchema = z
  .string()
  .trim()
  .refine((value) => value === "" || isLink(value), INVALID_STORY_LINK);

/** The three proofs, by the upload id each credential returned. */
export const storySubmissionSchema = z.object({
  story_link: storyLinkSchema,
  follow_event: z.string().min(1),
  follow_platform: z.string().min(1),
  story: z.string().min(1),
});

export type StorySubmissionInput = z.infer<typeof storySubmissionSchema>;
