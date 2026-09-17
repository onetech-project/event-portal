"use server";

import { type ActionResult } from "@/lib/action-state";
import { API_CODES, ApiError, adminFetch } from "@/lib/server/api";
import {
  actionFailure,
  GENERIC_FAILURE,
  requireAdminSession,
} from "@/lib/server/action-result";

/**
 * Changing your own password (FR-050).
 *
 * ## Why every role needs this, not just some
 *
 * Every account begins with a password its CREATOR has seen and handed over
 * (FR-041, FR-045). A user who cannot replace it holds no credential the
 * creator does not also hold — so this is not a convenience, it is what makes
 * an account belong to the person using it.
 *
 * ## It ends every other session
 *
 * The API deletes the user's other sessions in the same transaction, so a
 * workspace left open elsewhere stops on its next request. That is the same
 * mechanism a password RESET uses, and for the same reason: changing a hash
 * alone leaves a signed-in session working, because a session never presents
 * the password again.
 */
export type ChangePasswordValues = {
  currentPassword: string;
  newPassword: string;
};

export async function changePassword(
  values: ChangePasswordValues,
): Promise<ActionResult<ChangePasswordValues>> {
  if (values.newPassword.trim() === "") {
    return {
      status: "error",
      fieldErrors: { newPassword: "Enter a new password." },
    };
  }

  try {
    await requireAdminSession();
    await adminFetch("/auth/password", {
      method: "POST",
      body: {
        current_password: values.currentPassword,
        new_password: values.newPassword,
      },
    });
    return { status: "success" };
  } catch (error) {
    // ONLY a wrong current password lands on that field (spec 026 FR-019b).
    //
    // This used to file every 401001 there, and 401001 was also what an ENDED
    // session answers — ended by a password change elsewhere, a reset or a
    // deactivation — as well as `requireAdminSession`'s own refusal. An admin in
    // that position was told the password they typed correctly was wrong, and
    // would try it again. A wrong password is 401003 now, and everything else is
    // said in its own words by the shared translation.
    if (
      error instanceof ApiError &&
      error.code === API_CODES.invalidCredentials
    ) {
      return {
        status: "error",
        fieldErrors: { currentPassword: "That password is not correct." },
      };
    }
    const failure = actionFailure<ChangePasswordValues>(error);
    // Where the translation has no sentence of its own, this form has a better
    // one than the generic line: it says what did not happen.
    return failure.message === GENERIC_FAILURE
      ? {
          ...failure,
          message: "The password was not changed. Please try again.",
        }
      : failure;
  }
}
