"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import { clearVisitorToken, readVisitorToken } from "@/lib/server/visitor";
import {
  storySubmissionSchema,
  type StorySubmissionInput,
} from "@/schema/points/story";
import type { StorySubmissionResult } from "@/types/points/visitor";

/**
 * Claiming the Instagram Story mission (spec 029 FR-047–FR-063).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT CITES UPLOADS; IT NEVER CARRIES BYTES.
 *
 * By the time this runs the three images are already in the object store, put
 * there by the browser under credentials minted for them. What travels here is
 * three ids and the story's link — and the API re-checks, inside its
 * transaction, that each id belongs to THIS visitor at THIS event.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Every refusal reaches the visitor in the API's own words. They are the
 * sentences contracts/frontend.md §7 fixes — "You can submit again tomorrow",
 * "This Instagram Story has already been submitted", "This mission opens once
 * your ticket has been scanned at the entrance" — and each one tells the
 * visitor what to do next, which a generic line would not.
 */
export type SubmitStoryResult = ActionResult<StorySubmissionInput> & {
  submission?: StorySubmissionResult;
  /** True when this device must identify itself again before it can claim. */
  identify?: boolean;
};

export async function submitStory(
  eventId: string,
  input: StorySubmissionInput,
): Promise<SubmitStoryResult> {
  const parsed = storySubmissionSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue?.path[0] ?? "story_link");
    return {
      status: "error",
      fieldErrors: {
        [field]: issue?.message ?? "Please upload the required proof.",
      } as SubmitStoryResult["fieldErrors"],
    };
  }

  const visitorToken = await readVisitorToken(eventId);
  if (visitorToken === null) {
    return { status: "error", identify: true };
  }

  try {
    const submission = await apiFetch<StorySubmissionResult>(
      `/leaderboard/${encodeURIComponent(eventId)}/story`,
      {
        method: "POST",
        visitorToken,
        body: {
          story_link: parsed.data.story_link,
          proofs: [
            { role: "follow_event", upload_id: parsed.data.follow_event },
            { role: "follow_platform", upload_id: parsed.data.follow_platform },
            { role: "story", upload_id: parsed.data.story },
          ],
        },
      },
    );
    return { status: "success", submission };
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.code === API_CODES.visitorTokenInvalid
    ) {
      await clearVisitorToken(eventId);
      return { status: "error", identify: true };
    }
    // A bad link is the API's objection to a FIELD, and belongs under the box
    // it was typed into.
    if (
      error instanceof ApiError &&
      error.code === API_CODES.validation &&
      typeof error.data === "object" &&
      error.data !== null &&
      "story_link" in error.data
    ) {
      return {
        status: "error",
        code: error.code,
        fieldErrors: {
          story_link: String(
            (error.data as Record<string, unknown>).story_link,
          ),
        },
      };
    }
    return actionFailure<StorySubmissionInput>(error);
  }
}
