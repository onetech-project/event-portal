"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import { clearVisitorToken, readVisitorToken } from "@/lib/server/visitor";
import { usernameSchema } from "@/schema/points/visitor";

/**
 * A visitor choosing the name the board shows (spec 029 FR-034–FR-036).
 *
 * No staff session to check, for `identify-visitor.ts`'s reason: the visitor
 * identity is an assertion, and the only credential involved is the token in
 * the HttpOnly cookie this reads server-side.
 *
 * A TAKEN NAME IS THE API'S ANSWER, not a check made here. Two visitors saving
 * one name in the same instant are separated by a unique index, and a look
 * before the write would only make the race appear handled.
 */
export type ChangeUsernameResult = ActionResult<{ username: string }> & {
  username?: string;
  /** True when this device must identify itself again before it can rename. */
  identify?: boolean;
};

export async function changeUsername(
  eventId: string,
  raw: string,
): Promise<ChangeUsernameResult> {
  const parsed = usernameSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      status: "error",
      fieldErrors: { username: parsed.error.issues[0]?.message ?? "" },
    };
  }

  const visitorToken = await readVisitorToken(eventId);
  if (visitorToken === null) {
    return { status: "error", identify: true };
  }

  try {
    const saved = await apiFetch<{ username: string }>(
      `/leaderboard/${encodeURIComponent(eventId)}/visitor/username`,
      { method: "PUT", visitorToken, body: { username: parsed.data } },
    );
    return { status: "success", username: saved.username };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === API_CODES.visitorTokenInvalid) {
        await clearVisitorToken(eventId);
        return { status: "error", identify: true };
      }
      // Both of these belong under the BOX the name was typed into, rather than
      // in a banner the visitor has to connect back to the field themselves.
      if (
        error.code === API_CODES.usernameTaken ||
        error.code === API_CODES.validation
      ) {
        const detail =
          typeof error.data === "object" && error.data !== null
            ? (error.data as Record<string, unknown>).username
            : undefined;
        return {
          status: "error",
          code: error.code,
          fieldErrors: {
            username: typeof detail === "string" ? detail : error.message,
          },
        };
      }
    }
    return actionFailure<{ username: string }>(error);
  }
}
