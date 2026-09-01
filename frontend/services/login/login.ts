"use server";

import { type ActionResult } from "@/lib/action-state";
import { safeDestination } from "@/lib/admin/destination";
import { loginSchema, type LoginForm } from "@/schema/admin/login";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import { startSession } from "@/lib/server/session";
import type { LoginResponse } from "@/types/admin/session";

/**
 * Where to go once signed in, alongside the ordinary result.
 *
 * Returned rather than redirected to from inside the action. `redirect` signals
 * by throwing, which would work here — but the form is driven by React Hook Form
 * (frontend-architecture-refactor FR-015), and a thrown redirect inside its submit handler unwinds
 * through the library's own error handling on its way out. Handing the
 * destination back and navigating from the client keeps that path ordinary.
 */
export type LoginResult = ActionResult<LoginForm> & { redirectTo?: string };

/**
 * Signs an admin in and puts the credential where page script cannot read it
 * (FR-006).
 *
 * The destination is an argument, and guarded here as well as where it was
 * produced: this function is reachable by direct POST, so `next` is input no
 * matter which screen normally supplies it.
 */
export async function login(
  values: LoginForm,
  next?: string,
): Promise<LoginResult> {
  // Re-validated even though the form's resolver already did (FR-015a).
  const parsed = loginSchema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors: LoginResult["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof LoginForm & string;
      fieldErrors[field] ??= issue.message;
    }
    return { status: "error", fieldErrors };
  }

  let session: LoginResponse;
  try {
    session = await apiFetch<LoginResponse>("/admin/login", {
      method: "POST",
      body: parsed.data,
    });
  } catch (error) {
    return { status: "error", message: loginFailureMessage(error) };
  }

  await startSession(session.token, session.expires_at);

  return { status: "success", redirectTo: safeDestination(next) };
}

/**
 * What to tell someone whose sign-in did not work.
 *
 * The API's own message for a rejected credential, because it is written for
 * this screen. Anything else gets a message that does not imply the password was
 * wrong — telling an admin their details are incorrect when the API is simply
 * unreachable sends them to reset a password that was never the problem.
 */
function loginFailureMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "Something went wrong signing you in. Please try again.";
  }

  if (
    error.code === API_CODES.unauthorized ||
    error.code === API_CODES.network ||
    error.code === API_CODES.rateLimited
  ) {
    return error.message;
  }

  return "Something went wrong signing you in. Please try again.";
}
