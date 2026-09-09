"use server";

import { type ActionResult } from "@/lib/action-state";
import { API_CODES, ApiError, adminFetch } from "@/lib/server/api";
import { requireAdminSession } from "@/lib/server/action-result";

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
    // A wrong current password is a 401, and its message is written for the
    // person reading it. Anything else gets the generic line — an operator
    // reading a database error learns nothing they can act on.
    if (error instanceof ApiError && error.code === API_CODES.unauthorized) {
      return {
        status: "error",
        fieldErrors: { currentPassword: "That password is not correct." },
      };
    }
    return {
      status: "error",
      message: "The password was not changed. Please try again.",
    };
  }
}
