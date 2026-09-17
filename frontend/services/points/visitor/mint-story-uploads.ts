"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import { clearVisitorToken, readVisitorToken } from "@/lib/server/visitor";
import type { StoryCredential, StoryProofRole } from "@/types/points/visitor";

/**
 * The three single-object credentials a story claim uploads through (spec 029
 * FR-052, research R14).
 *
 * An ACTION rather than a route handler because it writes: each credential
 * comes with an `uploads` intent row, attributed to the visitor's email rather
 * than to a member of staff. The bytes themselves never pass through here —
 * the browser posts them straight to the store (Principle X, FR-092).
 *
 * All three are minted as `image/jpeg` because the browser re-encodes before
 * asking (FR-076), and the credential PINS the type it was minted for.
 */

/** The roles, in the order the mission page shows them. */
const ROLES: StoryProofRole[] = ["follow_event", "follow_platform", "story"];

export type MintStoryUploadsResult = ActionResult<never> & {
  credentials?: StoryCredential[];
  /** True when this device must identify itself again before it can claim. */
  identify?: boolean;
};

export async function mintStoryUploads(
  eventId: string,
): Promise<MintStoryUploadsResult> {
  const visitorToken = await readVisitorToken(eventId);
  if (visitorToken === null) {
    return { status: "error", identify: true };
  }

  try {
    const { credentials } = await apiFetch<{ credentials: StoryCredential[] }>(
      `/leaderboard/${encodeURIComponent(eventId)}/story/upload-credentials`,
      {
        method: "POST",
        visitorToken,
        body: {
          files: ROLES.map((role) => ({ role, content_type: "image/jpeg" })),
        },
      },
    );
    return { status: "success", credentials };
  } catch (error) {
    // A token the API no longer accepts is worse than none: every later step
    // would fail the same way. Forget it here so the board asks for the email
    // again rather than looping (FR-021).
    if (
      error instanceof ApiError &&
      error.code === API_CODES.visitorTokenInvalid
    ) {
      await clearVisitorToken(eventId);
      return { status: "error", identify: true };
    }
    return actionFailure<never>(error);
  }
}
