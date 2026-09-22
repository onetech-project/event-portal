import { z } from "zod";

import { isLink } from "@/lib/url";

/**
 * What the mission form may submit (spec 029 FR-045, FR-051, FR-061).
 *
 * The link and the three proofs are ALL required, which is the mission's shape:
 * a claim says which story it is made of and shows the three images behind it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LINK WAS OPTIONAL UNTIL 2026-09-22, AND THAT IS WHAT THE DUPLICATE RULE
 * COULD NOT SURVIVE.
 *
 * One story may be claimed once (FR-062), and the rule compares a key derived
 * from the link. A claim carrying no link has no key and therefore collides
 * with nothing — so a visitor could post one story and spend a whole day's
 * allowance on it by leaving the box empty. Requiring the link is what gives
 * that rule something to compare on every claim.
 * ─────────────────────────────────────────────────────────────────────────────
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

/**
 * What an EMPTY box is told, and a separate sentence on purpose.
 *
 * "Please enter a valid link." aimed at a box nobody typed in reads as a
 * complaint about something that was never entered. The two are different
 * mistakes and the visitor can act on only one of them at a time. Mirrors
 * `missingStoryLink` in `internal/points/story.go`.
 */
export const MISSING_STORY_LINK = "Please enter your story link.";

/** Required, and when given it must be a link (FR-045). */
export const storyLinkSchema = z
  .string()
  .trim()
  .min(1, MISSING_STORY_LINK)
  .refine(isLink, INVALID_STORY_LINK);

/** The three proofs, by the upload id each credential returned. */
export const storySubmissionSchema = z.object({
  story_link: storyLinkSchema,
  follow_event: z.string().min(1),
  follow_platform: z.string().min(1),
  story: z.string().min(1),
});

export type StorySubmissionInput = z.infer<typeof storySubmissionSchema>;
